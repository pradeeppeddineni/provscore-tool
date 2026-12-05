"""Error-corrected share of AI-assisted PRs in a set of scored PRs.

If a fraction q of PRs is flagged and the flag has true-positive rate t and false-positive rate f, the corrected share is
(q - f) / (t - f), clipped to [0, 1] (Rogan and Gladen, 1978). The interval combines (1) a cluster bootstrap of q over
repositories and (2) the uncertainty in t and f, taken from bootstrap replicates of the held-out (leave-one-organization-out)
evaluation that ship with the model."""
import numpy as np

from .scorer import Scorer


def rogan_gladen(q, t, f):
    d = t - f
    if d <= 0:
        return float("nan")
    return float(min(1.0, max(0.0, (q - f) / d)))


def corrected_share(scores, clusters, model="live", band="strong", B=2000, seed=0):
    """scores: list of 0-100 scores; clusters: list of repo names (same length). Returns a dict."""
    sc = Scorer(model)
    h = sc.heldout
    if not h:
        raise RuntimeError("this model has no held-out error rates; cannot correct")
    thr = sc.thr["fpr_1"] if band == "strong" else sc.thr["fpr_5"]
    s = np.asarray(scores, float)
    flag = s >= thr
    cl = np.asarray(clusters)
    q = float(flag.mean())
    t, f = h[f"tpr_{band}"], h[f"fpr_{band}"]
    point = rogan_gladen(q, t, f)
    reps = np.asarray(h["boot"][band])   # pairs (t*, f*)
    rng = np.random.default_rng(seed)
    uniq = np.unique(cl)
    idx = {c: np.where(cl == c)[0] for c in uniq}
    sums = np.array([flag[idx[c]].sum() for c in uniq])
    ns = np.array([len(idx[c]) for c in uniq])
    est, est_q_only = [], []
    for _ in range(B):
        pick = rng.integers(0, len(uniq), len(uniq))
        qb = sums[pick].sum() / ns[pick].sum()
        tb, fb = reps[rng.integers(0, len(reps))]
        est.append(rogan_gladen(qb, tb, fb))
        est_q_only.append(rogan_gladen(qb, t, f))
    est = np.array([e for e in est if not np.isnan(e)])
    lo, hi = np.percentile(est, [2.5, 97.5])
    lo_q, hi_q = np.percentile(est_q_only, [2.5, 97.5])
    return dict(model_version=sc.version, band=band, threshold=round(thr, 2), n_prs=int(len(s)), n_clusters=int(len(uniq)),
                flagged_share=round(q, 4), tpr=t, fpr=f, corrected_share=round(point, 4),
                ci95=[round(float(lo), 4), round(float(hi), 4)],
                ci95_sampling_only=[round(float(lo_q), 4), round(float(hi_q), 4)],
                method="Rogan-Gladen; cluster bootstrap over repositories x held-out bootstrap of (tpr, fpr)", B=B)
