"""Scores the demo page's example PRs once and saves the results to examples.json, so clicking an example needs no
GitHub request. Only the result shown on the page is saved: score, band, per-signal values and points, thresholds,
held-out error rates and the model version. No PR text, titles, logins or tokens are stored.

    pip install .            # from the repository root
    python demo/make_examples.py                 # uses GITHUB_TOKEN if it is set, otherwise unauthenticated requests
"""
import datetime
import json
import os
import pathlib
import sys

from provscore.github import Client, parse_pr_url
from provscore.scorer import Scorer

HERE = pathlib.Path(__file__).resolve().parent
KEEP = ("pr", "url", "created_at", "state", "score", "band", "band_label", "total_points", "n_signals", "n_unavailable",
        "model_version", "thresholds", "scope_notes", "heldout_error_rates")
SIGNAL_KEEP = ("id", "name", "view", "group", "unit", "column", "value", "value_text", "points", "available")


def example_urls():
    """The example links are read from index.html, so the page and the saved results cannot drift apart."""
    import re
    html = (HERE / "index.html").read_text(encoding="utf-8")
    m = re.search(r"const EXAMPLES=\[(.*?)\]", html, re.S)
    return re.findall(r'"(https://github\.com/[^"]+)"', m.group(1))


def slim(r):
    out = {k: r[k] for k in KEEP}
    out["signals"] = [{k: s[k] for k in SIGNAL_KEEP} for s in r["signals"]]
    ev = r["explicit_evidence"]
    out["explicit_evidence"] = {
        "self_declared": ev.get("self_declared"),
        # the page only says that a trace exists, so the matched text is not saved
        "traces": ["tool trace"] if ev.get("traces") else [],
        "agent_branch_prefix": ev.get("agent_branch_prefix"),
    }
    out["fetch_mode"] = "saved example"
    return out


def main():
    scorer = Scorer("live")
    client = Client(token=os.environ.get("GITHUB_TOKEN") or None)
    results = {}
    for url in example_urls():
        o, r, n = parse_pr_url(url)
        res = scorer.score_pr(client.fetch(o, r, n))
        results[f"{o}/{r}#{n}".lower()] = slim(res)
        print(f"{o}/{r}#{n}: score {res['score']:.1f}, {res['band_label']}", file=sys.stderr)
    data = {"model_version": scorer.version, "saved_on": datetime.date.today().isoformat(), "results": results}
    (HERE / "examples.json").write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
