/**
 * Python `re` -> JavaScript RegExp translation, so the shared YAML rules behave identically in Node.
 * Handles the semantic gaps that matter for this engine:
 *  - leading inline flags like (?i) / (?im) / (?s)
 *  - Unicode-aware \w \d \b \s (Python str patterns are Unicode by default; JS needs explicit classes)
 *  - Python '.' never matches only '\n' (JS '.' also refuses \r, \u2028, \u2029)
 *  - Python '^'/'$' in MULTILINE break only at '\n' (JS also at \r, \u2028, \u2029); without MULTILINE
 *    Python '$' also matches before a final '\n'
 *  - identity escapes that are legal in Python but illegal in JS 'u' mode (for example '\ ' and '\-' outside a class)
 *  - '{,n}' quantifiers and literal braces
 */
const W = "\\p{L}\\p{N}_";
const D = "\\p{Nd}";
// Python str.isspace() code points (what \s matches for str patterns).
const S = "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const B = `(?:(?<=[${W}])(?![${W}])|(?<![${W}])(?=[${W}]))`;
const NB = `(?:(?<=[${W}])(?=[${W}])|(?<![${W}])(?![${W}]))`;
const SYNTAX = new Set("^$\\.*+?()[]{}|/".split(""));

export interface PyFlags { i?: boolean; m?: boolean; s?: boolean }

export function translate(src: string, flags: string = ""): { source: string; flags: string } {
  let f = flags;
  const lead = /^\(\?([aiLmsux]+)\)/.exec(src);
  if (lead) {
    f += lead[1];
    src = src.slice(lead[0].length);
  }
  if (/[xLa]/.test(f)) throw new Error("unsupported Python regex flag in: " + src);
  const I = f.includes("i"), M = f.includes("m"), Sf = f.includes("s");
  let out = "";
  let inClass = false;
  let classStart = -1;
  const cps = Array.from(src);
  for (let i = 0; i < cps.length; i++) {
    const c = cps[i];
    if (c === "\\") {
      const n = cps[++i];
      if (n === undefined) throw new Error("trailing backslash in pattern");
      if (inClass) {
        if (n === "w") out += W;
        else if (n === "d") out += D;
        else if (n === "s") out += S;
        else if (n === "W" || n === "D" || n === "S") throw new Error("negated class escape inside [] not supported: " + src);
        else if (/[A-Za-z0-9]/.test(n)) out += "\\" + n; // \n \t \x.. \u.... etc.
        else if (SYNTAX.has(n) || n === "-") out += "\\" + n;
        else out += n;
      } else {
        if (n === "w") out += `[${W}]`;
        else if (n === "W") out += `[^${W}]`;
        else if (n === "d") out += `[${D}]`;
        else if (n === "D") out += `[^${D}]`;
        else if (n === "s") out += `[${S}]`;
        else if (n === "S") out += `[^${S}]`;
        else if (n === "b") out += B;
        else if (n === "B") out += NB;
        else if (n === "A") out += "(?<![\\s\\S])";
        else if (n === "Z") out += "(?![\\s\\S])";
        else if (/[A-Za-z0-9]/.test(n)) out += "\\" + n;
        else if (SYNTAX.has(n)) out += "\\" + n;
        else out += n;
      }
      continue;
    }
    if (inClass) {
      if (c === "]" && i !== classStart) { inClass = false; out += c; continue; }
      if (c === "]") { out += "\\]"; continue; }
      if (c === "[") { out += "\\["; continue; }
      out += c;
      continue;
    }
    if (c === "[") {
      inClass = true;
      out += c;
      if (cps[i + 1] === "^") { out += "^"; i++; }
      classStart = i + 1;
      continue;
    }
    if (c === ".") { out += Sf ? "[\\s\\S]" : "[^\\n]"; continue; }
    if (c === "^") { out += M ? "(?:(?<![\\s\\S])|(?<=\\n))" : "(?<![\\s\\S])"; continue; }
    if (c === "$") { out += M ? "(?=\\n|(?![\\s\\S]))" : "(?=\\n?(?![\\s\\S]))"; continue; }
    if (c === "{") {
      const rest = cps.slice(i).join("");
      const q = /^\{(\d*)(,?)(\d*)\}/.exec(rest);
      if (q && (q[1] !== "" || (q[2] === "," && q[3] !== ""))) {
        out += "{" + (q[1] === "" ? "0" : q[1]) + q[2] + q[3] + "}";
        i += Array.from(q[0]).length - 1;
      } else out += "\\{";
      continue;
    }
    if (c === "}") { out += "\\}"; continue; }
    if (c === "(" && cps[i + 1] === "?" && cps[i + 2] === "P") throw new Error("named groups not supported: " + src);
    out += c;
  }
  return { source: out, flags: "u" + (I ? "i" : "") };
}

const cache = new Map<string, RegExp>();
/** Compile a Python pattern. `extra` adds JS-only flags ('g' or 'y'). */
export function pyre(src: string, flags: string = "", extra: string = ""): RegExp {
  const key = src + "\u0000" + flags + "\u0000" + extra;
  let r = cache.get(key);
  if (!r) {
    const t = translate(src, flags);
    r = new RegExp(t.source, t.flags + extra);
    cache.set(key, r);
  }
  r.lastIndex = 0;
  return r;
}

/** re.search */
export function search(p: string, s: string, flags = ""): RegExpExecArray | null {
  return pyre(p, flags).exec(s);
}
/** re.match (anchored at position 0) */
export function match(p: string, s: string, flags = ""): RegExpExecArray | null {
  const r = pyre(p, flags, "y");
  r.lastIndex = 0;
  return r.exec(s);
}
/** len(re.findall(...)) */
export function count(p: string, s: string, flags = ""): number {
  let n = 0;
  for (const _ of s.matchAll(pyre(p, flags, "g"))) n++;
  return n;
}
/** re.sub(p, repl, s) with a literal replacement */
export function sub(p: string, repl: string, s: string, flags = ""): string {
  return s.replace(pyre(p, flags, "g"), () => repl);
}
/** re.split(p, s)[0]-style split (patterns used here have no capturing groups that matter) */
export function split(p: string, s: string, flags = ""): string[] {
  const r = pyre(p, flags, "g");
  const out: string[] = [];
  let last = 0;
  for (const m of s.matchAll(r)) {
    out.push(s.slice(last, m.index));
    for (let g = 1; g < m.length; g++) out.push(m[g] as string);
    last = m.index! + m[0].length;
  }
  out.push(s.slice(last));
  return out;
}
/** re.escape */
export function escape(s: string): string {
  return Array.from(s).map((c) => (/[A-Za-z0-9_]/.test(c) || c.codePointAt(0)! > 127 ? c : "\\" + c)).join("");
}
