import { describe, expect, it } from "vitest";
import { uniqueLabels } from "../../src/core/matrix.js";

describe("uniqueLabels", () => {
  it("sorts numbers ascending", () => {
    expect(uniqueLabels([3, -1, 2, 3, 10])).toEqual([-1, 2, 3, 10]);
  });
  it("sorts strings by code point like numpy, not by UTF-16 code unit", () => {
    // U+FF21 (fullwidth A) < U+1F600 (emoji) by code point, but not by UTF-16 code unit.
    expect(uniqueLabels(["\u{1F600}", "Ａ", "b", "a", "ab", ""])).toEqual(["", "a", "ab", "b", "Ａ", "\u{1F600}"]);
  });
});
