// LogisticRegression output checks (reference/CRITERIA.md section 4), shared by conformance and stability tests.
import { LogisticRegression, type FittedLogisticRegression, type Label, type LogisticRegressionParams } from "../../../src/index.js";
import { centerRows, CRITERIA, expectClose } from "./criteria.js";
import type { LabelValue, Matrix } from "./fixtures.js";
import { classIndex, logisticObjective, logProbaFromDecision, topTwoGap } from "./logistic-objective.js";

export type Mode = "default" | "tight";

export interface OptimumRef {
  probaTest: Matrix; probaTrain: Matrix; predictTest: LabelValue[]; predictTrain: LabelValue[];
  topTwoGapTest: number[]; topTwoGapTrain: number[]; decisionTestCentered?: number[] | Matrix;
}

export interface LogisticProblem {
  params: { penalty?: "none"; C?: number; fitIntercept?: boolean; maxIter?: number; tol?: number };
  X: Matrix; y: LabelValue[]; XTest: Matrix; classes: LabelValue[];
}

export function modeParams(p: LogisticProblem["params"], mode: Mode): LogisticProblem["params"] {
  return mode === "tight" ? { ...p, tol: CRITERIA.logistic.tightTol, maxIter: CRITERIA.logistic.tightMaxIter } : p;
}

export function fitLogistic(pb: Pick<LogisticProblem, "params" | "X" | "y">, mode: Mode): FittedLogisticRegression<Label> {
  return new LogisticRegression(modeParams(pb.params, mode) as LogisticRegressionParams).fit(pb.X, pb.y as Label[]);
}

function maxAbsDiff(a: Matrix, b: Matrix): number {
  let m = 0;
  a.forEach((r, i) => r.forEach((v, j) => { m = Math.max(m, Math.abs(v - b[i]![j]!)); }));
  return Number.isNaN(m) ? Number.POSITIVE_INFINITY : m;
}

/** Criteria L1-L4 of CRITERIA.md 4 for one fitted model. Throws with a description on the first failure. */
export function checkAgainstOptimum(m: FittedLogisticRegression<Label>, pb: LogisticProblem, opt: OptimumRef, mode: Mode): void {
  const L = CRITERIA.logistic;
  const params = modeParams(pb.params, mode);
  const tol = params.tol ?? 1e-4;
  const maxIter = params.maxIter ?? 100;
  const probaTol = mode === "tight" ? L.tightProba : L.defaultProba;
  const gapTol = mode === "tight" ? L.tightLabelGap : L.defaultLabelGap;

  if (JSON.stringify(m.classes) !== JSON.stringify(pb.classes)) throw new Error(`classes ${JSON.stringify(m.classes)} != ${JSON.stringify(pb.classes)}`);
  // L1: converged, honestly reported
  if (m.converged !== true) throw new Error(`converged=${m.converged} (nIter=${m.nIter}, warnings=${JSON.stringify(m.warnings)})`);
  if (m.warnings.some((w) => w.code === "convergence")) throw new Error(`converged=true but a convergence warning was returned`);
  if (!(m.nIter >= 0 && m.nIter <= maxIter)) throw new Error(`nIter=${m.nIter} outside [0, ${maxIter}]`);
  // L2: outputs match the optimum
  const pT = m.predictProba(pb.XTest);
  const pTr = m.predictProba(pb.X);
  const dT = maxAbsDiff(pT, opt.probaTest);
  const dTr = maxAbsDiff(pTr, opt.probaTrain);
  if (!(Math.max(dT, dTr) <= probaTol)) throw new Error(`[${mode}] max |predictProba - optimum| = ${Math.max(dT, dTr)} > ${probaTol} (test ${dT}, train ${dTr})`);
  // L3: labels match wherever the optimum is not ambiguous
  const check = (pred: LabelValue[], ref: LabelValue[], gaps: number[], what: string) => {
    pred.forEach((v, i) => {
      if (gaps[i]! > gapTol && v !== ref[i]) throw new Error(`[${mode}] predict(${what})[${i}] = ${String(v)}, optimum says ${String(ref[i])} (gap ${gaps[i]})`);
    });
  };
  check(m.predict(pb.XTest), opt.predictTest, opt.topTwoGapTest, "test");
  check(m.predict(pb.X), opt.predictTrain, opt.topTwoGapTrain, "train");
  // L4: the solution meets sklearn's stopping rule for the requested tol (unless it is at the optimum to 1e-9)
  const C = pb.params.penalty === "none" ? Number.POSITIVE_INFINITY : (pb.params.C ?? 1);
  const g = logisticObjective(m.coef, m.intercept, pb.X, classIndex(pb.y, pb.classes), C, pb.params.fitIntercept ?? true);
  if (!(g.gradInf <= tol) && !(Math.max(dT, dTr) <= L.atOptimumProba)) {
    throw new Error(`[${mode}] max |grad f| at the returned solution = ${g.gradInf} > tol ${tol}`);
  }
  // tight mode: decision values (centered across classes for multinomial, which removes sklearn's gauge freedom)
  if (mode === "tight" && opt.decisionTestCentered !== undefined) {
    const df = m.decisionFunction(pb.XTest);
    const ref = opt.decisionTestCentered;
    const got = typeof ref[0] === "number" ? df : centerRows(df as Matrix);
    expectClose(got, ref, (_k, v) => L.tightDecision * Math.max(1, Math.abs(v)), "[tight] decisionFunction (centered)");
  }
}

/** Internal consistency of the fitted model's outputs on X (CRITERIA.md 4, L5). */
export function checkConsistency(m: FittedLogisticRegression<Label>, X: Matrix, y: LabelValue[] | undefined): void {
  const c = CRITERIA.logistic.consistency;
  const P = m.predictProba(X);
  const LP = m.predictLogProba(X);
  const D = m.decisionFunction(X);
  const K = m.classes.length;
  if (P.length !== X.length || P.some((r) => r.length !== K)) throw new Error(`predictProba shape != ${X.length}x${K}`);
  if (K === 2 && !(D.length === X.length && typeof D[0] === "number")) throw new Error("binary decisionFunction must be 1-D");
  if (K > 2 && !(D.length === X.length && Array.isArray(D[0]) && (D[0] as number[]).length === K)) throw new Error(`decisionFunction shape != ${X.length}x${K}`);
  P.forEach((r, i) => {
    const s = r.reduce((a, b) => a + b, 0);
    if (!(Math.abs(s - 1) <= c * K)) throw new Error(`predictProba row ${i} sums to ${s}`);
    if (r.some((v) => !(v >= 0 && v <= 1))) throw new Error(`predictProba row ${i} has an entry outside [0, 1]: ${JSON.stringify(r)}`);
  });
  // log-probabilities: consistent with the decision values (stable formula), never NaN
  const ref = logProbaFromDecision(D);
  expectClose(LP, ref, (_k, v) => c * Math.max(1, Math.abs(v)) * 1e3, "predictLogProba vs log-softmax(decisionFunction)");
  expectClose(P, ref.map((r) => r.map(Math.exp)), () => c * 10, "predictProba vs softmax(decisionFunction)");
  const pred = m.predict(X);
  pred.forEach((v, i) => {
    const r = P[i]!;
    const k = r.indexOf(Math.max(...r));
    if (topTwoGap(r) > c && v !== m.classes[k]) throw new Error(`predict[${i}] = ${String(v)} but argmax predictProba is ${String(m.classes[k])}`);
  });
  if (y !== undefined) {
    const acc = pred.filter((v, i) => v === y[i]).length / y.length;
    const s = m.score(X, y as Label[]);
    if (!(Math.abs(s - acc) <= 1e-15)) throw new Error(`score = ${s}, accuracy of predict = ${acc}`);
  }
}
