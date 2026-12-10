/**
 * Internal helpers that reproduce numpy's floating-point evaluation order, so that results agree with
 * scikit-learn to the last few ulps instead of only "approximately". Not part of the public API.
 *
 * numpy sums a contiguous 1-D run (a vector, or a `(n, 1)` column) with pairwise summation, but sums
 * a C-ordered `(n, p)` matrix with `p >= 2` along axis 0 row by row (plain left-to-right accumulation
 * per column). Both orders are reproduced here; which one applies is decided by the caller.
 */

/** numpy's `pairwise_sum` (numpy/_core/src/umath/loops_utils.h.src), for `n` values at `a[start + k * stride]`. */
export function pairwiseSum(a: ArrayLike<number>, start = 0, n = a.length - start, stride = 1): number {
  if (n < 8) {
    let res = 0;
    for (let k = 0; k < n; k++) res += a[start + k * stride]!;
    return res;
  }
  if (n <= 128) {
    let r0 = a[start]!, r1 = a[start + stride]!, r2 = a[start + 2 * stride]!, r3 = a[start + 3 * stride]!;
    let r4 = a[start + 4 * stride]!, r5 = a[start + 5 * stride]!, r6 = a[start + 6 * stride]!, r7 = a[start + 7 * stride]!;
    const end = n - (n % 8);
    let i = 8;
    for (; i < end; i += 8) {
      const b = start + i * stride;
      r0 += a[b]!; r1 += a[b + stride]!; r2 += a[b + 2 * stride]!; r3 += a[b + 3 * stride]!;
      r4 += a[b + 4 * stride]!; r5 += a[b + 5 * stride]!; r6 += a[b + 6 * stride]!; r7 += a[b + 7 * stride]!;
    }
    let res = ((r0 + r1) + (r2 + r3)) + ((r4 + r5) + (r6 + r7));
    for (; i < n; i++) res += a[start + i * stride]!;
    return res;
  }
  let n2 = Math.floor(n / 2);
  n2 -= n2 % 8;
  return pairwiseSum(a, start, n2, stride) + pairwiseSum(a, start + n2 * stride, n - n2, stride);
}

/**
 * Per-column sums of a row-major `rows x cols` matrix in numpy's order for `X.sum(axis=0)` on a
 * C-contiguous array: pairwise when `cols === 1`, row-by-row accumulation otherwise.
 * `skipNaN` treats NaN as 0 (`np.nansum`).
 */
export function columnSums(data: ArrayLike<number>, rows: number, cols: number, skipNaN = false): Float64Array {
  const out = new Float64Array(cols);
  if (cols === 1) {
    if (!skipNaN) out[0] = pairwiseSum(data, 0, rows, 1);
    else {
      const tmp = new Float64Array(rows);
      for (let i = 0; i < rows; i++) { const v = data[i]!; tmp[i] = Number.isNaN(v) ? 0 : v; }
      out[0] = pairwiseSum(tmp);
    }
    return out;
  }
  for (let i = 0; i < rows; i++) {
    const base = i * cols;
    for (let j = 0; j < cols; j++) {
      const v = data[base + j]!;
      out[j] = out[j]! + (skipNaN && Number.isNaN(v) ? 0 : v);
    }
  }
  return out;
}

/** `np.average(a, weights=w)` for 1-D `a` (pairwise sums). Throws `onZero()` when the weights sum to zero. */
export function weightedMean(a: ArrayLike<number>, w: ArrayLike<number> | undefined, onZero: () => never): number {
  const n = a.length;
  if (w === undefined) return pairwiseSum(a) / n;
  const prod = new Float64Array(n);
  for (let i = 0; i < n; i++) prod[i] = a[i]! * w[i]!;
  const scale = pairwiseSum(w);
  if (scale === 0) onZero();
  return pairwiseSum(prod) / scale;
}
