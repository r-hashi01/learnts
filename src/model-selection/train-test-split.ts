import { ValidationError, withDefault, checkOptions, describeValue, checkArgCount, optionsObjectHint } from "../core/errors.js";
import { checkSameLength, toDense, toLabels, uniqueLabels } from "../core/matrix.js";
import type { Label, MatrixLike, VectorLike } from "../core/types.js";
import { RandomState } from "./_mt19937.js";

/**
 * Options of {@link trainTestSplit} / {@link trainTestSplitIndices} (sklearn `train_test_split`).
 *
 * Sizes: a number strictly between 0 and 1 is a fraction of the samples (test rounds up, train rounds
 * down, as sklearn); an integer >= 1 is an absolute count. JavaScript has no int/float distinction,
 * so `1` always means "1 sample" (in sklearn, `1.0` is an invalid fraction and `1` is one sample).
 */
export interface TrainTestSplitOptions {
  /** Fraction in (0, 1) or absolute count of test samples. Default 0.25 when trainSize is also unset; otherwise the complement of trainSize. */
  readonly testSize?: number | undefined;
  /** Fraction in (0, 1) or absolute count of train samples. Default: the complement of testSize. */
  readonly trainSize?: number | undefined;
  /**
   * Integer seed in [0, 2^32 - 1]. With a seed the split is reproducible and identical to sklearn's
   * `train_test_split(..., random_state=seed)` (same indices in the same order, with or without
   * `stratify`); see {@link trainTestSplitIndices}. Omit for a non-reproducible split.
   */
  readonly randomState?: number | undefined;
  /** Shuffle before splitting. Default true. With false, train is the first rows and test the next ones. */
  readonly shuffle?: boolean | undefined;
  /**
   * Class labels (one per sample) to stratify on; requires `shuffle`. Every class needs at least 2
   * members, and both sets need at least as many samples as there are classes (as sklearn).
   */
  readonly stratify?: ReadonlyArray<Label> | VectorLike | undefined;
}

const SPLIT_OPTIONS = ["testSize", "trainSize", "randomState", "shuffle", "stratify"] as const;

/** Row indices chosen by {@link trainTestSplitIndices}. Train and test are disjoint. */
export interface SplitIndices {
  /** Indices of the train rows, in selection order (with `shuffle`, sklearn's order; not sorted). */
  readonly train: number[];
  /** Indices of the test rows, in selection order (with `shuffle`, sklearn's order; not sorted). */
  readonly test: number[];
}

function describe(v: number | undefined): string {
  return v === undefined ? "None" : String(v);
}

/** sklearn `_validate_shuffle_split` with the JS reading of sizes (fraction in (0, 1), else integer count). */
function resolveSizes(n: number, testSize: number | undefined, trainSize: number | undefined): { nTrain: number; nTest: number } {
  const kind = (v: number | undefined, name: string): "f" | "i" | undefined => {
    if (v === undefined) return undefined;
    if (typeof v !== "number" || !Number.isFinite(v)) throw new ValidationError(`${name} must be a finite number; got ${describeValue(v)}.`);
    if (v > 0 && v < 1) return "f";
    if (Number.isInteger(v) && v >= 1 && v < n) return "i";
    throw new ValidationError(
      `${name}=${v} should be either positive and smaller than the number of samples ${n} or a float in the (0, 1) range.`,
    );
  };
  if (testSize === undefined && trainSize === undefined) testSize = 0.25;
  const tk = kind(testSize, "testSize");
  const rk = kind(trainSize, "trainSize");
  if (tk === "f" && rk === "f" && testSize! + trainSize! > 1) {
    throw new ValidationError(`The sum of testSize and trainSize = ${testSize! + trainSize!}, should be in the (0, 1) range. Reduce testSize and/or trainSize.`);
  }
  let nTest = tk === "f" ? Math.ceil(testSize! * n) : tk === "i" ? testSize! : Number.NaN;
  let nTrain = rk === "f" ? Math.floor(trainSize! * n) : rk === "i" ? trainSize! : Number.NaN;
  if (trainSize === undefined) nTrain = n - nTest;
  else if (testSize === undefined) nTest = n - nTrain;
  if (nTrain + nTest > n) {
    throw new ValidationError(`The sum of trainSize and testSize = ${nTrain + nTest}, should be smaller than the number of samples ${n}. Reduce testSize and/or trainSize.`);
  }
  if (nTrain === 0) {
    throw new ValidationError(
      `With nSamples=${n}, testSize=${describe(testSize)} and trainSize=${describe(trainSize)}, the resulting train set will be empty. Adjust any of the aforementioned parameters.`,
    );
  }
  return { nTrain, nTest };
}

function makeRng(randomState: number | undefined): RandomState {
  if (randomState === undefined) return new RandomState(Math.floor(Math.random() * 4294967296));
  if (typeof randomState !== "number" || !Number.isInteger(randomState) || randomState < 0 || randomState > 4294967295) {
    throw new ValidationError(`randomState must be an integer in [0, 2^32 - 1]; got ${describeValue(randomState)}.`);
  }
  return new RandomState(randomState);
}

/** sklearn `_approximate_mode`: integer allocation of nDraws proportional to classCounts, ties broken by `rng`. */
function approximateMode(classCounts: readonly number[], nDraws: number, rng: RandomState): number[] {
  let total = 0;
  for (const c of classCounts) total += c;
  const continuous = classCounts.map((c) => (c / total) * nDraws);
  const floored = continuous.map(Math.floor);
  let flooredSum = 0;
  for (const f of floored) flooredSum += f;
  let needToAdd = Math.trunc(nDraws - flooredSum);
  if (needToAdd > 0) {
    const remainder = continuous.map((c, i) => c - floored[i]!);
    const values = [...new Set(remainder)].sort((a, b) => b - a);
    for (const value of values) {
      const inds: number[] = [];
      remainder.forEach((r, i) => { if (r === value) inds.push(i); });
      const addNow = Math.min(inds.length, needToAdd);
      const perm = rng.permutation(inds.length); // RandomState.choice(inds, addNow, replace=False)
      for (let k = 0; k < addNow; k++) floored[inds[perm[k]!]!]! += 1;
      needToAdd -= addNow;
      if (needToAdd === 0) break;
    }
  }
  return floored;
}

function stratifiedIndices(labels: Label[], nTrain: number, nTest: number, rng: RandomState): SplitIndices {
  const classes = uniqueLabels(labels);
  const nClasses = classes.length;
  const pos = new Map<Label, number>();
  classes.forEach((c, k) => pos.set(c, k));
  // np.split(np.argsort(y_indices, kind="mergesort"), ...): each class's sample indices in input order.
  const classIndices: number[][] = classes.map(() => []);
  labels.forEach((l, i) => classIndices[pos.get(l)!]!.push(i));
  const classCounts = classIndices.map((a) => a.length);
  if (Math.min(...classCounts) < 2) {
    throw new ValidationError(
      "The least populated class in stratify has only 1 member, which is too few. The minimum number of groups for any class cannot be less than 2.",
    );
  }
  if (nTrain < nClasses) throw new ValidationError(`The train size = ${nTrain} should be greater or equal to the number of classes = ${nClasses}.`);
  if (nTest < nClasses) throw new ValidationError(`The test size = ${nTest} should be greater or equal to the number of classes = ${nClasses}.`);
  const nI = approximateMode(classCounts, nTrain, rng);
  const remaining = classCounts.map((c, i) => c - nI[i]!);
  const tI = approximateMode(remaining, nTest, rng);
  const train: number[] = [];
  const test: number[] = [];
  for (let i = 0; i < nClasses; i++) {
    const perm = rng.permutation(classCounts[i]!);
    const idx = perm.map((p) => classIndices[i]![p]!);
    for (let k = 0; k < nI[i]!; k++) train.push(idx[k]!);
    for (let k = nI[i]!; k < nI[i]! + tI[i]!; k++) test.push(idx[k]!);
  }
  return { train: rng.shuffle(train), test: rng.shuffle(test) };
}

/**
 * Compute train/test indices for `nSamples` rows (the index part of sklearn `train_test_split`).
 * Use this to split data of any shape.
 *
 * Reproducibility guarantee: for an integer `randomState`, the result is deterministic and equal to
 * the indices sklearn (>= 0.24, checked against 1.6.1 with numpy's legacy `RandomState`) selects for
 * the same sizes, `shuffle` and `stratify`: this is a port of numpy's MT19937 seeding, `permutation`
 * and the `ShuffleSplit` / `StratifiedShuffleSplit` algorithms, not just a seeded shuffle. For
 * `stratify`, the class order is numpy's sorted order (numbers ascending, strings by Unicode code
 * point). Without `randomState` the split
 * is seeded from `Math.random()` and is not reproducible.
 */
export function trainTestSplitIndices(nSamples: number, options: TrainTestSplitOptions = {}): SplitIndices {
  checkArgCount(arguments.length, 2, "trainTestSplitIndices(nSamples, options)", optionsObjectHint("trainTestSplitIndices(nSamples, { testSize: 0.25, randomState: 0 })"));
  checkOptions(options, "trainTestSplitIndices", SPLIT_OPTIONS);
  if (typeof nSamples !== "number" || !Number.isInteger(nSamples) || nSamples < 0) {
    throw new ValidationError(`nSamples must be a non-negative integer; got ${describeValue(nSamples)}.`);
  }
  const shuffle = withDefault(options.shuffle, true, "shuffle");
  if (typeof shuffle !== "boolean") throw new ValidationError(`shuffle must be a boolean; got ${describeValue(shuffle)}.`);
  let strat: Label[] | undefined;
  if (options.stratify !== undefined) {
    strat = toLabels<Label>(options.stratify, "stratify");
    if (strat.length !== nSamples) throw new ValidationError(`stratify has ${strat.length} labels but there are ${nSamples} samples.`);
  }
  const { nTrain, nTest } = resolveSizes(nSamples, options.testSize, options.trainSize);
  if (!shuffle) {
    if (strat !== undefined) throw new ValidationError("Stratified train/test split is not implemented for shuffle=false.");
    if (options.randomState !== undefined) makeRng(options.randomState); // validate only
    return {
      train: Array.from({ length: nTrain }, (_, i) => i),
      test: Array.from({ length: nTest }, (_, i) => nTrain + i),
    };
  }
  const rng = makeRng(options.randomState);
  if (strat !== undefined) return stratifiedIndices(strat, nTrain, nTest, rng);
  const perm = rng.permutation(nSamples);
  return { test: perm.slice(0, nTest), train: perm.slice(nTest, nTest + nTrain) };
}

/** Message for a third array passed to trainTestSplit, as to scikit-learn's `train_test_split(*arrays)`. */
const MORE_ARRAYS_HINT =
  "trainTestSplit splits one X and one y (scikit-learn's train_test_split takes any number of arrays); to split more arrays the same way, " +
  "call trainTestSplitIndices(nSamples, options) and index every array with the returned train and test indices.";

/** Result of {@link trainTestSplit}: sklearn's `X_train, X_test, y_train, y_test`, as new arrays. */
export interface XYSplit<Y> {
  /** Rows of X at the train indices, (nTrain, nFeatures). */
  readonly XTrain: number[][];
  /** Rows of X at the test indices, (nTest, nFeatures). */
  readonly XTest: number[][];
  /** Entries of y at the train indices (length nTrain), in the same order as XTrain. */
  readonly yTrain: Y[];
  /** Entries of y at the test indices (length nTest), in the same order as XTest. */
  readonly yTest: Y[];
}

/**
 * Split features and targets into random train and test subsets (sklearn `train_test_split(X, y, ...)`).
 * Rows are selected with {@link trainTestSplitIndices}; with an integer `randomState` the four outputs
 * equal sklearn's. NaN in X is allowed (rows are only copied); Infinity is rejected like everywhere
 * else in learnts. `y` may hold labels or numeric targets (finite).
 */
export function trainTestSplit<L extends Label>(X: MatrixLike, y: ReadonlyArray<L>, options?: TrainTestSplitOptions): XYSplit<L>;
/**
 * Split features and numeric targets (any numeric array, e.g. `Float64Array`) into random train and test
 * subsets (sklearn `train_test_split(X, y, ...)`); `yTrain` / `yTest` are `number[]`. Rows are chosen by
 * {@link trainTestSplitIndices}, so with an integer `randomState` the outputs equal sklearn's.
 */
export function trainTestSplit(X: MatrixLike, y: VectorLike, options?: TrainTestSplitOptions): XYSplit<number>;
export function trainTestSplit(X: MatrixLike, y: ReadonlyArray<Label> | VectorLike, options: TrainTestSplitOptions = {}): XYSplit<Label> {
  checkArgCount(arguments.length, 3, "trainTestSplit(X, y, options)", `${MORE_ARRAYS_HINT} ${optionsObjectHint("trainTestSplit(X, y, { testSize: 0.25, randomState: 0 })")}`);
  if (Array.isArray(options) || ArrayBuffer.isView(options)) {
    throw new ValidationError(`options must be an object, got an array. ${MORE_ARRAYS_HINT}`);
  }
  checkOptions(options, "trainTestSplit", SPLIT_OPTIONS);
  const M = toDense(X, "X", { allowNaN: true, minRows: 0 });
  const yy = toLabels<Label>(y, "y");
  checkSameLength({ length: M.rows }, yy, "X", "y");
  const { train, test } = trainTestSplitIndices(M.rows, options);
  const rowsAt = (idx: number[]) => idx.map((i) => Array.from(M.data.subarray(i * M.cols, (i + 1) * M.cols)));
  return { XTrain: rowsAt(train), XTest: rowsAt(test), yTrain: train.map((i) => yy[i]!), yTest: test.map((i) => yy[i]!) };
}
