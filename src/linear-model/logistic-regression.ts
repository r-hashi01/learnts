import { ValidationError, withDefault, checkOptions, describeValue, checkArgCount, onlyXHint, paramsObjectHint } from "../core/errors.js";
import { checkSameLength, toDense, uniqueLabels } from "../core/matrix.js";
import type { FitWarning, Label, MatrixLike } from "../core/types.js";
import { fitLogistic } from "../internal/solvers.js";
import { toClassLabels } from "../metrics/_labels.js";
import { pairwiseSum } from "../metrics/_numeric.js";
import { accuracyScore } from "../metrics/classification.js";
import { checkBoolean, checkPredictX, freezeWarnings, linearScores } from "./_common.js";

/** Hyperparameters of {@link LogisticRegression} (sklearn `LogisticRegression(...)`). Omitted fields take their defaults; unknown keys are rejected. */
export interface LogisticRegressionParams {
  /** "l2" (default) or "none" (sklearn `penalty=None`; `C` is then ignored). */
  readonly penalty?: "l2" | "none" | undefined;
  /** Inverse regularization strength, > 0 (Infinity means no penalty). Default 1. */
  readonly C?: number | undefined;
  /** Fit an (unpenalized) intercept. Default true. */
  readonly fitIntercept?: boolean | undefined;
  /** Maximum solver iterations, integer >= 0. Default 100. */
  readonly maxIter?: number | undefined;
  /**
   * Gradient tolerance, >= 0. Default 1e-4. Accepted for scikit-learn compatibility, but it does not stop the solver
   * early: the Newton solver always runs to the optimum at floating-point precision (typically 5-10 iterations), so
   * results do not depend on `tol`. It is used only when the line search stalls before that floor: such a fit counts
   * as converged if max |gradient| of scikit-learn's objective is <= tol. Reaching `maxIter` is never converged.
   */
  readonly tol?: number | undefined;
}

/** scikit-learn options LogisticRegression does not have, keyed by lower-case name without `_`. */
const LOGISTIC_UNSUPPORTED: Readonly<Record<string, string>> = {
  solver: "LogisticRegression has one built-in solver (Newton's method with a line search), which solves the same problem as sklearn's default lbfgs.",
  multiclass: "3 or more classes always use the multinomial (softmax) model, sklearn's default; one-vs-rest is not implemented.",
  classweight: "class weights are not implemented.",
  dual: "only the primal problem is solved.",
  interceptscaling: "it only matters for sklearn's liblinear solver; the intercept is fitted directly.",
  l1ratio: 'only penalty "l2" and "none" are implemented (no elastic net).',
  warmstart: "every fit starts from zero coefficients.",
  verbose: "learnts never prints; read the fitted model's warnings instead.",
  njobs: "learnts runs single-threaded and has no parallelism option.",
  randomstate: "the solver is deterministic and uses no randomness.",
};

/**
 * Logistic regression classifier (sklearn `LogisticRegression` with the default lbfgs semantics):
 * L2-penalized (or unpenalized) maximum likelihood, one sigmoid for 2 classes, multinomial softmax for
 * 3 or more. Labels are strings or integer numbers; non-integer numeric labels are rejected, as sklearn
 * does for continuous targets. The optimizer differs from sklearn's lbfgs, so coefficients agree only to
 * the solver tolerance; compare predictions and probabilities.
 */
export class LogisticRegression {
  /** "l2" or "none" (sklearn `penalty`; `None` is "none"). Default "l2". */
  readonly penalty: "l2" | "none";
  /** Inverse regularization strength (sklearn `C`), > 0; ignored when penalty is "none". Default 1. */
  readonly C: number;
  /** Whether an intercept is fitted (sklearn `fit_intercept`). Default true. */
  readonly fitIntercept: boolean;
  /** Maximum solver iterations (sklearn `max_iter`), integer >= 0. Default 100. */
  readonly maxIter: number;
  /** Gradient tolerance (sklearn `tol`), >= 0. Default 1e-4. Does not stop the solver early; see `LogisticRegressionParams.tol`. */
  readonly tol: number;
  constructor(params: LogisticRegressionParams = {}) {
    checkArgCount(arguments.length, 1, "new LogisticRegression(params)", paramsObjectHint("new LogisticRegression({ C: 0.5, maxIter: 200 })"));
    checkOptions(params, "LogisticRegression", ["penalty", "C", "fitIntercept", "maxIter", "tol"], LOGISTIC_UNSUPPORTED, "params");
    if ((params.penalty as unknown) === null) {
      throw new ValidationError('penalty must not be null; use "none" for no penalty (sklearn penalty=None), or omit it for "l2".');
    }
    const penalty = withDefault(params.penalty, "l2", "penalty");
    if (penalty !== "l2" && penalty !== "none") throw new ValidationError(`penalty must be "l2" or "none"; got ${JSON.stringify(penalty)}.`);
    const C = withDefault(params.C, 1, "C");
    if (typeof C !== "number" || Number.isNaN(C) || C <= 0) throw new ValidationError(`C must be a number > 0; got ${describeValue(C)}.`);
    const maxIter = withDefault(params.maxIter, 100, "maxIter");
    if (typeof maxIter !== "number" || !Number.isInteger(maxIter) || maxIter < 0) {
      throw new ValidationError(`maxIter must be an integer >= 0; got ${describeValue(maxIter)}.`);
    }
    const tol = withDefault(params.tol, 1e-4, "tol");
    if (typeof tol !== "number" || !Number.isFinite(tol) || tol < 0) throw new ValidationError(`tol must be a finite number >= 0; got ${describeValue(tol)}.`);
    this.penalty = penalty;
    this.C = C;
    this.fitIntercept = checkBoolean(withDefault(params.fitIntercept, true, "fitIntercept"), "fitIntercept");
    this.maxIter = maxIter;
    this.tol = tol;
    Object.freeze(this);
  }
  /** Fit on labels `y`. The label type is carried into the fitted model: `predict` returns the same type. */
  fit<L extends Label>(X: MatrixLike, y: ReadonlyArray<L>): FittedLogisticRegression<L>;
  /** Fit on numeric labels given as any numeric array (e.g. `Float64Array`); `predict` returns numbers. */
  fit(X: MatrixLike, y: ArrayLike<number>): FittedLogisticRegression<number>;
  fit(X: MatrixLike, y: ReadonlyArray<Label> | ArrayLike<number>): FittedLogisticRegression<Label> {
    checkArgCount(arguments.length, 2, "LogisticRegression.fit(X, y)", "fit takes no sampleWeight in learnts 0.2 (scikit-learn: fit(X, y, sample_weight)), so weighted fitting is not available; hyperparameters go to the constructor, e.g. new LogisticRegression({ C: 0.5, maxIter: 200 }).");
    const M = toDense(X, "X");
    const labels = toClassLabels<Label>(y, "y");
    checkSameLength({ length: M.rows }, labels, "X", "y");
    const classes = uniqueLabels(labels);
    if (classes.length < 2) {
      throw new ValidationError(
        `This solver needs samples of at least 2 classes in the data, but the data contains only one class: ${JSON.stringify(classes[0])}.`,
      );
    }
    const index = new Map<Label, number>();
    classes.forEach((c, k) => index.set(c, k));
    const yIndex = Int32Array.from(labels, (l) => index.get(l)!);
    const r = fitLogistic(M, yIndex, classes.length, {
      C: this.penalty === "none" ? Infinity : this.C,
      fitIntercept: this.fitIntercept,
      maxIter: this.maxIter,
      tol: this.tol,
    });
    const { rows: k, cols: p, data } = r.coef;
    const expectedRows = classes.length === 2 ? 1 : classes.length;
    if (k !== expectedRows || p !== M.cols || r.intercept.length !== expectedRows) {
      throw new Error(`learnts internal error: solver returned coef ${k}x${p} / intercept ${r.intercept.length} for ${classes.length} classes and ${M.cols} features.`);
    }
    const coef = Object.freeze(Array.from({ length: k }, (_, i) => Object.freeze(Array.from(data.subarray(i * p, (i + 1) * p)))));
    const warnings = [...r.warnings];
    if (!r.converged && !warnings.some((w) => w.code === "convergence")) {
      warnings.push({ code: "convergence", message: `The solver did not converge in maxIter=${this.maxIter} iterations. Increase maxIter or scale the data.` });
    }
    const params: FittedLogisticRegression<Label>["params"] = Object.freeze({
      penalty: this.penalty, C: this.C, fitIntercept: this.fitIntercept, maxIter: this.maxIter, tol: this.tol,
    });
    return new FittedLogisticRegression<Label>(
      params, Object.freeze(classes), coef, Object.freeze(Array.from(r.intercept)), r.nIter, r.converged, M.cols, freezeWarnings(warnings),
    );
  }
}

/** A fitted LogisticRegression. Immutable. Constructed only by {@link LogisticRegression.fit}. */
export class FittedLogisticRegression<L extends Label> {
  /** @internal */
  constructor(
    /** The resolved hyperparameters (defaults filled in). */
    readonly params: { readonly [K in keyof LogisticRegressionParams]-?: Exclude<LogisticRegressionParams[K], undefined> },
    /** Sorted class labels (sklearn `classes_`). */
    readonly classes: readonly L[],
    /** Shape (1, nFeatures) for binary, (nClasses, nFeatures) otherwise (sklearn `coef_`). */
    readonly coef: readonly (readonly number[])[],
    /** Length 1 for binary, nClasses otherwise (sklearn `intercept_`). */
    readonly intercept: readonly number[],
    /** Solver iterations (sklearn `n_iter_[0]`). */
    readonly nIter: number,
    /** True when the solver reached the optimum (floating-point floor); false, with a `convergence` warning, otherwise (e.g. maxIter reached). */
    readonly converged: boolean,
    /** Number of features (columns) seen by `fit` (sklearn `n_features_in_`). */
    readonly nFeaturesIn: number,
    /**
     * Conditions detected by `fit` that did not stop it (e.g. `convergence`, `separation`); empty when there are none. Frozen.
     * sklearn has no such attribute: it emits Python warnings, if anything.
     */
    readonly warnings: readonly FitWarning[],
  ) {
    Object.freeze(this);
  }

  /** Scores per row and class (row-major nSamples x coef.length). */
  private scores(X: MatrixLike): { s: Float64Array[]; n: number } {
    const M = checkPredictX(X, this.nFeaturesIn, "LogisticRegression");
    return { s: this.coef.map((c, k) => linearScores(M, c, this.intercept[k]!)), n: M.rows };
  }

  /**
   * Shape (nSamples) for binary (the log-odds of `classes[1]`), (nSamples, nClasses) otherwise
   * (sklearn `decision_function`).
   */
  decisionFunction(X: MatrixLike): number[] | number[][] {
    checkArgCount(arguments.length, 1, "FittedLogisticRegression.decisionFunction(X)", onlyXHint("decisionFunction"));
    const { s, n } = this.scores(X);
    if (s.length === 1) return Array.from(s[0]!);
    return Array.from({ length: n }, (_, i) => s.map((col) => col[i]!));
  }

  /** Class probabilities; columns follow `classes`. Binary: [1 - p, p] with p = 1 / (1 + exp(-d)); otherwise softmax. */
  predictProba(X: MatrixLike): number[][] {
    checkArgCount(arguments.length, 1, "FittedLogisticRegression.predictProba(X)", onlyXHint("predictProba"));
    const { s, n } = this.scores(X);
    const out: number[][] = new Array(n);
    if (s.length === 1) {
      const d = s[0]!;
      for (let i = 0; i < n; i++) {
        const p = 1 / (1 + Math.exp(-d[i]!));
        out[i] = [1 - p, p];
      }
      return out;
    }
    const k = s.length;
    const row = new Float64Array(k);
    for (let i = 0; i < n; i++) {
      let max = -Infinity;
      for (let c = 0; c < k; c++) if (s[c]![i]! > max) max = s[c]![i]!;
      for (let c = 0; c < k; c++) row[c] = Math.exp(s[c]![i]! - max);
      const total = pairwiseSum(row);
      out[i] = Array.from(row, (v) => v / total);
    }
    return out;
  }

  /** log(predictProba(X)), as sklearn (entries can be -Infinity when a probability underflows to 0). */
  predictLogProba(X: MatrixLike): number[][] {
    checkArgCount(arguments.length, 1, "FittedLogisticRegression.predictLogProba(X)", onlyXHint("predictLogProba"));
    return this.predictProba(X).map((r) => r.map(Math.log));
  }

  /** Binary: `classes[1]` where the decision is > 0, else `classes[0]`. Otherwise the first class with the highest score. */
  predict(X: MatrixLike): L[] {
    checkArgCount(arguments.length, 1, "FittedLogisticRegression.predict(X)", onlyXHint("predict"));
    const { s, n } = this.scores(X);
    const out: L[] = new Array(n);
    if (s.length === 1) {
      for (let i = 0; i < n; i++) out[i] = this.classes[s[0]![i]! > 0 ? 1 : 0]!;
      return out;
    }
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let c = 1; c < s.length; c++) if (s[c]![i]! > s[best]![i]!) best = c;
      out[i] = this.classes[best]!;
    }
    return out;
  }

  /** Mean accuracy on (X, y) (sklearn `score`). */
  score(X: MatrixLike, y: ReadonlyArray<L> | (L extends number ? ArrayLike<number> : never)): number {
    checkArgCount(arguments.length, 2, "FittedLogisticRegression.score(X, y)", "score takes no sampleWeight in learnts 0.2; for a weighted score use accuracyScore(y, fitted.predict(X), { sampleWeight }).");
    return accuracyScore<Label>(y as ReadonlyArray<Label>, this.predict(X));
  }
}
