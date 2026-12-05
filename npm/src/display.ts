/** Plain-text values with units for the signal list (port of provscore/display.py; same output for every input).
 *  A unit is a kind, optionally followed by ':' and a noun: num, num2, yesno, pct, dur_s, dur_min, age_days, hour,
 *  utc_offset, chars_ln, lines_ln. Rounding is half-up and done with integers, so both packages print the same text. */
export const NOT_AVAILABLE = "not available";

function group(n: number): string {
  let s = String(Math.trunc(n));
  const out: string[] = [];
  while (s.length > 3) {
    out.unshift(s.slice(-3));
    s = s.slice(0, -3);
  }
  out.unshift(s);
  return out.join(",");
}

function num(x: number, dec: number): string {
  const k = 10 ** dec;
  const n = Math.floor(Math.abs(x) * k + 0.5);
  const ip = Math.floor(n / k);
  const fp = n % k;
  let s = group(ip);
  if (dec && fp) s += "." + String(fp).padStart(dec, "0").replace(/0+$/, "");
  return (x < 0 && n ? "-" : "") + s;
}

const withNoun = (text: string, noun: string) => (noun ? `${text} ${noun}` : text);

function duration(sec: number): string {
  const a = Math.abs(sec);
  const sign = sec < 0 ? "-" : "";
  if (a < 90) {
    const s = num(a, 0);
    return `${sign}${s} second${s === "1" ? "" : "s"}`;
  }
  if (a < 5400) {
    const s = num(a / 60, 0);
    return `${sign}${s} minute${s === "1" ? "" : "s"}`;
  }
  if (a < 172800) return `${sign}${num(a / 3600, 1)} hours`;
  return `${sign}${num(a / 86400, 1)} days`;
}

function age(days: number): string {
  if (days < 60) {
    const s = num(days, 0);
    return `${s} day${s === "1" ? "" : "s"}`;
  }
  if (days < 730) return `${num(days / 30.4375, 0)} months`;
  return `${num(days / 365.25, 1)} years`;
}

function clock(minutesTotal: number): string {
  const m = ((Math.floor(minutesTotal + 0.5) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function formatValue(unit: string | null | undefined, value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return NOT_AVAILABLE;
  const u = unit || "num";
  const i = u.indexOf(":");
  const kind = i < 0 ? u : u.slice(0, i);
  const noun = i < 0 ? "" : u.slice(i + 1);
  const x = Number(value);
  if (kind === "yesno") return x >= 0.5 ? "yes" : "no";
  if (kind === "pct") return withNoun(num(x * 100, 0) + "%", noun);
  if (kind === "num2") return withNoun(num(x, 2), noun);
  if (kind === "dur_s") return duration(x);
  if (kind === "dur_min") return duration(x * 60);
  if (kind === "age_days") return age(x);
  if (kind === "hour") return clock(x * 60);
  if (kind === "utc_offset") {
    const m = Math.floor(Math.abs(x) * 60 + 0.5);
    const sign = x < 0 && m ? "-" : "+";
    return `UTC${sign}${Math.floor(m / 60)}` + (m % 60 ? `:${String(m % 60).padStart(2, "0")}` : "");
  }
  if (kind === "chars_ln" || kind === "lines_ln") {
    const n = Math.max(0, Math.floor(Math.expm1(Math.min(x, 30)) + 0.5)); // lengths and line counts are never negative or huge
    const word = kind === "chars_ln" ? "character" : "line";
    return `${group(n)} ${word}${n === 1 ? "" : "s"}`;
  }
  return withNoun(num(x, 1), noun);
}
