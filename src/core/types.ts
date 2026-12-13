/**
 * Public input/output types shared by every module.
 *
 * Inputs are accepted in the shapes TypeScript users already have:
 * - a vector is any `ArrayLike<number>` (`number[]`, `Float64Array`, any typed array);
 * - a matrix is an array of rows (`number[][]`, `Float64Array[]`, ...) or a row-major {@link DenseMatrix}.
 *
 * Outputs are plain `number[]` / `number[][]` so they serialize, spread and compare without surprises.
 */

/** A 1-D numeric input. */
export type VectorLike = ArrayLike<number>;

/** A row-major dense matrix. `data.length === rows * cols`. Element (i, j) is `data[i * cols + j]`. */
export interface DenseMatrix {
  /** Number of rows (samples), an integer >= 0. */
  readonly rows: number;
  /** Number of columns (features), an integer >= 0. */
  readonly cols: number;
  /** The values in row-major order; length `rows * cols`. */
  readonly data: Float64Array;
}

/** A 2-D numeric input: an array of equal-length rows, or a {@link DenseMatrix}. */
export type MatrixLike = ReadonlyArray<ArrayLike<number>> | DenseMatrix;

/** A class label. Labels are compared with `===`; numeric and string labels are never mixed. */
export type Label = string | number;

/** Something detected during `fit` that did not stop it but that the caller should know about. */
export interface FitWarning {
  /** Stable, machine-readable code. */
  readonly code: "convergence" | "rank-deficient" | "ill-conditioned" | "constant-feature" | "separation" | (string & {});
  /** Human-readable explanation, usually with a remedy. Wording may change between versions; match on `code`. */
  readonly message: string;
}
