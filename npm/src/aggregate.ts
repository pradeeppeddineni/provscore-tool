/** Error-corrected share of AI-assisted PRs (port of provscore/aggregate.py).
 * The point estimate matches Python exactly; the bootstrap interval uses a different (seeded) random generator,
 * so its endpoints agree with Python only up to Monte-Carlo noise. */
import { Scorer } from "./scorer.js";
import { pyRound } from "./py.js";

export function roganGladen(q: number, t: number, f: number): number {
  const d = t - f;
  if (d <= 0) return NaN;
  return Math.min(1.0, Math.max(0.0, (q - f) / d));
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** numpy.percentile (linear interpolation) */
function percentile(xs: number[], p: number): number {
  const a = [...xs].sort((x, y) => x - y);
  const h = (a.length - 1) * (p / 100);
  const lo = Math.floor(h), hi = Math.ceil(h);
  return a[lo] + (a[hi] - a[lo]) * (h - lo);
}

export function correctedShare(scores: number[], clusters: string[], opts: { model?: string; band?: "strong" | "weak"; B?: number; seed?: number } = {}) {
  const band = opts.band ?? "strong", B = opts.B ?? 2000;
  const sc = new Scorer(opts.model ?? "live");
  const h = sc.heldout;
  if (!h) throw new Error("this model has no held-out error rates; cannot correct");
  const thr = band === "strong" ? sc.thr.fpr_1 : sc.thr.fpr_5;
  const flag = scores.map((s) => (s >= thr ? 1 : 0));
  const q = flag.reduce((a: number, x: number) => a + x, 0) / flag.length;
  const t: number = h[`tpr_${band}`], f: number = h[`fpr_${band}`];
  const point = roganGladen(q, t, f);
  const reps: [number, number][] = h.boot[band];
  const uniq = [...new Set(clusters)].sort();
  const sums = new Map<string, number>(), ns = new Map<string, number>();
  clusters.forEach((c, i) => { sums.set(c, (sums.get(c) ?? 0) + flag[i]); ns.set(c, (ns.get(c) ?? 0) + 1); });
  const rnd = mulberry32(opts.seed ?? 0);
  const est: number[] = [], estQ: number[] = [];
  for (let b = 0; b < B; b++) {
    let s = 0, n = 0;
    for (let k = 0; k < uniq.length; k++) {
      const c = uniq[Math.floor(rnd() * uniq.length)];
      s += sums.get(c)!; n += ns.get(c)!;
    }
    const qb = s / n;
    const [tb, fb] = reps[Math.floor(rnd() * reps.length)];
    const e = roganGladen(qb, tb, fb);
    if (!isNaN(e)) est.push(e);
    estQ.push(roganGladen(qb, t, f));
  }
  return {
    model_version: sc.version, band, threshold: pyRound(thr, 2), n_prs: scores.length, n_clusters: uniq.length,
    flagged_share: pyRound(q, 4), tpr: t, fpr: f, corrected_share: pyRound(point, 4),
    ci95: [pyRound(percentile(est, 2.5), 4), pyRound(percentile(est, 97.5), 4)],
    ci95_sampling_only: [pyRound(percentile(estQ, 2.5), 4), pyRound(percentile(estQ, 97.5), 4)],
    method: "Rogan-Gladen; cluster bootstrap over repositories x held-out bootstrap of (tpr, fpr)", B,
  };
}
