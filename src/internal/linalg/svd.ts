/**
 * Thin SVD by QR preconditioning followed by one-sided (Hestenes) Jacobi, the approach of LAPACK
 * dgejsv / dgesvj. One-sided Jacobi computes small singular values to high relative accuracy for
 * matrices that are well conditioned up to column scaling, which matters for designs whose columns
 * have very different magnitudes.
 *
 * Storage is column-major: element (i, j) of an m x n matrix is `a[i + j * m]`.
 */
import { applyQ, applyQt, extractR, pivotedQR } from "./qr.js";

const EPS = 2.220446049250313e-16;

export interface ThinSVD {
  readonly m: number;
  readonly n: number;
  /** k = min(m, n). */
  readonly k: number;
  /** Singular values, descending, length k. */
  readonly s: Float64Array;
  /** Right singular vectors, column-major n x k. */
  readonly V: Float64Array;
  /** Returns z with z[j] = s[j] * (u_j . y) for a length-m vector y, computed without dividing by s[j]. */
  readonly scaledUty: (y: Float64Array) => Float64Array;
  /** False if Jacobi did not reach orthogonality within the sweep limit (not observed in practice). */
  readonly converged: boolean;
}

/** One-sided Jacobi on the columns of G (r x c, column-major), accumulating rotations into V (c x c). */
function jacobi(G: Float64Array, r: number, c: number, V: Float64Array): boolean {
  const tol = Math.max(1, Math.sqrt(r)) * EPS;
  for (let sweep = 0; sweep < 80; sweep++) {
    let rotated = false;
    for (let i = 0; i < c - 1; i++) {
      const oi = i * r;
      for (let j = i + 1; j < c; j++) {
        const oj = j * r;
        let alpha = 0;
        let beta = 0;
        let gamma = 0;
        for (let t = 0; t < r; t++) {
          const gi = G[oi + t]!;
          const gj = G[oj + t]!;
          alpha += gi * gi;
          beta += gj * gj;
          gamma += gi * gj;
        }
        if (alpha === 0 || beta === 0 || Math.abs(gamma) <= tol * Math.sqrt(alpha) * Math.sqrt(beta)) continue;
        rotated = true;
        const zeta = (beta - alpha) / (2 * gamma);
        const tn = (zeta >= 0 ? 1 : -1) / (Math.abs(zeta) + Math.sqrt(1 + zeta * zeta));
        const cs = 1 / Math.sqrt(1 + tn * tn);
        const sn = cs * tn;
        for (let t = 0; t < r; t++) {
          const gi = G[oi + t]!;
          const gj = G[oj + t]!;
          G[oi + t] = cs * gi - sn * gj;
          G[oj + t] = sn * gi + cs * gj;
        }
        const vi = i * c;
        const vj = j * c;
        for (let t = 0; t < c; t++) {
          const a = V[vi + t]!;
          const b = V[vj + t]!;
          V[vi + t] = cs * a - sn * b;
          V[vj + t] = sn * a + cs * b;
        }
      }
    }
    if (!rotated) return true;
  }
  return false;
}

/** Sort Jacobi output columns by norm, descending. Returns norms and the permuted G and W. */
function sortColumns(G: Float64Array, r: number, c: number, W: Float64Array) {
  const norms = new Float64Array(c);
  for (let j = 0; j < c; j++) {
    let acc = 0;
    for (let t = 0; t < r; t++) acc += G[j * r + t]! ** 2;
    norms[j] = Math.sqrt(acc);
  }
  const order = Array.from({ length: c }, (_, j) => j).sort((a, b) => norms[b]! - norms[a]!);
  const s = new Float64Array(c);
  const Gs = new Float64Array(r * c);
  const Ws = new Float64Array(c * c);
  order.forEach((src, dst) => {
    s[dst] = norms[src]!;
    Gs.set(G.subarray(src * r, src * r + r), dst * r);
    Ws.set(W.subarray(src * c, src * c + c), dst * c);
  });
  return { s, Gs, Ws };
}

function identity(c: number): Float64Array {
  const I = new Float64Array(c * c);
  for (let i = 0; i < c; i++) I[i * c + i] = 1;
  return I;
}

/**
 * Thin SVD of a column-major m x n matrix. Entries should be pre-scaled to a moderate range
 * (for example by a power of two) to avoid overflow in sums of squares.
 */
export function thinSVD(a: Float64Array, m: number, n: number): ThinSVD {
  if (m >= n) {
    // A P = Q R, R = Ug S W^T  =>  A = (Q Ug) S (P W)^T.
    const f = pivotedQR(a, m, n);
    const G = extractR(f); // n x n
    const W = identity(n);
    const converged = jacobi(G, n, n, W);
    const { s, Gs, Ws } = sortColumns(G, n, n, W);
    const V = new Float64Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) V[f.perm[i]! + j * n] = Ws[i + j * n]!;
    const scaledUty = (y: Float64Array): Float64Array => {
      const c = Float64Array.from(y);
      applyQt(f, c);
      const z = new Float64Array(n);
      for (let j = 0; j < n; j++) {
        let acc = 0;
        for (let i = 0; i < n; i++) acc += Gs[i + j * n]! * c[i]!;
        z[j] = acc;
      }
      return z;
    };
    return { m, n, k: n, s, V, scaledUty, converged };
  }
  // m < n: factor B = A^T (n x m): B P = Q R  =>  A = P R^T Q^T, R^T = Ug S W^T  =>  A = (P Ug) S (Q W)^T.
  const b = new Float64Array(n * m);
  for (let j = 0; j < n; j++) for (let i = 0; i < m; i++) b[j + i * n] = a[i + j * m]!;
  const f = pivotedQR(b, n, m);
  const R = extractR(f); // m x m
  const G = new Float64Array(m * m);
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) G[i + j * m] = R[j + i * m]!;
  const W = identity(m);
  const converged = jacobi(G, m, m, W);
  const { s, Gs, Ws } = sortColumns(G, m, m, W);
  const V = new Float64Array(n * m);
  const col = new Float64Array(n);
  for (let j = 0; j < m; j++) {
    col.fill(0);
    for (let i = 0; i < m; i++) col[i] = Ws[i + j * m]!;
    applyQ(f, col);
    V.set(col, j * n);
  }
  const scaledUty = (y: Float64Array): Float64Array => {
    const z = new Float64Array(m);
    for (let j = 0; j < m; j++) {
      let acc = 0;
      for (let i = 0; i < m; i++) acc += Gs[i + j * m]! * y[f.perm[i]!]!;
      z[j] = acc;
    }
    return z;
  };
  return { m, n, k: m, s, V, scaledUty, converged };
}
