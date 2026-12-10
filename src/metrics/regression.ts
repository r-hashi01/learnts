import { ValidationError, withDefault, checkOptionsObject } from "../core/errors.js";
import { checkSameLength, toVector } from "../core/matrix.js";
import type { VectorLike } from "../core/types.js";
import { pairwiseSum, weightedMean } from "./_numeric.js";

export interface RegressionMetricOptions {
  /**
   * Per-sample weights, same length as `yTrue`. Must be finite (sklearn lets NaN through and returns
   * NaN; learnts rejects it). Negative weights are accepted, as in sklearn. Weights summing to 0
   * throw a `ValidationError` (sklearn: `ZeroDivisionError`).
   */
  readonly sampleWeight?: VectorLike;
}

function checkTargets(yTrue: VectorLike, yPred: VectorLike, sampleWeight: VectorLike | undefined) {
  const yt = toVector(yTrue, "yTrue");
  const yp = toVector(yPred, "yPred");
  checkSameLength(yt, yp, "yTrue", "yPred");
  if (yt.length === 0) throw new ValidationError("yTrue and yPred are empty; at least 1 sample is required.");
  let w: Float64Array | undefined;
  if (sampleWeight !== undefined) {
    w = toVector(sampleWeight, "sampleWeight");
    checkSameLength(yt, w, "yTrue", "sampleWeight");
  }
  return { yt, yp, w };
}

function zeroWeights(): never {
  throw new ValidationError("sampleWeight sums to zero; the weighted average is undefined.");
}

/**
 * Mean squared error (sklearn `mean_squared_error`, single output). Same summation order as numpy,
 * so results match sklearn to a few ulps.
 */
export function meanSquaredError(yTrue: VectorLike, yPred: VectorLike, options: RegressionMetricOptions = {}): number {
  checkOptionsObject(options, "options");
  const { yt, yp, w } = checkTargets(yTrue, yPred, options.sampleWeight);
  const sq = new Float64Array(yt.length);
  for (let i = 0; i < yt.length; i++) {
    const d = yt[i]! - yp[i]!;
    sq[i] = d * d;
  }
  return weightedMean(sq, w, zeroWeights);
}

export interface R2ScoreOptions extends RegressionMetricOptions {
  /** Replace NaN / -Infinity from constant yTrue by 1 or 0, as sklearn `force_finite`. Default true. */
  readonly forceFinite?: boolean;
}

/**
 * Coefficient of determination R^2 (sklearn `r2_score`, single output).
 *
 * - Fewer than 2 samples: returns `NaN`, as sklearn (which also warns "not well-defined").
 * - Constant `yTrue` (zero denominator): with `forceFinite` (default) returns 1 for a perfect
 *   prediction and 0 otherwise; with `forceFinite: false` returns `NaN` or `-Infinity` like sklearn.
 */
export function r2Score(yTrue: VectorLike, yPred: VectorLike, options: R2ScoreOptions = {}): number {
  checkOptionsObject(options, "options");
  const forceFinite = withDefault(options.forceFinite, true, "forceFinite");
  if (typeof forceFinite !== "boolean") throw new ValidationError("forceFinite must be a boolean.");
  const { yt, yp, w } = checkTargets(yTrue, yPred, options.sampleWeight);
  const n = yt.length;
  if (n < 2) return Number.NaN;
  const mean = weightedMean(yt, w, zeroWeights);
  const num = new Float64Array(n);
  const den = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const d = yt[i]! - yp[i]!;
    const c = yt[i]! - mean;
    const wi = w === undefined ? 1 : w[i]!;
    num[i] = wi * (d * d);
    den[i] = wi * (c * c);
  }
  const numerator = pairwiseSum(num);
  const denominator = pairwiseSum(den);
  if (!forceFinite) return 1 - numerator / denominator;
  if (denominator !== 0 && numerator !== 0) return 1 - numerator / denominator;
  if (numerator !== 0 && denominator === 0) return 0;
  return 1;
}
