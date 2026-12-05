"""Command line: provscore score <PR URL> | provscore aggregate <scores.csv> | provscore info"""
import argparse
import csv
import json
import os
import sys

from . import __version__
from .scorer import NOTE, Scorer, score_url



def fmt_g(x, p=3):
    """Like format(x, '.3g'), but ties round half up on the exact value, as JavaScript's toPrecision does."""
    from decimal import Decimal, ROUND_HALF_UP
    d = Decimal(x)
    if d == 0:
        return "0"
    e = d.adjusted()
    r = d.scaleb(-e).quantize(Decimal(1).scaleb(1 - p), rounding=ROUND_HALF_UP).scaleb(e)
    e = r.adjusted()
    if e < -4 or e >= p:
        m = format(r.scaleb(-e), "f")
        if "." in m:
            m = m.rstrip("0").rstrip(".")
        return f"{m}e{'-' if e < 0 else '+'}{abs(e):02d}"
    s = format(r.quantize(Decimal(1).scaleb(min(0, e - p + 1))), "f")
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return s

def _bar(points, width=18):
    n = min(width, int(round(abs(points) / 3)))
    return ("+" if points > 0 else "-") * n


def print_report(r, top=10, out=sys.stdout):
    w = out.write
    w(f"\n  {r['pr']}   ({r.get('state') or ''}, opened {str(r.get('created_at'))[:10]})\n")
    w(f"  Score: {r['score']:.1f} / 100   Band: {r['band_label']}  (strong >= {r['thresholds']['strong']}, weak >= {r['thresholds']['weak']})\n")
    h = r.get("heldout_error_rates")
    if h:
        w(f"  Held-out error rates of the strong band: finds {h['tpr_strong']*100:.0f}% of AI-assisted PRs, "
          f"flags {h['fpr_strong']*100:.1f}% of human PRs.\n")
    w(f"\n  Top signals (points; +20 doubles the odds of AI help):\n")
    for s in [x for x in r["signals"] if x["available"]][:top]:
        val = "missing" if s["value"] is None else (fmt_g(s["value"]) if isinstance(s["value"], float) else str(s["value"]))
        w(f"   {s['points']:+7.1f}  {_bar(s['points']):<18} {s['name']}  [{val}]\n")
    if r["n_unavailable"]:
        w(f"\n  {r['n_unavailable']} of {r['n_signals']} signals could not be measured here and count as 0 points.\n")
    ev = r["explicit_evidence"]
    bits = []
    if ev["self_declared"]:
        bits.append(f"author's own AI answer: {ev['self_declared']}")
    if ev["traces"]:
        bits.append("tool traces: " + "; ".join(ev["traces"]))
    if ev["agent_branch_prefix"]:
        bits.append(f"agent branch prefix: {ev['agent_branch_prefix']}/")
    if bits:
        w("\n  Explicit evidence (not part of the score): " + " | ".join(bits) + "\n")
    for n in r.get("scope_notes") or []:
        w(f"  Note: {n}\n")
    w(f"\n  {NOTE}\n  model {r['model_version']}, fetched via {r['fetch_mode']}, {r.get('api_calls')} API call(s)\n\n")


def main(argv=None):
    ap = argparse.ArgumentParser(prog="provscore", description="Explainable AI-involvement score for GitHub pull requests (aggregate use only).")
    ap.add_argument("--version", action="version", version=f"provscore {__version__}")
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("score", help="score one public PR")
    a.add_argument("url")
    a.add_argument("--json", action="store_true", help="print the full result as JSON")
    a.add_argument("--model", default="live", help="live (default) or a path to a model YAML file")
    a.add_argument("--token-env", default="GITHUB_TOKEN", help="environment variable holding a GitHub token (optional; never printed)")
    a.add_argument("--no-token", action="store_true", help="use unauthenticated requests even if a token is set")
    a.add_argument("--top", type=int, default=10)
    g = sub.add_parser("aggregate", help="error-corrected AI share from a CSV with columns score,repo")
    g.add_argument("csv")
    g.add_argument("--band", default="strong", choices=["strong", "weak"])
    g.add_argument("--model", default="live")
    sub.add_parser("info", help="show model versions, thresholds and held-out error rates")
    x = ap.parse_args(argv)
    if x.cmd == "score":
        tok = None if x.no_token else os.environ.get(x.token_env)
        from .github import GitHubError
        try:
            r = score_url(x.url, token=tok, model=x.model)
        except (GitHubError, ValueError) as e:
            print(f"provscore: {e}", file=sys.stderr)
            return 2
        if x.json:
            print(json.dumps(r, indent=1, default=str))
        else:
            print_report(r, top=x.top)
        return 0
    if x.cmd == "aggregate":
        from .aggregate import corrected_share
        rows = list(csv.DictReader(open(x.csv, encoding="utf-8")))
        res = corrected_share([float(r["score"]) for r in rows], [r["repo"] for r in rows], model=x.model, band=x.band)
        print(json.dumps(res, indent=1))
        return 0
    for m in ("live",):
        s = Scorer(m)
        print(json.dumps({"model": m, "version": s.version, "signals": len(s.W["signals"]),
                          "thresholds": {k: round(v, 2) for k, v in s.thr.items() if isinstance(v, float)},
                          "heldout": s.heldout_summary()}, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
