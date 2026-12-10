import { readFileSync } from "node:fs";
import type { DenseMatrix } from "../../src/core/types.js";

export function dense(rows: ArrayLike<number>[]): DenseMatrix {
  const r = rows.length;
  const c = rows[0]!.length;
  const data = new Float64Array(r * c);
  rows.forEach((row, i) => data.set(Array.from(row), i * c));
  return { rows: r, cols: c, data };
}

/** Deterministic standard normals (Park-Miller + Box-Muller). */
export function rng(seed: number): { normal: () => number; uniform: () => number } {
  let s = seed % 2147483647 || 1;
  const uniform = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  return { uniform, normal: () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform()) };
}

export function randomMatrix(n: number, p: number, seed: number): DenseMatrix {
  const g = rng(seed);
  return { rows: n, cols: p, data: Float64Array.from({ length: n * p }, g.normal) };
}

/** max |a - b| / max |b| */
export function relErr(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < b.length; i++) {
    num = Math.max(num, Math.abs(a[i]! - b[i]!));
    den = Math.max(den, Math.abs(b[i]!));
  }
  return den === 0 ? num : num / den;
}

export interface LsFixture {
  name: string;
  X: number[][];
  y: number[];
  fitIntercept: boolean;
  coef: number[];
  intercept: number;
  rank: number;
  singular: number[];
  ridge: Record<string, { coef: number[]; intercept: number }>;
}
export interface LogitFixture {
  name: string;
  X: number[][];
  y: number[];
  C: number | "inf";
  fitIntercept: boolean;
  coef: number[][];
  intercept: number[];
  proba: number[][];
  lbfgsProba: number[][];
}
export const fixture = JSON.parse(readFileSync(new URL("./fixtures/sklearn-1.6.1.json", import.meta.url), "utf8")) as {
  ls: LsFixture[];
  logit: LogitFixture[];
};

/** Predicted probabilities from a LogisticFit-shaped result. */
export function probaOf(X: DenseMatrix, coef: DenseMatrix, intercept: Float64Array, nClasses: number): number[][] {
  const out: number[][] = [];
  const p = X.cols;
  for (let i = 0; i < X.rows; i++) {
    const scores: number[] = [];
    for (let k = 0; k < coef.rows; k++) {
      let e = intercept[k]!;
      for (let j = 0; j < p; j++) e += coef.data[k * p + j]! * X.data[i * p + j]!;
      scores.push(e);
    }
    if (nClasses === 2) {
      const s = 1 / (1 + Math.exp(-scores[0]!));
      out.push([1 - s, s]);
    } else {
      const m = Math.max(...scores);
      const z = scores.map((v) => Math.exp(v - m));
      const t = z.reduce((a, b) => a + b, 0);
      out.push(z.map((v) => v / t));
    }
  }
  return out;
}
