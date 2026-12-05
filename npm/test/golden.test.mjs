// Cross-language golden tests: every expected value below was produced by the Python package (the reference)
// with npm/scripts/make_fixtures.py. Numbers must match exactly (same IEEE-754 double), strings byte for byte.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as P from "../dist/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (n) => JSON.parse(fs.readFileSync(path.join(here, "fixtures", n), "utf8"));
const { pyre, py, dates } = P._internal;

// exact deep equality, treating Python None and JS null/undefined alike, and NaN (null in JSON) as null
function same(a, b, where = "") {
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  if (typeof a === "number" && Number.isNaN(a)) a = null;
  if (a === null || b === null) return assert.equal(a, b, where);
  if (typeof b === "boolean" && typeof a === "number") return assert.equal(a, b ? 1 : 0, where);
  if (typeof a === "boolean" && typeof b === "number") return assert.equal(a ? 1 : 0, b, where);
  if (Array.isArray(b)) {
    assert.ok(Array.isArray(a), where + " not array");
    assert.equal(a.length, b.length, where + " length");
    b.forEach((x, i) => same(a[i], x, `${where}[${i}]`));
    return;
  }
  if (typeof b === "object") {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined && a[k] !== null).sort();
    const kb = Object.keys(b).filter((k) => b[k] !== null).sort();
    assert.deepEqual(ka, kb, where + " keys");
    for (const k of kb) same(a[k], b[k], `${where}.${k}`);
    return;
  }
  assert.equal(a, b, where);
}

test("YAML -> JSON data identical to what Python loads", async () => {
  const want = fx("data_python.json");
  for (const n of ["rules", "live", "heldout_eval"]) {
    const got = JSON.parse(fs.readFileSync(path.join(here, "..", "src", "data", n + ".json"), "utf8"));
    same(got, want[n], n);
  }
});

test("numeric helpers match Python (round, pstdev, log1p, interp, Rogan-Gladen)", () => {
  const n = fx("numbers.json");
  for (const [x, d, r] of n.round) assert.equal(py.pyRound(x, d), r, `round(${x}, ${d})`);
  for (const [xs, r] of n.pstdev) assert.equal(py.pstdevInt(xs), r, `pstdev(${xs})`);
  for (const [k, r] of n.log1p) assert.equal(py.log1pInt(k), r, `log1p(${k})`);
  for (const [x, r] of n.interp) assert.equal(py.interp(x, [0, 1, 1, 2], [0.0, 0.3, 0.5, 0.9]), r, `interp(${x})`);
  for (const [q, t, f, r] of n.rogan) same(P.roganGladen(q, t, f), r, `rg(${q})`);
});

test("every rule regex finds the same match span as Python's re", () => {
  const { strings, cases } = fx("regex_cases.json");
  let checked = 0;
  for (const c of cases) {
    const re = pyre.pyre(c.pattern, c.flags);
    c.hits.forEach((want, i) => {
      re.lastIndex = 0;
      const m = re.exec(strings[i]);
      const got = m ? [m.index, m.index + m[0].length] : null;
      assert.deepEqual(got, want, `${c.name} /${c.flags}/ on string ${i}: ${JSON.stringify(strings[i]).slice(0, 80)}`);
      checked++;
    });
  }
  assert.ok(checked > 10000);
});

test("text cleaning, text features, declaration and traces match Python on 200 synthetic texts", () => {
  for (const [i, c] of fx("text_cases.json").entries()) {
    const w = `case ${i} (${JSON.stringify(c.title).slice(0, 30)})`;
    assert.equal(P.stripDecl(c.body), c.strip_decl, w + " strip_decl");
    same(P.cleanText(c.title, c.strip_decl), c.clean, w + " clean_text");
    same(P.textFeatures(c.clean[0], c.clean[1]), c.features, w + " features");
    same(P.textFeatures(c.title, c.body), c.raw_features, w + " raw features");
    same(P.declaration(c.body), c.declaration, w + " declaration");
    same(P.traces(c.body, c.commits), c.traces, w + " traces");
  }
});

test("date parsing matches email.utils / datetime.fromisoformat", () => {
  const d = fx("dates.json");
  for (const c of d.email) {
    const got = dates.parseEmailDate(c.s);
    same(got ? [got.ts, got.tzHours] : null, c.out, c.s);
  }
  for (const c of d.iso) same(dates.ts(c.s), c.out, String(c.s));
});

test(".patch parsing and commit-level signals match Python", () => {
  for (const [i, c] of fx("patch_cases.json").entries()) {
    const pc = P.parsePatch(c.text);
    same(pc, c.commits, `patch ${i} commits`);
    same(P.patchFeatures(i === 40 ? null : pc, c.created), c.features, `patch ${i} features`);
  }
});

test("REST normalisation matches Python", () => {
  for (const [i, c] of fx("rest_cases.json").entries()) same(P.normalizeRest(c.p, c.commits, c.tl, c.comments, c.acc), c.out, `rest ${i}`);
});

test("full scoring of 40 synthetic PRs matches Python (features, score, band, every signal's points, evidence)", () => {
  const live = new P.Scorer("live");
  for (const [i, c] of fx("pr_cases.json").entries()) {
    const [t, b] = P.prepare(c.pr.title, c.pr.body);
    const [f, agent] = P.allFeatures(c.pr, t, b);
    same(f, c.features, `pr ${i} features`);
    same(agent, c.agent, `pr ${i} agent`);
    same(live.scorePr(c.pr), c.result.live, `pr ${i} live`);
  }
});

test("60 fixed feature rows: same score as the reference scoring code", () => {
  for (const m of ["live"]) {
    const sc = new P.Scorer(m);
    for (const [i, r] of fx("golden_rows.json").entries()) {
      const got = sc.scoreFeatures(r.features).raw_score;
      assert.ok(Math.abs(got - r[m]) < 1e-9, `${m} row ${i}: ${got} vs ${r[m]}`);
    }
  }
});

test("URL parsing", () => {
  same(P.parsePrUrl("https://github.com/astral-sh/uv/pull/1234/files"), ["astral-sh", "uv", 1234]);
  same(P.parsePrUrl("owner/re.po#7"), ["owner", "re.po", 7]);
  assert.throws(() => P.parsePrUrl("https://gitlab.com/a/b/-/merge_requests/1"));
});

test("the result never contains a login, and provscore's own comment is ignored", () => {
  const c = fx("rest_cases.json")[0];
  const tl = [...c.tl, { event: "commented", user: { login: "zed", type: "User" }, created_at: c.p.created_at, body: P.OWN_MARKER + " hi" }];
  const a = P.normalizeRest(c.p, c.commits, tl, c.comments, c.acc);
  const b = P.normalizeRest(c.p, c.commits, c.tl, c.comments, c.acc);
  same(a.events, b.events);
  const pr = { ...b, repo: "o/r", number: 1, fetch_mode: "rest", patch_commits: null };
  const s = JSON.stringify(new P.Scorer("live").scorePr(pr));
  for (const u of ["Alice", "alice", "bob", "carol", "zed"]) assert.ok(!s.includes(`"${u}"`));
});
