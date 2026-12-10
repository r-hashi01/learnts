/**
 * Householder QR with column pivoting (the algorithm of LAPACK dgeqp3, with column norms recomputed
 * instead of downdated, which is simpler and never loses accuracy).
 *
 * Storage is column-major: element (i, j) of an m x n matrix is `a[i + j * m]`.
 */

export interface PivotedQR {
  readonly m: number;
  readonly n: number;
  /** R in the upper triangle (k x n, k = min(m, n)); Householder vectors below the diagonal (implicit 1 on the diagonal). */
  readonly qr: Float64Array;
  readonly tau: Float64Array;
  /** Column `j` of A P is column `perm[j]` of A. */
  readonly perm: Int32Array;
}

/** Factor A P = Q R in place on a copy of `a` (column-major, m x n). Entries should be pre-scaled to avoid overflow. */
export function pivotedQR(a: Float64Array, m: number, n: number, pivot = true): PivotedQR {
  const qr = Float64Array.from(a);
  const k = Math.min(m, n);
  const tau = new Float64Array(k);
  const perm = new Int32Array(n);
  for (let j = 0; j < n; j++) perm[j] = j;
  for (let s = 0; s < k; s++) {
    if (pivot) {
      let best = s;
      let bestNorm = -1;
      for (let j = s; j < n; j++) {
        let acc = 0;
        const off = j * m;
        for (let i = s; i < m; i++) {
          const v = qr[off + i]!;
          acc += v * v;
        }
        if (acc > bestNorm) {
          bestNorm = acc;
          best = j;
        }
      }
      if (best !== s) {
        const o1 = s * m;
        const o2 = best * m;
        for (let i = 0; i < m; i++) {
          const t = qr[o1 + i]!;
          qr[o1 + i] = qr[o2 + i]!;
          qr[o2 + i] = t;
        }
        const tp = perm[s]!;
        perm[s] = perm[best]!;
        perm[best] = tp;
      }
    }
    // Householder reflector for x = qr[s:m, s].
    const off = s * m;
    const alpha = qr[off + s]!;
    let xnorm2 = 0;
    for (let i = s + 1; i < m; i++) {
      const v = qr[off + i]!;
      xnorm2 += v * v;
    }
    if (xnorm2 === 0) {
      tau[s] = 0; // H = I; R(s,s) = alpha, sign kept
      continue;
    }
    const beta = -Math.sign(alpha || 1) * Math.hypot(alpha, Math.sqrt(xnorm2));
    tau[s] = (beta - alpha) / beta;
    const scale = 1 / (alpha - beta);
    for (let i = s + 1; i < m; i++) qr[off + i]! *= scale;
    qr[off + s] = beta;
    const t = tau[s]!;
    for (let j = s + 1; j < n; j++) {
      const oj = j * m;
      let w = qr[oj + s]!;
      for (let i = s + 1; i < m; i++) w += qr[off + i]! * qr[oj + i]!;
      w *= t;
      qr[oj + s]! -= w;
      for (let i = s + 1; i < m; i++) qr[oj + i]! -= w * qr[off + i]!;
    }
  }
  return { m, n, qr, tau, perm };
}

/** Overwrite the length-m vector `v` with Q^T v. */
export function applyQt(f: PivotedQR, v: Float64Array): void {
  const { m, n, qr, tau } = f;
  const k = Math.min(m, n);
  for (let s = 0; s < k; s++) applyReflector(qr, m, s, tau[s]!, v);
}

/** Overwrite the length-m vector `v` with Q v. */
export function applyQ(f: PivotedQR, v: Float64Array): void {
  const { m, n, qr, tau } = f;
  const k = Math.min(m, n);
  for (let s = k - 1; s >= 0; s--) applyReflector(qr, m, s, tau[s]!, v);
}

function applyReflector(qr: Float64Array, m: number, s: number, t: number, v: Float64Array): void {
  if (t === 0) return;
  const off = s * m;
  let w = v[s]!;
  for (let i = s + 1; i < m; i++) w += qr[off + i]! * v[i]!;
  w *= t;
  v[s]! -= w;
  for (let i = s + 1; i < m; i++) v[i]! -= w * qr[off + i]!;
}

/** The k x n upper-trapezoidal factor R as a dense column-major k x n matrix. */
export function extractR(f: PivotedQR): Float64Array {
  const { m, n, qr } = f;
  const k = Math.min(m, n);
  const r = new Float64Array(k * n);
  for (let j = 0; j < n; j++) for (let i = 0; i <= Math.min(j, k - 1); i++) r[i + j * k] = qr[i + j * m]!;
  return r;
}
