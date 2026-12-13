// Added in 0.2.0: "no warning => the numbers are this accurate" on ill-conditioned inputs.
// Fixture: reference/conditioning/conditioning.json (exact answers by Python fractions; reference/conditioning/generate.py).
//
// - LinearRegression / Ridge (12 near-collinear points whose columns are 1e6 apart in scale, the same points with Ridge,
//   and a family of column-scale ratios x near-collinearity x noise): when neither
//   "ill-conditioned" nor "rank-deficient" is returned, every coefficient must be within coefRel of the exact solution
//   (componentwise: |b_j - b*_j| <= coefRel * max(|b*_j|, coefFloorRel * max|b*|)) and the intercept within
//   interceptRel * (|ymean| + sum |xmean_j b*_j|). With such a warning, predictions must still be accurate (predRel).
//   The benign family (different units, not collinear) must not warn at all.
// - rank equals sklearn's rank_ where a singular value lies between min(n,p)*eps*s0 and max(n,p)*eps*s0 (a cutoff of min(n,p)*eps*s0 must fail it).
// - LogisticRegression (honest convergence report): converged=true without a "convergence" warning must be
//   true: max |gradient of sklearn's objective| <= tol, and a fit stopped by the iteration limit (the same fit with
//   maxIter + 1 runs further) must not claim convergence. Stopping exactly at maxIter because the criterion was met is fine.
// - unpenalized LogisticRegression on near-collinear designs, default options (an ill-conditioning threshold of 1e12 must fail it): without an
//   "ill-conditioned" / "rank-deficient" / "separation" / "convergence" warning every coefficient must be within
//   logisticCoefRel of the exact optimum (Decimal Newton); with one, valid probabilities (the NLL gap is only reported).
// - r2Score and .score() at extreme magnitudes (values scaled by 1e-300 ... 1e300): the exact value (r2Abs / scoreAbs) or NumericalError.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  LinearRegression, LogisticRegression, NumericalError, Ridge, r2Score,
  type FitWarning, type Label,
} from "../../src/index.js";
import { REPO_ROOT } from "../conformance/_support/fixtures.js";
import { classIndex, logisticObjective } from "../conformance/_support/logistic-objective.js";

type Matrix = number[][];
interface LinearCase {
  id: string; family: string; model: "LinearRegression" | "Ridge"; params: { fitIntercept: boolean; alpha?: number };
  X: Matrix; y: number[]; exact: { coef: number[]; intercept: number; interceptScale: number };
  kappa: number; kappaEquilibrated: number;
}
interface RankCase { id: string; X: Matrix; y: number[]; sklearnRank: number }
interface R2Case { id: string; yTrue: number[]; yPred: number[]; sampleWeight?: number[]; exact: number }
interface ScoreCase { id: string; X: Matrix; y: number[]; exact: number }
interface LogitCase { id: string; delta: number; X: Matrix; y: number[]; exact: { coef: number[]; intercept: number }; kappaStandardized: number }
interface Doc {
  criteria: {
    coefRel: number; coefFloorRel: number; interceptRel: number; predRel: number; r2Abs: number; scoreAbs: number;
    logisticCoefRel: number; nllRel: number;
  };
  linear: LinearCase[]; rank: RankCase[]; r2: R2Case[]; score: ScoreCase[]; logistic: LogitCase[];
}

const dir = `${REPO_ROOT}reference/conditioning/`;
const raw = readFileSync(`${dir}conditioning.json`, "utf8");
const manifest = JSON.parse(readFileSync(`${dir}MANIFEST.json`, "utf8")) as Record<string, string>;
const doc = JSON.parse(raw) as Doc;
const C = doc.criteria;

const hasCode = (w: readonly FitWarning[], ...codes: string[]) => w.some((x) => codes.includes(x.code));

it("fixture matches its MANIFEST (sha256)", () => {
  expect(createHash("sha256").update(raw).digest("hex")).toBe(manifest["conditioning.json"]);
  expect(doc.linear.length).toBeGreaterThanOrEqual(280);
});

type Verdict = "defined" | "warned";
const tally: Record<string, Record<string, number>> = {};
function count(family: string, what: string): void {
  (tally[family] ??= {})[what] = (tally[family]![what] ?? 0) + 1;
}

function linearCheck(tc: LinearCase): Verdict {
  const m = tc.model === "LinearRegression" ? new LinearRegression(tc.params).fit(tc.X, tc.y) : new Ridge(tc.params).fit(tc.X, tc.y);
  const coef = Array.from(m.coef);
  const ex = tc.exact;
  coef.forEach((v, j) => { if (!Number.isFinite(v)) throw new Error(`${tc.id}: coef[${j}] = ${v}`); });
  if (!Number.isFinite(m.intercept)) throw new Error(`${tc.id}: intercept = ${m.intercept}`);
  if (hasCode(m.warnings, "ill-conditioned", "rank-deficient")) {
    // warned: predictions (well determined even when coefficients are not) must still match the exact fit
    const ymax = Math.max(...tc.y.map(Math.abs));
    tc.X.forEach((r, i) => {
      const p = r.reduce((a, x, j) => a + x * coef[j]!, m.intercept);
      const q = r.reduce((a, x, j) => a + x * ex.coef[j]!, ex.intercept);
      if (!(Math.abs(p - q) <= C.predRel * ymax)) throw new Error(`${tc.id} (warned): prediction ${i} = ${p}, exact fit ${q}`);
    });
    // informational: a warning on a fit that is in fact accurate (over-warning) is counted, not failed
    const bm = Math.max(...ex.coef.map(Math.abs));
    const accurate = coef.every((v, j) => Math.abs(v - ex.coef[j]!) <= C.coefRel * Math.max(Math.abs(ex.coef[j]!), C.coefFloorRel * bm));
    count(tc.family, accurate ? "warned-but-accurate" : "warned-and-inaccurate");
    return "warned";
  }
  const bmax = Math.max(...ex.coef.map(Math.abs));
  coef.forEach((v, j) => {
    const t = ex.coef[j]!;
    const tol = C.coefRel * Math.max(Math.abs(t), C.coefFloorRel * bmax);
    if (!(Math.abs(v - t) <= tol)) {
      throw new Error(
        `${tc.id}: no "ill-conditioned" warning, but coef[${j}] = ${v} vs exact ${t} (relative error ${(Math.abs(v - t) / Math.abs(t)).toExponential(2)} > ${C.coefRel}; ` +
          `kappa ${tc.kappa.toExponential(1)}, equilibrated ${tc.kappaEquilibrated.toExponential(1)}; warnings ${JSON.stringify(m.warnings.map((w) => w.code))})`,
      );
    }
  });
  if (tc.params.fitIntercept && !(Math.abs(m.intercept - ex.intercept) <= C.interceptRel * ex.interceptScale)) {
    throw new Error(`${tc.id}: no warning, but intercept = ${m.intercept} vs exact ${ex.intercept}`);
  }
  return "defined";
}

describe("least squares: no warning => accurate coefficients", () => {
  for (const fam of ["f1", "f1-ridge", "colscale", "colscale-ridge", "benign"]) {
    const cases = doc.linear.filter((c) => c.family === fam);
    it.each(cases.map((c) => [c.id, c] as const))(`${fam}: %s`, (_id, tc) => {
      const v = linearCheck(tc);
      count(fam, v);
      if (fam === "benign") expect(v).toBe("defined");
    });
  }
  it("summary", () => {
    console.info(`[conditioning] ${JSON.stringify(tally)}`);
  });
});

describe("least squares: numerical rank as sklearn rank_", () => {
  it.each(doc.rank.map((c) => [c.id, c] as const))("%s", (_id, tc) => {
    const m = new LinearRegression().fit(tc.X, tc.y);
    expect(m.rank).toBe(tc.sklearnRank);
    expect(hasCode(m.warnings, "rank-deficient")).toBe(tc.sklearnRank < tc.X[0]!.length);
  });
});

describe("r2Score and score() at extreme magnitudes: exact value or NumericalError", () => {
  it.each(doc.r2.map((c) => [c.id, c] as const))("r2Score %s", (_id, tc) => {
    let v: number;
    try {
      v = tc.sampleWeight ? r2Score(tc.yTrue, tc.yPred, { sampleWeight: tc.sampleWeight }) : r2Score(tc.yTrue, tc.yPred);
    } catch (e) {
      expect(e).toBeInstanceOf(NumericalError);
      return;
    }
    expect(Math.abs(v - tc.exact), `r2Score = ${v}, exact ${tc.exact}`).toBeLessThanOrEqual(C.r2Abs);
  });
  it.each(doc.score.map((c) => [c.id, c] as const))("LinearRegression.score %s", (_id, tc) => {
    const m = new LinearRegression().fit(tc.X, tc.y);
    let v: number;
    try {
      v = m.score(tc.X, tc.y);
    } catch (e) {
      expect(e).toBeInstanceOf(NumericalError);
      return;
    }
    expect(Math.abs(v - tc.exact), `score = ${v}, exact ${tc.exact}`).toBeLessThanOrEqual(C.scoreAbs);
  });
});

// ------------------------------------------------------------------------------------- LogisticRegression: honest convergence report
function lcgData(n: number, p: number, K: number, seed: number, scale: number): { X: Matrix; y: number[] } {
  let s = seed * 7919;
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 - 0.5; };
  const X = Array.from({ length: n }, () => Array.from({ length: p }, rnd));
  const W = Array.from({ length: K }, () => Array.from({ length: p }, rnd));
  const y = X.map((r) => {
    let best = 0;
    let bv = -Infinity;
    for (let k = 0; k < K; k++) {
      const v = r.reduce((a, x, j) => a + x * W[k]![j]!, 0) * scale + rnd();
      if (v > bv) { bv = v; best = k; }
    }
    return best;
  });
  return { X, y };
}

const LOGI = [
  { id: "binary-2000x5", n: 2000, p: 5, K: 2, seed: 1, scale: 4 },
  { id: "3class-2000x5", n: 2000, p: 5, K: 3, seed: 2, scale: 4 },
  { id: "3class-3000x8-s9", n: 3000, p: 8, K: 3, seed: 9, scale: 1 },
  { id: "4class-1000x10", n: 1000, p: 10, K: 4, seed: 4, scale: 8 },
];

describe("LogisticRegression: convergence is reported honestly", () => {
  for (const d of LOGI) {
    for (const tol of [1e-1, 1e-4, 1e-8]) {
      it(`${d.id} tol=${tol}`, () => {
        const { X, y } = lcgData(d.n, d.p, d.K, d.seed, d.scale);
        const classes = [...new Set(y)].sort((a, b) => a - b);
        const yIndex = classIndex(y, classes);
        // fits for maxIter = 0..9; a fit stopped by the limit if the fit with maxIter + 1 runs further
        const fits = Array.from({ length: 10 }, (_, maxIter) => new LogisticRegression({ maxIter, tol }).fit(X, y as Label[]));
        for (let maxIter = 0; maxIter <= 8; maxIter++) {
          const m = fits[maxIter]!;
          if (m.nIter > maxIter) throw new Error(`nIter ${m.nIter} > maxIter ${maxIter}`);
          const claimed = m.converged && !hasCode(m.warnings, "convergence");
          if (!claimed) continue;
          const g = logisticObjective(m.coef, m.intercept, X, yIndex, 1, true).gradInf;
          if (!(g <= tol * 1.01 + 1e-14)) throw new Error(`maxIter=${maxIter}: converged=true but max|grad| = ${g} > tol ${tol}`);
          if (m.nIter === maxIter && fits[maxIter + 1]!.nIter > maxIter) {
            throw new Error(
              `maxIter=${maxIter}: stopped by the iteration limit (with maxIter=${maxIter + 1} it runs ${fits[maxIter + 1]!.nIter} iterations) ` +
                "but reports converged=true without a convergence warning",
            );
          }
        }
      });
    }
  }
});

function meanNll(X: Matrix, y: number[], w: ArrayLike<number>, b: number): number {
  let s = 0;
  X.forEach((r, i) => {
    const z = r.reduce((a, x, j) => a + x * w[j]!, b);
    s += (z > 0 ? z + Math.log1p(Math.exp(-z)) : Math.log1p(Math.exp(z))) - y[i]! * z;
  });
  return s / X.length;
}

describe("unpenalized LogisticRegression: no warning => accurate coefficients", () => {
  const ltally: Record<string, number> = {};
  it.each(doc.logistic.map((c) => [c.id, c] as const))("%s", (_id, tc) => {
    const m = new LogisticRegression({ penalty: "none" }).fit(tc.X, tc.y as Label[]);
    const w = m.coef[0]!;
    const b = m.intercept[0]!;
    const ex = tc.exact;
    if (hasCode(m.warnings, "ill-conditioned", "rank-deficient", "separation", "convergence")) {
      // warned: valid probabilities (the coefficients and even the probabilities may move along the near-null
      // direction, where the likelihood is flat)
      const P = m.predictProba(tc.X);
      P.forEach((r, i) => {
        if (!(r.every(Number.isFinite) && Math.abs(r[0]! + r[1]! - 1) <= 1e-12)) throw new Error(`${tc.id} (warned): proba row ${i} = ${r}`);
      });
      const f = meanNll(tc.X, tc.y, w, b);
      const fx = meanNll(tc.X, tc.y, ex.coef, ex.intercept);
      // informational only (not a failure): how far a warned fit is from the optimum
      const key = f - fx <= C.nllRel * (1 + fx) ? "warned-near-optimal" : "warned-nll-gap";
      ltally[key] = (ltally[key] ?? 0) + 1;
      console.info(`[conditioning] ${tc.id} warned ${JSON.stringify(m.warnings.map((x) => x.code))}: mean NLL ${f} vs optimum ${fx}`);
      return;
    }
    const bmax = Math.max(...ex.coef.map(Math.abs));
    w.forEach((v, j) => {
      const t = ex.coef[j]!;
      if (!(Math.abs(v - t) <= C.logisticCoefRel * Math.max(Math.abs(t), C.coefFloorRel * bmax))) {
        throw new Error(
          `${tc.id}: no warning, but coef[${j}] = ${v} vs exact optimum ${t} (relative ${(Math.abs(v - t) / Math.abs(t)).toExponential(2)} > ` +
            `${C.logisticCoefRel}; standardized kappa ${tc.kappaStandardized.toExponential(1)}; nIter ${m.nIter})`,
        );
      }
    });
    const scale = Math.abs(ex.intercept) + tc.X[0]!.reduce((a, _x, j) => a + Math.max(...tc.X.map((r) => Math.abs(r[j]!))) * Math.abs(ex.coef[j]!), 0);
    if (!(Math.abs(b - ex.intercept) <= C.logisticCoefRel * scale)) throw new Error(`${tc.id}: no warning, but intercept ${b} vs exact ${ex.intercept}`);
    ltally.defined = (ltally.defined ?? 0) + 1;
  });
  it("summary", () => {
    console.info(`[conditioning] logistic ${JSON.stringify(ltally)}`);
  });
});
