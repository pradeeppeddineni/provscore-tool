/** Small Python-semantics helpers (str methods, len on code points, round, statistics, numpy bits). */
const WS = "\t\n\u000b\u000c\r\u001c\u001d\u001e\u001f \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000";
const isWs = (c: string) => WS.includes(c);

export const strip = (s: string) => rstrip(lstrip(s));
export function lstrip(s: string): string {
  let i = 0;
  while (i < s.length && isWs(s[i])) i++;
  return s.slice(i);
}
export function rstrip(s: string): string {
  let j = s.length;
  while (j > 0 && isWs(s[j - 1])) j--;
  return s.slice(0, j);
}
/** str.split() with no argument */
export function splitWs(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (const c of s) {
    if (isWs(c)) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}
const LB = new Set(["\n", "\r", "\u000b", "\u000c", "\u001c", "\u001d", "\u001e", "\u0085", "\u2028", "\u2029"]);
/** str.splitlines() */
export function splitlines(s: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (LB.has(c)) {
      out.push(cur);
      cur = "";
      if (c === "\r" && s[i + 1] === "\n") i++;
    } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}
/** len() on code points */
export const len = (s: string) => {
  let n = 0;
  for (const _ of s) n++;
  return n;
};
/** s[:n] on code points */
export const head = (s: string, n: number) => Array.from(s).slice(0, n).join("");
export const countSub = (s: string, sub: string) => (sub ? s.split(sub).length - 1 : 0);
/** str.lower(): matches JS toLowerCase except for a few special cases that do not occur in these patterns */
export const lower = (s: string) => s.toLowerCase();

/** Python round(x, nd): round-half-even on the exact binary value, like CPython's correctly-rounded repr-based round */
export function pyRound(x: number, nd = 0): number {
  if (!isFinite(x)) return x;
  // Use the decimal expansion of x to decide exact ties (CPython rounds the exact binary value).
  const exact = exactDecimal(x);
  const r = roundDecimalString(exact, nd);
  const v = Number(r);
  return v;
}
function exactDecimal(x: number): string {
  // exact decimal expansion of a double
  if (x === 0) return "0";
  const neg = x < 0;
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, Math.abs(x));
  const hi = buf.getUint32(0), lo = buf.getUint32(4);
  const e = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let exp: number;
  if (e === 0) exp = -1074;
  else { mant |= 1n << 52n; exp = e - 1075; }
  let s: string;
  if (exp >= 0) s = (mant << BigInt(exp)).toString();
  else {
    const scaled = mant * 5n ** BigInt(-exp); // value = scaled / 10^(-exp)
    let digits = scaled.toString();
    const k = -exp;
    if (digits.length <= k) digits = "0".repeat(k - digits.length + 1) + digits;
    s = digits.slice(0, digits.length - k) + "." + digits.slice(digits.length - k);
  }
  return (neg ? "-" : "") + s;
}
function roundDecimalString(s: string, nd: number): string {
  const neg = s.startsWith("-");
  if (neg) s = s.slice(1);
  let [ip, fp = ""] = s.split(".");
  fp = fp.padEnd(nd + 1, "0");
  const keep = ip + fp.slice(0, nd);
  const rest = fp.slice(nd);
  let n = BigInt(keep);
  const first = rest[0];
  const tail = rest.slice(1).replace(/0+$/, "");
  if (first > "5" || (first === "5" && (tail.length > 0 || n % 2n === 1n))) n += 1n;
  let d = n.toString().padStart(nd + 1, "0");
  const out = nd > 0 ? d.slice(0, d.length - nd) + "." + d.slice(d.length - nd) : d;
  return (neg ? "-" : "") + out;
}

/** statistics.mean for ints (exact), float result */
export function mean(xs: number[]): number {
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}
/** statistics.pstdev for integer data: correctly rounded sqrt of the exact variance (as CPython 3.12+ does) */
export function pstdevInt(xs: number[]): number {
  const n = BigInt(xs.length);
  let S = 0n, Q = 0n;
  for (const x of xs) { const b = BigInt(x); S += b; Q += b * b; }
  const num = n * Q - S * S; // variance = num / n^2
  const den = n * n;
  return sqrtFrac(num, den);
}
/** correctly rounded sqrt(num/den) for non-negative BigInt num, positive den */
export function sqrtFrac(num: bigint, den: bigint): number {
  if (num === 0n) return 0;
  const y = Math.sqrt(Number(num) / Number(den));
  const ok = (c: number) =>
    cmpSq(midFrac(prevFloat(c), c), num, den) <= 0 && cmpSq(midFrac(c, nextFloat(c)), num, den) >= 0;
  for (const c of [y, prevFloat(y), nextFloat(y)]) if (ok(c)) return c;
  return y;
}
type Frac = [bigint, number]; // m * 2^e
function toFrac(x: number): Frac {
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, x);
  const hi = buf.getUint32(0), lo = buf.getUint32(4);
  const e = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  if (e === 0) return [mant, -1074];
  mant |= 1n << 52n;
  return [mant, e - 1075];
}
function midFrac(a: number, b: number): Frac {
  const [am, ae] = toFrac(a), [bm, be] = toFrac(b);
  const e = Math.min(ae, be);
  const s = (am << BigInt(ae - e)) + (bm << BigInt(be - e));
  return [s, e - 1];
}
/** compare (m*2^e)^2 with num/den */
function cmpSq([m, e]: Frac, num: bigint, den: bigint): number {
  // m^2 * 2^(2e) * den  vs  num
  let L = m * m * den, R = num;
  const e2 = 2 * e;
  if (e2 >= 0) L = L << BigInt(e2);
  else R = R << BigInt(-e2);
  return L < R ? -1 : L > R ? 1 : 0;
}
export function nextFloat(x: number): number {
  const b = new DataView(new ArrayBuffer(8));
  b.setFloat64(0, x);
  b.setBigUint64(0, b.getBigUint64(0) + 1n);
  return b.getFloat64(0);
}
export function prevFloat(x: number): number {
  const b = new DataView(new ArrayBuffer(8));
  b.setFloat64(0, x);
  b.setBigUint64(0, b.getBigUint64(0) - 1n);
  return b.getFloat64(0);
}

/** numpy.median */
export function median(xs: number[]): number {
  const a = [...xs].sort((p, q) => p - q);
  const n = a.length;
  if (n % 2) return a[(n - 1) / 2];
  return (a[n / 2 - 1] + a[n / 2]) / 2;
}
/** numpy.mean of booleans / small ints (exact sums) */
export function npMean(xs: number[]): number {
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}
/** Python float % (result has the sign of the divisor) */
export function pyMod(a: number, b: number): number {
  const r = a % b;
  return r !== 0 && (r < 0) !== (b < 0) ? r + b : r;
}
/** numpy.searchsorted(edges, x, side='right') */
export function searchRight(edges: number[], x: number): number {
  let lo = 0, hi = edges.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (edges[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
/** numpy.interp (same arithmetic as numpy's C implementation) */
export function interp(x: number, xp: number[], fp: number[]): number {
  const n = xp.length;
  if (x > xp[n - 1]) return fp[n - 1];
  if (x < xp[0]) return fp[0];
  if (n === 1) return fp[0];
  const j = searchRight(xp, x) - 1;
  if (j >= n - 1) return fp[n - 1];
  if (xp[j] === x) return fp[j];
  const slope = (fp[j + 1] - fp[j]) / (xp[j + 1] - xp[j]);
  let r = slope * (x - xp[j]) + fp[j];
  if (isNaN(r)) {
    r = slope * (x - xp[j + 1]) + fp[j + 1];
    if (isNaN(r) && fp[j] === fp[j + 1]) r = fp[j];
  }
  return r;
}
// math.log1p as computed by CPython on Linux (glibc). V8's fdlibm log1p differs by 1 ulp for these integers
// (checked for every integer 0..300000; GitHub bodies are capped at 65536 characters).
const LOG1P_FIX: Record<number, number> = {
  175: 5.170483995038151, 184: 5.220355825078325, 22550: 10.02353468984558, 47751: 10.773776229848487,
  171637: 12.053142886742071, 179801: 12.099611524428315, 183127: 12.11794064087184, 185788: 12.132366900164717,
  186926: 12.138473445289279, 188868: 12.148808932028764, 190687: 12.158393863546705, 191358: 12.16190652397824,
  194962: 12.180565075952549,
};
export function log1pInt(n: number): number {
  return LOG1P_FIX[n] ?? Math.log1p(n);
}
