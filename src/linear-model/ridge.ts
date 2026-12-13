import { ValidationError, withDefault, checkOptions, describeValue, checkArgCount, onlyXHint, paramsObjectHint } from "../core/errors.js";
import { checkSameLength, toDense, toVector } from "../core/matrix.js";
import type { FitWarning, MatrixLike, VectorLike } from "../core/types.js";
import { fitRidge } from "../internal/solvers.js";
import { r2Score } from "../metrics/regression.js";
import { checkBoolean, checkPredictX, freezeWarnings, linearScores } from "./_common.js";

/** Hyperparameters of {@link Ridge} (sklearn `Ridge(...)`). Omitted fields take their defaults; unknown keys are rejected. */
export interface RidgeParams {
  /** L2 penalty strength, finite and >= 0. Default 1. */
  readonly alpha?: number | undefined;
  /** Fit an (unpenalized) intercept. Default true. */
  readonly fitIntercept?: boolean | undefined;
}

/** Linear least squares with an L2 penalty `alpha * ||coef||^2` (sklearn `Ridge`; the intercept is not penalized). */
export class Ridge {
  /** L2 penalty strength (sklearn `alpha`), finite and >= 0. Default 1. */
  readonly alpha: number;
  /** Whether an intercept is fitted (sklearn `fit_intercept`). Default true. */
  readonly fitIntercept: boolean;
  constructor(params: RidgeParams = {}) {
    checkArgCount(arguments.length, 1, "new Ridge(params)", paramsObjectHint("new Ridge({ alpha: 0.5 })"));
    checkOptions(params, "Ridge", ["alpha", "fitIntercept"], {
      copyx: "learnts never modifies its inputs; every call already works on a copy.",
      solver: "Ridge always uses its own direct solver (there is no solver choice).",
      maxiter: "Ridge is solved directly, without iterations.",
      tol: "Ridge is solved directly, without iterations.",
      positive: "non-negative coefficients are not implemented.",
      randomstate: "the solver is deterministic and uses no randomness.",
    }, "params");
    const alpha = withDefault(params.alpha, 1, "alpha");
    if (typeof alpha !== "number" || !Number.isFinite(alpha) || alpha < 0) {
      throw new ValidationError(`alpha must be a finite number >= 0; got ${describeValue(alpha)}.`);
    }
    this.alpha = alpha;
    this.fitIntercept = checkBoolean(withDefault(params.fitIntercept, true, "fitIntercept"), "fitIntercept");
    Object.freeze(this);
  }
  /** `X`: (nSamples, nFeatures), finite. `y`: length nSamples, finite. */
  fit(X: MatrixLike, y: VectorLike): FittedRidge {
    checkArgCount(arguments.length, 2, "Ridge.fit(X, y)", "fit takes no sampleWeight in learnts 0.2 (scikit-learn: fit(X, y, sample_weight)), so weighted fitting is not available; hyperparameters go to the constructor, e.g. new Ridge({ alpha: 0.5 }).");
    const M = toDense(X, "X");
    const yv = toVector(y, "y");
    checkSameLength({ length: M.rows }, yv, "X", "y");
    const r = fitRidge(M, yv, { alpha: this.alpha, fitIntercept: this.fitIntercept });
    return new FittedRidge(this.alpha, this.fitIntercept, Object.freeze(Array.from(r.coef)), r.intercept, M.cols, freezeWarnings(r.warnings));
  }
}

/** A fitted Ridge. Immutable. Constructed only by {@link Ridge.fit}. */
export class FittedRidge {
  /** @internal */
  constructor(
    /** The `alpha` this model was fitted with. */
    readonly alpha: number,
    /** The `fitIntercept` this model was fitted with. */
    readonly fitIntercept: boolean,
    /** sklearn `coef_` (length nFeatures). */
    readonly coef: readonly number[],
    /** sklearn `intercept_` (0 when fitIntercept is false). */
    readonly intercept: number,
    /** Number of features (columns) seen by `fit` (sklearn `n_features_in_`). */
    readonly nFeaturesIn: number,
    /**
     * Conditions detected by `fit` that did not stop it (e.g. `ill-conditioned`, `constant-feature`); empty when there are none. Frozen.
     * sklearn has no such attribute: it emits Python warnings, if anything.
     */
    readonly warnings: readonly FitWarning[],
  ) {
    Object.freeze(this);
  }
  /** X @ coef + intercept. Throws ValidationError when X does not have nFeaturesIn columns. */
  predict(X: MatrixLike): number[] {
    checkArgCount(arguments.length, 1, "FittedRidge.predict(X)", onlyXHint("predict"));
    return Array.from(linearScores(checkPredictX(X, this.nFeaturesIn, "Ridge"), this.coef, this.intercept));
  }
  /** R^2 on (X, y) (sklearn `score`). */
  score(X: MatrixLike, y: VectorLike): number {
    checkArgCount(arguments.length, 2, "FittedRidge.score(X, y)", "score takes no sampleWeight in learnts 0.2; for a weighted score use r2Score(y, fitted.predict(X), { sampleWeight }).");
    return r2Score(y, this.predict(X));
  }
}
