import json
import os
import pathlib

import pytest

from provscore import textclean
from provscore.aggregate import rogan_gladen
from provscore.features import parse_patch, patch_features, text_features, all_features
from provscore.github import parse_pr_url
from provscore.scorer import Scorer

HERE = pathlib.Path(__file__).parent
ROOT = HERE.parent


def test_parse_pr_url():
    assert parse_pr_url("https://github.com/fhir/sushi/pull/1644") == ("fhir", "sushi", 1644)
    assert parse_pr_url("https://github.com/a-b/c.d/pull/7/files#diff") == ("a-b", "c.d", 7)
    assert parse_pr_url("owner/repo#12") == ("owner", "repo", 12)
    with pytest.raises(ValueError):
        parse_pr_url("https://github.com/owner/repo/issues/3")


@pytest.mark.parametrize("model", ["live"])
def test_golden_scores(model):
    """Scores equal the reference scoring code on 60 fixed feature rows."""
    rows = json.load(open(HERE / "golden_rows.json"))
    sc = Scorer(model)
    for r in rows:
        got = sc.score_features(r["features"])["score"]
        assert abs(got - r[model]) < 0.06, (got, r[model])


def test_text_cleaning_removes_label_evidence():
    body = ("## Summary\nFix the parser.\n\n## AI disclosure\n- [x] I used AI tools\n\n"
            "Co-authored-by: Claude <noreply@anthropic.com>\n\U0001F916 Generated with [Claude Code](https://claude.ai)\n")
    t, b = textclean.prepare("feat: use Claude to fix parser", body)
    assert "claude" not in (t + b).lower()
    assert "[x]" not in b
    assert "Fix the parser." in b
    assert textclean.traces(body)
    assert textclean.declaration("- [x] I did not use AI tools for this PR") == "no"


def test_text_features_basic():
    f = text_features("Fix bug", "## Summary\n- one thing \u2014 done\n- `code` here")
    assert f["h2_summary"] == 1.0 and f["emdash_rate"] > 0 and f["code_inline"] > 0
    assert 0 < f["bullet_frac"] <= 1


PATCH = """From 1111111111111111111111111111111111111111 Mon Sep 17 00:00:00 2001
From: Someone <someone@example.com>
Date: Wed, 17 Sep 2026 10:00:00 -0400
Subject: [PATCH 1/2] Add parser

Longer body line one
---
 a.py | 2 ++
diff --git a/a.py b/a.py
+x = 1
+y = 2
From 2222222222222222222222222222222222222222 Mon Sep 17 00:00:00 2001
From: Someone <someone@example.com>
Date: Wed, 17 Sep 2026 10:00:30 -0400
Subject: [PATCH 2/2] Fix test

---
diff --git a/b.py b/b.py
-old
+new
"""


def test_patch_parse_and_features():
    c = parse_patch(PATCH)
    assert len(c) == 2 and c[0]["add"] == 2 and c[1]["dele"] == 1 and c[0]["body_lines"] == 1
    assert all("someone" not in json.dumps(x) for x in c)   # no names or e-mails kept
    f = patch_features(c, c[1]["date"] + 600)
    assert f["pt_n"] == 2 and f["pt_gap_lt60"] == 1.0 and f["pt_tz"] == -4.0


def test_rogan_gladen():
    assert rogan_gladen(0.5, 0.8, 0.2) == pytest.approx(0.5)
    assert rogan_gladen(0.01, 0.3, 0.02) == 0.0
    assert rogan_gladen(0.99, 0.3, 0.02) == 1.0


def _fake_pr(**kw):
    pr = dict(repo="o/r", number=1, title="Fix bug", body="Small fix.", created_at="2026-09-17T14:23:19Z", assoc="CONTRIBUTOR",
              author_type="User", author_id=None, account_created="2020-01-01T00:00:00Z", head_ref="fix-bug", cross=True,
              head_repo_created="2021-01-01T00:00:00Z", n_body_edits=0, n_commits=2,
              commit_dates=[("2026-09-17T14:00:00Z", "2026-09-17T14:00:00Z"), ("2026-09-17T14:10:00Z", "2026-09-17T14:10:00Z")],
              commit_messages=["fix", "test"], events=[("IssueComment", "2026-09-17T15:00:00Z", 0, 0), ("IssueComment", "2026-09-17T15:01:00Z", 1, 0)],
              patch_commits=parse_patch(PATCH), fetch_mode="test")
    pr.update(kw)
    return pr


def test_score_pr_output_shape_and_note():
    r = Scorer("live").score_pr(_fake_pr())
    assert 0 <= r["score"] <= 100 and r["band"] in ("strong", "weak", "none")
    assert "must not be used to judge" in r["note"]
    assert r["signals"] and all("points" in s for s in r["signals"])
    assert "_author_login" not in json.dumps(r)


def test_bot_author_is_flagged_out_of_scope():
    r = Scorer("live").score_pr(_fake_pr(author_type="Bot"))
    assert any("bot" in n.lower() for n in r["scope_notes"])


def test_reply_latency_feature():
    f, _ = all_features(_fake_pr(), "Fix bug", "Small fix.")
    assert f["gq_reply_med_s"] == 60.0 and f["gq_n_other_msgs"] == 1


def test_corrected_share_runs_with_interval():
    from provscore.aggregate import corrected_share
    scores = [99.0] * 30 + [10.0] * 270
    repos = [f"r{i % 15}" for i in range(300)]
    res = corrected_share(scores, repos, band="strong", B=300)
    assert 0 <= res["ci95"][0] <= res["corrected_share"] <= res["ci95"][1] <= 1


def test_own_comment_is_ignored():
    from provscore.github import normalize_rest, OWN_MARKER
    p = {"user": {"login": "a", "type": "User"}, "head": {"ref": "x", "repo": None}, "base": {"repo": {"full_name": "o/r"}},
         "created_at": "2026-01-01T00:00:00Z", "title": "t", "body": "b"}
    tl = [{"event": "commented", "body": OWN_MARKER + " score", "user": {"login": "github-actions[bot]", "type": "Bot"}, "created_at": "2026-01-02T00:00:00Z"},
          {"event": "commented", "body": "lgtm", "user": {"login": "m", "type": "User"}, "created_at": "2026-01-02T00:00:00Z"}]
    pr = normalize_rest(p, [], tl, [], None)
    assert len(pr["events"]) == 1 and pr["events"][0][2] == 0


def test_patch_date_without_zone_is_skipped():
    from provscore.features import parse_patch, patch_features
    txt = ("From " + "a" * 40 + " Mon Sep 17 00:00:00 2001\nDate: Fri, 13 Feb 2026 13:13:13 -0000\nSubject: [PATCH] x\n\n---\n"
           "From " + "b" * 40 + " Mon Sep 17 00:00:00 2001\nDate: Fri, 13 Feb 2026 14:13:13 +0100\nSubject: [PATCH] y\n\n---\n")
    pc = parse_patch(txt)
    assert pc[0]["date"] is None and pc[0]["tz"] is None and pc[1]["tz"] == 1.0
    assert patch_features(pc, None)["pt_n"] == 2


def test_action_never_fails_the_check(tmp_path, monkeypatch, capsys):
    from provscore import action
    ev = tmp_path / "event.json"
    ev.write_text(json.dumps({"pull_request": {"number": 1}, "repository": {"full_name": "o/r"}}))
    monkeypatch.setenv("GITHUB_EVENT_PATH", str(ev))

    def boom(*a, **k):
        raise RuntimeError("unexpected")
    monkeypatch.setattr(action.Client, "fetch", boom)
    assert action.main() == 0
    assert "::warning::" in capsys.readouterr().out


def test_fmt_g_rounds_half_up():
    from provscore.cli import fmt_g
    assert fmt_g(104.5) == "105"
    assert fmt_g(17.2) == "17.2"
    assert fmt_g(4327.0) == "4.33e+03"
    assert fmt_g(0.5) == "0.5"
    assert fmt_g(-2.25) == "-2.25"
    assert fmt_g(0.00012345) == "0.000123"
    assert fmt_g(1e-5) == "1e-05"
