import Decimal from "decimal.js";

/**
 * Default number of decimal places for Stellar XLM and most SAC tokens (1 XLM = 10^7 stroops).
 */
export const STELLAR_DEFAULT_DECIMALS = 7;

/**
 * Configured Decimal constructor with enough precision to represent full i128
 * values (39 digits) and arbitrary token decimal places without rounding or
 * scientific notation.
 */
const AmountDecimal = Decimal.clone({
  precision: 80,
  toExpPos: 100,
  toExpNeg: -100,
});

/**
 * Maximum signed 128-bit integer (2^127 - 1) used by Soroban token contracts.
 */
const MAX_I128 = new AmountDecimal("170141183460469231731687303715884105727");

const DECIMAL_STRING_REGEX = /^\d+(\.\d+)?$/;
const INTEGER_STRING_REGEX = /^\d+$/;

function assertValidDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new Error("Decimals must be a non-negative integer");
  }
}

/**
 * Converts a human-readable decimal token amount string into its i128 base-unit
 * integer string representation.
 */
export function toBaseUnits(
  amount: string,
  decimals: number = STELLAR_DEFAULT_DECIMALS,
): string {
  assertValidDecimals(decimals);

  if (typeof amount !== "string" || amount.length === 0) {
    throw new Error("Amount must be a non-empty decimal string");
  }

  if (amount.startsWith("-")) {
    throw new Error("Amount must not be negative");
  }

  if (!DECIMAL_STRING_REGEX.test(amount)) {
    throw new Error(`Invalid decimal amount: "${amount}"`);
  }

  const dotIndex = amount.indexOf(".");
  if (dotIndex !== -1) {
    const fractionalDigits = amount.length - dotIndex - 1;
    if (fractionalDigits > decimals) {
      throw new Error(
        `Amount "${amount}" has ${fractionalDigits} fractional digits, exceeding maximum of ${decimals}`,
      );
    }
  }

  const scale = new AmountDecimal(10).pow(decimals);
  const baseUnits = new AmountDecimal(amount).mul(scale);

  if (!baseUnits.isInteger()) {
    throw new Error(`Converted base units for "${amount}" must be an integer`);
  }

  if (baseUnits.isNegative()) {
    throw new Error("Amount must not be negative");
  }

  if (baseUnits.gt(MAX_I128)) {
    throw new Error(`Amount "${amount}" exceeds maximum i128 value`);
  }

  return baseUnits.toFixed(0);
}

/**
 * Converts an i128 base-unit integer string into its human-readable decimal
 * token amount string representation.
 */
export function fromBaseUnits(
  raw: string,
  decimals: number = STELLAR_DEFAULT_DECIMALS,
): string {
  assertValidDecimals(decimals);

  if (typeof raw !== "string" || raw.length === 0) {
    throw new Error("Raw amount must be a non-empty integer string");
  }

  if (raw.startsWith("-")) {
    throw new Error("Raw amount must not be negative");
  }

  if (!INTEGER_STRING_REGEX.test(raw)) {
    throw new Error(`Invalid base-unit integer amount: "${raw}"`);
  }

  const parsed = new AmountDecimal(raw);

  if (parsed.isNegative()) {
    throw new Error("Raw amount must not be negative");
  }

  if (parsed.gt(MAX_I128)) {
    throw new Error(`Raw amount "${raw}" exceeds maximum i128 value`);
  }

  const scale = new AmountDecimal(10).pow(decimals);
  return parsed.div(scale).toString();
}
