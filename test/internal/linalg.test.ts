import { describe, expect, it } from "vitest";
import { cholesky, choleskySolve } from "../../src/internal/linalg/cholesky.js";
import { applyQ, applyQt, pivotedQR } from "../../src/internal/linalg/qr.js";
import { thinSVD } from "../../src/internal/linalg/svd.js";
import { rng } from "./helpers.js";

function colMajor(m: number, n: number, seed: number): Float64Array {
  const g = rng(seed);
  return Float64Array.from({ length: m * n }, g.normal);
}

/** A = U diag(s) V^T with random orthogonal U, V (products of Householder reflections), column-major m x n. */
function withSingularValues(m: number, n: number, s: number[], seed: number): Float64Array {
  const g = rng(seed);
  const reflect = (dim: number) => {
    const v = Float64Array.from({ length: dim }, g.normal);
    const nv = Math.hypot(...v);
    return v.map((x) => x / nv);
  };
  const A = new Float64Array(m * n);
  for (let i = 0; i < s.length; i++) A[i + i * m] = s[i]!;
  for (let rep = 0; rep < 3; rep++) {
    const u = reflect(m); // A <- (I - 2uu^T) A
    for (let j = 0; j < n; j++) {
      let d = 0;
      for (let i = 0; i < m; i++) d += u[i]! * A[i + j * m]!;
      for (let i = 0; i < m; i++) A[i + j * m]! -= 2 * d * u[i]!;
    }
    const v = reflect(n); // A <- A (I - 2vv^T)
    for (let i = 0; i < m; i++) {
      let d = 0;
      for (let j = 0; j < n; j++) d += A[i + j * m]! * v[j]!;
      for (let j = 0; j < n; j++) A[i + j * m]! -= 2 * d * v[j]!;
    }
  }
  return A;
}

describe("pivotedQR", () => {
  it("A P = Q R with orthogonal Q and non-increasing |diag(R)|", () => {
    const m = 9;
    const n = 5;
    const A = colMajor(m, n, 3);
    const f = pivotedQR(A, m, n);
    for (let j = 0; j < n; j++) {
      const col = new Float64Array(m);
      for (let i = 0; i <= Math.min(j, m - 1); i++) col[i] = f.qr[i + j * m]!;
      applyQ(f, col);
      for (let i = 0; i < m; i++) expect(col[i]).toBeCloseTo(A[i + f.perm[j]! * m]!, 13);
    }
    for (let j = 1; j < n; j++) expect(Math.abs(f.qr[j + j * m]!)).toBeLessThanOrEqual(Math.abs(f.qr[j - 1 + (j - 1) * m]!) * (1 + 1e-12));
    const v = Float64Array.from({ length: m }, (_, i) => i + 1);
    const w = Float64Array.from(v);
    applyQt(f, w);
    applyQ(f, w);
    for (let i = 0; i < m; i++) expect(w[i]).toBeCloseTo(v[i]!, 13);
  });
});

describe("thinSVD", () => {
  for (const [m, n] of [
    [12, 5],
    [5, 12],
    [7, 7],
    [1, 4],
    [4, 1],
  ] as const) {
    it(`recovers singular values and satisfies A v_j = s_j u_j (${m}x${n})`, () => {
      const k = Math.min(m, n);
      const s = Array.from({ length: k }, (_, i) => 10 ** -i);
      const A = withSingularValues(m, n, s, m * 31 + n);
      const svd = thinSVD(A, m, n);
      // the construction itself rounds at ~eps * s_0 (normwise), so compare absolutely
      for (let i = 0; i < k; i++) expect(Math.abs(svd.s[i]! - s[i]!)).toBeLessThan(1e-14);
      // V orthonormal
      for (let a = 0; a < k; a++)
        for (let b = 0; b < k; b++) {
          let d = 0;
          for (let j = 0; j < n; j++) d += svd.V[a * n + j]! * svd.V[b * n + j]!;
          expect(d).toBeCloseTo(a === b ? 1 : 0, 12);
        }
      // scaledUty(y)_j = (A v_j) . y
      const y = colMajor(m, 1, 99);
      const z = svd.scaledUty(y);
      for (let a = 0; a < k; a++) {
        let d = 0;
        for (let i = 0; i < m; i++) {
          let av = 0;
          for (let j = 0; j < n; j++) av += A[i + j * m]! * svd.V[a * n + j]!;
          d += av * y[i]!;
        }
        expect(Math.abs(z[a]! - d)).toBeLessThan(1e-13 * Math.max(1, Math.abs(d)) * 10);
      }
    });
  }

  it("keeps high relative accuracy for graded columns (scales 1e8 .. 1e-8)", () => {
    const m = 20;
    const n = 3;
    const B = colMajor(m, n, 5);
    const scales = [1e8, 1, 1e-8];
    const A = B.map((v, idx) => v * scales[Math.floor(idx / m)]!);
    const sB = thinSVD(B, m, n).s;
    const sA = thinSVD(A, m, n).s;
    // The smallest singular value is ~1e-8 times the column-equilibrated one; relative accuracy should survive.
    expect(sA[2]! / 1e-8).toBeGreaterThan(sB[2]! * 0.01);
    expect(sA[0]!).toBeGreaterThan(1e8 * 0.5);
  });

  it("returns exact zeros for a zero matrix", () => {
    const svd = thinSVD(new Float64Array(12), 4, 3);
    expect(Array.from(svd.s)).toEqual([0, 0, 0]);
  });
});

describe("cholesky", () => {
  it("solves an SPD system and rejects an indefinite one", () => {
    const a = Float64Array.of(4, 2, 0.4, 2, 5, 1, 0.4, 1, 3);
    const L = cholesky(a, 3)!;
    const b = Float64Array.of(1, 2, 3);
    choleskySolve(L, 3, b);
    const back = [0, 1, 2].map((i) => a[i * 3]! * b[0]! + a[i * 3 + 1]! * b[1]! + a[i * 3 + 2]! * b[2]!);
    expect(back[0]).toBeCloseTo(1, 14);
    expect(back[1]).toBeCloseTo(2, 14);
    expect(back[2]).toBeCloseTo(3, 14);
    expect(cholesky(Float64Array.of(1, 2, 2, 1), 2)).toBeNull();
  });
});
