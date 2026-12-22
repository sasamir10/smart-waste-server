import mongoose from "mongoose";

const { Schema, Types } = mongoose;

// Read Decimal128 as text so validation never loses precision through Number.
export function toScaledInteger(value: unknown, scale: number): bigint | null {
  if (!(value instanceof Types.Decimal128)) return null;

  const match = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(
    value.toString(),
  );
  if (!match) return null;

  const [, sign, whole, fraction = "", exponent = "0"] = match;
  const shift = BigInt(exponent) - BigInt(fraction.length) + BigInt(scale);
  // Decimal128 exponents are bounded. Reject excess fractional places.
  if (shift < 0n || shift > 6200n) return null;

  const magnitude = BigInt(whole + fraction) * 10n ** shift;
  return sign === "-" ? -magnitude : magnitude;
}

export function decimalField(
  scale: 2 | 3,
  minimum: "nonnegative" | "positive",
  required = true,
) {
  return {
    type: Schema.Types.Decimal128,
    required,
    set(value: unknown) {
      if (
        value != null &&
        typeof value !== "string" &&
        !(value instanceof Types.Decimal128)
      ) {
        throw new TypeError("Use a decimal string or Decimal128 value");
      }
      return value;
    },
    validate: {
      validator(value: unknown) {
        if (value == null && !required) return true;
        const scaled = toScaledInteger(value, scale);
        return (
          scaled !== null &&
          (minimum === "positive" ? scaled > 0n : scaled >= 0n)
        );
      },
      message: `Value must be ${minimum} with at most ${scale} decimal places`,
    },
  };
}
