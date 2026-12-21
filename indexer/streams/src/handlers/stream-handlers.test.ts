import { beforeEach, describe, expect, test, vi } from "vitest";

import type { SorobanEventInput } from "@fundable-indexer/common";
import type { StreamPersistence } from "../db/repository.js";
import type { EventIdentityStore, StreamHandlerDeps } from "./persistence.js";
import { createStreamCancelHandler } from "./stream-cancel.handler.js";
import { createStreamCreatedHandler } from "./stream-created.handler.js";
import { createStreamFundedHandler } from "./stream-funded.handler.js";
import { createStreamWithdrawalHandler } from "./stream-withdrawal.handler.js";

const baseEvent: SorobanEventInput = {
	contractId: "CSTREAM123",
	ledger: 200,
	ledgerClosedAt: "2024-06-01T00:00:00Z",
	topic: ["stream_funded"],
	data: {},
	id: "event-2",
	pagingToken: "paging-2",
};

describe("Stream Handlers", () => {
	let mockStreams: import("vitest").Mocked<StreamPersistence>;
	let mockEvents: import("vitest").Mocked<EventIdentityStore>;
	let deps: StreamHandlerDeps;

	beforeEach(() => {
		mockStreams = {
			createStream: vi.fn(),
			fundStream: vi.fn(),
			recordWithdrawal: vi.fn(),
			recordCancel: vi.fn(),
		} as unknown as import("vitest").Mocked<StreamPersistence>;

		mockEvents = {
			isEventProcessed: vi.fn().mockResolvedValue(false),
			recordEventProcessed: vi.fn().mockResolvedValue(true),
		} as unknown as import("vitest").Mocked<EventIdentityStore>;

		deps = {
			streams: mockStreams,
			events: mockEvents,
		};
	});

	describe("streamCreatedHandler", () => {
		test("returns ok for valid created payload", async () => {
			const handler = createStreamCreatedHandler(deps);
			const event: SorobanEventInput = {
				...baseEvent,
				topic: ["stream_created"],
				data: {
					stream_id: "stream-1",
					sender: "GSENDER",
					recipient: "GRECIPIENT",
					amount: "1000",
					start_time: "10000",
					end_time: "20000",
					tx_hash: "tx123",
				},
			};

			const result = await handler(event);
			expect(result).toEqual({ ok: true });
			expect(mockStreams.createStream).toHaveBeenCalledWith({
				id: "stream-1",
				sender: "GSENDER",
				recipient: "GRECIPIENT",
				token: "N/A",
				totalAmount: "1000",
				startTime: "10000",
				endTime: "20000",
			});
			expect(mockEvents.recordEventProcessed).toHaveBeenCalled();
		});

		test("skips processing if event is already processed", async () => {
			mockEvents.isEventProcessed.mockResolvedValueOnce(true);
			const handler = createStreamCreatedHandler(deps);
			const event: SorobanEventInput = {
				...baseEvent,
				data: {
					stream_id: "stream-1",
					sender: "GSENDER",
					recipient: "GRECIPIENT",
					amount: "1000",
					start_time: "10000",
					end_time: "20000",
					tx_hash: "tx123",
				},
			};

			const result = await handler(event);
			expect(result).toEqual({ ok: true });
			expect(mockStreams.createStream).not.toHaveBeenCalled();
		});
	});

	describe("streamFundedHandler", () => {
		test("returns ok for valid funded payload", async () => {
			const handler = createStreamFundedHandler(deps);
			const event: SorobanEventInput = {
				...baseEvent,
				topic: ["stream_funded"],
				data: {
					stream_id: "stream-1",
					sender: "GSENDER",
					amount: "5000",
					token: "USDC",
					tx_hash: "abc123",
				},
			};

			const result = await handler(event);
			expect(result).toEqual({ ok: true });
			expect(mockStreams.fundStream).toHaveBeenCalledWith({
				streamId: "stream-1",
				amount: "5000",
			});
			expect(mockEvents.recordEventProcessed).toHaveBeenCalled();
		});

		test("skips processing if event is already processed", async () => {
			mockEvents.isEventProcessed.mockResolvedValueOnce(true);
			const handler = createStreamFundedHandler(deps);
			const event: SorobanEventInput = {
				...baseEvent,
				data: {
					stream_id: "stream-1",
					sender: "GSENDER",
					amount: "5000",
					token: "USDC",
					tx_hash: "abc123",
				},
			};

			const result = await handler(event);
			expect(result).toEqual({ ok: true });
			expect(mockStreams.fundStream).not.toHaveBeenCalled();
		});
	});

	describe("streamWithdrawalHandler", () => {
		test("returns ok for valid withdrawal payload", async () => {
			const handler = createStreamWithdrawalHandler(deps);
			const event: SorobanEventInput = {
				...baseEvent,
				topic: ["stream_withdrawal"],
				data: {
					stream_id: "stream-1",
					recipient: "GRECIPIENT",
					amount: "250",
					tx_hash: "def456",
				},
			};

			const result = await handler(event);
			expect(result).toEqual({ ok: true });
			expect(mockStreams.recordWithdrawal).toHaveBeenCalledWith({
				streamId: "stream-1",
				recipient: "GRECIPIENT",
				amount: "250",
				txHash: "def456",
				timestamp: "1717200000",
			});
			expect(mockEvents.recordEventProcessed).toHaveBeenCalled();
		});

		test("skips processing if event is already processed", async () => {
			mockEvents.isEventProcessed.mockResolvedValueOnce(true);
			const handler = createStreamWithdrawalHandler(deps);
			const event: SorobanEventInput = {
				...baseEvent,
				data: {
					stream_id: "stream-1",
					recipient: "GRECIPIENT",
					amount: "250",
					tx_hash: "def456",
				},
			};

			const result = await handler(event);
			expect(result).toEqual({ ok: true });
			expect(mockStreams.recordWithdrawal).not.toHaveBeenCalled();
		});
	});

	describe("streamCancelHandler", () => {
		test("returns ok for valid cancel payload", async () => {
			const handler = createStreamCancelHandler(deps);
			const event: SorobanEventInput = {
				...baseEvent,
				topic: ["stream_cancel"],
				data: {
					stream_id: "stream-1",
					cancelled_by: "GSENDER",
					sender_balance: "4750",
					recipient_balance: "250",
					tx_hash: "ghi789",
				},
			};

			const result = await handler(event);
			expect(result).toEqual({ ok: true });
			expect(mockStreams.recordCancel).toHaveBeenCalledWith({
				streamId: "stream-1",
				canceler: "GSENDER",
				txHash: "ghi789",
				timestamp: "1717200000",
			});
			expect(mockEvents.recordEventProcessed).toHaveBeenCalled();
		});

		test("skips processing if event is already processed", async () => {
			mockEvents.isEventProcessed.mockResolvedValueOnce(true);
			const handler = createStreamCancelHandler(deps);
			const event: SorobanEventInput = {
				...baseEvent,
				data: {
					stream_id: "stream-1",
					cancelled_by: "GSENDER",
					sender_balance: "4750",
					recipient_balance: "250",
					tx_hash: "ghi789",
				},
			};

			const result = await handler(event);
			expect(result).toEqual({ ok: true });
			expect(mockStreams.recordCancel).not.toHaveBeenCalled();
		});
	});
});

import { nativeToScVal, xdr } from "@stellar/stellar-sdk";

function makeXdrDeps() {
	const streams = {
		createStream: vi.fn(),
		fundStream: vi.fn(),
		recordWithdrawal: vi.fn(),
		recordCancel: vi.fn(),
	};
	const events = {
		isEventProcessed: vi.fn().mockResolvedValue(false),
		recordEventProcessed: vi.fn().mockResolvedValue(true),
	};
	return {
		deps: { streams, events } as unknown as StreamHandlerDeps,
		calls: streams,
	};
}

const maxI128 = "170141183460469231731687303715884105727";
const encodedTopic = (name: string, id: bigint) => [
	xdr.ScVal.scvSymbol(name).toXDR("base64"),
	nativeToScVal(id, { type: "u64" }).toXDR("base64"),
];
const encodedTuple = (values: ReturnType<typeof nativeToScVal>[]) =>
	xdr.ScVal.scvVec(values).toXDR("base64");

describe("stream handlers with RPC ScVal fixtures", () => {
	test("decodes stream-created topics and tuple data without losing i128 precision", async () => {
		const { deps, calls } = makeXdrDeps();
		const event = {
			...baseEvent,
			topic: encodedTopic("stream_created", 42n),
			txHash: "tx-created",
			data: encodedTuple([
				nativeToScVal("GSENDER"),
				nativeToScVal("GRECIPIENT"),
				nativeToScVal("CTOKEN"),
				nativeToScVal(BigInt(maxI128), { type: "i128" }),
				nativeToScVal(100n, { type: "u64" }),
				nativeToScVal(200n, { type: "u64" }),
			]),
		};
		const result = await createStreamCreatedHandler(deps)(event);
		expect(result).toEqual({ ok: true });
		expect(calls.createStream.mock.calls[0]?.[0]).toMatchObject({
			id: "42",
			totalAmount: maxI128,
			startTime: "100",
			endTime: "200",
		});
	});

	test("decodes stream-funded tuple and stream ID topic from XDR", async () => {
		const { deps, calls } = makeXdrDeps();
		const event = {
			...baseEvent,
			topic: encodedTopic("stream_funded", 43n),
			txHash: "tx-funded",
			data: encodedTuple([
				nativeToScVal("GSENDER"),
				nativeToScVal(BigInt(maxI128), { type: "i128" }),
			]),
		};
		expect(await createStreamFundedHandler(deps)(event)).toEqual({ ok: true });
		expect(calls.fundStream.mock.calls[0]?.[0]).toEqual({
			streamId: "43",
			amount: maxI128,
		});
	});

	test("decodes withdrawal recipient and i128 amount from XDR tuple", async () => {
		const { deps, calls } = makeXdrDeps();
		const event = {
			...baseEvent,
			topic: encodedTopic("stream_withdrawal", 44n),
			txHash: "tx-withdrawal",
			data: encodedTuple([
				nativeToScVal("GRECIPIENT"),
				nativeToScVal("GCALLER"),
				nativeToScVal(BigInt(maxI128), { type: "i128" }),
			]),
		};
		expect(await createStreamWithdrawalHandler(deps)(event)).toEqual({
			ok: true,
		});
		expect(calls.recordWithdrawal.mock.calls[0]?.[0]).toMatchObject({
			streamId: "44",
			recipient: "GRECIPIENT",
			amount: maxI128,
			txHash: "tx-withdrawal",
		});
	});

	test("decodes cancellation fields from an XDR tuple", async () => {
		const { deps, calls } = makeXdrDeps();
		const event = {
			...baseEvent,
			topic: encodedTopic("stream_cancel", 45n),
			txHash: "tx-cancel",
			data: encodedTuple([
				nativeToScVal("GSENDER"),
				nativeToScVal("GRECIPIENT"),
				nativeToScVal(BigInt(maxI128), { type: "i128" }),
				nativeToScVal(0n, { type: "i128" }),
			]),
		};
		expect(await createStreamCancelHandler(deps)(event)).toEqual({ ok: true });
		expect(calls.recordCancel.mock.calls[0]?.[0]).toMatchObject({
			streamId: "45",
			canceler: "GSENDER",
			txHash: "tx-cancel",
		});
	});
});
