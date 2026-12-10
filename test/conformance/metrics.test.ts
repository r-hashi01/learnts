// Conformance: regression and classification metrics vs scikit-learn 1.6.1 (reference/fixtures/metrics.json).
// Tolerance: relative 1e-12 (absolute 1e-12 for values in [0, 1]); unweighted, unnormalized confusion counts exact.
import { describe, it } from "vitest";
import {
  accuracyScore, confusionMatrix, f1Score, meanSquaredError, precisionScore, r2Score, recallScore,
  type Label, type PrfOptions, type Average,
} from "../../src/index.js";
import { CRITERIA, expectClose, expectIdentical } from "./_support/criteria.js";
import { loadFixture, type MetricCase, type MetricsFixture } from "./_support/fixtures.js";
import { expectUnchanged, snapshot } from "./_support/inputs.js";

const fx = loadFixture<MetricsFixture>("metrics.json");
const rtol = CRITERIA.metrics.rtol;

type AnyLabels = Label[] | Float64Array;

function call(tc: MetricCase, yt: AnyLabels, yp: AnyLabels): number | number[] | number[][] {
  const o = { ...tc.options } as Record<string, unknown>;
  if (Array.isArray(o.sampleWeight)) o.sampleWeight = Float64Array.from(o.sampleWeight as number[]);
  switch (tc.fn) {
    case "meanSquaredError": return meanSquaredError(yt as Float64Array, yp as Float64Array, o);
    case "r2Score": return r2Score(yt as Float64Array, yp as Float64Array, o);
    case "accuracyScore": return accuracyScore(yt as Label[], yp as Label[], o);
    case "precisionScore": return precisionScore(yt as Label[], yp as Label[], o as PrfOptions<Label> & { average?: Average | null });
    case "recallScore": return recallScore(yt as Label[], yp as Label[], o as PrfOptions<Label> & { average?: Average | null });
    case "f1Score": return f1Score(yt as Label[], yp as Label[], o as PrfOptions<Label> & { average?: Average | null });
    case "confusionMatrix": return confusionMatrix(yt as Label[], yp as Label[], o);
  }
}

function tolFor(tc: MetricCase): (k: number, e: number) => number {
  if (tc.fn === "confusionMatrix" && tc.options.sampleWeight === undefined && tc.options.normalize === undefined) return () => 0;
  if (tc.fn === "meanSquaredError") {
    // |e| plus the rounding scale of the differences: mean(|d| * (|yTrue| + |yPred|))
    const yt = tc.yTrue as number[], yp = tc.yPred as number[];
    const s = yt.reduce((a, v, i) => a + Math.abs(v - yp[i]!) * (Math.abs(v) + Math.abs(yp[i]!)), 0) / yt.length;
    return (_k, e) => rtol * (Math.abs(e) + s);
  }
  return (_k, e) => rtol * Math.max(1, Math.abs(e));
}

describe("metrics conformance", () => {
  for (const tc of fx.metrics) {
    it(`${tc.fn}: ${tc.name}`, () => {
      const numeric = typeof tc.yTrue[0] === "number" && typeof tc.yPred[0] === "number";
      const yt = tc.yTrue.slice() as Label[], yp = tc.yPred.slice() as Label[];
      const st = snapshot(yt), sp = snapshot(yp);
      const got = call(tc, yt, yp);
      expectUnchanged(st, yt, "yTrue");
      expectUnchanged(sp, yp, "yPred");
      expectClose(got, tc.expected, tolFor(tc), tc.name);
      if (numeric) {
        // numeric labels / targets may be passed as Float64Array with the same result
        const got2 = call(tc, Float64Array.from(tc.yTrue as number[]), Float64Array.from(tc.yPred as number[]));
        expectIdentical(got2, got, "Float64Array input vs number[] input");
      }
    });
  }
});
