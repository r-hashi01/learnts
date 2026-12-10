// Estimator-layer tests. The numerical core (src/internal/solvers.ts, owned by numerics) is replaced by a
// stub so these tests pin only what the estimator classes do: validation, label encoding, shapes,
// predict / predictProba / decisionFunction / score, and feature-count checks.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DenseMatrix, FitWarning } from "../../src/core/types.js";

const calls: { logistic?: { X: DenseMatrix; yIndex: Int32Array; nClasses: number; opts: Record<string, unknown> } } = {};
let logisticResult: { coef: number[][]; intercept: number[]; converged?: boolean; warnings?: FitWarning[] } = { coef: [[1]], intercept: [0] };

vi.mock("../../src/internal/solvers.js", () => ({
  fitLeastSquares: (X: DenseMatrix, _y: Float64Array, opts: { fitIntercept: boolean }) => ({
    coef: Float64Array.from({ length: X.cols }, (_, j) => j + 1),
    intercept: opts.fitIntercept ? 0.5 : 0,
    rank: X.cols,
    singularValues: Float64Array.from({ length: X.cols }, (_, j) => X.cols - j),
    warnings: [],
  }),
  fitRidge: (X: DenseMatrix, _y: Float64Array, opts: { alpha: number; fitIntercept: boolean }) => ({
    coef: new Float64Array(X.cols).fill(opts.alpha),
    intercept: opts.fitIntercept ? -1 : 0,
    warnings: [{ code: "ill-conditioned", message: "stub" }],
  }),
  fitLogistic: (X: DenseMatrix, yIndex: Int32Array, nClasses: number, opts: Record<string, unknown>) => {
    calls.logistic = { X, yIndex, nClasses, opts };
    const k = logisticResult.coef.length;
    return {
      coef: { rows: k, cols: X.cols, data: Float64Array.from(logisticResult.coef.flat()) },
      intercept: Float64Array.from(logisticResult.intercept),
      nIter: 3,
      converged: logisticResult.converged ?? true,
      warnings: logisticResult.warnings ?? [],
    };
  },
}));

const { LinearRegression, Ridge, LogisticRegression, ValidationError } = await import("../../src/index.js");

beforeEach(() => {
  delete calls.logistic;
  logisticResult = { coef: [[1]], intercept: [0] };
});

describe("LinearRegression / Ridge estimator layer", () => {
  it("passes validated data to the solver and predicts X @ coef + intercept", () => {
    const m = new LinearRegression().fit([[1, 2], [3, 4], [5, 7]], [1, 2, 3]);
    expect(m.coef).toEqual([1, 2]);
    expect(m.intercept).toBe(0.5);
    expect(m.rank).toBe(2);
    expect(m.singularValues).toEqual([2, 1]);
    expect(m.nFeaturesIn).toBe(2);
    expect(m.predict([[1, 1], [0, 2]])).toEqual([3.5, 4.5]);
    expect(Object.isFrozen(m)).toBe(true);
  });
  it("score is R^2 of the predictions", () => {
    const m = new LinearRegression({ fitIntercept: false }).fit([[1], [2]], [1, 2]);
    expect(m.intercept).toBe(0);
    expect(m.score([[1], [2], [3]], [1, 2, 3])).toBe(1);
    expect(m.score([[1], [2], [3]], [1, 2, 4])).toBeCloseTo(1 - 1 / (14 / 3), 15);
  });
  it("detects feature-count mismatch and bad input", () => {
    const m = new LinearRegression().fit([[1, 2], [3, 4]], [1, 2]);
    expect(() => m.predict([[1, 2, 3]])).toThrow(/X has 3 features, but LinearRegression is expecting 2/);
    expect(() => new LinearRegression().fit([[1], [2]], [1])).toThrow(ValidationError);
    expect(() => new LinearRegression().fit([[NaN], [2]], [1, 2])).toThrow(ValidationError);
    expect(() => m.predict([[NaN, 1]])).toThrow(ValidationError);
    expect(() => new LinearRegression({ fitIntercept: "yes" as unknown as boolean })).toThrow(ValidationError);
  });
  it("Ridge validates alpha and forwards solver warnings", () => {
    expect(() => new Ridge({ alpha: -1 })).toThrow(ValidationError);
    expect(() => new Ridge({ alpha: NaN })).toThrow(ValidationError);
    const r = new Ridge({ alpha: 2 }).fit([[1, 0], [0, 1]], [1, 2]);
    expect(r.coef).toEqual([2, 2]);
    expect(r.intercept).toBe(-1);
    expect(r.warnings.map((w) => w.code)).toEqual(["ill-conditioned"]);
    expect(r.predict([[1, 1]])).toEqual([3]);
    expect(() => r.predict([[1]])).toThrow(/Ridge is expecting 2/);
  });
});

describe("LogisticRegression estimator layer", () => {
  it("encodes labels in sorted order and passes C / penalty", () => {
    logisticResult = { coef: [[2, 0]], intercept: [-1] };
    const m = new LogisticRegression({ C: 3 }).fit([[0, 0], [1, 0], [2, 0]], ["dog", "cat", "dog"]);
    expect(m.classes).toEqual(["cat", "dog"]);
    expect(Array.from(calls.logistic!.yIndex)).toEqual([1, 0, 1]);
    expect(calls.logistic!.nClasses).toBe(2);
    expect(calls.logistic!.opts).toEqual({ C: 3, fitIntercept: true, maxIter: 100, tol: 1e-4 });
    new LogisticRegression({ penalty: "none", C: 5 }).fit([[0], [1]], [0, 1]);
    expect(calls.logistic!.opts.C).toBe(Infinity);
    expect(m.params).toEqual({ penalty: "l2", C: 3, fitIntercept: true, maxIter: 100, tol: 1e-4 });
  });
  it("binary: decisionFunction is 1-D, predictProba is [1 - p, p], predict thresholds at 0", () => {
    logisticResult = { coef: [[2]], intercept: [-1] };
    const m = new LogisticRegression().fit([[0], [1]], [0, 1]);
    expect(m.coef).toEqual([[2]]);
    expect(m.intercept).toEqual([-1]);
    expect(m.decisionFunction([[0], [0.5], [1]])).toEqual([-1, 0, 1]);
    const p = m.predictProba([[0], [1]]);
    const s = 1 / (1 + Math.exp(1));
    expect(p).toEqual([[1 - s, s], [1 - 1 / (1 + Math.exp(-1)), 1 / (1 + Math.exp(-1))]]);
    expect(m.predict([[0], [0.5], [1]])).toEqual([0, 0, 1]);
    expect(m.predictLogProba([[0]])[0]).toEqual(p[0]!.map(Math.log));
    expect(m.score([[0], [1]], [0, 1])).toBe(1);
    expect(m.score([[0], [1]], Int32Array.of(1, 1))).toBe(0.5);
  });
  it("multiclass: softmax probabilities, argmax with first-index ties", () => {
    logisticResult = { coef: [[1], [0], [-1]], intercept: [0, 0, 0] };
    const m = new LogisticRegression().fit([[0], [1], [2]], [10, 20, 30]);
    expect(m.coef).toEqual([[1], [0], [-1]]);
    expect(m.decisionFunction([[1]])).toEqual([[1, 0, -1]]);
    const p = m.predictProba([[1], [0]]);
    const z = 1 + Math.exp(-1) + Math.exp(-2);
    expect(p[0]).toEqual([1 / z, Math.exp(-1) / z, Math.exp(-2) / z]);
    expect(p[1]).toEqual([1 / 3, 1 / 3, 1 / 3]);
    expect(m.predict([[1], [-1], [0]])).toEqual([10, 30, 10]);
  });
  it("large decision values do not overflow probabilities", () => {
    logisticResult = { coef: [[1000], [0], [-1000]], intercept: [0, 0, 0] };
    const m = new LogisticRegression().fit([[0], [1], [2]], [0, 1, 2]);
    expect(m.predictProba([[1]])[0]).toEqual([1, 0, 0]);
    logisticResult = { coef: [[1000]], intercept: [0] };
    const b = new LogisticRegression().fit([[0], [1]], [0, 1]);
    expect(b.predictProba([[-1], [1]])).toEqual([[1, 0], [0, 1]]);
  });
  it("records a convergence warning when the solver did not converge", () => {
    logisticResult = { coef: [[1]], intercept: [0], converged: false };
    const m = new LogisticRegression({ maxIter: 5 }).fit([[0], [1]], [0, 1]);
    expect(m.converged).toBe(false);
    expect(m.warnings.map((w) => w.code)).toEqual(["convergence"]);
  });
  it("validates labels, hyperparameters and feature count", () => {
    expect(() => new LogisticRegression().fit([[0], [1]], [1, 1])).toThrow(/at least 2 classes/);
    expect(() => new LogisticRegression().fit([[0], [1]], [0.5, 1])).toThrow(/integers/);
    expect(() => new LogisticRegression().fit([[0], [1]], [0])).toThrow(ValidationError);
    expect(() => new LogisticRegression({ C: 0 })).toThrow(ValidationError);
    expect(() => new LogisticRegression({ maxIter: 1.5 })).toThrow(ValidationError);
    expect(() => new LogisticRegression({ tol: -1 })).toThrow(ValidationError);
    expect(() => new LogisticRegression({ penalty: "l1" as "l2" })).toThrow(ValidationError);
    const m = new LogisticRegression().fit([[0], [1]], [0, 1]);
    expect(() => m.predict([[0, 1]])).toThrow(/expecting 1 features/);
  });
});
