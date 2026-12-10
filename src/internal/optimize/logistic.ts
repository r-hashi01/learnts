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
    // Penalty weight of each standardized coefficient: lambda / sigma_j^2 (finite even for extreme scales).
    const omega = new Float64Array(p);
    if (this.lambda > 0) for (let j = 0; j < p; j++) omega[j] = Math.min(this.lambda / (sigma[j]! * sigma[j]!), 1e300);
    this.omega = omega;
    this.eta = new Float64Array(n * this.K);
    this.prob = new Float64Array(n * this.K);
    this.weight = new Float64Array(this.K === 1 ? n : 0);
  }

  evaluate(x: Float64Array, g: Float64Array): number {
    return this.K === 1 ? this.evalBinary(x, g) : this.evalMulti(x, g);
  }

  private evalBinary(x: Float64Array, g: Float64Array): number {
    const { n, p, Xt, y, eta, prob, weight } = this;
    const b = this.fitIntercept ? x[p]! : 0;
    g.fill(0);
    let loss = 0;
    for (let i = 0; i < n; i++) {
      const off = i * p;
      let e = b;
      for (let j = 0; j < p; j++) e += Xt[off + j]! * x[j]!;
      eta[i] = e;
      const pos = sigmoid(e);
      const neg = sigmoid(-e);
      prob[i] = pos;
      weight[i] = pos * neg;
      let r: number;
      if (y[i] === 1) {
        loss += softplus(-e);
        r = -neg;
      } else {
        loss += softplus(e);
        r = pos;
      }
      for (let j = 0; j < p; j++) g[j]! += r * Xt[off + j]!;
      if (this.fitIntercept) g[p]! += r;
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
    const { n, p, q, K, Xt, y, eta, prob } = this;
    g.fill(0);
    let loss = 0;
    for (let i = 0; i < n; i++) {
      const off = i * p;
      let mx = -Infinity;
      for (let k = 0; k < K; k++) {
        const ok = k * q;
        let e = this.fitIntercept ? x[ok + p]! : 0;
        for (let j = 0; j < p; j++) e += Xt[off + j]! * x[ok + j]!;
        eta[i * K + k] = e;
        if (e > mx) mx = e;
      }
      let s = 0;
      for (let k = 0; k < K; k++) s += Math.exp(eta[i * K + k]! - mx);
      const lse = mx + Math.log(s);
      const yi = y[i]!;
      loss += lse - eta[i * K + yi]!;
      let others = 0;
      for (let k = 0; k < K; k++) {
        const pk = Math.exp(eta[i * K + k]! - lse);
        prob[i * K + k] = pk;
        if (k !== yi) others += pk;
      }
      for (let k = 0; k < K; k++) {
        // residual p_k - [y == k]; for the true class use -(sum of the others) to avoid cancellation
        const r = k === yi ? -others : prob[i * K + k]!;
        const ok = k * q;
        for (let j = 0; j < p; j++) g[ok + j]! += r * Xt[off + j]!;
        if (this.fitIntercept) g[ok + p]! += r;
      }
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
    for (let i = 0; i < n; i++) {
      let xx = 1;
      for (let j = 0; j < p; j++) xx += Xt[i * p + j]! ** 2;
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

  hessian(): Float64Array {
    const { n, p, q, K, dim, Xt } = this;
    const H = new Float64Array(dim * dim);
    const xh = new Float64Array(q);
    if (this.fitIntercept) xh[p] = 1;
    const coefKL = new Float64Array(K * K);
    for (let i = 0; i < n; i++) {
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
            for (let b2 = k === l ? a : 0; b2 < q; b2++) H[row + b2]! += ca * xh[b2]!;
          }
        }
    }
    // scale, add penalty and null shift, symmetrize
    for (let r = 0; r < dim; r++) for (let c = r; c < dim; c++) H[r * dim + c] = H[r * dim + c]! / n;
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
    const { n, p, q, K, Xt } = this;
    out.fill(0);
    const a = new Float64Array(K);
    for (let i = 0; i < n; i++) {
      const off = i * p;
      for (let k = 0; k < K; k++) {
        const ok = k * q;
        let s = this.fitIntercept ? v[ok + p]! : 0;
        for (let j = 0; j < p; j++) s += Xt[off + j]! * v[ok + j]!;
        a[k] = s;
      }
      if (K === 1) {
        const c = this.weight[i]! * a[0]!;
        for (let j = 0; j < p; j++) out[j]! += c * Xt[off + j]!;
        if (this.fitIntercept) out[p]! += c;
        continue;
      }
      let mean = 0;
      for (let k = 0; k < K; k++) mean += this.prob[i * K + k]! * a[k]!;
      for (let k = 0; k < K; k++) {
        const c = this.prob[i * K + k]! * (a[k]! - mean);
        const ok = k * q;
        for (let j = 0; j < p; j++) out[ok + j]! += c * Xt[off + j]!;
        if (this.fitIntercept) out[ok + p]! += c;
      }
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
