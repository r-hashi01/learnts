/** Centering and scaling helpers shared by the least-squares solvers. */

/** A power of two close to 1 / maxAbs (1 when maxAbs is 0), so scaling by it is exact. */
export function pow2ScaleFor(maxAbs: number): number {
  if (!(maxAbs > 0) || !Number.isFinite(maxAbs)) return 1;
  const e = Math.floor(Math.log2(maxAbs));
  return Math.pow(2, -Math.max(-1000, Math.min(1000, e)));
}

/** Mean of `n` values read by `at(i)`, computed as a sum of x_i / n plus one correction pass (no overflow). */
export function robustMean(n: number, at: (i: number) => number): number {
  const first = at(0);
  let constant = true;
  for (let i = 1; i < n && constant; i++) if (at(i) !== first) constant = false;
  if (constant) return first; // exact, so the centered column is exactly zero
  let m = 0;
  for (let i = 0; i < n; i++) m += at(i) / n;
  let corr = 0;
  for (let i = 0; i < n; i++) corr += (at(i) - m) / n;
  return m + corr;
}

export interface CenteredDesign {
  /** Column-major n x p (centered when fitIntercept). */
  readonly A: Float64Array;
  /** Column means as unevaluated sums xMean[j] + xMeanLo[j] (see `centerInPlace`); zeros without an intercept. */
  readonly xMean: Float64Array;
  readonly xMeanLo: Float64Array;
  /** Columns whose values are all identical. */
  readonly constantColumns: readonly number[];
}

/**
 * Second centering pass on `out[off .. off + n)`, which holds x_i - hi for hi = fl(mean): subtracts and returns
 * lo = mean(x_i - hi). The mean of x is hi + lo to about eps * |lo|.
 *
 * Why: a double hi carries an error of up to eps * |mean| / 2. When the mean is much larger than the spread s of the
 * values (mean / s ~ 1e10), that error is a constant shift of the centered column of relative size eps * |mean| / s,
 * far above eps, and it moves least-squares coefficients by up to ~1% without entering any perturbation bound
 * (7 points x = 2^30 + k 2^-22 with exact coefficients [3, -2] gave [2.967, -2.010]). The differences x_i - hi are
 * exact whenever hi is within a factor of 2 of x_i (Sterbenz), so lo is computed to working precision and the
 * remaining error is a relative perturbation of size ~eps of the centered values, which the bound covers.
 */
export function centerInPlace(out: Float64Array, off: number, n: number): number {
  let lo = 0;
  for (let i = 0; i < n; i++) lo += out[off + i]! / n;
  if (lo !== 0) for (let i = 0; i < n; i++) out[off + i]! -= lo;
  return lo;
}

export function centeredDesign(data: Float64Array, n: number, p: number, fitIntercept: boolean): CenteredDesign {
  const A = new Float64Array(n * p);
  const xMean = new Float64Array(p);
  const xMeanLo = new Float64Array(p);
  const constantColumns: number[] = [];
  for (let j = 0; j < p; j++) {
    const first = data[j]!;
    let constant = true;
    for (let i = 1; i < n && constant; i++) if (data[i * p + j] !== first) constant = false;
    if (constant) constantColumns.push(j);
    const m = fitIntercept ? robustMean(n, (i) => data[i * p + j]!) : 0;
    xMean[j] = m;
    const off = j * n;
    for (let i = 0; i < n; i++) A[off + i] = data[i * p + j]! - m;
    if (fitIntercept && !constant) xMeanLo[j] = centerInPlace(A, off, n);
  }
  return { A, xMean, xMeanLo, constantColumns };
}

/** max |v_i|; NaN if any entry is NaN (so finiteness checks on the result catch it). */
export function maxAbsOf(v: Float64Array): number {
  let m = 0;
  for (let i = 0; i < v.length; i++) {
    const a = Math.abs(v[i]!);
    if (a > m) m = a;
    else if (a !== a) return NaN;
  }
  return m;
}

export function norm2(v: Float64Array): number {
  const s = maxAbsOf(v);
  if (s === 0 || !Number.isFinite(s)) return s;
  let acc = 0;
  for (let i = 0; i < v.length; i++) acc += (v[i]! / s) ** 2;
  return s * Math.sqrt(acc);
}
