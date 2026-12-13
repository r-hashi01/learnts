// LogisticProblem walks the rows four at a time and handles the last n mod 4 rows separately. Compare its
// objective, gradient and Hessian-vector product with a plain row-by-row evaluation of the same formulas for every
// n mod 4, binary and multinomial (K = 3, 4), with and without an intercept. Without an intercept the intercept slot
// k*q + p of class k is the first coefficient of class k + 1 (q = p), so reading or writing it there is wrong but
// stays in range for all classes but the last; only a multinomial case without an intercept exposes that.
import { describe, expect, it } from "vitest";
import { LogisticProblem } from "../../src/internal/optimize/logistic.js";
import { randomMatrix, relErr, rng } from "./helpers.js";

interface Naive {
  f: number;
  g: Float64Array;
  hv: Float64Array;
}

/** Row-by-row objective, gradient and Hessian-vector product in the problem's standardized coordinates. */
function naive(pb: LogisticProblem, X: { rows: number; cols: number; data: Float64Array }, y: Int32Array, x: Float64Array, v: Float64Array): Naive {
  const { n, p, q, K, fitIntercept, lambda, mu, sigma } = pb;
  const g = new Float64Array(pb.dim);
  const hv = new Float64Array(pb.dim);
  let loss = 0;
  for (let i = 0; i < n; i++) {
    const xi = Array.from({ length: p }, (_, j) => (X.data[i * p + j]! - mu[j]!) / sigma[j]!);
    const score = (w: Float64Array, k: number) => {
      let s = fitIntercept ? w[k * q + p]! : 0;
      for (let j = 0; j < p; j++) s += xi[j]! * w[k * q + j]!;
      return s;
    };
    const add = (out: Float64Array, k: number, c: number) => {
      for (let j = 0; j < p; j++) out[k * q + j]! += c * xi[j]!;
      if (fitIntercept) out[k * q + p]! += c;
    };
    if (K === 1) {
      const e = score(x, 0);
      const pr = 1 / (1 + Math.exp(-e));
      loss += y[i] === 1 ? Math.log1p(Math.exp(-e)) : Math.log1p(Math.exp(e));
      add(g, 0, pr - (y[i] === 1 ? 1 : 0));
      add(hv, 0, pr * (1 - pr) * score(v, 0));
    } else {
      const e = Array.from({ length: K }, (_, k) => score(x, k));
      const mx = Math.max(...e);
      const ex = e.map((t) => Math.exp(t - mx));
      const S = ex.reduce((a, b) => a + b, 0);
      const pr = ex.map((t) => t / S);
      loss += mx + Math.log(S) - e[y[i]!]!;
      const u = Array.from({ length: K }, (_, k) => score(v, k));
      const mean = pr.reduce((a, pk, k) => a + pk * u[k]!, 0);
      for (let k = 0; k < K; k++) {
        add(g, k, pr[k]! - (k === y[i] ? 1 : 0));
        add(hv, k, pr[k]! * (u[k]! - mean));
      }
    }
  }
  let pen = 0;
  for (let t = 0; t < pb.dim; t++) {
    g[t] = g[t]! / n;
    hv[t] = hv[t]! / n;
  }
  for (let k = 0; k < K; k++) {
    for (let j = 0; j < p; j++) {
      const om = lambda / (sigma[j]! * sigma[j]!);
      pen += om * x[k * q + j]! ** 2;
      g[k * q + j]! += om * x[k * q + j]!;
      hv[k * q + j]! += om * v[k * q + j]!;
    }
  }
  return { f: loss / n + 0.5 * pen, g, hv };
}

const ns = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 37, 38, 39];
const ps = [1, 2, 3, 5];
const classes = [2, 3, 4];

describe("LogisticProblem four-row blocks and the n mod 4 remainder agree with a row-by-row evaluation", () => {
  for (const nClasses of classes) {
    for (const fitIntercept of [false, true]) {
      for (const C of [0.7, Infinity]) {
        it(`nClasses=${nClasses} fitIntercept=${fitIntercept} C=${C}: n = 1..11, 37..39; p = 1, 2, 3, 5`, () => {
          let seed = 100 * nClasses + (fitIntercept ? 10 : 0) + (C === Infinity ? 1 : 0);
          for (const n of ns) {
            for (const p of ps) {
              seed++;
              const X = randomMatrix(n, p, seed);
              for (let t = 0; t < X.data.length; t++) X.data[t] = 3 * X.data[t]! + 0.5;
              const y = Int32Array.from({ length: n }, (_, i) => i % nClasses);
              const pb = new LogisticProblem(X, y, nClasses, C, fitIntercept);
              const gen = rng(seed + 7919);
              const x = Float64Array.from({ length: pb.dim }, gen.normal);
              const v = Float64Array.from({ length: pb.dim }, gen.normal);
              // The multinomial Hessian adds a shift along the class-constant directions; a class-centered v is
              // orthogonal to them, so the product is the plain Hessian's.
              if (pb.K > 1) {
                for (let a = 0; a < pb.q; a++) {
                  let s = 0;
                  for (let k = 0; k < pb.K; k++) s += v[k * pb.q + a]!;
                  for (let k = 0; k < pb.K; k++) v[k * pb.q + a]! -= s / pb.K;
                }
              }
              const g = new Float64Array(pb.dim);
              const f = pb.evaluate(x, g);
              const hv = new Float64Array(pb.dim);
              pb.hessVec(v, hv);
              const ref = naive(pb, X, y, x, v);
              const at = `n=${n} p=${p}`;
              expect(Math.abs(f - ref.f) / Math.abs(ref.f), at).toBeLessThan(1e-12);
              expect(relErr(g, ref.g), at).toBeLessThan(1e-12);
              expect(relErr(hv, ref.hv), at).toBeLessThan(1e-12);
            }
          }
        });
      }
    }
  }
});
