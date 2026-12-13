import { withDefault, checkOptions, checkArgCount, onlyXHint, paramsObjectHint } from "../core/errors.js";
import { checkSameLength, toDense, toVector } from "../core/matrix.js";
import type { FitWarning, MatrixLike, VectorLike } from "../core/types.js";
import { fitLeastSquares } from "../internal/solvers.js";
import { r2Score } from "../metrics/regression.js";
import { checkBoolean, checkPredictX, freezeWarnings, linearScores } from "./_common.js";

/** Hyperparameters of {@link LinearRegression} (sklearn `LinearRegression(...)`). Omitted fields take their defaults; unknown keys are rejected. */
export interface LinearRegressionParams {
  /** Fit an intercept. Default true. */
  readonly fitIntercept?: boolean | undefined;
}

/**
 * Ordinary least squares (sklearn `LinearRegression`). When the design matrix is rank-deficient the
 * minimum-norm solution is returned, as sklearn (`scipy.linalg.lstsq`) does, and a `rank-deficient`
 * warning is recorded in `FittedLinearRegression.warnings`.
 */
export class LinearRegression {
  /** Whether an intercept is fitted (sklearn `fit_intercept`). Default true. */
  readonly fitIntercept: boolean;
  constructor(params: LinearRegressionParams = {}) {
    checkArgCount(arguments.length, 1, "new LinearRegression(params)", paramsObjectHint("new LinearRegression({ fitIntercept: false })"));
    checkOptions(params, "LinearRegression", ["fitIntercept"], {
      copyx: "learnts never modifies its inputs; every call already works on a copy.",
      njobs: "learnts runs single-threaded and has no parallelism option.",
      positive: "non-negative coefficients are not implemented.",
    }, "params");
    this.fitIntercept = checkBoolean(withDefault(params.fitIntercept, true, "fitIntercept"), "fitIntercept");
    Object.freeze(this);
  }
  /** `X`: (nSamples, nFeatures), finite. `y`: length nSamples, finite. */
  fit(X: MatrixLike, y: VectorLike): FittedLinearRegression {
    checkArgCount(arguments.length, 2, "LinearRegression.fit(X, y)", "fit takes no sampleWeight in learnts 0.2 (scikit-learn: fit(X, y, sample_weight)), so weighted fitting is not available; hyperparameters go to the constructor, e.g. new LinearRegression({ fitIntercept: false }).");
    const M = toDense(X, "X");
    const yv = toVector(y, "y");
    checkSameLength({ length: M.rows }, yv, "X", "y");
    const r = fitLeastSquares(M, yv, { fitIntercept: this.fitIntercept });
    return new FittedLinearRegression(
      this.fitIntercept, Object.freeze(Array.from(r.coef)), r.intercept, r.rank,
      Object.freeze(Array.from(r.singularValues)), M.cols, freezeWarnings(r.warnings),
    );
  }
}

/** A fitted LinearRegression. Immutable. Constructed only by {@link LinearRegression.fit}. */
export class FittedLinearRegression {
  /** @internal */
  constructor(
    /** The `fitIntercept` this model was fitted with. */
    readonly fitIntercept: boolean,
    /** sklearn `coef_` (length nFeatures). */
    readonly coef: readonly number[],
    /** sklearn `intercept_` (0 when fitIntercept is false). */
    readonly intercept: number,
    /** sklearn `rank_` */
    readonly rank: number,
    /** sklearn `singular_` */
    readonly singularValues: readonly number[],
    /** Number of features (columns) seen by `fit` (sklearn `n_features_in_`). */
    readonly nFeaturesIn: number,
    /**
     * Conditions detected by `fit` that did not stop it (e.g. `rank-deficient`, `ill-conditioned`); empty when there are none. Frozen.
     * sklearn has no such attribute: it emits Python warnings, if anything.
     */
    readonly warnings: readonly FitWarning[],
  ) {
    Object.freeze(this);
  }
  /** X @ coef + intercept. Throws ValidationError when X does not have nFeaturesIn columns. */
  predict(X: MatrixLike): number[] {
    checkArgCount(arguments.length, 1, "FittedLinearRegression.predict(X)", onlyXHint("predict"));
    return Array.from(linearScores(checkPredictX(X, this.nFeaturesIn, "LinearRegression"), this.coef, this.intercept));
  }
  /** Coefficient of determination R^2 on (X, y) (sklearn `score`, i.e. `r2Score(y, predict(X))`). */
  score(X: MatrixLike, y: VectorLike): number {
    checkArgCount(arguments.length, 2, "FittedLinearRegression.score(X, y)", "score takes no sampleWeight in learnts 0.2; for a weighted score use r2Score(y, fitted.predict(X), { sampleWeight }).");
    return r2Score(y, this.predict(X));
  }
}
