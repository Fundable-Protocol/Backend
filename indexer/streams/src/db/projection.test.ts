import { describe, expect, test } from "vitest";
import {
  type StreamProjectionInput,
  deriveStreamStatus,
  projectStreamBalance,
  summarizeByToken,
  toBigInt,
  vestedAmountAt,
} from "./projection.js";

/** 1000 tokens streamed linearly from t=1000 to t=2000 (1 token per second). */
const linear = (overrides: Partial<StreamProjectionInput> = {}): StreamProjectionInput => ({
  totalAmount: "1000",
  startTime: "1000",
  endTime: "2000",
  amountWithdrawn: "0",
  canceled: false,
  cliffTime: null,
  pausedAt: null,
  canceledAt: null,
  ...overrides,
});

describe("toBigInt", () => {
  test("parses integer strings and bigints exactly", () => {
    expect(toBigInt("0")).toBe(0n);
    expect(toBigInt("340282366920938463463374607431768211455")).toBe(2n ** 128n - 1n);
    expect(toBigInt(42n)).toBe(42n);
  });

  test.each(["1.5", "1e18", "-1", "", " 1", "0x10", "abc"])("rejects %j", (value) => {
    expect(() => toBigInt(value, "amount")).toThrow(/amount must be a non-negative integer/);
  });

  test("rejects numbers so floats can never leak in", () => {
    expect(() => toBigInt(1000 as unknown as string)).toThrow(TypeError);
  });

  test("rejects negative bigints", () => {
    expect(() => toBigInt(-1n, "amount")).toThrow(RangeError);
  });
});

describe("vestedAmountAt", () => {
  test("is zero before start, full at and after end", () => {
    expect(vestedAmountAt(1000n, 1000n, 2000n, 999n)).toBe(0n);
    expect(vestedAmountAt(1000n, 1000n, 2000n, 1000n)).toBe(0n);
    expect(vestedAmountAt(1000n, 1000n, 2000n, 2000n)).toBe(1000n);
    expect(vestedAmountAt(1000n, 1000n, 2000n, 10_000n)).toBe(1000n);
  });

  test("rounds linear vesting down", () => {
    // 10 tokens over 3 seconds: 3.33.. -> 3, 6.66.. -> 6
    expect(vestedAmountAt(10n, 0n, 3n, 1n)).toBe(3n);
    expect(vestedAmountAt(10n, 0n, 3n, 2n)).toBe(6n);
  });

  test("handles zero-duration streams as fully vested at start", () => {
    expect(vestedAmountAt(500n, 100n, 100n, 99n)).toBe(0n);
    expect(vestedAmountAt(500n, 100n, 100n, 100n)).toBe(500n);
  });

  test("rejects an end time before the start time", () => {
    expect(() => vestedAmountAt(1n, 10n, 5n, 7n)).toThrow(RangeError);
  });
});

describe("deriveStreamStatus", () => {
  test("classifies each lifecycle state", () => {
    expect(deriveStreamStatus(linear())).toBe("active");
    expect(deriveStreamStatus(linear({ pausedAt: "1500" }))).toBe("paused");
    expect(deriveStreamStatus(linear({ amountWithdrawn: "1000" }))).toBe("completed");
    expect(deriveStreamStatus(linear({ canceled: true, pausedAt: "1500" }))).toBe("cancelled");
  });
});

describe("projectStreamBalance", () => {
  describe("active linear stream", () => {
    test("before startTime nothing is streamed", () => {
      expect(projectStreamBalance(linear(), "500")).toMatchObject({
        status: "active",
        effectiveTime: "500",
        streamedToDate: "0",
        withdrawable: "0",
        unstreamed: "1000",
        locked: "1000",
      });
    });

    test("exactly at startTime nothing is streamed yet", () => {
      expect(projectStreamBalance(linear(), "1000").streamedToDate).toBe("0");
    });

    test("mid-stream vests proportionally and subtracts withdrawals", () => {
      expect(projectStreamBalance(linear({ amountWithdrawn: "100" }), "1250")).toEqual({
        at: "1250",
        effectiveTime: "1250",
        status: "active",
        totalAmount: "1000",
        streamedToDate: "250",
        withdrawn: "100",
        withdrawable: "150",
        unstreamed: "750",
        locked: "900",
      });
    });

    test("one second before endTime is not fully vested", () => {
      expect(projectStreamBalance(linear(), "1999").streamedToDate).toBe("999");
    });

    test("at and after endTime everything is streamed", () => {
      for (const at of ["2000", "2001", "999999999999"]) {
        expect(projectStreamBalance(linear({ amountWithdrawn: "400" }), at)).toMatchObject({
          streamedToDate: "1000",
          withdrawable: "600",
          unstreamed: "0",
          locked: "600",
        });
      }
    });

    test("stays exact for amounts beyond Number.MAX_SAFE_INTEGER", () => {
      const total = "123456789012345678901234567890";
      const projection = projectStreamBalance(
        linear({ totalAmount: total, startTime: "0", endTime: "3" }),
        "1",
      );
      expect(projection.streamedToDate).toBe((BigInt(total) / 3n).toString());
      expect(BigInt(projection.streamedToDate) + BigInt(projection.unstreamed)).toBe(BigInt(total));
    });

    test("is deterministic for identical inputs", () => {
      const a = projectStreamBalance(linear({ amountWithdrawn: "7" }), "1333");
      const b = projectStreamBalance(linear({ amountWithdrawn: "7" }), 1333n);
      expect(a).toEqual(b);
    });
  });

  describe("cliff", () => {
    const cliff = (overrides: Partial<StreamProjectionInput> = {}) =>
      linear({ cliffTime: "1500", ...overrides });

    test("nothing vests before the cliff even after startTime", () => {
      expect(projectStreamBalance(cliff(), "1499")).toMatchObject({
        streamedToDate: "0",
        withdrawable: "0",
        unstreamed: "1000",
      });
    });

    test("at the cliff the amount accrued since startTime unlocks at once", () => {
      expect(projectStreamBalance(cliff(), "1500").streamedToDate).toBe("500");
      expect(projectStreamBalance(cliff(), "1501").streamedToDate).toBe("501");
    });

    test("a cliff at endTime releases everything at endTime", () => {
      const p = (at: string) => projectStreamBalance(cliff({ cliffTime: "2000" }), at);
      expect(p("1999").streamedToDate).toBe("0");
      expect(p("2000").streamedToDate).toBe("1000");
    });
  });

  describe("paused stream", () => {
    test("vesting freezes at pausedAt", () => {
      const paused = linear({ pausedAt: "1300", amountWithdrawn: "100" });
      for (const at of ["1300", "1800", "5000"]) {
        expect(projectStreamBalance(paused, at)).toMatchObject({
          status: "paused",
          effectiveTime: "1300",
          streamedToDate: "300",
          withdrawable: "200",
          locked: "900",
        });
      }
    });

    test("projection before the pause is unaffected", () => {
      expect(projectStreamBalance(linear({ pausedAt: "1300" }), "1100")).toMatchObject({
        effectiveTime: "1100",
        streamedToDate: "100",
      });
    });

    test("paused before the cliff vests nothing", () => {
      expect(
        projectStreamBalance(linear({ cliffTime: "1500", pausedAt: "1400" }), "1900")
          .streamedToDate,
      ).toBe("0");
    });
  });

  describe("cancelled stream", () => {
    test("cancelled mid-stream: vested part stays claimable, the rest returns to the sender", () => {
      const cancelled = linear({ canceled: true, canceledAt: "1400", amountWithdrawn: "150" });
      for (const at of ["1400", "1700", "3000"]) {
        expect(projectStreamBalance(cancelled, at)).toEqual({
          at,
          effectiveTime: "1400",
          status: "cancelled",
          totalAmount: "1000",
          streamedToDate: "400",
          withdrawn: "150",
          withdrawable: "250",
          unstreamed: "600",
          locked: "250",
        });
      }
    });

    test("cancelled before startTime streams nothing", () => {
      expect(
        projectStreamBalance(linear({ canceled: true, canceledAt: "900" }), "2500"),
      ).toMatchObject({ streamedToDate: "0", withdrawable: "0", unstreamed: "1000", locked: "0" });
    });

    test("cancelled after endTime keeps the full amount claimable", () => {
      expect(
        projectStreamBalance(linear({ canceled: true, canceledAt: "2500" }), "3000"),
      ).toMatchObject({ streamedToDate: "1000", withdrawable: "1000", unstreamed: "0" });
    });

    test("cancelled before the cliff vests nothing", () => {
      expect(
        projectStreamBalance(
          linear({ canceled: true, canceledAt: "1400", cliffTime: "1500" }),
          "1900",
        ),
      ).toMatchObject({ streamedToDate: "0", withdrawable: "0", locked: "0" });
    });

    test("projecting at a time before the cancellation uses that earlier time", () => {
      expect(
        projectStreamBalance(linear({ canceled: true, canceledAt: "1400" }), "1200").streamedToDate,
      ).toBe("200");
    });

    test("the earlier of pause and cancel wins", () => {
      const p = projectStreamBalance(
        linear({ canceled: true, canceledAt: "1600", pausedAt: "1300" }),
        "1900",
      );
      expect(p.effectiveTime).toBe("1300");
      expect(p.streamedToDate).toBe("300");
    });

    test("legacy cancelled rows without canceledAt report only what was withdrawn", () => {
      expect(
        projectStreamBalance(linear({ canceled: true, amountWithdrawn: "320" }), "1900"),
      ).toMatchObject({ streamedToDate: "320", withdrawable: "0", unstreamed: "680", locked: "0" });
    });
  });

  describe("fully drained stream", () => {
    test("after endTime with everything withdrawn nothing is left", () => {
      expect(projectStreamBalance(linear({ amountWithdrawn: "1000" }), "2500")).toEqual({
        at: "2500",
        effectiveTime: "2500",
        status: "completed",
        totalAmount: "1000",
        streamedToDate: "1000",
        withdrawn: "1000",
        withdrawable: "0",
        unstreamed: "0",
        locked: "0",
      });
    });

    test("withdrawals above the vested amount never produce a negative balance", () => {
      expect(projectStreamBalance(linear({ amountWithdrawn: "1200" }), "1500")).toMatchObject({
        withdrawable: "0",
        locked: "0",
      });
    });
  });

  test("rejects malformed amounts and timestamps", () => {
    expect(() => projectStreamBalance(linear({ totalAmount: "10.5" }), "1500")).toThrow(
      /totalAmount/,
    );
    expect(() => projectStreamBalance(linear(), "1500.25")).toThrow(/at must be/);
    expect(() => projectStreamBalance(linear({ cliffTime: "-5" }), "1500")).toThrow(/cliffTime/);
  });
});

describe("summarizeByToken", () => {
  test("sums per token, never across tokens, sorted by token", () => {
    const summary = summarizeByToken([
      {
        token: "USDC",
        projection: projectStreamBalance(linear({ amountWithdrawn: "100" }), "1500"),
      },
      { token: "XLM", projection: projectStreamBalance(linear({ totalAmount: "50" }), "3000") },
      {
        token: "USDC",
        projection: projectStreamBalance(linear({ canceled: true, canceledAt: "1200" }), "1500"),
      },
    ]);

    expect(summary).toEqual([
      {
        token: "USDC",
        streamCount: 2,
        totalAmount: "2000",
        streamedToDate: "700",
        withdrawn: "100",
        withdrawable: "600",
        unstreamed: "1300",
        locked: "1100",
      },
      {
        token: "XLM",
        streamCount: 1,
        totalAmount: "50",
        streamedToDate: "50",
        withdrawn: "0",
        withdrawable: "50",
        unstreamed: "0",
        locked: "50",
      },
    ]);
  });

  test("returns an empty list for no streams", () => {
    expect(summarizeByToken([])).toEqual([]);
  });
});
