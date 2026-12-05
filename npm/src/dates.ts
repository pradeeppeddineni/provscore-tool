/** Ports of the two date parsers the Python engine uses: datetime.fromisoformat (GitHub timestamps) and
 * email.utils.parsedate_to_datetime (the 'Date:' header of a .patch file). Both return POSIX seconds. */

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2})(?::(\d{2})(?::(\d{2})(?:[.,](\d{1,6})\d*)?)?)?)?(Z|[+-]\d{2}(?::?\d{2}(?::?\d{2})?)?)?$/;

/** ts(): datetime.fromisoformat(s.replace('Z', '+00:00')).timestamp(), or null */
export function ts(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = ISO.exec(s);
  if (!m) {
    const v = Date.parse(s);
    return isNaN(v) ? null : v / 1000;
  }
  const [, Y, Mo, Dd, h = "0", mi = "0", se = "0", frac = "", tz] = m;
  const base = Date.UTC(+Y, +Mo - 1, +Dd, +h, +mi, +se);
  const chk = new Date(base);
  if (chk.getUTCMonth() !== +Mo - 1 || chk.getUTCDate() !== +Dd || +h > 23 || +mi > 59 || +se > 59) return null;
  let secs = Math.floor(base / 1000);
  let off = 0;
  if (tz && tz !== "Z") {
    const sign = tz[0] === "-" ? -1 : 1;
    const d = tz.slice(1).replace(/:/g, "");
    off = sign * (+d.slice(0, 2) * 3600 + +(d.slice(2, 4) || 0) * 60 + +(d.slice(4, 6) || 0));
  } else if (!tz) {
    // naive timestamps are local time in Python; GitHub always sends 'Z', so this path is only a fallback
    off = -new Date(base).getTimezoneOffset() * 60;
  }
  const us = frac ? +frac.padEnd(6, "0") : 0;
  // datetime.timestamp() for aware datetimes = (dt - epoch) / timedelta(seconds=1)
  return ((secs - off) * 1e6 + us) / 1e6;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const ZONES: Record<string, number> = { UT: 0, UTC: 0, GMT: 0, Z: 0, AST: -400, ADT: -300, EST: -500, EDT: -400,
  CST: -600, CDT: -500, MST: -700, MDT: -600, PST: -800, PDT: -700 };
const pyInt = (s: string) => {
  const t = s.trim().replace(/_/g, "");
  if (!/^[+-]?\d+$/.test(t)) throw new Error("ValueError");
  return parseInt(t, 10);
};

/** email.utils.parsedate_to_datetime: returns {ts, tzHours} or null when Python would raise or give a naive datetime */
export function parseEmailDate(data: string): { ts: number; tzHours: number } | null {
  let d = data.split(/[ \t\n\r\x0b\x0c\x1c-\x1f\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/).filter(Boolean);
  if (!d.length) return null;
  if (d[0].endsWith(",") || DAYS.includes(d[0].toLowerCase())) d.shift();
  else {
    const i = d[0].lastIndexOf(",");
    if (i >= 0) d[0] = d[0].slice(i + 1);
  }
  if (d.length === 3) {
    const stuff = d[0].split("-");
    if (stuff.length === 3) d = [...stuff, ...d.slice(1)];
  }
  if (d.length === 4) {
    const s = d[3];
    let i = s.indexOf("+");
    if (i === -1) i = s.indexOf("-");
    if (i > 0) d = [...d.slice(0, 3), s.slice(0, i), s.slice(i)];
    else d.push("");
  }
  if (d.length < 5) return null;
  let [dd, mm, yy, tm, tz] = d.slice(0, 5);
  if (!(dd && mm && yy)) return null;
  mm = mm.toLowerCase();
  if (!MONTHS.includes(mm)) {
    [dd, mm] = [mm, dd.toLowerCase()];
    if (!MONTHS.includes(mm)) return null;
  }
  let mon = MONTHS.indexOf(mm) + 1;
  if (mon > 12) mon -= 12;
  if (dd.endsWith(",")) dd = dd.slice(0, -1);
  if (yy.indexOf(":") > 0) [yy, tm] = [tm, yy];
  if (yy.endsWith(",")) {
    yy = yy.slice(0, -1);
    if (!yy) return null;
  }
  if (!/^\d/.test(yy)) [yy, tz] = [tz, yy];
  if (tm.endsWith(",")) tm = tm.slice(0, -1);
  let parts = tm.split(":");
  let thh: string, tmm: string, tss: string;
  if (parts.length === 2) [thh, tmm, tss] = [parts[0], parts[1], "0"];
  else if (parts.length === 3) [thh, tmm, tss] = parts as [string, string, string];
  else if (parts.length === 1 && parts[0].includes(".")) {
    parts = parts[0].split(".");
    if (parts.length === 2) [thh, tmm, tss] = [parts[0], parts[1], "0"];
    else if (parts.length === 3) [thh, tmm, tss] = parts as [string, string, string];
    else return null;
  } else return null;
  let Y: number, D: number, H: number, Mi: number, S: number;
  try {
    Y = pyInt(yy); D = pyInt(dd); H = pyInt(thh); Mi = pyInt(tmm); S = pyInt(tss);
  } catch {
    return null;
  }
  if (Y < 100) Y += Y > 68 ? 1900 : 2000;
  let off: number | null = null;
  const TZ = (tz || "").toUpperCase();
  if (TZ in ZONES) off = ZONES[TZ];
  else {
    try { off = pyInt(TZ); } catch { off = null; }
    if (off === 0 && TZ.startsWith("-")) off = null;
  }
  if (off) {
    const sign = off < 0 ? -1 : 1;
    const a = Math.abs(off);
    off = sign * (Math.floor(a / 100) * 3600 + (a % 100) * 60);
  }
  if (off === null) return null; // Python returns a naive datetime here; utcoffset() then fails
  if (Math.abs(off) >= 86400) return null; // datetime.timezone rejects offsets of a day or more
  if (Y < 1 || Y > 9999 || mon < 1 || mon > 12 || H > 23 || Mi > 59 || S > 59 || H < 0 || Mi < 0 || S < 0 || D < 1) return null;
  const base = Date.UTC(Y, mon - 1, D, H, Mi, S);
  const chk = new Date(base);
  if (chk.getUTCDate() !== D) return null;
  return { ts: base / 1000 - off, tzHours: off / 3600 };
}
