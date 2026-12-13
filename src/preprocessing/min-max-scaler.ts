import { ValidationError, withDefault, checkOptions, describeValue, checkArgCount, onlyXHint, paramsObjectHint } from "../core/errors.js";
import { toDense } from "../core/matrix.js";
import type { MatrixLike } from "../core/types.js";
import { TEN_EPS, checkFeatures, rowsOf } from "./_common.js";

/** Hyperparameters of {@link MinMaxScaler} (sklearn `MinMaxScaler(...)`). Omitted fields take their defaults; unknown keys are rejected. */
export interface MinMaxScalerParams {
  /** Target range `[min, max]`, finite with min < max. Default [0, 1]. */
  readonly featureRange?: readonly [number, number] | undefined;
  /** Clip transformed values to featureRange. Default false. */
  readonly clip?: boolean | undefined;
}

/**
 * Unfitted MinMaxScaler (sklearn `MinMaxScaler`): x * scale + min, with
 * scale = (max - min of featureRange) / (dataMax - dataMin).
 *
 * NaN entries are treated as missing values, as in sklearn: ignored by `fit` (nanmin / nanmax), kept as
 * NaN by `transform`, `inverseTransform` and clipping. A column that is entirely NaN gets NaN statistics.
 * A constant feature (range below 10 * eps) uses a range of 1, so it maps to `featureRange[0]`.
 * Infinity is rejected. When dataMax - dataMin overflows (finite data spanning more than ~1.8e308),
 * `dataRange` is Infinity and that feature is transformed from halved values, so the result is still
 * the correct value in the feature range (sklearn returns a zero column there).
 */
export class MinMaxScaler {
  /** Target range `[min, max]` (sklearn `feature_range`), a frozen copy. Default [0, 1]. */
  readonly featureRange: readonly [number, number];
  /** Clip transformed values to featureRange (sklearn `clip`). Default false. */
  readonly clip: boolean;
  constructor(params: MinMaxScalerParams = {}) {
    checkArgCount(arguments.length, 1, "new MinMaxScaler(params)", paramsObjectHint("new MinMaxScaler({ featureRange: [-1, 1] })"));
    checkOptions(params, "MinMaxScaler", ["featureRange", "clip"], { copy: "learnts never modifies its inputs; every call already works on a copy." }, "params");
    const fr = withDefault<readonly [number, number]>(params.featureRange, [0, 1], "featureRange");
    if (!Array.isArray(fr) || fr.length !== 2 || typeof fr[0] !== "number" || typeof fr[1] !== "number" || !Number.isFinite(fr[0]) || !Number.isFinite(fr[1])) {
      throw new ValidationError("featureRange must be a pair of finite numbers [min, max].");
    }
    if (fr[0] >= fr[1]) {
      throw new ValidationError(`Minimum of desired feature range must be smaller than maximum. Got [${fr[0]}, ${fr[1]}].`);
    }
    if (!Number.isFinite(fr[1] - fr[0])) {
      throw new ValidationError(`featureRange width overflows: [${fr[0]}, ${fr[1]}].`);
    }
    this.featureRange = Object.freeze([fr[0], fr[1]] as const);
    this.clip = withDefault(params.clip, false, "clip");
    if (typeof this.clip !== "boolean") throw new ValidationError(`clip must be a boolean; got ${describeValue(this.clip)}.`);
    Object.freeze(this);
  }
  /**
   * Compute the per-feature minimum and maximum of `X` (nSamples >= 1, nFeatures >= 1), ignoring NaN
   * (sklearn `fit`). Returns a new {@link FittedMinMaxScaler}; this object is not changed.
   */
  fit(X: MatrixLike): FittedMinMaxScaler {
    checkArgCount(arguments.length, 1, "MinMaxScaler.fit(X)", "fit takes only X: a scaler does not use y (scikit-learn accepts it and ignores it), and sampleWeight is not supported in learnts 0.2.");
    const { rows: n, cols: p, data } = toDense(X, "X", { allowNaN: true });
    const dataMin = new Array<number>(p).fill(Number.NaN);
    const dataMax = new Array<number>(p).fill(Number.NaN);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < p; j++) {
        const v = data[i * p + j]!;
        if (Number.isNaN(v)) continue;
        if (Number.isNaN(dataMin[j]!) || v < dataMin[j]!) dataMin[j] = v;
        if (Number.isNaN(dataMax[j]!) || v > dataMax[j]!) dataMax[j] = v;
      }
    }
    const [lo, hi] = this.featureRange;
    const dataRange = new Array<number>(p);
    const scale = new Array<number>(p);
    const min = new Array<number>(p);
    for (let j = 0; j < p; j++) {
      const r = dataMax[j]! - dataMin[j]!;
      dataRange[j] = r;
      if (r === Infinity) {
        // The range of finite data overflowed (|values| near 1e308). dataRange stays Infinity (its
        // correctly rounded value); scale and min are computed from halves, which cannot overflow.
        const half = dataMax[j]! / 2 - dataMin[j]! / 2;
        const fhalf = hi / 2 - lo / 2;
        scale[j] = fhalf / half; // may be subnormal; transform does not use it for this column
        min[j] = lo - 2 * (fhalf * (dataMin[j]! / 2 / half));
        continue;
      }
      scale[j] = (hi - lo) / (r < TEN_EPS ? 1 : r);
      min[j] = lo - dataMin[j]! * scale[j]!;
    }
    return new FittedMinMaxScaler(this.featureRange, this.clip, dataMin, dataMax, dataRange, scale, min, n, p);
  }
  /** `fit(X)` then `transform(X)` (sklearn `fit_transform`). Returns the fitted model and the transformed rows (nSamples, nFeatures). */
  fitTransform(X: MatrixLike): { readonly model: FittedMinMaxScaler; readonly transformed: number[][] } {
    checkArgCount(arguments.length, 1, "MinMaxScaler.fitTransform(X)", "fitTransform takes only X: a scaler does not use y (scikit-learn accepts it and ignores it), and sampleWeight is not supported in learnts 0.2.");
    const model = this.fit(X);
    return { model, transformed: model.transform(X) };
  }
}

/** A fitted MinMaxScaler. Immutable. Constructed only by {@link MinMaxScaler.fit}. */
export class FittedMinMaxScaler {
  /** @internal */
  constructor(
    /** The `featureRange` this model was fitted with. */
    readonly featureRange: readonly [number, number],
    /** The `clip` this model was fitted with. */
    readonly clip: boolean,
    /** Per-feature minimum of the non-NaN values (sklearn `data_min_`). */
    readonly dataMin: readonly number[],
    /** Per-feature maximum of the non-NaN values (sklearn `data_max_`). */
    readonly dataMax: readonly number[],
    /** dataMax - dataMin (sklearn `data_range_`). */
    readonly dataRange: readonly number[],
    /** sklearn `scale_` */
    readonly scale: readonly number[],
    /** sklearn `min_` */
    readonly min: readonly number[],
    /** Number of rows seen, NaN or not (sklearn `n_samples_seen_`). */
    readonly nSamplesSeen: number,
    /** Number of features (columns) seen by `fit` (sklearn `n_features_in_`). */
    readonly nFeaturesIn: number,
  ) {
    // Fresh per-feature arrays owned by this model: frozen so "immutable" holds at run time too.
    for (const a of [featureRange, dataMin, dataMax, dataRange, scale, min]) Object.freeze(a);
    Object.freeze(this);
  }
  /** x * scale + min per feature, then clipped to featureRange when `clip` is set. NaN stays NaN. */
  transform(X: MatrixLike): number[][] {
    checkArgCount(arguments.length, 1, "FittedMinMaxScaler.transform(X)", onlyXHint("transform") + " learnts never modifies its inputs, so there is no copy argument.");
    const { rows, cols, data } = checkFeatures(X, this.nFeaturesIn, "MinMaxScaler");
    const [lo, hi] = this.featureRange;
    for (let k = 0; k < data.length; k++) {
      const j = k % cols;
      let v: number;
      if (this.dataRange[j] === Infinity) v = wideForward(data[k]!, this.dataMin[j]!, this.dataMax[j]!, lo, hi);
      else {
        v = data[k]! * this.scale[j]!;
        v += this.min[j]!;
      }
      if (this.clip) v = v < lo ? lo : v > hi ? hi : v;
      data[k] = v;
    }
    return rowsOf(data, rows, cols);
  }
  /** (x - min) / scale per feature. NaN stays NaN. No clipping. */
  inverseTransform(X: MatrixLike): number[][] {
    checkArgCount(arguments.length, 1, "FittedMinMaxScaler.inverseTransform(X)", onlyXHint("inverseTransform") + " learnts never modifies its inputs, so there is no copy argument.");
    const { rows, cols, data } = checkFeatures(X, this.nFeaturesIn, "MinMaxScaler");
    const [lo, hi] = this.featureRange;
    for (let k = 0; k < data.length; k++) {
      const j = k % cols;
      data[k] = this.dataRange[j] === Infinity
        ? wideInverse(data[k]!, this.dataMin[j]!, this.dataMax[j]!, lo, hi)
        : (data[k]! - this.min[j]!) / this.scale[j]!;
    }
    return rowsOf(data, rows, cols);
  }
}

/** Position of x in [dMin, dMax] mapped to [lo, hi], for a feature whose range overflows. */
function wideForward(x: number, dMin: number, dMax: number, lo: number, hi: number): number {
  const t = (x / 2 - dMin / 2) / (dMax / 2 - dMin / 2);
  return lo + 2 * (t * (hi / 2 - lo / 2));
}

/** Inverse of {@link wideForward}. */
function wideInverse(z: number, dMin: number, dMax: number, lo: number, hi: number): number {
  const t = (z / 2 - lo / 2) / (hi / 2 - lo / 2);
  const u = dMin / 2 + t * (dMax / 2 - dMin / 2); // half of the result, cannot overflow for t in [0, 1]
  return u + u;
}
