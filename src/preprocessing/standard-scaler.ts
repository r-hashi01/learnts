import { ValidationError, withDefault, checkOptions, describeValue, checkArgCount, onlyXHint, paramsObjectHint } from "../core/errors.js";
import { toDense } from "../core/matrix.js";
import type { MatrixLike } from "../core/types.js";
import { columnSums, ldexp } from "../metrics/_numeric.js";
import { checkFeatures, rowsOf } from "./_common.js";

/** Hyperparameters of {@link StandardScaler} (sklearn `StandardScaler(...)`). Omitted fields take their defaults; unknown keys are rejected. */
export interface StandardScalerParams {
  /** Center to zero mean. Default true. */
  readonly withMean?: boolean | undefined;
  /** Scale to unit variance. Default true. */
  readonly withStd?: boolean | undefined;
}

/**
 * Unfitted StandardScaler (sklearn `StandardScaler`): holds only hyperparameters.
 * Call {@link StandardScaler.fit} to get a {@link FittedStandardScaler}.
 *
 * NaN entries are treated as missing values, as in sklearn: they are ignored when computing the
 * statistics and kept as NaN by `transform` / `inverseTransform`. Infinity is rejected.
 * Features whose variance is zero (or below sklearn's rounding-error bound for near-constant
 * features) get `scale = 1`, so they are centered but not divided by ~0.
 */
export class StandardScaler {
  /** Center each feature to zero mean (sklearn `with_mean`). Default true. */
  readonly withMean: boolean;
  /** Divide each feature by its standard deviation (sklearn `with_std`). Default true. */
  readonly withStd: boolean;
  constructor(params: StandardScalerParams = {}) {
    checkArgCount(arguments.length, 1, "new StandardScaler(params)", paramsObjectHint("new StandardScaler({ withMean: false })"));
    checkOptions(params, "StandardScaler", ["withMean", "withStd"], { copy: "learnts never modifies its inputs; every call already works on a copy." }, "params");
    this.withMean = withDefault(params.withMean, true, "withMean");
    this.withStd = withDefault(params.withStd, true, "withStd");
    if (typeof this.withMean !== "boolean") throw new ValidationError(`withMean must be a boolean; got ${describeValue(this.withMean)}.`);
    if (typeof this.withStd !== "boolean") throw new ValidationError(`withStd must be a boolean; got ${describeValue(this.withStd)}.`);
    Object.freeze(this);
  }
  /**
   * Compute the per-feature mean and population variance of `X` (nSamples >= 1, nFeatures >= 1), ignoring
   * NaN (sklearn `fit`). Returns a new {@link FittedStandardScaler}; this object is not changed.
   */
  fit(X: MatrixLike): FittedStandardScaler {
    checkArgCount(arguments.length, 1, "StandardScaler.fit(X)", "fit takes only X: a scaler does not use y (scikit-learn accepts it and ignores it), and sampleWeight is not supported in learnts 0.2.");
    const M = toDense(X, "X", { allowNaN: true });
    const { rows: n, cols: p, data } = M;
    let hasNaN = false;
    for (let k = 0; k < data.length; k++) if (Number.isNaN(data[k]!)) { hasNaN = true; break; }
    const counts = new Float64Array(p).fill(n);
    if (hasNaN) for (let k = 0; k < data.length; k++) if (Number.isNaN(data[k]!)) counts[k % p] = counts[k % p]! - 1;
    let allSame = true;
    for (let j = 1; j < p; j++) if (counts[j] !== counts[0]) allSame = false;
    const nSamplesSeen: number | readonly number[] = allSame ? counts[0]! : Array.from(counts);

    if (!this.withMean && !this.withStd) {
      return new FittedStandardScaler(false, false, null, null, null, nSamplesSeen, p);
    }
    // sklearn `_incremental_mean_and_var` on a first batch, with numpy's summation order.
    const sum = columnSums(data, n, p, hasNaN);
    const mean = new Float64Array(p);
    for (let j = 0; j < p; j++) mean[j] = sum[j]! / counts[j]!;
    if (!this.withStd) {
      if (overflowed(sum, counts)) {
        const w = wideStats(data, n, p, hasNaN, counts, sum, null, null);
        for (let j = 0; j < p; j++) if (w.exp[j] !== 0) mean[j] = w.mean[j]!;
      }
      return new FittedStandardScaler(this.withMean, false, Array.from(mean), null, null, nSamplesSeen, p);
    }
    const temp = new Float64Array(data.length);
    for (let k = 0; k < data.length; k++) temp[k] = data[k]! - mean[k % p]!; // T = new_sum / new_count == mean
    const correction = columnSums(temp, n, p, hasNaN);
    for (let k = 0; k < temp.length; k++) temp[k] = temp[k]! * temp[k]!;
    const unnorm = columnSums(temp, n, p, hasNaN);
    const variance = new Array<number>(p);
    const scale = new Array<number>(p);
    for (let j = 0; j < p; j++) {
      const c = correction[j]!;
      const v = (unnorm[j]! - (c * c) / counts[j]!) / counts[j]!;
      variance[j] = v;
      scale[j] = isConstant(v, mean[j]!, counts[j]!) ? 1 : Math.sqrt(v);
    }
    // Values near the overflow threshold (|x| > ~1e154) make the squares, or even the sum, overflow.
    // Only those columns are recomputed on data scaled by a power of two; every other column keeps the
    // numpy-ordered result above bit for bit.
    if (overflowed(sum, counts) || overflowed(correction, counts) || overflowed(unnorm, counts)) {
      const w = wideStats(data, n, p, hasNaN, counts, sum, correction, unnorm);
      for (let j = 0; j < p; j++) {
        const e = w.exp[j]!;
        if (e === 0) continue;
        const vs = w.variance[j]!; // variance of the scaled column, at most 1
        mean[j] = w.mean[j]!;
        variance[j] = ldexp(vs, 2 * e); // Infinity when the true variance exceeds the double range
        scale[j] = isConstant(vs, w.scaledMean[j]!, counts[j]!) ? 1 : ldexp(Math.sqrt(vs), e);
      }
    }
    return new FittedStandardScaler(this.withMean, true, Array.from(mean), variance, scale, nSamplesSeen, p);
  }
  /** `fit(X)` then `transform(X)` (sklearn `fit_transform`). Returns the fitted model and the transformed rows (nSamples, nFeatures). */
  fitTransform(X: MatrixLike): { readonly model: FittedStandardScaler; readonly transformed: number[][] } {
    checkArgCount(arguments.length, 1, "StandardScaler.fitTransform(X)", "fitTransform takes only X: a scaler does not use y (scikit-learn accepts it and ignores it), and sampleWeight is not supported in learnts 0.2.");
    const model = this.fit(X);
    return { model, transformed: model.transform(X) };
  }
}

/** A fitted StandardScaler. Immutable. Constructed only by {@link StandardScaler.fit}. */
export class FittedStandardScaler {
  /** @internal */
  constructor(
    /** The `withMean` this model was fitted with. */
    readonly withMean: boolean,
    /** The `withStd` this model was fitted with. */
    readonly withStd: boolean,
    /**
     * Per-feature mean of the non-NaN values (sklearn `mean_`). Also computed when only `withStd`
     * is true; null when withMean and withStd are both false.
     */
    readonly mean: readonly number[] | null,
    /** Per-feature population variance (sklearn `var_`); null when withStd is false. */
    readonly variance: readonly number[] | null,
    /** Per-feature scale (sklearn `scale_`): sqrt(variance), or 1 for (near-)constant features; null when withStd is false. */
    readonly scale: readonly number[] | null,
    /**
     * Number of samples seen (sklearn `n_samples_seen_`): a single number when every feature had the
     * same number of non-NaN values, otherwise the per-feature counts.
     */
    readonly nSamplesSeen: number | readonly number[],
    /** Number of features (columns) seen by `fit` (sklearn `n_features_in_`). */
    readonly nFeaturesIn: number,
  ) {
    // The per-feature arrays are fresh copies owned by this model; freezing them makes "immutable" hold
    // at run time too (writing to them throws a TypeError in strict mode), as for the linear models.
    if (mean !== null) Object.freeze(mean);
    if (variance !== null) Object.freeze(variance);
    if (scale !== null) Object.freeze(scale);
    if (typeof nSamplesSeen !== "number") Object.freeze(nSamplesSeen);
    Object.freeze(this);
  }
  /** (x - mean) / scale per feature; NaN stays NaN. */
  transform(X: MatrixLike): number[][] {
    checkArgCount(arguments.length, 1, "FittedStandardScaler.transform(X)", onlyXHint("transform") + " learnts never modifies its inputs, so there is no copy argument.");
    const M = checkFeatures(X, this.nFeaturesIn, "StandardScaler");
    const { rows, cols, data } = M;
    for (let k = 0; k < data.length; k++) {
      const x = data[k]!;
      let v = x;
      if (this.withMean) v -= this.mean![k % cols]!;
      if (this.withStd) v /= this.scale![k % cols]!;
      // x - mean can overflow when x and mean are huge with opposite signs; halve both first.
      if (v === Infinity || v === -Infinity) {
        v = this.withMean ? x / 2 - this.mean![k % cols]! / 2 : x / 2;
        v = this.withStd ? v / (this.scale![k % cols]! / 2) : v * 2;
      }
      data[k] = v;
    }
    return rowsOf(data, rows, cols);
  }
  /** x * scale + mean per feature; NaN stays NaN. */
  inverseTransform(X: MatrixLike): number[][] {
    checkArgCount(arguments.length, 1, "FittedStandardScaler.inverseTransform(X)", onlyXHint("inverseTransform") + " learnts never modifies its inputs, so there is no copy argument.");
    const M = checkFeatures(X, this.nFeaturesIn, "StandardScaler");
    const { rows, cols, data } = M;
    for (let k = 0; k < data.length; k++) {
      let v = data[k]!;
      if (this.withStd) v *= this.scale![k % cols]!;
      if (this.withMean) v += this.mean![k % cols]!;
      data[k] = v;
    }
    return rowsOf(data, rows, cols);
  }
}

/** sklearn `_is_constant_feature`: variance within the rounding-error bound of the computation (scale-invariant). */
function isConstant(v: number, mean: number, count: number): boolean {
  const eps = Number.EPSILON;
  const nm = count * mean * eps;
  return v <= count * eps * v + nm * nm;
}

/** True when some column with at least one value got a non-finite accumulation (finite inputs, so: overflow). */
function overflowed(acc: Float64Array, counts: Float64Array): boolean {
  for (let j = 0; j < acc.length; j++) if (counts[j]! > 0 && !Number.isFinite(acc[j]!)) return true;
  return false;
}

/**
 * Mean and variance of the columns whose accumulations overflowed, computed (same two-pass formula
 * and summation order) on the column multiplied by 2^-e, where 2^e > max |x|. Scaling by a power of two
 * is exact (apart from values that become subnormal, far below the column's rounding error), so the
 * scaled mean and variance are as accurate as for ordinary data. `exp[j]` is 0 for untouched columns.
 */
function wideStats(
  data: Float64Array, n: number, p: number, hasNaN: boolean, counts: Float64Array,
  sum: Float64Array, correction: Float64Array | null, unnorm: Float64Array | null,
): { exp: Int32Array; mean: Float64Array; scaledMean: Float64Array; variance: Float64Array } {
  const exp = new Int32Array(p);
  const factor = new Float64Array(p).fill(1);
  for (let j = 0; j < p; j++) {
    if (counts[j]! === 0) continue;
    if (Number.isFinite(sum[j]!) && (correction === null || Number.isFinite(correction[j]!)) && (unnorm === null || Number.isFinite(unnorm[j]!))) continue;
    let m = 0;
    for (let i = 0; i < n; i++) { const a = Math.abs(data[i * p + j]!); if (a > m) m = a; } // NaN compares false
    if (!Number.isFinite(m)) continue; // unreachable (fit rejects Infinity); keeps ldexp away from e = Infinity
    const e = Math.floor(Math.log2(m)) + 1;
    exp[j] = e;
    factor[j] = ldexp(1, -e);
  }
  const ys = new Float64Array(data.length);
  for (let k = 0; k < data.length; k++) ys[k] = data[k]! * factor[k % p]!;
  const ssum = columnSums(ys, n, p, hasNaN);
  const scaledMean = new Float64Array(p);
  for (let j = 0; j < p; j++) scaledMean[j] = ssum[j]! / counts[j]!;
  for (let k = 0; k < ys.length; k++) ys[k] = ys[k]! - scaledMean[k % p]!;
  const corr = columnSums(ys, n, p, hasNaN);
  for (let k = 0; k < ys.length; k++) ys[k] = ys[k]! * ys[k]!;
  const un = columnSums(ys, n, p, hasNaN);
  const mean = new Float64Array(p);
  const variance = new Float64Array(p);
  for (let j = 0; j < p; j++) {
    mean[j] = ldexp(scaledMean[j]!, exp[j]!);
    const c = corr[j]!;
    variance[j] = (un[j]! - (c * c) / counts[j]!) / counts[j]!;
  }
  return { exp, mean, scaledMean, variance };
}
