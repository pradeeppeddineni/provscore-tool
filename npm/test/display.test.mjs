// The plain-text values with units must be identical in the Python and Node.js packages.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as P from "../dist/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = (n) => JSON.parse(fs.readFileSync(path.join(here, "fixtures", n), "utf8"));

test("formatValue matches Python for every unit kind and edge values", () => {
  const cases = fx("display_cases.json");
  assert.ok(cases.length > 300);
  for (const [unit, value, want] of cases) assert.equal(P.formatValue(unit, value), want, `${unit} ${value}`);
});

test("description length and line count are shown back-converted from ln(1 + n)", () => {
  assert.equal(P.formatValue("chars_ln", Math.log1p(6003)), "6,003 characters");
  assert.equal(P.formatValue("chars_ln", Math.log1p(1)), "1 character");
  assert.equal(P.formatValue("lines_ln", Math.log1p(42)), "42 lines");
  assert.equal(P.formatValue("dur_s", 70172), "19.5 hours");
  assert.equal(P.formatValue("pct:of lines", 0.7142857), "71% of lines");
  assert.equal(P.formatValue("num:words", null), "not available");
});

test("rows carry group, unit and value_text; the model input value is unchanged", () => {
  const sc = new P.Scorer("live");
  const rows = Object.fromEntries(sc.scoreFeatures({ tx_len_chars: Math.log1p(6003), pt_body_lines: 22 }).signals.map((r) => [r.column, r]));
  assert.equal(rows.tx_len_chars.value_text, "6,003 characters");
  assert.equal(rows.tx_len_chars.value, Math.log1p(6003));
  assert.equal(rows.tx_len_chars.group, "Writing style");
  assert.equal(rows.pt_body_lines.group, "How the PR was made");
  assert.equal(rows.pt_body_lines.value_text, "22 lines per commit");
});

test("every live signal has a plain name, a unit and a group, with no GraphQL or patch tags", () => {
  const sc = new P.Scorer("live");
  for (const [sid, w] of Object.entries(sc.W.signals)) {
    const m = sc.names[sid];
    assert.equal(m.column, w.column);
    assert.ok(m.unit && sc.groups[m.view], sid);
    assert.ok(!/GraphQL|\(patch\)/.test(m.name), m.name);
  }
});

test("saved demo examples agree with the Node.js formatter and the live model version", () => {
  const d = JSON.parse(fs.readFileSync(path.join(here, "..", "..", "demo", "examples.json"), "utf8"));
  const sc = new P.Scorer("live");
  assert.equal(d.model_version, sc.version);
  assert.equal(Object.keys(d.results).length, 3);
  for (const r of Object.values(d.results)) {
    assert.equal(r.signals.length, 80);
    for (const s of r.signals) assert.equal(P.formatValue(s.unit, s.value), s.value_text, s.name);
  }
});

test("explicit-evidence and points notes are the same as in the Python package", () => {
  assert.equal(P.EVIDENCE_NOTE, "The score does not look for these, so a PR with a tool trace can still score low.");
  assert.equal(P.POINTS_NOTE, "Points are raw log-odds before calibration: +20 raw points doubles the odds of AI help. " +
    "The 0 to 100 score comes from an isotonic calibration of the total, so the points do not add up to the score.");
});
