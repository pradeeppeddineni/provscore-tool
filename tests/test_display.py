import io
import json
import math
import pathlib

import pytest

from provscore import action, cli
from provscore.display import format_value
from provscore.rules import rules
from provscore.scorer import EVIDENCE_NOTE, POINTS_NOTE, Scorer

ROOT = pathlib.Path(__file__).resolve().parent.parent


@pytest.mark.parametrize("unit,value,text", [
    ("chars_ln", math.log1p(6003), "6,003 characters"),   # the model uses ln(1 + length); the page shows the length
    ("chars_ln", math.log1p(0), "0 characters"),
    ("chars_ln", math.log1p(1), "1 character"),
    ("lines_ln", math.log1p(42), "42 lines"),
    ("lines_ln", math.log1p(1), "1 line"),
    ("dur_s", 45, "45 seconds"),
    ("dur_s", 1180, "20 minutes"),
    ("dur_s", 70172, "19.5 hours"),
    ("dur_s", 400000, "4.6 days"),
    ("dur_min", 1500, "25 hours"),
    ("dur_min", -12, "-12 minutes"),
    ("age_days", 20, "20 days"),
    ("age_days", 812, "2.2 years"),
    ("pct:of lines", 0.7142857, "71% of lines"),
    ("yesno", 1.0, "yes"),
    ("yesno", 0.0, "no"),
    ("num:words", 12.75, "12.8 words"),
    ("num:lines", 1234567.5, "1,234,567.5 lines"),
    ("num:per 1,000 words", 0, "0 per 1,000 words"),
    ("num2", 0.345, "0.35"),
    ("hour", 14.5, "14:30"),
    ("hour", 23.99, "23:59"),
    ("utc_offset", -4.0, "UTC-4"),
    ("utc_offset", 5.5, "UTC+5:30"),
    ("utc_offset", 0.0, "UTC+0"),
    ("num:words", None, "not available"),
    ("num:words", float("nan"), "not available"),
])
def test_format_value(unit, value, text):
    assert format_value(unit, value) == text


def test_every_signal_has_plain_name_unit_and_group():
    R = rules()
    live = Scorer("live").W["signals"]
    assert len(R["signal_names"]) == len(live) == 80
    kinds = {"num", "num2", "yesno", "pct", "dur_s", "dur_min", "age_days", "hour", "utc_offset", "chars_ln", "lines_ln"}
    for sid, w in live.items():
        meta = R["signal_names"][sid]
        assert meta["column"] == w["column"]
        assert meta["unit"].split(":")[0] in kinds
        assert meta["view"] in R["signal_groups"]
        assert "GraphQL" not in meta["name"] and "(patch)" not in meta["name"] and "(GraphQL" not in meta["name"]
    assert R["signal_groups"] == {"text": "Writing style", "process": "How the PR was made"}
    # only description length and description line count are shown back-converted from ln(1 + n)
    assert sorted(m["column"] for m in R["signal_names"].values() if m["unit"] in ("chars_ln", "lines_ln")) == ["tx_len_chars", "tx_n_lines"]


def test_rows_carry_value_text_and_group():
    sc = Scorer("live")
    f = {"tx_len_chars": math.log1p(6003), "pt_body_lines": 22.0, "gq_reply_med_s": 1180.0}
    rows = {r["column"]: r for r in sc.score_features(f)["signals"]}
    assert rows["tx_len_chars"]["value_text"] == "6,003 characters" and rows["tx_len_chars"]["group"] == "Writing style"
    assert rows["tx_len_chars"]["value"] == math.log1p(6003)          # the model input itself is unchanged
    assert rows["pt_body_lines"]["value_text"] == "22 lines per commit" and rows["pt_body_lines"]["group"] == "How the PR was made"
    assert rows["gq_reply_med_s"]["value_text"] == "20 minutes"
    assert rows["tx_emdash_rate"]["value_text"] == "not available"


def _result():
    sc = Scorer("live")
    pr = dict(repo="o/r", number=1, title="Fix parser", body="Plain change.", created_at="2026-09-17T10:00:00Z", state="OPEN",
              url="https://github.com/o/r/pull/1", fetch_mode="rest", author_type="User", commit_messages=["fix\n\nCo-authored-by: Copilot <1+Copilot@users.noreply.github.com>"])
    r = sc.score_pr(pr)
    r["explicit_evidence"]["traces"] = ["tool trace"]
    return r


def test_cli_and_action_text():
    r = _result()
    buf = io.StringIO()
    cli.print_report(r, out=buf)
    out = buf.getvalue()
    assert EVIDENCE_NOTE == "The score does not look for these, so a PR with a tool trace can still score low."
    assert EVIDENCE_NOTE in out
    top = [s for s in r["signals"] if s["available"]][0]
    assert f"[{top['value_text']}]" in out
    body = action.render(r)
    assert "| Signal | Value | Points |" in body and EVIDENCE_NOTE in body
    assert POINTS_NOTE in out and POINTS_NOTE in body and "raw points" in POINTS_NOTE and "\u2014" not in POINTS_NOTE


def test_demo_examples_file():
    d = json.load(open(ROOT / "demo" / "examples.json", encoding="utf-8"))
    sc = Scorer("live")
    assert d["model_version"] == sc.version
    assert len(d["results"]) == 3
    text = json.dumps(d).lower()
    assert "login" not in text and "token" not in text and "@" not in text
    for key, r in d["results"].items():
        assert key == key.lower() and "#" in key
        assert r["model_version"] == sc.version and len(r["signals"]) == 80
        assert r["band"] == sc.band(r["score"] + 0.0) or abs(r["score"] - sc.thr["fpr_1"]) < 0.1 or abs(r["score"] - sc.thr["fpr_5"]) < 0.1
        assert set(r["explicit_evidence"]) == {"self_declared", "traces", "agent_branch_prefix"}
        assert all(t == "tool trace" for t in r["explicit_evidence"]["traces"])
        assert r["thresholds"] == {"strong": round(sc.thr["fpr_1"], 1), "weak": round(sc.thr["fpr_5"], 1)}
        assert r["heldout_error_rates"] == sc.heldout_summary()
        for s in r["signals"]:
            assert s["value_text"] == format_value(s["unit"], s["value"])
            assert "GraphQL" not in s["name"] and "(patch)" not in s["name"]
