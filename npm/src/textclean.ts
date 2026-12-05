/**
 * Text preparation, a line-by-line port of provscore/textclean.py:
 *  1. stripDecl removes AI-related template sections, checkbox lines and 'AI tool: ...' style fields
 *  2. cleanText removes tool traces, disclosure lines, tool names, trailers and appended bot summaries
 * declaration() and traces() are explicit evidence, shown separately and never scored.
 */
import { rules } from "./rules.js";
import { match, search, sub, split } from "./pyre.js";
import { splitlines, strip, lstrip, lower, len, head } from "./py.js";

const C = rules.clean;
const TRACE_ANY: string = C.trace_patterns.join("|") + "|" + C.footer;
const TOOLS: string = C.tools;
const DISC_YES: string = C.disc_yes;

export function stripComments(b: string | null | undefined): string {
  return sub(C.html_comment, "", b || "", "s");
}

export function stripDecl(body: string | null | undefined): string {
  const out: string[] = [];
  let skip = false;
  for (const line of splitlines(body || "")) {
    const s = strip(line);
    if (match("^(#{1,6})\\s", s) || match("^\\*\\*[^*]+\\*\\*\\s*$", s)) skip = !!match(C.aihead, s);
    if (skip) continue;
    if (match("^\\s*(?:[-*+]\\s*)?\\[[ xX]\\]", s)) continue;
    if (match(C.field, s)) continue;
    out.push(line);
  }
  return out.join("\n");
}

export function cleanText(title: string | null | undefined, body: string | null | undefined): [string, string] {
  let b = body || "";
  b = split(
    "(?im)^\\s*(?:#+\\s*)?(?:summary by coderabbit|<!-- this is an auto-generated comment|## summary by sourcery|" +
      "> \\[!important\\]\\s*\\n> looks good to me|<!-- ellipsis)",
    b,
  )[0];
  b = stripComments(b);
  b = search("original prompt|copilot", b, "i") ? sub("<details>.*?</details>", "", b, "si") : b;
  const keep: string[] = [];
  for (const line of splitlines(b)) {
    const s = strip(line);
    if (search(TRACE_ANY, s, "i") || search(DISC_YES, s, "i") || search(TOOLS, s, "i")) continue;
    if (match("^(co-authored-by|signed-off-by|assisted-by|generated-by):", s, "i")) continue;
    if (s.startsWith("\u{1F916}")) continue;
    keep.push(line);
  }
  const outBody = strip(sub("\\n{3,}", "\n\n", keep.join("\n")));
  let t = title || "";
  if (search(TOOLS, t, "i")) t = sub(TOOLS, "", t, "i");
  return [strip(t), outBody];
}

export function prepare(title: string | null | undefined, body: string | null | undefined): [string, string] {
  return cleanText(title, stripDecl(body));
}

// ---------- explicit evidence (shown separately, never scored) ----------
const D = rules.declaration;
const X = "^\\s*(?:[-*+]\\s*)?\\[[xX]\\]\\s*";
const SKIP_PREFIX = ["<!--", "[", "(", "e.g", "describe", "if ", "please", "list", "which", "yes/no", "none / ", "none/"];

export function declaration(body: string | null | undefined): "yes" | "no" | "conflict" | null {
  let yes = 0, no = 0;
  const ids: string[] = [];
  for (const line of splitlines(body || "")) {
    const s = strip(line);
    const m = match(X, s);
    if (m) {
      const t = lower(strip(sub("\\*\\*", "", s.slice(m.index + m[0].length))));
      for (const [k, p] of D.yes_box as [string, string][]) {
        if (search(p, t)) { yes++; ids.push(k); break; }
      }
      for (const [k, p] of D.no_box as [string, string][]) {
        if (search(p, t)) { no++; ids.push(k); break; }
      }
      continue;
    }
    const f = match(D.field, s, "i");
    if (f) {
      const v = lower(strip(sub("[*_`<>]", "", f[4] ?? "")));
      if (!v || SKIP_PREFIX.some((x) => v.startsWith(x)) || len(v) > 200) continue;
      if (match(D.noval, v)) { no++; ids.push("f_none"); }
      else if (search(D.tools, v)) { yes++; ids.push("f_tool"); }
    }
  }
  if (yes && !no) return "yes";
  if (no && !yes) {
    let rest = sub("<!--.*?-->", "", body || "", "s");
    rest = splitlines(rest).filter((x) => !match("\\s*([-*+]\\s*)?\\[[ xX]\\]", strip(x))).join("\n");
    if (search(D.use, rest)) return "conflict";
    if (ids.includes("n_descr")) return null;
    return "no";
  }
  if (yes && no) return "conflict";
  return null;
}

function unquote(b: string | null | undefined): string {
  const x = sub("(?s)<!--.*?-->", "", b || "");
  return splitlines(x).filter((l) => !lstrip(l).startsWith(">")).join("\n");
}

export function traces(body: string | null | undefined, commitMessages: (string | null)[] = []): string[] {
  const found: string[] = [];
  const m = search(rules.trace_body_regex, unquote(body));
  if (m) found.push(head(m[0], 60));
  for (const msg of commitMessages) {
    for (const p of C.trace_patterns as string[]) {
      const mm = search(p, msg || "", "im");
      if (mm) { found.push(head(mm[0], 60)); break; }
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of found) {
    const k = lower(x);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out.slice(0, 5);
}
