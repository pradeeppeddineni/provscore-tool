/** provscore command line (same output as the Python CLI).
 *   npx provscore <PR URL> [--json] [--model live] [--token-env NAME] [--no-token] [--top N]
 *   npx provscore info
 *   npx provscore aggregate scores.csv [--band strong|weak] [--model live]   (CSV columns: score,repo) */
import fs from "node:fs";
import { NOTE, Scorer, scoreUrl } from "./scorer.js";
import { correctedShare } from "./aggregate.js";
import { GitHubError } from "./github.js";
import { pyRound } from "./py.js";
import { VERSION } from "./index.js";

type J = any;
const fix = (x: number, d: number) => pyRound(x, d).toFixed(d);
const pyStr = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
function fmtG(x: number, p = 3): string {
  if (x === 0) return "0";
  const exp = Math.floor(Math.log10(Math.abs(Number(x.toPrecision(p)))));
  if (exp < -4 || exp >= p) {
    let [m, e] = x.toExponential(p - 1).split("e");
    if (m.includes(".")) m = m.replace(/0+$/, "").replace(/\.$/, "");
    const n = parseInt(e, 10);
    return `${m}e${n < 0 ? "-" : "+"}${String(Math.abs(n)).padStart(2, "0")}`;
  }
  let s = x.toFixed(Math.max(0, p - 1 - exp));
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s;
}
const bar = (points: number, width = 18) => (points > 0 ? "+" : "-").repeat(Math.min(width, Math.trunc(pyRound(Math.abs(points) / 3))));
const signed = (x: number, w: number, d: number) => {
  const s = (x >= 0 ? "+" : "") + fix(x, d);
  return s.padStart(w);
};

export function printReport(r: J, top = 10, w: (s: string) => void = (s) => process.stdout.write(s)) {
  w(`\n  ${r.pr}   (${r.state || ""}, opened ${String(r.created_at).slice(0, 10)})\n`);
  w(`  Score: ${fix(r.score, 1)} / 100   Band: ${r.band_label}  (strong >= ${pyStr(r.thresholds.strong)}, weak >= ${pyStr(r.thresholds.weak)})\n`);
  const h = r.heldout_error_rates;
  if (h) w(`  Held-out error rates of the strong band: finds ${fix(h.tpr_strong * 100, 0)}% of AI-assisted PRs, flags ${fix(h.fpr_strong * 100, 1)}% of human PRs.\n`);
  w(`\n  Top signals (points; +20 doubles the odds of AI help):\n`);
  for (const s of r.signals.filter((x: J) => x.available).slice(0, top)) {
    const val = s.value === null ? "missing" : fmtG(s.value);
    w(`   ${signed(s.points, 7, 1)}  ${bar(s.points).padEnd(18)} ${s.name}  [${val}]\n`);
  }
  if (r.n_unavailable) w(`\n  ${r.n_unavailable} of ${r.n_signals} signals could not be measured here and count as 0 points.\n`);
  const ev = r.explicit_evidence;
  const bits: string[] = [];
  if (ev.self_declared) bits.push(`author's own AI answer: ${ev.self_declared}`);
  if (ev.traces.length) bits.push("tool traces: " + ev.traces.join("; "));
  if (ev.agent_branch_prefix) bits.push(`agent branch prefix: ${ev.agent_branch_prefix}/`);
  if (bits.length) w("\n  Explicit evidence (not part of the score): " + bits.join(" | ") + "\n");
  for (const n of r.scope_notes || []) w(`  Note: ${n}\n`);
  w(`\n  ${NOTE}\n  model ${r.model_version}, fetched via ${r.fetch_mode}, ${r.api_calls} API call(s)\n\n`);
}

const HELP = `usage: provscore [score] <PR URL> [--json] [--model live] [--token-env NAME] [--no-token] [--top N]
       provscore info
       provscore aggregate <csv with columns score,repo> [--band strong|weak] [--model live]

Explainable AI-involvement score for GitHub pull requests (aggregate use only).
A GitHub token is optional (read from $GITHUB_TOKEN by default, never printed); without one, unauthenticated
requests are used (about 60 per hour per IP; one PR costs 4 to 5, plus the .patch file, which does not count).`;

function parseArgs(argv: string[]) {
  const pos: string[] = [];
  const o: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json" || a === "--no-token" || a === "-h" || a === "--help" || a === "--version") o[a.replace(/^-+/, "")] = true;
    else if (a.startsWith("--")) {
      const [k, v] = a.includes("=") ? [a.slice(2, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a.slice(2), argv[++i]];
      if (v === undefined) throw new Error(`missing value for --${k}`);
      o[k] = v;
    } else pos.push(a);
  }
  return { pos, o };
}

function readCsv(path: string): Record<string, string>[] {
  const lines = fs.readFileSync(path, "utf8").split(/\r?\n/).filter((l) => l.length);
  const hdr = lines[0].split(",").map((x) => x.trim());
  return lines.slice(1).map((l) => {
    const c = l.split(",");
    return Object.fromEntries(hdr.map((h, i) => [h, (c[i] ?? "").trim()]));
  });
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  let a;
  try { a = parseArgs(argv); } catch (e) { process.stderr.write(`provscore: ${(e as Error).message}\n`); return 2; }
  const { pos, o } = a;
  if (o.version) { process.stdout.write(`provscore ${VERSION}\n`); return 0; }
  if (o.h || o.help || pos.length === 0) { process.stdout.write(HELP + "\n"); return pos.length === 0 && !(o.h || o.help) ? 2 : 0; }
  const cmd = ["score", "info", "aggregate"].includes(pos[0]) ? pos.shift()! : "score";
  if (cmd === "info") {
    for (const m of ["live"]) {
      const s = new Scorer(m);
      const thr: Record<string, number> = {};
      for (const [k, v] of Object.entries(s.thr)) if (typeof v === "number" && !Number.isInteger(v)) thr[k] = pyRound(v, 2);
      process.stdout.write(JSON.stringify({ model: m, version: s.version, signals: Object.keys(s.W.signals).length, thresholds: thr, heldout: s.heldoutSummary() }, null, 1) + "\n");
    }
    return 0;
  }
  if (cmd === "aggregate") {
    if (!pos[0]) { process.stderr.write("provscore: aggregate needs a CSV path\n"); return 2; }
    const rows = readCsv(pos[0]);
    const res = correctedShare(rows.map((r) => parseFloat(r.score)), rows.map((r) => r.repo),
      { model: (o.model as string) || "live", band: ((o.band as string) || "strong") as "strong" | "weak" });
    process.stdout.write(JSON.stringify(res, null, 1) + "\n");
    return 0;
  }
  const url = pos[0];
  if (!url) { process.stderr.write("provscore: give a PR URL\n"); return 2; }
  const tokEnv = (o["token-env"] as string) || "GITHUB_TOKEN";
  const tok = o["no-token"] ? null : process.env[tokEnv] || null;
  let r;
  try {
    r = await scoreUrl(url, { token: tok, model: (o.model as string) || "live" });
  } catch (e) {
    if (e instanceof GitHubError || e instanceof Error) {
      process.stderr.write(`provscore: ${(e as Error).message}\n`);
      return 2;
    }
    throw e;
  }
  if (o.json) process.stdout.write(JSON.stringify(r, null, 1) + "\n");
  else printReport(r, o.top ? parseInt(o.top as string, 10) : 10);
  return 0;
}

main().then((c) => process.exit(c));
