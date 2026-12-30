import { Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { describe, expect, test } from "vitest";
import { decodeTopics, decodeValue } from "./index.js";

type ScValType = NonNullable<Parameters<typeof nativeToScVal>[1]>["type"];

const encode = (value: unknown, type?: ScValType): string =>
  nativeToScVal(value, type ? { type } : undefined).toXDR("base64");

describe("Soroban ScVal decoders", () => {
  test("decodes map and vector values", () => {
    const mapValue = new Map([
      ["name", "Fundable"],
      ["symbol", "FND"],
    ]);
    const mapScVal = xdr.ScVal.scvMap(
      [...mapValue].map(
        ([key, value]) =>
          new xdr.ScMapEntry({
            key: nativeToScVal(key, { type: "symbol" }),
            val: nativeToScVal(value, { type: "string" }),
          }),
      ),
    );
    const event = {
      topic: [encode("created", "symbol")],
      data: mapScVal.toXDR("base64"),
    };

    expect(decodeTopics(event)).toEqual(["created"]);
    expect(decodeValue(event)).toEqual({ name: "Fundable", symbol: "FND" });

    const vectorEvent = { topic: [], data: encode(["one", "two"]) };
    expect(decodeValue(vectorEvent)).toEqual(["one", "two"]);
  });

  test("preserves large signed and unsigned integers as decimal strings", () => {
    const large = 9007199254740993n;
    expect(decodeValue({ data: encode(large, "i128"), topic: [] })).toBe("9007199254740993");
    expect(decodeValue({ data: encode(large, "u64"), topic: [] })).toBe("9007199254740993");
    expect(decodeValue({ data: encode(large, "u128"), topic: [] })).toBe("9007199254740993");
  });

  test("decodes addresses to StrKey strings", () => {
    const address = Keypair.random().publicKey();
    expect(decodeValue({ data: encode(address, "address"), topic: [] })).toBe(address);
  });

  test("decodes symbols as strings", () => {
    expect(decodeValue({ data: encode("distribution_created", "symbol"), topic: [] })).toBe(
      "distribution_created",
    );
  });

  test("rejects malformed XDR with a useful error", () => {
    expect(() => decodeValue({ data: "not-xdr", topic: [] })).toThrow("Invalid Soroban ScVal XDR");
  });
});
