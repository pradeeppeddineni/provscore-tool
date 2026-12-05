/** Applies a scorecard (port of provscore/scorer.py): signal value -> bin -> raw points (20 raw points = odds x2, before calibration),
 * total -> isotonic calibration -> 0-100 score -> band. */
import LIVE from "./data/live.json" with { type: "json" };
import HELDOUT from "./data/heldout_eval.json" with { type: "json" };
import { rules } from "./rules.js";
import * as textclean from "./textclean.js";
import { Features, PRRecord, allFeatures, unavailableColumns } from "./features.js";
import { interp, pyRound, searchRight } from "./py.js";
import { Client, parsePrUrl } from "./github.js";
import { formatValue } from "./display.js";

type J = any;
export const BAND_TEXT: Record<string, string> = { strong: "Strong signal", weak: "Weak signal", none: "No clear signal" };
export const POINTS_NOTE = "Points are raw log-odds before calibration: +20 raw points doubles the odds of AI help. " +
  "The 0 to 100 score comes from an isotonic calibration of the total, so the points do not add up to the score.";
export const EVIDENCE_NOTE = "The score does not look for these, so a PR with a tool trace can still score low.";
export const NOTE = "This score estimates AI involvement for counting across many PRs. It is often wrong for a single PR " +
  "and must not be used to judge, reject, or sanction anyone.";
const MODELS: Record<string, J> = { live: LIVE };

export interface SignalRow { id: string; name: string; view: string | null; group: string | null; unit: string | null; column: string; value: number | null;
  value_text: string; points: number; available: boolean }

export class Scorer {
  W: J; version: string; thr: Record<string, number>; k: number; names: J; groups: Record<string, string>; heldout: J;
  constructor(model: string | J = "live") {
    this.W = typeof model === "string" ? MODELS[model] : model;
    if (!this.W) throw new Error(`unknown model '${model}' (use live, or pass a model object)`);
    this.version = this.W.model_version;
    this.thr = this.W.thresholds;
    this.k = this.W.pdo / Math.log(2);
    this.names = rules.signal_names;
    this.groups = rules.signal_groups;
    this.heldout = ((HELDOUT as J) || {})[this.version] ?? null;
  }
  band(s: number): "strong" | "weak" | "none" {
    return s >= this.thr.fpr_1 ? "strong" : s >= this.thr.fpr_5 ? "weak" : "none";
  }
  scoreFeatures(f: Features, unavailable: Set<string> = new Set()) {
    const rows: SignalRow[] = [];
    let tot = 0.0;
    for (const [sid, w] of Object.entries(this.W.signals as Record<string, J>)) {
      const col: string = w.column;
      const meta = this.names[sid] || {};
      if (unavailable.has(col)) {
        rows.push({ id: sid, name: meta.name ?? col, view: meta.view ?? null, group: this.groups[meta.view] ?? null, unit: meta.unit ?? null,
          column: col, value: null, value_text: formatValue(meta.unit, null), points: 0.0, available: false });
        continue;
      }
      const raw = f[col];
      const x = raw === undefined || raw === null ? NaN : Number(raw);
      const b = isNaN(x) ? -1 : searchRight(w.edges, x);
      let pts = 0.0;
      for (const d of w.bins) if (d.bin === b) pts = d.points;
      tot += pts;
      const v = isNaN(x) ? null : x;
      rows.push({ id: sid, name: meta.name ?? col, view: meta.view ?? null, group: this.groups[meta.view] ?? null, unit: meta.unit ?? null,
        column: col, value: v, value_text: formatValue(meta.unit, v), points: pyRound(pts, 2), available: true });
    }
    const logit = this.W.intercept + tot / this.k;
    const s = 100 * interp(logit, this.W.calibration.x, this.W.calibration.y);
    // Python's list.sort is stable, so is Array.prototype.sort
    rows.sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
    const band = this.band(s);
    return { score: pyRound(s, 1), band, band_label: BAND_TEXT[band], total_points: pyRound(tot, 1), signals: rows,
      n_signals: rows.length, n_unavailable: rows.filter((r) => !r.available).length, raw_score: s };
  }
  scorePr(pr: PRRecord) {
    const [title, body] = textclean.prepare(pr.title, pr.body);
    const [f, agent] = allFeatures(pr, title, body);
    const res: J = this.scoreFeatures(f, unavailableColumns(pr));
    delete res.raw_score;
    const ev = { self_declared: textclean.declaration(pr.body), traces: textclean.traces(pr.body, pr.commit_messages || []),
      agent_branch_prefix: agent };
    const scope: string[] = [];
    if (pr.author_type === "Bot") scope.push("The author is a bot account. The model was trained on PRs by people only.");
    if (pr.patch_commits == null) scope.push("The .patch file could not be read, so commit-level signals were skipped.");
    Object.assign(res, {
      pr: `${pr.repo}#${pr.number}`, url: pr.url ?? null, created_at: pr.created_at ?? null, state: pr.state ?? null,
      model_version: this.version, fetch_mode: pr.fetch_mode ?? null,
      thresholds: { strong: pyRound(this.thr.fpr_1, 1), weak: pyRound(this.thr.fpr_5, 1) },
      explicit_evidence: ev, scope_notes: scope, heldout_error_rates: this.heldoutSummary(), note: NOTE,
    });
    return res;
  }
  heldoutSummary() {
    const h = this.heldout;
    if (!h) return null;
    const out: Record<string, unknown> = {};
    for (const k of ["split", "tpr_strong", "fpr_strong", "tpr_weak", "fpr_weak", "auroc", "n_test_pos", "n_test_neg"]) if (k in h) out[k] = h[k];
    return out;
  }
}

export async function scoreUrl(url: string, opts: { token?: string | null; model?: string } = {}) {
  const [o, r, n] = parsePrUrl(url);
  const c = new Client(opts.token);
  const pr = await c.fetch(o, r, n);
  const out = new Scorer(opts.model ?? "live").scorePr(pr);
  out.api_calls = c.calls;
  out.rate_limit_remaining = c.remaining;
  return out;
}
