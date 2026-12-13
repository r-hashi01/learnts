// "No warning => the numbers are this accurate" for least squares and Ridge when the columns have a large offset (mean
// much larger than spread), and an honest error estimate in the "ill-conditioned" message.
// Fixture: reference/conditioning/offset.json (exact answers by Python fractions; reference/conditioning/generate_offset.py).
//
// - offset-exact (+ ridge): seven exactly representable points x = 2^k + a * step with y = 3 x1 - 2 x2 exactly, so the
//   exact coefficients are [3, -2] and the intercept 0. Centering with a single pass rounds each value by ~eps * 2^k,
//   which is large next to the spread; the coefficients came out as [2.967, -2.010] with no warning.
// - offset (+ ridge): random columns with |mean| / spread = 1e6 ... 1e12, independent or near-collinear, with an
//   intercept and noise.
//   For both: without "ill-conditioned" / "rank-deficient", every coefficient within coefRel of the exact solution
//   (|b_j - b*_j| <= coefRel * max(|b*_j|, coefFloorRel * max|b*|)) and the intercept within
//   interceptRel * (|ymean| + sum |xmean_j b*_j|); with such a warning, predictions within predRel * max|y|.
// - the relative error the "ill-conditioned" message states ("... relative error up to ~X") must not understate the
//   actual normwise relative error ||b - b*|| / ||b*|| by more than estimateSlack, on these families and on every
//   least-squares case of reference/conditioning/conditioning.json. The message must state the number.
// - band (+ ridge): zero-offset near-collinear inputs whose first-order sensitivity to relative rounding of the data
//   (computed from the exact solution, independently of the implementation) is 1.5e-6 ... 4e-6. The README documents
//   the warning as "a first-order bound on the coefficients' relative error exceeds 1e-7"; at 15x to 40x above that,
//   the fit must carry "ill-conditioned" (a threshold moved to 1e-5 would pass them silently).
// - logistic-offset: unpenalized binary LogisticRegression, columns with |mean| / spread = 1e6 ... 1e12. Without an
//   "ill-conditioned" / "rank-deficient" / "separation" / "convergence" warning every coefficient within logisticCoefRel
//   of the exact optimum (Decimal Newton; same floor) and the intercept within logisticCoefRel * (|b*| + sum_j max_i |x_ij| |w*_j|);
//   with one, finite probabilities that sum to 1.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LinearRegression, LogisticRegression, Ridge, type FitWarning, type Label } from "../../src/index.js";
import { REPO_ROOT } from "../conformance/_support/fixtures.js";

type Matrix = number[][];
interface LinearCase {
  id: string; family: string; model: "LinearRegression" | "Ridge"; params: { fitIntercept: boolean; alpha?: number };
  X: Matrix; y: number[]; exact: { coef: number[]; intercept: number; interceptScale: number };
  kappa: number; kappaEquilibrated: number; offsetRatio?: number; sensitivity?: number;
}
interface LogitCase { id: string; family: string; offsetRatio: number; X: Matrix; y: number[]; exact: { coef: number[]; intercept: number } }
interface Doc {
  criteria: { coefRel: number; coefFloorRel: number; interceptRel: number; predRel: number; estimateSlack: number; logisticCoefRel: number };
  band: { sensitivityRange: [number, number]; mustWarnAbove: number };
  linear: LinearCase[];
  logistic: LogitCase[];
}

const dir = `${REPO_ROOT}reference/conditioning/`;
const raw = readFileSync(`${dir}offset.json`, "utf8");
const manifest = JSON.parse(readFileSync(`${dir}offset.MANIFEST.json`, "utf8")) as Record<string, string>;
const doc = JSON.parse(raw) as Doc;
const C = doc.criteria;
const condRaw = readFileSync(`${dir}conditioning.json`, "utf8");
const condManifest = JSON.parse(readFileSync(`${dir}MANIFEST.json`, "utf8")) as Record<string, string>;
const cond = JSON.parse(condRaw) as { linear: LinearCase[] };

const hasCode = (w: readonly FitWarning[], ...codes: string[]) => w.some((x) => codes.includes(x.code));

it("fixtures match their MANIFESTs (sha256)", () => {
  expect(createHash("sha256").update(raw).digest("hex")).toBe(manifest["offset.json"]);
  expect(createHash("sha256").update(condRaw).digest("hex")).toBe(condManifest["conditioning.json"]);
  expect(doc.linear.length).toBe(226);
  expect(doc.logistic.length).toBe(24);
  expect(C.estimateSlack).toBe(2);
  expect(doc.band.mustWarnAbove).toBe(1e-6);
});

function fit(tc: LinearCase) {
  return tc.model === "LinearRegression" ? new LinearRegression(tc.params).fit(tc.X, tc.y) : new Ridge(tc.params).fit(tc.X, tc.y);
}

const tally: Record<string, Record<string, number>> = {};
function count(family: string, what: string): void {
  (tally[family] ??= {})[what] = (tally[family]![what] ?? 0) + 1;
}

/** The estimate stated by an "ill-conditioned" message must cover the actual normwise relative error (within estimateSlack). */
function estimateCheck(tc: LinearCase, coef: number[], warnings: readonly FitWarning[]): void {
  const ill = warnings.find((w) => w.code === "ill-conditioned");
  if (!ill || hasCode(warnings, "rank-deficient")) return; // rank-deficient: a different (minimum-norm) solution by design
  const m = /relative error[^0-9]*?([0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?)/i.exec(ill.message);
  if (!m) throw new Error(`${tc.id}: the "ill-conditioned" message does not state its relative-error estimate: ${ill.message}`);
  const stated = Number(m[1]);
  const ex = tc.exact.coef;
  const actual = Math.hypot(...coef.map((v, j) => v - ex[j]!)) / Math.hypot(...ex);
  if (!(actual <= C.estimateSlack * stated)) {
    throw new Error(`${tc.id}: the message states a relative error up to ~${stated}, but the actual relative error is ${actual.toExponential(2)}`);
  }
}

function linearCheck(tc: LinearCase): "defined" | "warned" {
  const m = fit(tc);
  const coef = Array.from(m.coef);
  const ex = tc.exact;
  coef.forEach((v, j) => { if (!Number.isFinite(v)) throw new Error(`${tc.id}: coef[${j}] = ${v}`); });
  if (!Number.isFinite(m.intercept)) throw new Error(`${tc.id}: intercept = ${m.intercept}`);
  const bmax = Math.max(...ex.coef.map(Math.abs));
  if (tc.sensitivity !== undefined && tc.sensitivity > doc.band.mustWarnAbove && !hasCode(m.warnings, "ill-conditioned", "rank-deficient")) {
    throw new Error(`${tc.id}: first-order sensitivity ${tc.sensitivity.toExponential(2)} (> ${doc.band.mustWarnAbove}, documented threshold 1e-7) but no "ill-conditioned" warning`);
  }
  if (hasCode(m.warnings, "ill-conditioned", "rank-deficient")) {
    estimateCheck(tc, coef, m.warnings);
    const ymax = Math.max(...tc.y.map(Math.abs));
    tc.X.forEach((r, i) => {
      const p = r.reduce((a, x, j) => a + x * coef[j]!, m.intercept);
      const q = r.reduce((a, x, j) => a + x * ex.coef[j]!, ex.intercept);
      if (!(Math.abs(p - q) <= C.predRel * ymax)) throw new Error(`${tc.id} (warned): prediction ${i} = ${p}, exact fit ${q}`);
    });
    const accurate = coef.every((v, j) => Math.abs(v - ex.coef[j]!) <= C.coefRel * Math.max(Math.abs(ex.coef[j]!), C.coefFloorRel * bmax));
    count(tc.family, accurate ? "warned-but-accurate" : "warned-and-inaccurate");
    return "warned";
  }
  coef.forEach((v, j) => {
    const t = ex.coef[j]!;
    const tol = C.coefRel * Math.max(Math.abs(t), C.coefFloorRel * bmax);
    if (!(Math.abs(v - t) <= tol)) {
      throw new Error(
        `${tc.id}: no "ill-conditioned" warning, but coef[${j}] = ${v} vs exact ${t} (relative error ${(Math.abs(v - t) / Math.abs(t)).toExponential(2)} > ${C.coefRel}; ` +
          `|mean| / spread ${tc.offsetRatio ?? "-"}, kappa ${tc.kappa.toExponential(1)}; warnings ${JSON.stringify(m.warnings.map((w) => w.code))})`,
      );
    }
  });
  if (tc.params.fitIntercept && !(Math.abs(m.intercept - ex.intercept) <= C.interceptRel * ex.interceptScale)) {
    throw new Error(`${tc.id}: no warning, but intercept = ${m.intercept} vs exact ${ex.intercept} (scale ${ex.interceptScale})`);
  }
  return "defined";
}

describe("least squares with large column offsets: no warning => accurate coefficients and intercept", () => {
  for (const fam of ["offset-exact", "offset-exact-ridge", "offset", "offset-ridge"]) {
    const cases = doc.linear.filter((c) => c.family === fam);
    it(`${fam} is present`, () => expect(cases.length).toBeGreaterThan(0));
    it.each(cases.map((c) => [c.id, c] as const))(`${fam}: %s`, (_id, tc) => {
      count(fam, linearCheck(tc));
    });
  }
});

describe("least squares: inputs just above the documented warning threshold must be flagged", () => {
  for (const fam of ["band", "band-ridge"]) {
    const cases = doc.linear.filter((c) => c.family === fam);
    it(`${fam} is present`, () => expect(cases.length).toBe(12));
    it.each(cases.map((c) => [c.id, c] as const))(`${fam}: %s`, (_id, tc) => {
      const v = linearCheck(tc);
      count(fam, v);
      expect(v).toBe("warned");
    });
  }
});

describe("unpenalized LogisticRegression with large column offsets: no warning => accurate coefficients and intercept", () => {
  it.each(doc.logistic.map((c) => [c.id, c] as const))("%s", (_id, tc) => {
    const m = new LogisticRegression({ penalty: "none" }).fit(tc.X, tc.y as Label[]);
    const w = Array.from(m.coef[0]!);
    const b = m.intercept[0]!;
    const ex = tc.exact;
    if (hasCode(m.warnings, "ill-conditioned", "rank-deficient", "separation", "convergence")) {
      m.predictProba(tc.X).forEach((r, i) => {
        if (!(r.every(Number.isFinite) && Math.abs(r[0]! + r[1]! - 1) <= 1e-12)) throw new Error(`${tc.id} (warned): proba row ${i} = ${r}`);
      });
      count("logistic-offset", "warned");
      return;
    }
    const bmax = Math.max(...ex.coef.map(Math.abs));
    w.forEach((v, j) => {
      const t = ex.coef[j]!;
      if (!(Math.abs(v - t) <= C.logisticCoefRel * Math.max(Math.abs(t), C.coefFloorRel * bmax))) {
        throw new Error(`${tc.id}: no warning, but coef[${j}] = ${v} vs exact optimum ${t} (relative ${(Math.abs(v - t) / Math.abs(t)).toExponential(2)} > ${C.logisticCoefRel})`);
      }
    });
    const scale = Math.abs(ex.intercept) + tc.X[0]!.reduce((a, _x, j) => a + Math.max(...tc.X.map((r) => Math.abs(r[j]!))) * Math.abs(ex.coef[j]!), 0);
    if (!(Math.abs(b - ex.intercept) <= C.logisticCoefRel * scale)) throw new Error(`${tc.id}: no warning, but intercept ${b} vs exact ${ex.intercept} (scale ${scale})`);
    count("logistic-offset", "defined");
  });
});

describe("least squares: the ill-conditioned message does not understate the error (conditioning.json)", () => {
  it.each(cond.linear.map((c) => [c.id, c] as const))("%s", (_id, tc) => {
    const m = fit(tc);
    estimateCheck(tc, Array.from(m.coef), m.warnings);
  });
  it("summary", () => {
    console.info(`[offset] ${JSON.stringify(tally)}`);
  });
});
