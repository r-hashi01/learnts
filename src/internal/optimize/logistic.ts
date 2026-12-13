/**
 * The objective of sklearn `LogisticRegression` (penalty "l2" or none, lbfgs formulation):
 *
 *   f(W, b) = (1/n) sum_i loss_i + (1 / (2 C n)) ||W||_F^2      (intercept b not penalized)
 *
 * with the binary logistic loss on one score vector (nClasses === 2) or the multinomial (softmax) loss
 * on nClasses score vectors. It is minimized in standardized coordinates (columns centered when there is
 * an intercept, and scaled to unit spread). That is an exact linear change of variables: the penalty is
 * rewritten as sum_j w~_j^2 / sigma_j^2, so the optimum is the same point, but the Hessian is far better
 * conditioned when columns have very different magnitudes or large offsets.
 */
import type { DenseMatrix } from "../../core/types.js";
import { cholesky, choleskySolve } from "../linalg/cholesky.js";
import type { SmoothConvexProblem } from "./newton.js";

function sigmoid(z: number): number {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const e = Math.exp(z);
  return e / (1 + e);
}

/** log(1 + exp(z)) without overflow or cancellation. */
function softplus(z: number): number {
  return z > 0 ? z + Math.log1p(Math.exp(-z)) : Math.log1p(Math.exp(z));
}

/** Rebuild the sampled-Hessian preconditioner when the iterate moved by more than this (relative, max norm). */
const SAMPLED_REBUILD = 0.3;
/** Rows of the subsample per Hessian dimension (at least 2000 rows; all rows when n is smaller). */
const SAMPLED_ROWS_PER_DIM = 15;

/** a[ao .. ao+len) . b[bo .. bo+len) with four independent accumulators (latency-bound otherwise). */
function dotAt(a: Float64Array, ao: number, b: Float64Array, bo: number, len: number): number {
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  let j = 0;
  for (; j + 3 < len; j += 4) {
    s0 += a[ao + j]! * b[bo + j]!;
    s1 += a[ao + j + 1]! * b[bo + j + 1]!;
    s2 += a[ao + j + 2]! * b[bo + j + 2]!;
    s3 += a[ao + j + 3]! * b[bo + j + 3]!;
  }
  for (; j < len; j++) s0 += a[ao + j]! * b[bo + j]!;
  return s0 + s1 + (s2 + s3);
}

/**
 * Scores of the m <= 4 rows i0 .. i0+m-1 of Xt (row-major, p columns) for K coefficient vectors stored in w (vector k at
 * k*q, its intercept at k*q+p when fitIntercept): s[r*K + k] = b_k + x~_{i0+r} . w_k. Four rows at a time share each
 * load of w, which roughly halves the time of a pass over the data (JS has no SIMD for Float64).
 */
function blockScores(
  Xt: Float64Array, p: number, i0: number, m: number, w: Float64Array, q: number, K: number, fitIntercept: boolean, s: Float64Array,
): void {
  if (m === 4) {
    const o0 = i0 * p;
    const o1 = o0 + p;
    const o2 = o1 + p;
    const o3 = o2 + p;
    for (let k = 0; k < K; k++) {
      const ok = k * q;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      for (let j = 0; j < p; j++) {
        const wj = w[ok + j]!;
        s0 += Xt[o0 + j]! * wj;
        s1 += Xt[o1 + j]! * wj;
        s2 += Xt[o2 + j]! * wj;
        s3 += Xt[o3 + j]! * wj;
      }
      const b = fitIntercept ? w[ok + p]! : 0;
      s[k] = b + s0;
      s[K + k] = b + s1;
      s[2 * K + k] = b + s2;
      s[3 * K + k] = b + s3;
    }
    return;
  }
  for (let r = 0; r < m; r++) {
    for (let k = 0; k < K; k++) {
      const ok = k * q;
      s[r * K + k] = (fitIntercept ? w[ok + p]! : 0) + dotAt(Xt, (i0 + r) * p, w, ok, p);
    }
  }
}

/** out[k*q + j] += sum_r c[r*K + k] x~_{i0+r, j} (and the intercept entry k*q+p += sum_r c[r*K + k]) for m <= 4 rows. */
function blockAccumulate(
  Xt: Float64Array, p: number, i0: number, m: number, c: Float64Array, q: number, K: number, fitIntercept: boolean, out: Float64Array,
): void {
  if (m === 4) {
    const o0 = i0 * p;
    const o1 = o0 + p;
    const o2 = o1 + p;
    const o3 = o2 + p;
    for (let k = 0; k < K; k++) {
      const ok = k * q;
      const c0 = c[k]!;
      const c1 = c[K + k]!;
      const c2 = c[2 * K + k]!;
      const c3 = c[3 * K + k]!;
      for (let j = 0; j < p; j++) out[ok + j]! += c0 * Xt[o0 + j]! + c1 * Xt[o1 + j]! + (c2 * Xt[o2 + j]! + c3 * Xt[o3 + j]!);
      if (fitIntercept) out[ok + p]! += c0 + c1 + (c2 + c3);
    }
    return;
  }
  for (let r = 0; r < m; r++) {
    const off = (i0 + r) * p;
    for (let k = 0; k < K; k++) {
      const ok = k * q;
      const cr = c[r * K + k]!;
      for (let j = 0; j < p; j++) out[ok + j]! += cr * Xt[off + j]!;
      if (fitIntercept) out[ok + p]! += cr;
    }
  }
}

export class LogisticProblem implements SmoothConvexProblem {
  readonly n: number;
  readonly p: number;
  /** Number of score vectors: 1 for binary, nClasses otherwise. */
  readonly K: number;
  /** Parameters per score vector: p (+1 with intercept). */
  readonly q: number;
  readonly dim: number;
  readonly fitIntercept: boolean;
  /** Column offsets and scales of the standardization (x~ = (x - mu) / sigma). */
  readonly mu: Float64Array;
  readonly sigma: Float64Array;
  /** Exactly constant columns (zero after centering when there is an intercept). */
  readonly constantColumns: readonly number[];
  /** Standardized design, row-major n x p. */
  readonly Xt: Float64Array;
  readonly y: Int32Array;
  readonly lambda: number;
  /** lambda / sigma_j^2: the penalty weight of standardized coefficient j. */
  private readonly omega: Float64Array;
  // Cache at the last evaluated point.
  private readonly eta: Float64Array; // n x K
  private readonly prob: Float64Array; // n x K (binary: sigmoid(eta))
  private readonly weight: Float64Array; // binary: p (1 - p)
  private nullShift = 0;
  /** max |x~_ij| (for the rounding level of the scores). */
  private readonly xtMax: number;
  /** |x~_i|^2 per sample. */
  private readonly rowSq: Float64Array;
  /** Rounding level of the scores eta at the last evaluated point: (p + 1) eps (max|x~| sum|w| + max|b|). */
  private etaRound = 0;
  /** Unpenalized sum of losses at the last evaluated point. */
  lossSum = 0;

  constructor(X: DenseMatrix, y: Int32Array, nClasses: number, C: number, fitIntercept: boolean) {
    const n = X.rows;
    const p = X.cols;
    this.n = n;
    this.p = p;
    this.K = nClasses === 2 ? 1 : nClasses;
    this.q = p + (fitIntercept ? 1 : 0);
    this.dim = this.K * this.q;
    this.fitIntercept = fitIntercept;
    this.y = y;
    this.lambda = C === Infinity ? 0 : 1 / (C * n);
    const mu = new Float64Array(p);
    const sigma = new Float64Array(p);
    const constant: number[] = [];
    const data = X.data;
    for (let j = 0; j < p; j++) {
      const first = data[j]!;
      let isConst = true;
      for (let i = 1; i < n && isConst; i++) if (data[i * p + j] !== first) isConst = false;
      if (isConst) constant.push(j);
      let m = 0;
      if (fitIntercept) {
        if (isConst) m = first;
        else {
          for (let i = 0; i < n; i++) m += data[i * p + j]! / n;
          let corr = 0;
          for (let i = 0; i < n; i++) corr += (data[i * p + j]! - m) / n;
          m += corr;
        }
      }
      let big = 0;
      for (let i = 0; i < n; i++) big = Math.max(big, Math.abs(data[i * p + j]! - m));
      let ss = 0;
      if (big > 0 && Number.isFinite(big)) for (let i = 0; i < n; i++) ss += ((data[i * p + j]! - m) / big) ** 2;
      const sd = big * Math.sqrt(ss / n);
      mu[j] = m;
      sigma[j] = sd > 0 && Number.isFinite(sd) ? sd : 1;
    }
    this.mu = mu;
    this.sigma = sigma;
    this.constantColumns = constant;
    const Xt = new Float64Array(n * p);
    for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) Xt[i * p + j] = (data[i * p + j]! - mu[j]!) / sigma[j]!;
    this.Xt = Xt;
    const rowSq = new Float64Array(n);
    for (let i = 0; i < n; i++) rowSq[i] = dotAt(Xt, i * p, Xt, i * p, p);
    this.rowSq = rowSq;
    let xtMax = 0;
    for (let i = 0; i < Xt.length; i++) xtMax = Math.max(xtMax, Math.abs(Xt[i]!));
    this.xtMax = xtMax;
    // Penalty weight of each standardized coefficient: lambda / sigma_j^2 (finite even for extreme scales).
    const omega = new Float64Array(p);
    if (this.lambda > 0) for (let j = 0; j < p; j++) omega[j] = Math.min(this.lambda / (sigma[j]! * sigma[j]!), 1e300);
    this.omega = omega;
    this.eta = new Float64Array(n * this.K);
    this.prob = new Float64Array(n * this.K);
    this.weight = new Float64Array(this.K === 1 ? n : 0);
  }

  evaluate(x: Float64Array, g: Float64Array): number {
    const { p, q, K } = this;
    if (this.lastX === null) this.lastX = new Float64Array(x.length);
    this.lastX.set(x);
    let w1 = 0;
    let bMax = 0;
    for (let k = 0; k < K; k++) {
      for (let j = 0; j < p; j++) w1 += Math.abs(x[k * q + j]!);
      if (this.fitIntercept) bMax = Math.max(bMax, Math.abs(x[k * q + p]!));
    }
    this.etaRound = (p + 1) * 2.220446049250313e-16 * (this.xtMax * w1 + bMax);
    return this.K === 1 ? this.evalBinary(x, g) : this.evalMulti(x, g);
  }

  /** Rounding level of f: each loss term moves by at most 2 |d eta| when its scores carry rounding errors. */
  roundoff(): number {
    return 2 * this.etaRound;
  }

  private evalBinary(x: Float64Array, g: Float64Array): number {
    const { n, p, q, Xt, y, eta, prob, weight, fitIntercept } = this;
    const S = new Float64Array(4);
    const R = new Float64Array(4);
    g.fill(0);
    let loss = 0;
    for (let i0 = 0; i0 < n; i0 += 4) {
      const m = Math.min(4, n - i0);
      blockScores(Xt, p, i0, m, x, q, 1, fitIntercept, S);
      for (let r = 0; r < m; r++) {
        const i = i0 + r;
        const e = S[r]!;
        eta[i] = e;
        const pos = sigmoid(e);
        const neg = sigmoid(-e);
        prob[i] = pos;
        weight[i] = pos * neg;
        if (y[i] === 1) {
          loss += softplus(-e);
          R[r] = -neg;
        } else {
          loss += softplus(e);
          R[r] = pos;
        }
      }
      blockAccumulate(Xt, p, i0, m, R, q, 1, fitIntercept, g);
    }
    this.lossSum = loss;
    let pen = 0;
    for (let j = 0; j < p; j++) {
      g[j] = g[j]! / n + this.omega[j]! * x[j]!;
      pen += this.omega[j]! * x[j]! * x[j]!;
    }
    if (this.fitIntercept) g[p] = g[p]! / n;
    return loss / n + 0.5 * pen;
  }

  private evalMulti(x: Float64Array, g: Float64Array): number {
    const { n, p, q, K, Xt, y, eta, prob, fitIntercept } = this;
    const S = new Float64Array(4 * K);
    const R = new Float64Array(4 * K);
    g.fill(0);
    let loss = 0;
    for (let i0 = 0; i0 < n; i0 += 4) {
      const m = Math.min(4, n - i0);
      blockScores(Xt, p, i0, m, x, q, K, fitIntercept, S);
      for (let r = 0; r < m; r++) {
        const i = i0 + r;
        let mx = -Infinity;
        for (let k = 0; k < K; k++) {
          const e = S[r * K + k]!;
          eta[i * K + k] = e;
          if (e > mx) mx = e;
        }
        let s = 0;
        for (let k = 0; k < K; k++) {
          const ek = Math.exp(eta[i * K + k]! - mx);
          prob[i * K + k] = ek;
          s += ek;
        }
        const lse = mx + Math.log(s);
        const yi = y[i]!;
        loss += lse - eta[i * K + yi]!;
        let others = 0;
        const invS = 1 / s;
        for (let k = 0; k < K; k++) {
          const pk = prob[i * K + k]! * invS;
          prob[i * K + k] = pk;
          if (k !== yi) others += pk;
        }
        // residual p_k - [y == k]; for the true class use -(sum of the others) to avoid cancellation
        for (let k = 0; k < K; k++) R[r * K + k] = k === yi ? -others : prob[i * K + k]!;
      }
      blockAccumulate(Xt, p, i0, m, R, q, K, fitIntercept, g);
    }
    this.lossSum = loss;
    let pen = 0;
    let diagSum = 0;
    for (let k = 0; k < K; k++) {
      const ok = k * q;
      for (let j = 0; j < p; j++) {
        g[ok + j] = g[ok + j]! / n + this.omega[j]! * x[ok + j]!;
        pen += this.omega[j]! * x[ok + j]! * x[ok + j]!;
      }
      if (this.fitIntercept) g[ok + p] = g[ok + p]! / n;
    }
    // Scale of the shift that removes the class-constant null directions of the softmax parameterization.
    const rowSq = this.rowSq;
    for (let i = 0; i < n; i++) {
      const xx = 1 + rowSq[i]!;
      for (let k = 0; k < K; k++) {
        const pk = prob[i * K + k]!;
        diagSum += pk * (1 - pk) * xx;
      }
    }
    this.nullShift = Math.max(diagSum / (n * this.dim), 1e-300);
    return loss / n + 0.5 * pen;
  }

  /** 1 - p_k computed as the sum of the other probabilities. */
  private oneMinus(i: number, k: number): number {
    const K = this.K;
    let s = 0;
    for (let l = 0; l < K; l++) if (l !== k) s += this.prob[i * K + l]!;
    return s;
  }

  /** Dense Hessian at the last evaluated x; with `stride` > 1, the data term is averaged over every stride-th sample only. */
  hessian(stride = 1): Float64Array {
    const { n, p, q, K, dim, Xt } = this;
    const H = new Float64Array(dim * dim);
    const xh = new Float64Array(q);
    if (this.fitIntercept) xh[p] = 1;
    const coefKL = new Float64Array(K * K);
    let m = 0;
    for (let i = 0; i < n; i += stride) {
      m++;
      for (let j = 0; j < p; j++) xh[j] = Xt[i * p + j]!;
      if (K === 1) coefKL[0] = this.weight[i]!;
      else
        for (let k = 0; k < K; k++) {
          const pk = this.prob[i * K + k]!;
          coefKL[k * K + k] = pk * this.oneMinus(i, k);
          for (let l = k + 1; l < K; l++) coefKL[k * K + l] = -pk * this.prob[i * K + l]!;
        }
      for (let k = 0; k < K; k++)
        for (let l = k; l < K; l++) {
          const c = coefKL[k * K + l]!;
          if (c === 0) continue;
          for (let a = 0; a < q; a++) {
            const ca = c * xh[a]!;
            if (ca === 0) continue;
            const row = (k * q + a) * dim + l * q;
            for (let b2 = a; b2 < q; b2++) H[row + b2]! += ca * xh[b2]!;
          }
        }
    }
    // every block (k <= l) is symmetric: only b >= a was accumulated; complete the off-diagonal blocks (k < l)
    for (let k = 0; k < K; k++)
      for (let l = k + 1; l < K; l++)
        for (let a = 0; a < q; a++) for (let b2 = a + 1; b2 < q; b2++) H[(k * q + b2) * dim + l * q + a] = H[(k * q + a) * dim + l * q + b2]!;
    // scale, add penalty and null shift, symmetrize
    for (let r = 0; r < dim; r++) for (let c = r; c < dim; c++) H[r * dim + c] = H[r * dim + c]! / m;
    for (let k = 0; k < K; k++) {
      // within a diagonal block only the upper triangle (b >= a) was filled; across blocks (k < l) all of it
      for (let j = 0; j < p; j++) H[(k * q + j) * dim + k * q + j]! += this.omega[j]!;
    }
    if (K > 1) {
      const c = this.nullShift / K;
      for (let k = 0; k < K; k++) for (let l = k; l < K; l++) for (let a = 0; a < q; a++) H[(k * q + a) * dim + l * q + a]! += c;
    }
    for (let r = 0; r < dim; r++) for (let c = r + 1; c < dim; c++) H[c * dim + r] = H[r * dim + c]!;
    return H;
  }

  hessVec(v: Float64Array, out: Float64Array): void {
    const { n, p, q, K, Xt, fitIntercept } = this;
    const prob = this.prob;
    out.fill(0);
    const S = new Float64Array(4 * K);
    const Cb = new Float64Array(4 * K);
    const weight = this.weight;
    for (let i0 = 0; i0 < n; i0 += 4) {
      const m = Math.min(4, n - i0);
      blockScores(Xt, p, i0, m, v, q, K, fitIntercept, S);
      if (K === 1) {
        for (let r = 0; r < m; r++) Cb[r] = weight[i0 + r]! * S[r]!;
      } else {
        for (let r = 0; r < m; r++) {
          const o = (i0 + r) * K;
          let mean = 0;
          for (let k = 0; k < K; k++) mean += prob[o + k]! * S[r * K + k]!;
          for (let k = 0; k < K; k++) Cb[r * K + k] = prob[o + k]! * (S[r * K + k]! - mean);
        }
      }
      blockAccumulate(Xt, p, i0, m, Cb, q, K, fitIntercept, out);
    }
    for (let k = 0; k < K; k++) {
      const ok = k * q;
      for (let j = 0; j < p; j++) out[ok + j] = out[ok + j]! / n + this.omega[j]! * v[ok + j]!;
      if (this.fitIntercept) out[ok + p] = out[ok + p]! / n;
    }
    if (K > 1) {
      for (let a2 = 0; a2 < q; a2++) {
        let s = 0;
        for (let k = 0; k < K; k++) s += v[k * q + a2]!;
        const c = (this.nullShift * s) / K;
        for (let k = 0; k < K; k++) out[k * q + a2]! += c;
      }
    }
  }

  hessDiag(out: Float64Array): void {
    const { n, p, q, K, Xt } = this;
    out.fill(0);
    for (let i = 0; i < n; i++) {
      const off = i * p;
      for (let k = 0; k < K; k++) {
        const c = K === 1 ? this.weight[i]! : this.prob[i * K + k]! * this.oneMinus(i, k);
        const ok = k * q;
        for (let j = 0; j < p; j++) out[ok + j]! += c * Xt[off + j]! ** 2;
        if (this.fitIntercept) out[ok + p]! += c;
      }
    }
    for (let k = 0; k < K; k++) {
      const ok = k * q;
      for (let j = 0; j < p; j++) out[ok + j] = out[ok + j]! / n + this.omega[j]!;
      if (this.fitIntercept) out[ok + p] = out[ok + p]! / n;
      if (K > 1) for (let j = 0; j < q; j++) out[ok + j]! += this.nullShift / K;
    }
    if (K > 1) {
      // Average over classes so the preconditioner commutes with the class-centering projection and CG stays in it.
      for (let a = 0; a < q; a++) {
        let s = 0;
        for (let k = 0; k < K; k++) s += out[k * q + a]!;
        for (let k = 0; k < K; k++) out[k * q + a] = s / K;
      }
    }
  }

  /**
   * J with J^T J = the Hessian without the null shift: rows sqrt(w_i / n) [x~_i, 1] (binary); for softmax, per sample
   * and class l the row sqrt(p_l / n) (e_l - p) (x) [x~_i, 1], since diag(p) - p p^T = (I - p 1^T) diag(p) (I - 1 p^T).
   * Penalty rows sqrt(omega_j) on the coefficients.
   */
  sqrtHessian(): { J: Float64Array; rows: number } {
    const { n, p, q, K, dim, Xt } = this;
    const nPen = this.lambda > 0 ? K * p : 0;
    const rows = n * K + nPen;
    const J = new Float64Array(rows * dim);
    const inv = 1 / Math.sqrt(n);
    for (let i = 0; i < n; i++) {
      const off = i * p;
      for (let l = 0; l < K; l++) {
        const row = i * K + l;
        if (K === 1) {
          const c = Math.sqrt(this.weight[i]!) * inv;
          for (let j = 0; j < p; j++) J[row + j * rows] = c * Xt[off + j]!;
          if (this.fitIntercept) J[row + p * rows] = c;
          continue;
        }
        const pl = this.prob[i * K + l]!;
        const c = Math.sqrt(pl) * inv;
        for (let k = 0; k < K; k++) {
          const e = (k === l ? this.oneMinus(i, l) : -this.prob[i * K + k]!) * c;
          if (e === 0) continue;
          for (let j = 0; j < p; j++) J[row + (k * q + j) * rows] = e * Xt[off + j]!;
          if (this.fitIntercept) J[row + (k * q + p) * rows] = e;
        }
      }
    }
    if (nPen > 0) {
      let r = n * K;
      for (let k = 0; k < K; k++) for (let j = 0; j < p; j++) J[r++ + (k * q + j) * rows] = Math.sqrt(this.omega[j]!);
    }
    return { J, rows };
  }

  /** Cached sampled-Hessian preconditioner and the point it was built at. */
  private sampled: { L: Float64Array; D: Float64Array; x: Float64Array } | null = null;
  private lastX: Float64Array | null = null;
  private sampledFailed = false;

  /**
   * CG preconditioner. For dim <= 1500: the exact Hessian of a deterministic subsample (every stride-th row, at least
   * ~15 dim rows), factored once and rebuilt only when the iterate has moved by more than SAMPLED_REBUILD relative; it
   * captures the coupling between classes and features that the diagonal misses, so CG needs 2-3x fewer iterations.
   * Otherwise (subsampling would not save work, or the factorization fails) the Kronecker preconditioner below.
   */
  preconditioner(): ((r: Float64Array, z: Float64Array) => void) | null {
    const { n, dim } = this;
    const x = this.lastX;
    if (dim <= 1500 && x !== null && !this.sampledFailed) {
      let moved = Infinity;
      if (this.sampled !== null) {
        let dm = 0;
        let xm = 0;
        for (let i = 0; i < dim; i++) {
          dm = Math.max(dm, Math.abs(x[i]! - this.sampled.x[i]!));
          xm = Math.max(xm, Math.abs(x[i]!));
        }
        moved = dm / (1 + xm);
      }
      if (moved > SAMPLED_REBUILD) {
        const stride = Math.floor(n / Math.max(SAMPLED_ROWS_PER_DIM * dim, 2000));
        // Without at least 2x subsampling the full Hessian would cost as much as the dense direction.
        if (stride < 2) return this.kroneckerPreconditioner();
        const H = this.hessian(stride);
        const D = new Float64Array(dim);
        for (let i = 0; i < dim; i++) {
          const h = H[i * dim + i]!;
          D[i] = h > 0 && Number.isFinite(h) ? 1 / Math.sqrt(h) : 1;
        }
        for (let i = 0; i < dim; i++) for (let j = 0; j < dim; j++) H[i * dim + j] = H[i * dim + j]! * D[i]! * D[j]!;
        let L = cholesky(H, dim, dim * 2.220446049250313e-16);
        for (let jitter = 1e-10; L === null && jitter <= 1e-2; jitter *= 100) {
          for (let i = 0; i < dim; i++) H[i * dim + i]! += jitter;
          L = cholesky(H, dim, 0);
        }
        this.sampled = L === null ? null : { L, D, x: Float64Array.from(x) };
        this.sampledFailed = L === null;
      }
      const sp = this.sampled;
      if (sp !== null) {
        return (r, z) => {
          for (let i = 0; i < dim; i++) z[i] = r[i]! * sp.D[i]!;
          choleskySolve(sp.L, dim, z);
          for (let i = 0; i < dim; i++) z[i]! *= sp.D[i]!;
        };
      }
    }
    return this.kroneckerPreconditioner();
  }

  /** Second moments of [x~_i, 1] (q x q, row-major), computed on first use. */
  private gram: Float64Array | null = null;

  private secondMoments(): Float64Array {
    if (this.gram !== null) return this.gram;
    const { n, p, q, Xt } = this;
    const G = new Float64Array(q * q);
    for (let i = 0; i < n; i++) {
      const off = i * p;
      for (let a = 0; a < p; a++) {
        const xa = Xt[off + a]!;
        if (xa === 0) continue;
        const row = a * q;
        for (let b = a; b < p; b++) G[row + b]! += xa * Xt[off + b]!;
        if (this.fitIntercept) G[row + p]! += xa;
      }
    }
    if (this.fitIntercept) G[p * q + p] = n;
    for (let a = 0; a < q; a++) for (let b = a; b < q; b++) G[b * q + a] = G[a * q + b] = G[a * q + b]! / n;
    this.gram = G;
    return G;
  }

  /**
   * Kronecker preconditioner M = S' (x) G + I (x) Omega (used when subsampling does not pay, e.g. digits: n ~ 3 dim):
   * G the second moments of [x~, 1], S the average class covariance (1/n) sum_i (diag(p_i) - p_i p_i^T) plus the null
   * shift along the class-constant direction, Omega the penalty. Exact when the probabilities do not depend on x; it
   * captures correlated features and the coupling between classes. Applied through the eigenvectors of S' (K x K): one
   * q x q Cholesky solve per class. Commutes with the class-centering projection because S' 1 is parallel to 1.
   * Returns null (diagonal preconditioner) if a factorization fails.
   */
  private kroneckerPreconditioner(): ((r: Float64Array, z: Float64Array) => void) | null {
    const { n, p, q, K } = this;
    const G = this.secondMoments();
    const S = new Float64Array(K * K);
    for (let i = 0; i < n; i++) {
      if (K === 1) {
        S[0]! += this.weight[i]!;
        continue;
      }
      const o = i * K;
      for (let k = 0; k < K; k++) {
        const pk = this.prob[o + k]!;
        S[k * K + k]! += pk;
        for (let l = k; l < K; l++) S[k * K + l]! -= pk * this.prob[o + l]!;
      }
    }
    for (let k = 0; k < K; k++) for (let l = k; l < K; l++) S[l * K + k] = S[k * K + l] = S[k * K + l]! / n;
    if (K > 1) for (let k = 0; k < K; k++) for (let l = 0; l < K; l++) S[k * K + l]! += this.nullShift / K;
    const { values, vectors } = symmetricEigen(S, K);
    const factors: Float64Array[] = [];
    for (let m = 0; m < K; m++) {
      const lam = Math.max(values[m]!, 1e-300);
      const B = new Float64Array(q * q);
      for (let t = 0; t < q * q; t++) B[t] = lam * G[t]!;
      for (let j = 0; j < p; j++) B[j * q + j]! += this.omega[j]!;
      let L = cholesky(B, q, q * 2.220446049250313e-16);
      for (let jitter = 1e-12; L === null && jitter <= 1; jitter *= 100) {
        const Bj = Float64Array.from(B);
        for (let j = 0; j < q; j++) Bj[j * q + j]! += jitter * (B[j * q + j]! + lam);
        L = cholesky(Bj, q, 0);
      }
      if (L === null) return null;
      factors.push(L);
    }
    const tmp = new Float64Array(K * q);
    const col = new Float64Array(q);
    return (r, z) => {
      tmp.fill(0); // tmp = (Q^T (x) I) r
      for (let m = 0; m < K; m++)
        for (let k = 0; k < K; k++) {
          const qkm = vectors[k * K + m]!;
          if (qkm !== 0) for (let a = 0; a < q; a++) tmp[m * q + a]! += qkm * r[k * q + a]!;
        }
      for (let m = 0; m < K; m++) {
        for (let a = 0; a < q; a++) col[a] = tmp[m * q + a]!;
        choleskySolve(factors[m]!, q, col);
        for (let a = 0; a < q; a++) tmp[m * q + a] = col[a]!;
      }
      z.fill(0);
      for (let k = 0; k < K; k++)
        for (let m = 0; m < K; m++) {
          const qkm = vectors[k * K + m]!;
          if (qkm !== 0) for (let a = 0; a < q; a++) z[k * q + a]! += qkm * tmp[m * q + a]!;
        }
    };
  }

  project(v: Float64Array): void {
    this.centerClasses(v);
  }

  /** At the last evaluated point: does every sample score its own class strictly highest (complete separation)? */
  separatesAll(): boolean {
    const { n, K, eta, y } = this;
    for (let i = 0; i < n; i++) {
      if (K === 1) {
        const e = eta[i]!;
        if (y[i] === 1 ? !(e > 0) : !(e < 0)) return false;
      } else {
        const yi = y[i]!;
        const own = eta[i * K + yi]!;
        for (let k = 0; k < K; k++) if (k !== yi && !(own > eta[i * K + k]!)) return false;
      }
    }
    return true;
  }

  /**
   * Is the parameter direction `u` (standardized coordinates) a (quasi-)separating direction: every sample's own-class
   * score margin under `u` is >= 0 and at least one is > 0? Then the unpenalized likelihood keeps increasing along `u`
   * and no maximum-likelihood estimate exists. Margins are judged relative to |u| |x_i| (Cauchy-Schwarz scale).
   * Returns "complete" when every margin is clearly positive, "quasi" when all are >= 0 and some are positive, else null.
   */
  separatingDirection(u: Float64Array): "complete" | "quasi" | null {
    const { n, p, q, K, Xt, y } = this;
    let un = 0;
    for (let i = 0; i < u.length; i++) un += u[i]! * u[i]!;
    un = Math.sqrt(un);
    if (!(un > 0)) return null;
    const scores = new Float64Array(K);
    let positive = 0;
    for (let i = 0; i < n; i++) {
      const off = i * p;
      let xn = this.fitIntercept ? 1 : 0;
      for (let j = 0; j < p; j++) xn += Xt[off + j]! ** 2;
      const scale = un * Math.sqrt(xn) * (K === 1 ? 1 : 2);
      for (let k = 0; k < K; k++) {
        const ok = k * q;
        let e = this.fitIntercept ? u[ok + p]! : 0;
        for (let j = 0; j < p; j++) e += Xt[off + j]! * u[ok + j]!;
        scores[k] = e;
      }
      let m: number;
      if (K === 1) m = y[i] === 1 ? scores[0]! : -scores[0]!;
      else {
        const yi = y[i]!;
        m = Infinity;
        for (let k = 0; k < K; k++) if (k !== yi) m = Math.min(m, scores[yi]! - scores[k]!);
      }
      if (m < -1e-6 * scale) return null;
      if (m > 1e-4 * scale) positive++;
    }
    if (positive === 0) return null;
    return positive === n ? "complete" : "quasi";
  }

  /** Make every coordinate sum to zero over classes (the canonical softmax representative). */
  centerClasses(x: Float64Array): void {
    if (this.K === 1) return;
    const { q, K } = this;
    for (let a = 0; a < q; a++) {
      let s = 0;
      for (let k = 0; k < K; k++) s += x[k * q + a]!;
      s /= K;
      for (let k = 0; k < K; k++) x[k * q + a]! -= s;
    }
  }

  /** Max |gradient| of the objective in the original (unstandardized) coordinates, sklearn's stopping measure. */
  originalGradMaxAbs(g: Float64Array): number {
    const { p, q, K } = this;
    let m = 0;
    for (let k = 0; k < K; k++) {
      const ok = k * q;
      const gb = this.fitIntercept ? g[ok + p]! : 0;
      for (let j = 0; j < p; j++) m = Math.max(m, Math.abs(this.sigma[j]! * g[ok + j]! + this.mu[j]! * gb));
      m = Math.max(m, Math.abs(gb));
    }
    return m;
  }

  /** Back-transform standardized parameters to (coef: K x p row-major, intercept: K). */
  toOriginal(x: Float64Array): { coef: Float64Array; intercept: Float64Array } {
    const { p, q, K } = this;
    const coef = new Float64Array(K * p);
    const intercept = new Float64Array(K);
    for (let k = 0; k < K; k++) {
      const ok = k * q;
      let b = this.fitIntercept ? x[ok + p]! : 0;
      for (let j = 0; j < p; j++) {
        const w = x[ok + j]! / this.sigma[j]!;
        coef[k * p + j] = w;
        b -= w * this.mu[j]!;
      }
      intercept[k] = b;
    }
    return { coef, intercept };
  }
}

/** Eigen-decomposition of a small symmetric matrix (row-major K x K) by cyclic Jacobi: A = V diag(values) V^T. */
function symmetricEigen(A0: Float64Array, K: number): { values: Float64Array; vectors: Float64Array } {
  const A = Float64Array.from(A0);
  const V = new Float64Array(K * K);
  for (let i = 0; i < K; i++) V[i * K + i] = 1;
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let i = 0; i < K; i++) for (let j = i + 1; j < K; j++) off += A[i * K + j]! ** 2;
    if (off === 0) break;
    for (let i = 0; i < K - 1; i++)
      for (let j = i + 1; j < K; j++) {
        const aij = A[i * K + j]!;
        if (aij === 0) continue;
        const theta = (A[j * K + j]! - A[i * K + i]!) / (2 * aij);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < K; k++) {
          const aki = A[k * K + i]!;
          const akj = A[k * K + j]!;
          A[k * K + i] = c * aki - s * akj;
          A[k * K + j] = s * aki + c * akj;
        }
        for (let k = 0; k < K; k++) {
          const aik = A[i * K + k]!;
          const ajk = A[j * K + k]!;
          A[i * K + k] = c * aik - s * ajk;
          A[j * K + k] = s * aik + c * ajk;
        }
        for (let k = 0; k < K; k++) {
          const vki = V[k * K + i]!;
          const vkj = V[k * K + j]!;
          V[k * K + i] = c * vki - s * vkj;
          V[k * K + j] = s * vki + c * vkj;
        }
      }
  }
  const values = new Float64Array(K);
  for (let i = 0; i < K; i++) values[i] = A[i * K + i]!;
  return { values, vectors: V };
}
