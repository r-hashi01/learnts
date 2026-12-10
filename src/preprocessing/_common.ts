/** Internal helpers shared by the scalers. Not public API. */
import { ValidationError } from "../core/errors.js";
import { toDense } from "../core/matrix.js";
import type { DenseMatrix, MatrixLike } from "../core/types.js";

/** Validate X for transform / inverseTransform (NaN allowed, as sklearn) and check the feature count. */
export function checkFeatures(X: MatrixLike, nFeaturesIn: number, who: string): DenseMatrix {
  const M = toDense(X, "X", { allowNaN: true });
  if (M.cols !== nFeaturesIn) {
    throw new ValidationError(`X has ${M.cols} features, but ${who} is expecting ${nFeaturesIn} features as input.`);
  }
  return M;
}

export function rowsOf(data: Float64Array, rows: number, cols: number): number[][] {
  const out: number[][] = new Array(rows);
  for (let i = 0; i < rows; i++) out[i] = Array.from(data.subarray(i * cols, (i + 1) * cols));
  return out;
}

/** sklearn `_handle_zeros_in_scale` default rule: scales below 10 * eps are treated as 1. */
export const TEN_EPS = 10 * Number.EPSILON;
