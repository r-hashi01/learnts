import { ValidationError, withDefault, checkOptions, describeValue, checkArgCount, optionsObjectHint } from "../core/errors.js";
import { checkSameLength, toVector, uniqueLabels } from "../core/matrix.js";
import type { Label, VectorLike } from "../core/types.js";
import { checkLabelsOption, checkSameLabelKind, toClassLabels } from "./_labels.js";
import { ldexp, pairwiseSum, rescaleExponent, scaleByPow2, weightedMean } from "./_numeric.js";

/** Labels accepted by classification metrics: an array of labels, or any numeric array for numeric labels. */
export type LabelsLike<L extends Label> = ReadonlyArray<L> | (L extends number ? ArrayLike<number> : never);

interface Targets<L extends Label> {
  readonly yt: L[];
  readonly yp: L[];
  /** Weights divided by 2^wExp (see below). */
  readonly w: Float64Array | undefined;
  /**
   * Power-of-two exponent the weights were divided by (0 for ordinary weights). Weights beyond ~1e+-75
   * are rescaled so weighted counts cannot overflow (sklearn returns NaN for, e.g., accuracy with
   * weights of 1e308). Ratios need no correction; weighted counts are multiplied back by 2^wExp.
   */
  readonly wExp: number;
}

/**
 * sklearn `_check_targets` for 1-D labels: same length, same label kind, no continuous (non-integer
 * numeric) labels. Sample weights must be finite and of the same length.
 */
function checkTargets<L extends Label>(yTrue: LabelsLike<L>, yPred: LabelsLike<L>, sampleWeight: VectorLike | undefined): Targets<L> {
  const yt = toClassLabels<L>(yTrue, "yTrue");
  const yp = toClassLabels<L>(yPred, "yPred");
  checkSameLength(yt, yp, "yTrue", "yPred");
  checkSameLabelKind(yt, yp, "yTrue", "yPred");
  let w: Float64Array | undefined;
  if (sampleWeight !== undefined) {
    w = toVector(sampleWeight, "sampleWeight");
    checkSameLength(yt, w, "yTrue", "sampleWeight");
  }
  const wExp = w === undefined ? 0 : rescaleExponent(w);
  if (w !== undefined) scaleByPow2(w, wExp);
  return { yt, yp, w, wExp };
}

function zeroWeights(): never {
  throw new ValidationError("sampleWeight sums to zero; the weighted average is undefined.");
}

/** Options of {@link accuracyScore} (sklearn `accuracy_score` keyword arguments). Unknown keys are rejected. */
export interface AccuracyOptions {
  /** Return the fraction (default true) or the count (weighted count with `sampleWeight`) of correct predictions. */
  readonly normalize?: boolean | undefined;
  /** Finite per-sample weights. Weights summing to 0 throw a `ValidationError` when `normalize` is true. */
  readonly sampleWeight?: VectorLike | undefined;
}

/**
 * Accuracy (sklearn `accuracy_score`). Empty input returns `NaN` with `normalize: true` (as sklearn)
 * and 0 with `normalize: false`.
 */
export function accuracyScore<L extends Label>(yTrue: LabelsLike<L>, yPred: LabelsLike<L>, options: AccuracyOptions = {}): number {
  checkArgCount(arguments.length, 3, "accuracyScore(yTrue, yPred, options)", optionsObjectHint("accuracyScore(yTrue, yPred, { normalize: false, sampleWeight })"));
  checkOptions(options, "accuracyScore", ["normalize", "sampleWeight"]);
  const normalize = withDefault(options.normalize, true, "normalize");
  if (typeof normalize !== "boolean") throw new ValidationError(`normalize must be a boolean; got ${describeValue(normalize)}.`);
  const { yt, yp, w, wExp } = checkTargets(yTrue, yPred, options.sampleWeight);
  const n = yt.length;
  const score = new Float64Array(n);
  for (let i = 0; i < n; i++) score[i] = yt[i] === yp[i] ? 1 : 0;
  if (normalize) {
    if (w === undefined && n === 0) return Number.NaN;
    return weightedMean(score, w, zeroWeights);
  }
  if (w === undefined) return pairwiseSum(score);
  let s = 0;
  for (let i = 0; i < n; i++) s += score[i]! * w[i]!;
  return ldexp(s, wExp);
}

/**
 * Averaging of precision / recall / F1 (sklearn `average`; `average: null` gives one score per label).
 * "binary" (default): the score of `posLabel` only. "micro": from counts summed over labels.
 * "macro": unweighted mean over labels. "weighted": mean weighted by each label's support (true count).
 */
export type Average = "binary" | "micro" | "macro" | "weighted";

/**
 * Options of {@link precisionScore}, {@link recallScore} and {@link f1Score} (sklearn keyword arguments),
 * besides `average`, which those functions take next to these. Unknown keys are rejected.
 */
export interface PrfOptions<L extends Label> {
  /**
   * Labels to report (average null) or average over (micro / macro / weighted), in this order. May
   * include labels absent from the data. Default: sorted union of yTrue and yPred. Ignored for
   * average "binary" (as sklearn). Duplicates are rejected.
   */
  readonly labels?: ReadonlyArray<L> | undefined;
  /**
   * Positive class for average "binary". Default 1 (as sklearn), so string labels need an explicit
   * `posLabel` whenever both classes are present. Ignored by the other averages.
   */
  readonly posLabel?: L | undefined;
  /** Finite per-sample weights. */
  readonly sampleWeight?: VectorLike | undefined;
  /**
   * Value when the metric is 0/0. Default 0 (sklearn's default "warn" also yields 0; learnts never
   * prints). With "nan", undefined per-label values are excluded from macro / weighted averages, as sklearn.
   */
  readonly zeroDivision?: 0 | 1 | "nan" | undefined;
}

/** `average: null` returns one score per label; any other average (default "binary") returns one number. */
export type PrfResult<A> = A extends null ? number[] : number;

type Metric = "precision" | "recall" | "f1";
const AVERAGES: ReadonlyArray<Average | null> = [null, "binary", "micro", "macro", "weighted"];

function prfDivide(num: Float64Array, den: Float64Array, zd: number): Float64Array {
  const out = new Float64Array(num.length);
  for (let i = 0; i < num.length; i++) out[i] = den[i] === 0 ? zd : num[i]! / den[i]!;
  return out;
}

/** sklearn `_nanaverage`: NaN entries are ignored; zero total weight falls back to the plain mean. */
function nanAverage(a: Float64Array, weights: Float64Array | undefined): number {
  if (a.length === 0) return Number.NaN;
  const keep: number[] = [];
  for (let i = 0; i < a.length; i++) if (!Number.isNaN(a[i]!)) keep.push(i);
  if (keep.length === 0) return Number.NaN;
  if (weights === undefined) {
    const filled = new Float64Array(a.length);
    for (let i = 0; i < a.length; i++) filled[i] = Number.isNaN(a[i]!) ? 0 : a[i]!;
    return pairwiseSum(filled) / keep.length;
  }
  const av = Float64Array.from(keep, (i) => a[i]!);
  const wv = Float64Array.from(keep, (i) => weights[i]!);
  if (pairwiseSum(wv) === 0) return pairwiseSum(av) / av.length;
  return weightedMean(av, wv, zeroWeights);
}

const PRF_OPTIONS = ["average", "labels", "posLabel", "sampleWeight", "zeroDivision"] as const;
const PRF_NAMES: Readonly<Record<Metric, string>> = { precision: "precisionScore", recall: "recallScore", f1: "f1Score" };

function prf<L extends Label>(
  metric: Metric,
  yTrue: LabelsLike<L>,
  yPred: LabelsLike<L>,
  options: (PrfOptions<L> & { readonly average?: Average | null | undefined }) | undefined,
): number | number[] {
  checkOptions(options, PRF_NAMES[metric], PRF_OPTIONS);
  const opts = options === undefined ? {} : options;
  const average = opts.average === undefined ? "binary" : opts.average;
  if (!AVERAGES.includes(average)) {
    throw new ValidationError(`average must be one of null, "binary", "micro", "macro", "weighted"; got ${JSON.stringify(average)}.`);
  }
  const zdOpt = withDefault(opts.zeroDivision, 0, "zeroDivision");
  if (zdOpt !== 0 && zdOpt !== 1 && zdOpt !== "nan") throw new ValidationError(`zeroDivision must be 0, 1 or "nan"; got ${JSON.stringify(zdOpt)}.`);
  const zd = zdOpt === "nan" ? Number.NaN : zdOpt;
  const { yt, yp, w } = checkTargets(yTrue, yPred, opts.sampleWeight);
  const present = uniqueLabels<L>(yt, yp);
  const userLabels = opts.labels === undefined ? undefined : checkLabelsOption<L>(opts.labels, present);

  let labels: L[];
  if (average === "binary") {
    if (present.length > 2) {
      throw new ValidationError(`Target is multiclass but average="binary". Choose average null, "micro", "macro" or "weighted".`);
    }
    const posLabel = withDefault<L>(opts.posLabel, 1 as L, "posLabel");
    if (!present.includes(posLabel) && present.length >= 2) {
      throw new ValidationError(`posLabel=${JSON.stringify(posLabel)} is not a valid label. It should be one of ${JSON.stringify(present)}.`);
    }
    labels = [posLabel];
  } else {
    labels = userLabels ?? present;
  }

  // Per-label sums accumulated in sample order (np.bincount), then sklearn's multilabel confusion matrix algebra.
  const index = new Map<L, number>();
  labels.forEach((l, k) => index.set(l, k));
  const k = labels.length;
  const tpSum = new Float64Array(k);
  const predCount = new Float64Array(k);
  const trueCount = new Float64Array(k);
  for (let i = 0; i < yt.length; i++) {
    const wi = w === undefined ? 1 : w[i]!;
    const ti = index.get(yt[i]!);
    const pi = index.get(yp[i]!);
    if (ti !== undefined) trueCount[ti] = trueCount[ti]! + wi;
    if (pi !== undefined) predCount[pi] = predCount[pi]! + wi;
    if (ti !== undefined && yt[i] === yp[i]) tpSum[ti] = tpSum[ti]! + wi;
  }
  let tp = tpSum;
  let predSum = new Float64Array(k);
  let trueSum = new Float64Array(k);
  for (let j = 0; j < k; j++) {
    predSum[j] = tp[j]! + (predCount[j]! - tp[j]!); // tp + fp, exactly as sklearn forms it
    trueSum[j] = tp[j]! + (trueCount[j]! - tp[j]!); // tp + fn
  }
  if (average === "micro") {
    tp = Float64Array.of(pairwiseSum(tp));
    predSum = Float64Array.of(pairwiseSum(predSum));
    trueSum = Float64Array.of(pairwiseSum(trueSum));
  }
  let result: Float64Array;
  if (metric === "precision") result = prfDivide(tp, predSum, zd);
  else if (metric === "recall") result = prfDivide(tp, trueSum, zd);
  else {
    const num = tp.map((v) => 2 * v);
    const den = trueSum.map((v, j) => v + predSum[j]!);
    result = prfDivide(num, den, zd);
  }
  if (average === null) return Array.from(result);
  return nanAverage(result, average === "weighted" ? trueSum : undefined);
}

/** Precision tp / (tp + fp) (sklearn `precision_score`). */
export function precisionScore<L extends Label, A extends Average | null | undefined = "binary">(
  yTrue: LabelsLike<L>, yPred: LabelsLike<L>, options?: PrfOptions<L> & { readonly average?: A | undefined },
): PrfResult<A> {
  checkArgCount(arguments.length, 3, "precisionScore(yTrue, yPred, options)", optionsObjectHint("precisionScore(yTrue, yPred, { average: \"macro\", sampleWeight })"));
  return prf("precision", yTrue, yPred, options) as PrfResult<A>;
}

/** Recall tp / (tp + fn) (sklearn `recall_score`). */
export function recallScore<L extends Label, A extends Average | null | undefined = "binary">(
  yTrue: LabelsLike<L>, yPred: LabelsLike<L>, options?: PrfOptions<L> & { readonly average?: A | undefined },
): PrfResult<A> {
  checkArgCount(arguments.length, 3, "recallScore(yTrue, yPred, options)", optionsObjectHint("recallScore(yTrue, yPred, { average: \"macro\", sampleWeight })"));
  return prf("recall", yTrue, yPred, options) as PrfResult<A>;
}

/** F1 = 2 tp / (2 tp + fp + fn) (sklearn `f1_score`; 0/0 is governed by `zeroDivision`). */
export function f1Score<L extends Label, A extends Average | null | undefined = "binary">(
  yTrue: LabelsLike<L>, yPred: LabelsLike<L>, options?: PrfOptions<L> & { readonly average?: A | undefined },
): PrfResult<A> {
  checkArgCount(arguments.length, 3, "f1Score(yTrue, yPred, options)", optionsObjectHint("f1Score(yTrue, yPred, { average: \"macro\", sampleWeight })"));
  return prf("f1", yTrue, yPred, options) as PrfResult<A>;
}

/** Options of {@link confusionMatrix} (sklearn `confusion_matrix` keyword arguments). Unknown keys are rejected. */
export interface ConfusionMatrixOptions<L extends Label> {
  /**
   * Row/column label order. Default: sorted union of yTrue and yPred. Samples whose true or predicted
   * label is not listed are ignored. Must be non-empty, without duplicates, and (when yTrue is
   * non-empty) contain at least one label present in yTrue, as sklearn.
   */
  readonly labels?: ReadonlyArray<L> | undefined;
  /** Finite per-sample weights. */
  readonly sampleWeight?: VectorLike | undefined;
  /** Normalize over true rows, predicted columns, or all. Default: counts. Rows/columns summing to 0 give 0. */
  readonly normalize?: "true" | "pred" | "all" | undefined;
}

/** `np.nan_to_num`: NaN -> 0, +-Infinity -> +-Number.MAX_VALUE. */
function nanToNum(v: number): number {
  if (Number.isNaN(v)) return 0;
  if (v === Infinity) return Number.MAX_VALUE;
  if (v === -Infinity) return -Number.MAX_VALUE;
  return v;
}

/** Rows are true labels, columns are predicted labels, both in `labels` order (sklearn `confusion_matrix`). */
export function confusionMatrix<L extends Label>(yTrue: LabelsLike<L>, yPred: LabelsLike<L>, options: ConfusionMatrixOptions<L> = {}): number[][] {
  checkArgCount(arguments.length, 3, "confusionMatrix(yTrue, yPred, options)", optionsObjectHint("confusionMatrix(yTrue, yPred, { labels: [1, 0], normalize: \"true\" })"));
  checkOptions(options, "confusionMatrix", ["labels", "sampleWeight", "normalize"]);
  const normalize = options.normalize;
  if (normalize !== undefined && normalize !== "true" && normalize !== "pred" && normalize !== "all") {
    throw new ValidationError(`normalize must be "true", "pred", "all" or undefined; got ${JSON.stringify(normalize)}.`);
  }
  const { yt, yp, w, wExp } = checkTargets(yTrue, yPred, options.sampleWeight);
  let labels: L[];
  if (options.labels === undefined) labels = uniqueLabels<L>(yt, yp);
  else {
    labels = checkLabelsOption<L>(options.labels, yt.length > 0 ? yt : yp);
    if (labels.length === 0) throw new ValidationError("labels must contain at least one label.");
    if (yt.length === 0) return labels.map(() => labels.map(() => 0));
    const inTrue = new Set<L>(yt);
    if (!labels.some((l) => inTrue.has(l))) throw new ValidationError("At least one label specified must be in yTrue.");
  }
  const k = labels.length;
  const index = new Map<L, number>();
  labels.forEach((l, j) => index.set(l, j));
  const cm = new Float64Array(k * k);
  for (let i = 0; i < yt.length; i++) {
    const ti = index.get(yt[i]!);
    const pi = index.get(yp[i]!);
    if (ti === undefined || pi === undefined) continue;
    const at = ti * k + pi;
    cm[at] = cm[at]! + (w === undefined ? 1 : w[i]!);
  }
  if (normalize === "true") {
    for (let r = 0; r < k; r++) {
      const s = pairwiseSum(cm, r * k, k, 1);
      for (let c = 0; c < k; c++) cm[r * k + c] = nanToNum(cm[r * k + c]! / s);
    }
  } else if (normalize === "pred") {
    const sums = new Float64Array(k);
    if (k === 1) sums[0] = cm[0]!;
    else for (let r = 0; r < k; r++) for (let c = 0; c < k; c++) sums[c] = sums[c]! + cm[r * k + c]!;
    for (let r = 0; r < k; r++) for (let c = 0; c < k; c++) cm[r * k + c] = nanToNum(cm[r * k + c]! / sums[c]!);
  } else if (normalize === "all") {
    const s = pairwiseSum(cm);
    for (let j = 0; j < cm.length; j++) cm[j] = nanToNum(cm[j]! / s);
  } else if (wExp !== 0) {
    for (let j = 0; j < cm.length; j++) cm[j] = ldexp(cm[j]!, wExp); // weighted counts in the caller's scale
  }
  const out: number[][] = new Array(k);
  for (let r = 0; r < k; r++) out[r] = Array.from(cm.subarray(r * k, (r + 1) * k));
  return out;
}
