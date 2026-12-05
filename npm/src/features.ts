/** Signal computation for one PR: a line-by-line port of provscore/features.py. */
import { fp, rules } from "./rules.js";
import { count, escape, match, search, split, sub } from "./pyre.js";
import {
  countSub, len, log1pInt, mean, median, npMean, pstdevInt, pyMod, rstrip, splitWs, splitlines, strip,
} from "./py.js";
import { parseEmailDate, ts } from "./dates.js";

const T = fp("text"), P = fp("patch"), G = fp("gql"), BR = fp("branch"), RV = fp("review");
const AIWORDS = (T.ai_words as string[]).map(escape).join("|");
const EMOJI = "[\u{1F300}-\u{1FAFF}\u2600-\u27BF\u2B50\u2705\u274C]";
const AGENT = "^(" + (BR.agent_prefixes as string[]).map(escape).join("|") + ")[-/_]";
export const ASSOC = ["FIRST_TIME_CONTRIBUTOR", "FIRST_TIMER", "CONTRIBUTOR", "MEMBER", "OWNER", "COLLABORATOR", "NONE"];

export type Features = Record<string, number>;
export interface PatchCommit { date: number | null; tz: number | null; subj_len: number; body_lines: number; files: number; add: number; dele: number }
/** [type, when, by_author (1/0/-1), by_bot (1/0)] */
export type Event = [string, string | null | undefined, number, number];
export interface PRRecord {
  title?: string | null; body?: string | null; created_at: string; assoc?: string | null; author_type?: string | null;
  author_id?: number | null; account_created?: string | null; head_ref?: string | null; cross?: boolean;
  head_repo_created?: string | null; n_body_edits?: number | null; n_commits?: number | null;
  commit_dates?: [string | null | undefined, string | null | undefined][]; commit_messages?: string[]; events?: Event[];
  state?: string | null; url?: string | null; patch_commits?: PatchCommit[] | null; repo?: string; number?: number;
  fetch_mode?: string; [k: string]: unknown;
}

const sents = (t: string) => split("(?<=[.!?])\\s+|\\n+", t).filter((x) => splitWs(x).length >= 3);

export function textFeatures(title: string | null | undefined, body: string | null | undefined): Features {
  const ti = title || "";
  const t = ti + "\n" + (body || "");
  const b = body || "";
  const L = Math.max(len(t), 1);
  const W = Math.max(count("[A-Za-z']+", t), 1);
  const lines = splitlines(b).filter((x) => strip(x));
  const NL = Math.max(lines.length, 1);
  let prose = sub("```.*?```", "", b, "s");
  prose = sub("`[^`]*`", "", prose);
  const ps = sents(prose);
  const sl = ps.map((s) => splitWs(s).length);
  const sm = sl.length ? mean(sl) : 0;
  const sd = sl.length > 1 ? pstdevInt(sl) : 0;
  let nonascii = 0;
  for (const c of t) if (c.codePointAt(0)! > 127) nonascii++;
  const sum = (xs: boolean[]) => xs.reduce((a, x) => a + (x ? 1 : 0), 0);
  return {
    len_chars: log1pInt(len(b)), n_lines: log1pInt(lines.length), empty_body: strip(b).length === 0 ? 1 : 0,
    title_len: splitWs(ti).length, title_conv: match("^\\w+(\\([^)]*\\))?!?:", ti) ? 1 : 0,
    title_cap: match("^[A-Z]", ti) ? 1 : 0, title_period: rstrip(ti).endsWith(".") ? 1 : 0,
    aiword_rate: (1000 * count("\\b(?:" + AIWORDS + ")\\b", t, "i")) / W,
    emdash_rate: (1000 * countSub(t, "\u2014")) / W, endash_rate: (1000 * countSub(t, "\u2013")) / W,
    arrow_rate: (1000 * countSub(t, "\u2192")) / W,
    curly_quote: (1000 * count("[\u201c\u201d\u2018\u2019]", t)) / W,
    emoji_rate: (1000 * count(EMOJI, t)) / W, emoji_heading: search("(?m)^#+\\s*" + EMOJI, b) ? 1 : 0,
    h2_summary: search("(?im)^#+\\s*summary\\s*$", b) ? 1 : 0,
    h2_testplan: search("(?im)^#+\\s*(test plan|testing|test)\\s*$", b) ? 1 : 0,
    h_rootcause: search("(?im)^#+\\s*(root cause|problem|changes?|why|what|motivation|context)\\s*$", b) ? 1 : 0,
    n_headings: count("(?m)^#{1,6}\\s", b),
    bullet_frac: sum(lines.map((x) => !!match("\\s*([-*+]|\\d+\\.)\\s", x))) / NL,
    bold_lead: sum(lines.map((x) => !!match("\\s*([-*+]\\s*)?\\*\\*[^*]+\\*\\*\\s*[:\u2014-]", x))) / NL,
    bold_rate: (1000 * count("\\*\\*[^*]+\\*\\*", b)) / W, code_inline: (1000 * count("`[^`\\n]+`", b)) / W,
    code_blocks: count("```", b) / 2, checkbox: count("\\[[ xX]\\]", b), links: count("https?://", b),
    issue_refs: count("#\\d+", b),
    file_paths: count("`?[\\w./-]+\\.(py|ts|tsx|js|go|rs|java|php|cpp|c|h|md|json|yml|yaml)`?", b),
    sent_mean: sm, sent_sd: sd,
    burst: sl.length > 1 && sm > 0 ? sd / sm : 0,
    first_person: (1000 * count("\\b(I|I'm|I've|my|me)\\b", t)) / W,
    we_rate: (1000 * count("\\b(we|our|us)\\b", t, "i")) / W,
    lowercase_start: sum(ps.map((s) => !!match("[a-z]", s))) / Math.max(ps.length, 1),
    typo_proxy: (1000 * count("\\b(i|dont|doesnt|cant|wont|isnt|thx|pls|plz)\\b", t)) / W,
    colon_lines: sum(lines.map((x) => rstrip(x).endsWith(":"))) / NL,
    not_x_but_y: count("\\b(not|isn't|doesn't)\\b[^.]{0,40}\\bbut\\b", t, "i"),
    exclaim: (countSub(t, "!") / W) * 1000, question: (countSub(t, "?") / W) * 1000, nonascii: (nonascii / L) * 1000,
  };
}

/** Content-free per-commit stats from a PR .patch file (no names or e-mails are kept). */
export function parsePatch(txt: string): PatchCommit[] {
  const commits: (PatchCommit & { subj: string; inbody: boolean })[] = [];
  let cur: (PatchCommit & { subj: string; inbody: boolean }) | null = null;
  for (const line of txt.split("\n")) {
    if (line.startsWith("From ") && match("From [0-9a-f]{40} ", line)) {
      cur = { date: null, tz: null, subj_len: 0, subj: "", body_lines: 0, files: 0, add: 0, dele: 0, inbody: false };
      commits.push(cur);
      continue;
    }
    if (cur === null) continue;
    if (line.startsWith("Date: ") && cur.date === null) {
      const d = parseEmailDate(strip(line.slice(6)));
      if (d) { cur.date = d.ts; cur.tz = d.tzHours; }
      continue;
    }
    if (line.startsWith("Subject: ") && !cur.subj) {
      const s = sub("^\\[PATCH[^\\]]*\\]\\s*", "", line.slice(9));
      cur.subj = Array.from(s).slice(0, 120).join("");
      cur.subj_len = len(s);
      cur.inbody = true;
      continue;
    }
    if (cur.inbody) {
      if (line.startsWith("---") && !line.startsWith("--- a/")) { cur.inbody = false; continue; }
      if (strip(line) && !line.startsWith(" ")) cur.body_lines += 1;
      continue;
    }
    if (line.startsWith("diff --git")) { cur.files += 1; continue; }
    if (line.startsWith("+") && !line.startsWith("+++")) cur.add += 1;
    else if (line.startsWith("-") && !line.startsWith("---")) cur.dele += 1;
  }
  return commits.map(({ subj: _s, inbody: _i, ...c }) => c);
}

export function patchFeatures(commits: PatchCommit[] | null | undefined, created: number | null): Features {
  const f: Features = {};
  if (commits == null) return f;
  const cs = commits.filter((c) => c.date);
  f.pt_n = commits.length;
  f.pt_add = commits.reduce((a, c) => a + c.add, 0);
  f.pt_files = commits.reduce((a, c) => a + c.files, 0);
  if (!cs.length) return f;
  const d = cs.map((c) => c.date as number).sort((a, b) => a - b);
  const g: number[] = [];
  for (let i = 1; i < d.length; i++) g.push(d[i] - d[i - 1]);
  f.pt_tz0 = npMean(cs.map((c) => (c.tz === 0 ? 1 : 0)));
  f.pt_tz = median(cs.map((c) => c.tz as number));
  const loc = cs.map((c) => pyMod((c.date as number) / 3600 + (c.tz as number), 24));
  f.pt_local_hour = median(loc);
  f.pt_night = npMean(loc.map((h) => (h < P.night_local_hour_lt ? 1 : 0)));
  f.pt_span_min = (d[d.length - 1] - d[0]) / 60;
  if (g.length) {
    f.pt_gap_med_s = median(g);
    f.pt_gap_min_s = Math.min(...g);
    f.pt_gap_lt60 = npMean(g.map((x) => (x < P.gap_fast_s ? 1 : 0)));
    f.pt_gap_lt300 = npMean(g.map((x) => (x < P.gap_medium_s ? 1 : 0)));
  }
  f.pt_hour_spread = new Set(loc.map((h) => Math.trunc(h))).size;
  if (created) {
    f.pt_first_to_open_min = (created - d[0]) / 60;
    f.pt_last_to_open_min = (created - d[d.length - 1]) / 60;
    f.pt_after_open = npMean(d.map((x) => (x > created + P.after_open_grace_s ? 1 : 0)));
  }
  f.pt_lines_per_min = f.pt_add / Math.max(1.0, f.pt_span_min + 1);
  f.pt_files_per_commit = f.pt_files / Math.max(1, f.pt_n);
  f.pt_add_per_commit = f.pt_add / Math.max(1, f.pt_n);
  f.pt_subj_len = npMean(commits.map((c) => c.subj_len));
  f.pt_body_lines = npMean(commits.map((c) => c.body_lines));
  return f;
}

const MSG_TYPES = ["IssueComment", "PullRequestReview", "RC"];

export function activityFeatures(pr: PRRecord): Record<string, number | null | undefined> {
  const f: Record<string, number | null | undefined> = {};
  const cr = ts(pr.created_at) as number;
  if (pr.account_created) f.gq_account_age_days = (cr - (ts(pr.account_created) as number)) / 86400;
  const cm = (pr.commit_dates || []).filter(([a, b]) => a && b).map(([a, b]) => [ts(a) as number, ts(b) as number]);
  if (cm.length) {
    const gap = cm.map(([a, b]) => b - a);
    f.gq_auth_commit_gap_med_s = median(gap);
    f.gq_frac_rewritten = npMean(gap.map((x) => (x > G.rewritten_gap_s ? 1 : 0)));
    const au = cm.map(([a]) => a).sort((x, y) => x - y);
    f.gq_first_commit_to_open_min = (cr - au[0]) / 60;
    f.gq_commit_span_min = (au[au.length - 1] - au[0]) / 60;
    f.gq_commits_after_open = au.filter((a) => a > cr + G.after_open_grace_s).length;
    f.gq_n_commits = pr.n_commits;
  }
  const ev = (pr.events || []).filter((e) => e[1]).slice()
    .sort((x, y) => ((x[1] as string) < (y[1] as string) ? -1 : (x[1] as string) > (y[1] as string) ? 1 : 0));
  f.gq_force_push = ev.filter((e) => e[0] === "HeadRefForcePushedEvent").length;
  f.gq_ready_for_review = ev.some((e) => e[0] === "ReadyForReviewEvent") ? 1 : 0;
  f.gq_draft_flips = ev.filter((e) => e[0] === "ReadyForReviewEvent" || e[0] === "ConvertToDraftEvent").length;
  f.gq_bot_reviewed = ev.some((e) => e[3] === 1 && e[2] === 0) ? 1 : 0;
  f.gq_n_author_msgs = ev.filter((e) => e[2] === 1).length;
  f.gq_n_other_msgs = ev.filter((e) => e[2] === 0 && e[3] === 0 && MSG_TYPES.includes(e[0])).length;
  const lat: number[] = [];
  ev.forEach((e, i) => {
    if (e[2] === 0 && e[3] === 0 && MSG_TYPES.includes(e[0])) {
      const nx = ev.slice(i + 1).filter((x) => x[2] === 1).map((x) => ts(x[1]) as number);
      if (nx.length) lat.push(nx[0] - (ts(e[1]) as number));
    }
  });
  if (lat.length) {
    f.gq_reply_med_s = median(lat);
    f.gq_reply_lt120 = npMean(lat.map((x) => (x < RV.fast_reply_s ? 1 : 0)));
  }
  return f;
}

export interface BranchShape { br_agent: string | null; br_slash: number; br_len: number; br_digits: number; br_default: number; br_hexy: number }
export function branchShape(b: string | null | undefined): BranchShape | Record<string, never> {
  if (!b) return {};
  const m = match(AGENT, b, "i");
  return {
    br_agent: m ? m[1].toLowerCase() : null, br_slash: b.includes("/") ? 1 : 0, br_len: len(b),
    br_digits: search("\\d{3,}", b) ? 1 : 0,
    br_default: ["main", "master", "patch-1", "patch-2", "develop"].includes(b) ? 1 : 0,
    br_hexy: search("[0-9a-f]{6,}$", b) ? 1 : 0,
  };
}

export function branchFeatures(pr: PRRecord): [Record<string, number | null | undefined>, string | null] {
  const r = branchShape(pr.head_ref) as Partial<BranchShape>;
  const f: Record<string, number | null | undefined> = {
    gr_body_edits: pr.n_body_edits, gr_cross: pr.cross ? 1 : 0, gr_br_slash: r.br_slash, gr_br_len: r.br_len,
    gr_br_digits: r.br_digits, gr_br_default: r.br_default, gr_br_hexy: r.br_hexy,
  };
  const c = pr.created_at, h = pr.head_repo_created;
  f.gr_fresh_fork = pr.cross && h && c ? (((ts(c) as number) - (ts(h) as number)) / 86400 < BR.fresh_fork_days ? 1 : 0) : null;
  return [f, r.br_agent ?? null];
}

/** Returns [features keyed by model column name, agent branch prefix or null]. */
export function allFeatures(pr: PRRecord, titleClean: string, bodyClean: string): [Features, string | null] {
  const f: Record<string, number | null | undefined> = {};
  for (const [k, v] of Object.entries(textFeatures(titleClean, bodyClean))) f["tx_" + k] = v;
  for (const a of ASSOC) f["as_" + a] = (pr.assoc || "") === a ? 1 : 0;
  Object.assign(f, patchFeatures(pr.patch_commits, ts(pr.created_at)));
  Object.assign(f, activityFeatures(pr));
  const [g, agent] = branchFeatures(pr);
  Object.assign(f, g);
  if (pr.author_id != null) f.ap_actor_id = pr.author_id;
  const out: Features = {};
  for (const [k, v] of Object.entries(f)) if (v !== null && v !== undefined) out[k] = v;
  return [out, agent];
}

/** Columns the model knows but this fetch could not measure (scored as 0 points, and listed). */
export function unavailableColumns(pr: PRRecord): Set<string> {
  const out = new Set<string>(rules.live_unavailable as string[]);
  if (pr.n_body_edits == null) out.add("gr_body_edits");
  if (pr.patch_commits == null) for (const c of rules.patch_columns as string[]) out.add(c);
  return out;
}
