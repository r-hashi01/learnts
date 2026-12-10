// Unstable inputs must not produce silently wrong numbers (reference/fixtures/stability.json, reference/CRITERIA.md 5).
// Each case lists the accepted outcomes: "defined" (the defined answer within tolerance), "warned" (a FitWarning with
// an allowed code plus a sane fallback), "numerical-error" / "validation-error" (the corresponding throw).
import { describe, expect, it } from "vitest";
import {
  LinearRegression, LogisticRegression, MinMaxScaler, Ridge, StandardScaler, r2Score,
  type FittedLogisticRegression, type Label, type LogisticRegressionParams,
} from "../../src/index.js";
import { CRITERIA, expectAllFinite, expectClose } from "../conformance/_support/criteria.js";
import { loadFixture, type StabilityCase, type StabilityFixture } from "../conformance/_support/fixtures.js";
import { checkAgainstOptimum, checkConsistency, type LogisticProblem, type OptimumRef } from "../conformance/_support/logistic-checks.js";
import { logProbaFromDecision } from "../conformance/_support/logistic-objective.js";
import {
  judge, linearDefinedCheck, linearWarnedCheck, minMaxCheck, standardCheck, type Outcome,
} from "../conformance/_support/stability-checks.js";

const fx = loadFixture<StabilityFixture>("stability.json");

function report(tc: StabilityCase, outcome: Outcome): void {
  console.info(`[stability] ${tc.id}: ${outcome}`);
  expect(tc.accept).toContain(outcome);
}

function linear(tc: StabilityCase): Outcome {
  const y = tc.y as number[];
  return judge(tc, () => {
    if (tc.model === "LinearRegression") {
      const m = new LinearRegression(tc.params ?? {}).fit(tc.X!, y);
      return { coef: m.coef, intercept: m.intercept, rank: m.rank, warnings: m.warnings };
    }
    const m = new Ridge(tc.params ?? {}).fit(tc.X!, y);
    return { coef: m.coef, intercept: m.intercept, warnings: m.warnings };
  }, { defined: linearDefinedCheck(tc), warned: linearWarnedCheck(tc), warnings: (r) => r.warnings });
}

function logisticProblem(tc: StabilityCase): LogisticProblem & { opt: OptimumRef | undefined } {
  const def = tc.defined as (OptimumRef & { classes: Label[] }) | undefined;
  return {
    params: (tc.params ?? {}) as LogisticProblem["params"], X: tc.X!, y: tc.y as Label[], XTest: tc.XTest!,
    classes: def?.classes ?? [...new Set(tc.y as Label[])].sort(), opt: def,
  };
}

function extremeLogitsCheck(m: FittedLogisticRegression<Label>, XT: number[][]): void {
  // proba and log-proba at logits of order 1e3..1e4: no NaN, saturated probabilities, log-probabilities accurate
  // (or -Infinity where the true value is below log(MIN_VALUE) = -744.4, which is what sklearn returns).
  const P = m.predictProba(XT);
  const LP = m.predictLogProba(XT);
  const ref = logProbaFromDecision(m.decisionFunction(XT));
  expectAllFinite(P, "predictProba");
  expectClose(P, ref.map((r) => r.map(Math.exp)), () => 1e-12, "predictProba vs softmax(decisionFunction)");
  LP.forEach((r, i) => r.forEach((v, k) => {
    const t = ref[i]![k]!;
    if (Number.isNaN(v)) throw new Error(`predictLogProba[${i}][${k}] is NaN`);
    if (v === Number.NEGATIVE_INFINITY && t < -744) return;
    if (!(Math.abs(v - t) <= 1e-9 * Math.max(1, Math.abs(t)))) throw new Error(`predictLogProba[${i}][${k}] = ${v}, expected ${t}`);
  }));
}

function logistic(tc: StabilityCase): Outcome {
  const pb = logisticProblem(tc);
  return judge(tc, () => new LogisticRegression(pb.params as LogisticRegressionParams).fit(pb.X, pb.y), {
    defined: (m) => {
      checkAgainstOptimum(m, pb, pb.opt!, "default");
      checkConsistency(m, pb.X, pb.y);
      if (tc.check === "extreme-logits") extremeLogitsCheck(m, pb.XTest);
      else checkConsistency(m, pb.XTest, undefined);
    },
    warned: (m) => {
      // a warned fit may be inaccurate, but its outputs must still be valid probabilities and it must say so
      if (m.converged && !m.warnings.length) throw new Error("no warning");
      const P = m.predictProba(pb.X);
      expectAllFinite(P, "predictProba(train)");
      P.forEach((r, i) => {
        if (!(Math.abs(r.reduce((a, b) => a + b, 0) - 1) <= 1e-12 * r.length)) throw new Error(`proba row ${i} does not sum to 1`);
      });
      expectAllFinite(m.predictProba(pb.XTest), "predictProba(test)");
      if (tc.id === "logreg-separable-penalty-none") {
        const acc = m.score(pb.X, pb.y);
        if (acc !== 1) throw new Error(`separable data: training accuracy ${acc} != 1`);
      }
    },
    warnings: (m) => m.warnings,
  });
}

function standard(tc: StabilityCase): Outcome {
  const run = () => {
    const m = new StandardScaler(tc.params ?? {}).fit(tc.X!);
    return { mean: m.mean, variance: m.variance, scale: m.scale, transformTrain: m.transform(tc.X!), ...(tc.XTest ? { transformTest: m.transform(tc.XTest) } : {}) };
  };
  return judge(tc, run, { defined: standardCheck(tc, tc.defined!), ...(tc.accept.includes("sklearn") ? { sklearn: standardCheck(tc, tc.sklearn!) } : {}) });
}

function minMax(tc: StabilityCase): Outcome {
  const run = () => {
    const m = new MinMaxScaler(tc.params ?? {}).fit(tc.X!);
    return { dataMin: m.dataMin, dataMax: m.dataMax, scale: m.scale, min: m.min, transformTrain: m.transform(tc.X!), ...(tc.XTest ? { transformTest: m.transform(tc.XTest) } : {}) };
  };
  return judge(tc, run, { defined: minMaxCheck(tc, tc.defined!) });
}

function metric(tc: StabilityCase): Outcome {
  return judge(tc, () => r2Score(tc.yTrue!, tc.yPred!), {
    defined: (v) => expectClose(v, (tc.defined as { value: number }).value, () => CRITERIA.metrics.rtol, "r2Score"),
  });
}

describe("unstable inputs: no silently wrong numbers", () => {
  for (const tc of fx.cases) {
    it(`${tc.id} (accepts: ${tc.accept.join(" | ")})`, () => {
      switch (tc.model ?? tc.fn) {
        case "LinearRegression":
        case "Ridge": return report(tc, linear(tc));
        case "LogisticRegression": return report(tc, logistic(tc));
        case "StandardScaler": return report(tc, standard(tc));
        case "MinMaxScaler": return report(tc, minMax(tc));
        case "r2Score": return report(tc, metric(tc));
        default: throw new Error(`unknown stability case kind for ${tc.id}`);
      }
    });
  }
});
