"""Applies a scorecard: each signal value falls into a bin, each bin has raw points (20 raw points = odds x2, before calibration),
the total maps through the isotonic calibration curve to a 0-100 score, and the score falls into a band."""
import os

import numpy as np
import yaml

from . import textclean
from .display import format_value
from .features import all_features, unavailable_columns
from .rules import DATA, rules

BAND_TEXT = {
    "strong": "Strong signal",
    "weak": "Weak signal",
    "none": "No clear signal",
}
POINTS_NOTE = ("Points are raw log-odds before calibration: +20 raw points doubles the odds of AI help. "
               "The 0 to 100 score comes from an isotonic calibration of the total, so the points do not add up to the score.")
EVIDENCE_NOTE = "The score does not look for these, so a PR with a tool trace can still score low."
NOTE = ("This score estimates AI involvement for counting across many PRs. It is often wrong for a single PR "
        "and must not be used to judge, reject, or sanction anyone.")


def load_model(name="live"):
    path = name if os.path.exists(name) else os.path.join(DATA, f"{name}.yaml")
    with open(path, encoding="utf-8") as f:
        return yaml.safe_load(f)


def _eval_stats(model_version):
    p = os.path.join(DATA, "heldout_eval.yaml")
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as f:
        return (yaml.safe_load(f) or {}).get(model_version)


class Scorer:
    def __init__(self, model="live"):
        self.W = load_model(model)
        self.version = self.W["model_version"]
        self.thr = self.W["thresholds"]
        self.k = self.W["pdo"] / np.log(2)
        self.names = rules()["signal_names"]
        self.groups = rules()["signal_groups"]
        self.heldout = _eval_stats(self.version)
        c = self.W["calibration"]
        self._cx, self._cy = np.array(c["x"]), np.array(c["y"])

    def band(self, s):
        return "strong" if s >= self.thr["fpr_1"] else ("weak" if s >= self.thr["fpr_5"] else "none")

    def score_features(self, f, unavailable=()):
        rows = []
        tot = 0.0
        for sid, w in self.W["signals"].items():
            col = w["column"]
            meta = self.names.get(sid, {})
            if col in unavailable:
                rows.append(dict(id=sid, name=meta.get("name", col), view=meta.get("view"), group=self.groups.get(meta.get("view")),
                                 unit=meta.get("unit"), column=col, value=None, value_text=format_value(meta.get("unit"), None),
                                 points=0.0, available=False))
                continue
            x = f.get(col)
            x = np.nan if x is None else float(x)
            b = -1 if np.isnan(x) else int(np.searchsorted(np.array(w["edges"]), x, side="right"))
            P = {d["bin"]: d["points"] for d in w["bins"]}
            pts = float(P.get(b, 0.0))
            tot += pts
            v = None if np.isnan(x) else x
            rows.append(dict(id=sid, name=meta.get("name", col), view=meta.get("view"), group=self.groups.get(meta.get("view")),
                             unit=meta.get("unit"), column=col, value=v, value_text=format_value(meta.get("unit"), v),
                             points=round(pts, 2), available=True))
        logit = self.W["intercept"] + tot / self.k
        s = float(100 * np.interp(logit, self._cx, self._cy))
        rows.sort(key=lambda r: -abs(r["points"]))
        return dict(score=round(s, 1), band=self.band(s), band_label=BAND_TEXT[self.band(s)], total_points=round(tot, 1),
                    signals=rows, n_signals=len(rows), n_unavailable=sum(not r["available"] for r in rows))

    def score_pr(self, pr):
        title, body = textclean.prepare(pr.get("title"), pr.get("body"))
        f, agent = all_features(pr, title, body)
        res = self.score_features(f, unavailable_columns(pr))
        ev = {"self_declared": textclean.declaration(pr.get("body")),
              "traces": textclean.traces(pr.get("body"), pr.get("commit_messages") or []),
              "agent_branch_prefix": agent}
        scope = []
        if pr.get("author_type") == "Bot":
            scope.append("The author is a bot account. The model was trained on PRs by people only.")
        if pr.get("patch_commits") is None:
            scope.append("The .patch file could not be read, so commit-level signals were skipped.")
        res.update(
            pr=f"{pr['repo']}#{pr['number']}", url=pr.get("url"), created_at=pr.get("created_at"), state=pr.get("state"),
            model_version=self.version, fetch_mode=pr.get("fetch_mode"),
            thresholds={"strong": round(self.thr["fpr_1"], 1), "weak": round(self.thr["fpr_5"], 1)},
            explicit_evidence=ev, scope_notes=scope, heldout_error_rates=self.heldout_summary(), note=NOTE)
        return res

    def heldout_summary(self):
        h = self.heldout
        if not h:
            return None
        return {k: h[k] for k in ("split", "tpr_strong", "fpr_strong", "tpr_weak", "fpr_weak", "auroc", "n_test_pos", "n_test_neg") if k in h}


def score_url(url, token=None, model="live"):
    from .github import Client, parse_pr_url
    o, r, n = parse_pr_url(url)
    c = Client(token=token)
    pr = c.fetch(o, r, n)
    out = Scorer(model).score_pr(pr)
    out["api_calls"] = c.calls
    out["rate_limit_remaining"] = c.remaining
    return out
