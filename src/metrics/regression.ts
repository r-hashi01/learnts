import { ValidationError, withDefault, checkOptions, describeValue, checkArgCount, optionsObjectHint } from "../core/errors.js";
import { checkSameLength, toVector } from "../core/matrix.js";
import type { VectorLike } from "../core/types.js";
import { ldexp, pairwiseSum, rescaleExponent, scaleByPow2, weightedMean } from "./_numeric.js";

/** Options of {@link meanSquaredError} (sklearn keyword arguments); {@link R2ScoreOptions} extends it. Unknown keys are rejected. */
export interface RegressionMetricOptions {
  /**
   * Per-sample weights, same length as `yTrue`. Must be finite (sklearn lets NaN through and returns
   * NaN; learnts rejects it). Negative weights are accepted, as in sklearn. Weights summing to 0
   * throw a `ValidationError` (sklearn: `ZeroDivisionError`).
   */
  readonly sampleWeight?: VectorLike | undefined;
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
    // The weighted results are invariant to the scale of the weights: keep huge or tiny weights from
    // overflowing or underflowing the sums (exact power-of-two scaling; ordinary weights are untouched).
    scaleByPow2(w, rescaleExponent(w));
  }
  // Values beyond ~1e+-75 would overflow or underflow the squares (sklearn then returns 1, NaN or a
  // value off in the 5th digit for r2). Divide both vectors by the same power of two; `yExp` undoes it.
  const yExp = rescaleExponent(yt, yp);
  scaleByPow2(yt, yExp);
  scaleByPow2(yp, yExp);
  return { yt, yp, w, yExp };
}

function zeroWeights(): never {
  throw new ValidationError("sampleWeight sums to zero; the weighted average is undefined.");
}

/**
 * Mean squared error (sklearn `mean_squared_error`, single output). Same summation order as numpy,
 * so results match sklearn to a few ulps. Targets beyond ~1e+-75 (or weights beyond that range) are
 * rescaled by a power of two first, so the sums cannot overflow: the result is Infinity only when the
 * MSE itself exceeds the double range (sklearn also returns Infinity when only the sum overflows).
 */
export function meanSquaredError(yTrue: VectorLike, yPred: VectorLike, options: RegressionMetricOptions = {}): number {
  checkArgCount(arguments.length, 3, "meanSquaredError(yTrue, yPred, options)", optionsObjectHint("meanSquaredError(yTrue, yPred, { sampleWeight })"));
  checkOptions(options, "meanSquaredError", ["sampleWeight"], {
    squared: "scikit-learn removed it in 1.6; for the root mean squared error use Math.sqrt(meanSquaredError(yTrue, yPred)).",
    multioutput: "only single-output targets (1-D yTrue and yPred) are supported.",
  });
  const { yt, yp, w, yExp } = checkTargets(yTrue, yPred, options.sampleWeight);
  const sq = new Float64Array(yt.length);
  for (let i = 0; i < yt.length; i++) {
    const d = yt[i]! - yp[i]!;
    sq[i] = d * d;
  }
  const mse = weightedMean(sq, w, zeroWeights);
  return yExp === 0 ? mse : ldexp(mse, 2 * yExp); // Infinity only when the true MSE exceeds the double range
}

/** Options of {@link r2Score} (sklearn `r2_score` keyword arguments). Unknown keys are rejected. */
export interface R2ScoreOptions extends RegressionMetricOptions {
  /** Replace NaN / -Infinity from constant yTrue by 1 or 0, as sklearn `force_finite`. Default true. */
  readonly forceFinite?: boolean | undefined;
}

/**
 * Coefficient of determination R^2 (sklearn `r2_score`, single output).
 *
 * - Fewer than 2 samples: returns `NaN`, as sklearn (which also warns "not well-defined").
 * - Constant `yTrue` (zero denominator): with `forceFinite` (default) returns 1 for a perfect
 *   prediction and 0 otherwise; with `forceFinite: false` returns `NaN` or `-Infinity` like sklearn.
 * - R^2 does not depend on the scale of the targets or of the weights, and neither does the result:
 *   values beyond ~1e+-75 are rescaled by a power of two (exact) before squaring. sklearn squares them
 *   as they are, so for targets near 1e+-160 and beyond it returns 1 or NaN, or loses digits; learnts
 *   returns the same value as for the unscaled data.
 */
export function r2Score(yTrue: VectorLike, yPred: VectorLike, options: R2ScoreOptions = {}): number {
  checkArgCount(arguments.length, 3, "r2Score(yTrue, yPred, options)", optionsObjectHint("r2Score(yTrue, yPred, { sampleWeight, forceFinite: false })"));
  checkOptions(options, "r2Score", ["sampleWeight", "forceFinite"], { multioutput: "only single-output targets (1-D yTrue and yPred) are supported." });
  const forceFinite = withDefault(options.forceFinite, true, "forceFinite");
  if (typeof forceFinite !== "boolean") throw new ValidationError(`forceFinite must be a boolean; got ${describeValue(forceFinite)}.`);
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
