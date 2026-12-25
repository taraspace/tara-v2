import { describe, expect, test } from "bun:test";

import { dollars, millis, price, units } from "../lib/format.ts";

describe("money", () => {
  test("typed dollars become whole units", () => {
    expect(units("10")).toBe(10_000);
    expect(units(" 0.5 ")).toBe(500);
    expect(units("100.001")).toBe(100_001);
    expect(units("0.29")).toBe(290);
  });

  test("anything unclear is refused rather than rounded", () => {
    for (const typed of ["", "0", "-1", "1.0001", "1e3", "1,000", "$5", "abc", ".5", "1234567"]) {
      expect(units(typed)).toBeNull();
    }
  });

  test("units are shown as dollars", () => {
    expect(dollars(0)).toBe("$0.00");
    expect(dollars(1_234_567)).toBe("$1,234.567");
    expect(millis(250)).toBe("250 ms");
    expect(millis(2300)).toBe("2.3 s");
  });
});

test("a model's price reads per million or per request", () => {
  expect(price({ input_usd_per_million: "0.6", output_usd_per_million: "2.5", request_units: null })).toBe("$0.6 in, $2.5 out, per million");
  expect(price({ input_usd_per_million: null, output_usd_per_million: null, request_units: 150 })).toBe("$0.150 per request");
});
