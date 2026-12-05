"""GitHub Action entry point: score the PR in GITHUB_EVENT_PATH and post or update ONE comment.
Never fails the check and never labels the PR: the score is not meant to gate or judge contributions."""
import json
import os
import sys

import requests

from .github import API, UA, Client, GitHubError
from .scorer import EVIDENCE_NOTE, NOTE, Scorer

from .github import OWN_MARKER as MARKER


def render(r):
    h = r.get("heldout_error_rates") or {}
    top = [s for s in r["signals"] if s["available"] and abs(s["points"]) >= 0.5][:5]
    lines = [MARKER, "### AI-involvement estimate (provscore)", "",
             f"**Score {r['score']:.0f} / 100 · {r['band_label']}**  ", 
             f"<sub>Bands: strong ≥ {r['thresholds']['strong']}, weak ≥ {r['thresholds']['weak']}."]
    if h:
        lines[-1] += (f" On held-out projects the strong band found {h['tpr_strong']*100:.0f}% of AI-assisted PRs and "
                      f"wrongly flagged {h['fpr_strong']*100:.1f}% of human PRs.")
    lines[-1] += "</sub>"
    lines += ["", "| Signal | Value | Points |", "|---|---|---:|"]
    for s in top:
        lines.append(f"| {s['name']} | {s['value_text']} | {s['points']:+.1f} |")
    ev = r["explicit_evidence"]
    bits = []
    if ev.get("self_declared"):
        bits.append(f"author's own AI answer: **{ev['self_declared']}**")
    if ev.get("traces"):
        bits.append("tool trace found")
    if ev.get("agent_branch_prefix"):
        bits.append(f"agent branch prefix `{ev['agent_branch_prefix']}/`")
    if bits:
        lines += ["", "Explicit evidence (not part of the score): " + "; ".join(bits) + ". " + EVIDENCE_NOTE]
    for n in r.get("scope_notes") or []:
        lines += ["", f"_Note: {n}_"]
    lines += ["", f"> **Please read:** {NOTE} Use it to estimate AI use across many PRs, with error correction.",
              "", f"<sub>+20 points doubles the odds of AI help. Model `{r['model_version']}`. "
              "[How it works](https://github.com/pradeeppeddineni/provscore-tool#how-the-score-works)</sub>"]
    return "\n".join(lines)


def upsert_comment(token, repo, number, body):
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json", "User-Agent": UA})
    url = f"{API}/repos/{repo}/issues/{number}/comments"
    existing = None
    page = 1
    while page <= 10:
        r = s.get(url, params={"per_page": 100, "page": page}, timeout=30)
        r.raise_for_status()
        items = r.json()
        for c in items:
            if MARKER in (c.get("body") or ""):
                existing = c
        if len(items) < 100:
            break
        page += 1
    if existing:
        r = s.patch(existing["url"], json={"body": body}, timeout=30)
        action = "updated"
    else:
        r = s.post(url, json={"body": body}, timeout=30)
        action = "created"
    r.raise_for_status()
    return action, r.json().get("html_url")


def _out(k, v):
    p = os.environ.get("GITHUB_OUTPUT")
    if p:
        with open(p, "a") as f:
            f.write(f"{k}={v}\n")


def _run():
    ev = json.load(open(os.environ["GITHUB_EVENT_PATH"]))
    pr = ev.get("pull_request")
    if not pr:
        print("provscore: this event has no pull request; nothing to do.")
        return 0
    repo = ev["repository"]["full_name"]
    number = pr["number"]
    token = os.environ.get("PROVSCORE_TOKEN") or None
    try:
        o, n = repo.split("/")
        c = Client(token=token)
        r = Scorer(os.environ.get("PROVSCORE_MODEL", "live")).score_pr(c.fetch(o, n, number))
    except GitHubError as e:
        print(f"::warning::provscore could not score this PR: {e}")
        return 0
    body = render(r)
    _out("score", r["score"])
    _out("band", r["band"])
    summ = os.environ.get("GITHUB_STEP_SUMMARY")
    if summ:
        with open(summ, "a") as f:
            f.write(body.replace(MARKER, "") + "\n")
    print(f"provscore: {repo}#{number} score {r['score']} band {r['band']}")
    if os.environ.get("PROVSCORE_COMMENT", "true").lower() == "true":
        try:
            action, url = upsert_comment(token, repo, number, body)
            print(f"provscore: comment {action}: {url}")
        except requests.HTTPError as e:
            code = e.response.status_code if e.response is not None else "?"
            print(f"::warning::provscore could not post the comment (HTTP {code}). Pull requests from forks get a read-only "
                  "token under 'pull_request'; see the README for the 'pull_request_target' setup. The result is in the job summary.")
    return 0


def main():
    """Never fails the check: any unexpected error becomes a warning and the step still succeeds."""
    try:
        return _run()
    except Exception as e:   # noqa: BLE001
        print(f"::warning::provscore could not finish ({type(e).__name__}: {e}). The pull request was not scored.")
        return 0


if __name__ == "__main__":
    sys.exit(main())
