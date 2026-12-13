/** Internal helpers shared by the linear estimators. Not public API. */
import { ValidationError, describeValue } from "../core/errors.js";
import { toDense } from "../core/matrix.js";
import type { DenseMatrix, FitWarning, MatrixLike } from "../core/types.js";

/** Validate X for predict-like calls (finite, as sklearn) and check the feature count seen in fit. */
export function checkPredictX(X: MatrixLike, nFeaturesIn: number, who: string): DenseMatrix {
  const M = toDense(X, "X");
  if (M.cols !== nFeaturesIn) {
    throw new ValidationError(`X has ${M.cols} features, but ${who} is expecting ${nFeaturesIn} features as input.`);
  }
  return M;
}

/** X @ coef + intercept for one coefficient vector stored at `coef[offset .. offset + cols)`. */
export function linearScores(M: DenseMatrix, coef: ArrayLike<number>, intercept: number, offset = 0): Float64Array {
  const { rows, cols, data } = M;
  const out = new Float64Array(rows);
  for (let i = 0; i < rows; i++) {
    let s = 0;
    const base = i * cols;
    for (let j = 0; j < cols; j++) s += data[base + j]! * coef[offset + j]!;
    out[i] = s + intercept;
  }
  return out;
}

export function checkBoolean(v: unknown, name: string): boolean {
  if (typeof v !== "boolean") throw new ValidationError(`${name} must be a boolean; got ${describeValue(v)}.`);
  return v;
}

export function freezeWarnings(ws: readonly FitWarning[]): readonly FitWarning[] {
  return Object.freeze(ws.map((w) => Object.freeze({ ...w })));
}
