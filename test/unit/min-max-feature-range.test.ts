import { expect, it } from "vitest";
import { MinMaxScaler, ValidationError } from "../../src/index.js";

it("rejects a featureRange whose width overflows instead of producing Infinity", () => {
  expect(() => new MinMaxScaler({ featureRange: [-1e308, 1e308] })).toThrow(ValidationError);
  expect(() => new MinMaxScaler({ featureRange: [-1e307, 1e307] })).not.toThrow();
});
