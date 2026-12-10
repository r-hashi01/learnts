/**
 * Cholesky factorization of a symmetric positive definite matrix (row-major d x d, upper triangle read).
 */

/**
 * Factor A = L L^T into a new array (L in the lower triangle, row-major).
 * Returns null when a pivot is not safely positive, i.e. A is not numerically positive definite:
 * pivot <= `relTol` * A(j, j) (a test invariant under diagonal scaling).
 */
export function cholesky(a: Float64Array, d: number, relTol = 0): Float64Array | null {
  const L = new Float64Array(d * d);
  for (let j = 0; j < d; j++) {
    let s = a[j * d + j]!;
    const floor = relTol * Math.abs(s);
    const oj = j * d;
    for (let k = 0; k < j; k++) s -= L[oj + k]! * L[oj + k]!;
    if (!(s > floor) || !Number.isFinite(s)) return null;
    const ljj = Math.sqrt(s);
    L[oj + j] = ljj;
    for (let i = j + 1; i < d; i++) {
      const oi = i * d;
      let t = a[j * d + i]!; // A(j, i) from the upper triangle == A(i, j)
      for (let k = 0; k < j; k++) t -= L[oi + k]! * L[oj + k]!;
      L[oi + j] = t / ljj;
    }
  }
  return L;
}

/** Solve (L L^T) x = b, overwriting b with x. */
export function choleskySolve(L: Float64Array, d: number, b: Float64Array): void {
  for (let i = 0; i < d; i++) {
    let t = b[i]!;
    const oi = i * d;
    for (let k = 0; k < i; k++) t -= L[oi + k]! * b[k]!;
    b[i] = t / L[oi + i]!;
  }
  for (let i = d - 1; i >= 0; i--) {
    let t = b[i]!;
    for (let k = i + 1; k < d; k++) t -= L[k * d + i]! * b[k]!;
    b[i] = t / L[i * d + i]!;
  }
}
