import test from "node:test";
import assert from "node:assert/strict";

import {
  STELLAR_DEFAULT_DECIMALS,
  fromBaseUnits,
  toBaseUnits,
} from "../utils/amount";

const MAX_I128_RAW = "170141183460469231731687303715884105727";
const MAX_I128_PLUS_ONE_RAW = "170141183460469231731687303715884105728";
const MAX_I128_HUMAN_7 = "17014118346046923173168730371588.4105727";
const MAX_I128_PLUS_ONE_HUMAN_7 = "17014118346046923173168730371588.4105728";

test("STELLAR_DEFAULT_DECIMALS is 7", () => {
  assert.equal(STELLAR_DEFAULT_DECIMALS, 7);
});

test("round-trip conversions for 0, 1 stroop, max i128, and typical values", () => {
  const cases: Array<{ human: string; raw: string; decimals: number }> = [
    { human: "0", raw: "0", decimals: STELLAR_DEFAULT_DECIMALS },
    { human: "0.0000001", raw: "1", decimals: STELLAR_DEFAULT_DECIMALS },
    { human: "1", raw: "10000000", decimals: STELLAR_DEFAULT_DECIMALS },
    { human: "100.5", raw: "1005000000", decimals: STELLAR_DEFAULT_DECIMALS },
    {
      human: "123456.7890123",
      raw: "1234567890123",
      decimals: STELLAR_DEFAULT_DECIMALS,
    },
    {
      human: MAX_I128_HUMAN_7,
      raw: MAX_I128_RAW,
      decimals: STELLAR_DEFAULT_DECIMALS,
    },
    { human: "42", raw: "42", decimals: 0 },
    { human: "1.234567", raw: "1234567", decimals: 6 },
    {
      human: "1.000000000000000001",
      raw: "1000000000000000001",
      decimals: 18,
    },
  ];

  for (const { human, raw, decimals } of cases) {
    assert.equal(toBaseUnits(human, decimals), raw);
    assert.equal(fromBaseUnits(raw, decimals), human);
    assert.equal(fromBaseUnits(toBaseUnits(human, decimals), decimals), human);
    assert.equal(toBaseUnits(fromBaseUnits(raw, decimals), decimals), raw);
  }
});

test("uses STELLAR_DEFAULT_DECIMALS when decimals argument is omitted", () => {
  assert.equal(toBaseUnits("1.5"), "15000000");
  assert.equal(fromBaseUnits("15000000"), "1.5");
});

test("normalizes trailing fractional zeros on toBaseUnits", () => {
  assert.equal(toBaseUnits("0.0000000", 7), "0");
  assert.equal(toBaseUnits("1.5000000", 7), "15000000");
});

test("toBaseUnits rejects inputs with more fractional digits than decimals", () => {
  assert.throws(() => toBaseUnits("0.00000001", 7), /fractional digits/);
  assert.throws(() => toBaseUnits("1.12345678", 7), /fractional digits/);
  assert.throws(() => toBaseUnits("1.0", 0), /fractional digits/);
});

test("toBaseUnits rejects negative values", () => {
  assert.throws(() => toBaseUnits("-1", 7), /negative/);
  assert.throws(() => toBaseUnits("-0.0000001", 7), /negative/);
  assert.throws(() => toBaseUnits("-0", 7), /negative/);
});

test("toBaseUnits rejects values outside the i128 range", () => {
  assert.throws(() => toBaseUnits(MAX_I128_PLUS_ONE_HUMAN_7, 7), /i128/);
  assert.throws(() => toBaseUnits(MAX_I128_PLUS_ONE_RAW, 0), /i128/);
});

test("toBaseUnits rejects malformed strings and invalid decimals", () => {
  assert.throws(() => toBaseUnits("", 7), /non-empty/);
  assert.throws(() => toBaseUnits("abc", 7), /Invalid decimal amount/);
  assert.throws(() => toBaseUnits("1e7", 7), /Invalid decimal amount/);
  assert.throws(() => toBaseUnits("1.2.3", 7), /Invalid decimal amount/);
  assert.throws(() => toBaseUnits(".5", 7), /Invalid decimal amount/);
  assert.throws(() => toBaseUnits("5.", 7), /Invalid decimal amount/);
  assert.throws(() => toBaseUnits(" 10", 7), /Invalid decimal amount/);
  assert.throws(() => toBaseUnits("1", -1), /non-negative integer/);
  assert.throws(() => toBaseUnits("1", 1.5), /non-negative integer/);
  assert.throws(() => toBaseUnits("1", Number.NaN), /non-negative integer/);
});

test("fromBaseUnits rejects negative values, out-of-range i128, and malformed inputs", () => {
  assert.throws(() => fromBaseUnits("-1", 7), /negative/);
  assert.throws(() => fromBaseUnits("-0", 7), /negative/);
  assert.throws(() => fromBaseUnits(MAX_I128_PLUS_ONE_RAW, 7), /i128/);
  assert.throws(() => fromBaseUnits("", 7), /non-empty/);
  assert.throws(() => fromBaseUnits("1.5", 7), /Invalid base-unit integer/);
  assert.throws(() => fromBaseUnits("abc", 7), /Invalid base-unit integer/);
  assert.throws(() => fromBaseUnits("1e7", 7), /Invalid base-unit integer/);
  assert.throws(() => fromBaseUnits(" 10", 7), /Invalid base-unit integer/);
  assert.throws(() => fromBaseUnits("1", -1), /non-negative integer/);
  assert.throws(() => fromBaseUnits("1", 1.5), /non-negative integer/);
  assert.throws(() => fromBaseUnits("1", Number.NaN), /non-negative integer/);
});
