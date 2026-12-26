import test from "node:test"
import assert from "node:assert/strict"
import { Writable } from "node:stream"
import {
  CSV_BATCH_SIZE, CSV_HEADER, csvCell, displayAmount, explorerUrl, recipientCsv,
  type ExportDistribution, type RecipientRow,
} from "../components/v1/distribution/distribution.export"

process.env.DATABASE_HOST ||= "localhost"
process.env.DATABASE_PORT ||= "5432"
process.env.DATABASE_USERNAME ||= "test"
process.env.DATABASE_PASSWORD ||= "test"
process.env.DATABASE_NAME ||= "test"

const distribution: ExportDistribution = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  user_address: "0xabc",
  token_decimals: 7,
  total_recipients: 2,
  chain_name: "stellar",
  network: "testnet",
}

test("CSV cells quote commas, quotes and line breaks and neutralize formulas", () => {
  for (const value of ["=SUM(1,2)", "+cmd", "-cmd", "@cmd", "  =cmd", "\tcmd", "\rcmd", "\ncmd"]) {
    assert.ok(csvCell(value).startsWith("\"'"), value)
  }
  assert.equal(csvCell('a,"b"\nc'), '"a,""b""\nc"')
  assert.equal(csvCell(null), '""')
})

test("formats atomic units exactly and uses the correct Stellar explorer", () => {
  assert.equal(displayAmount("1", 7), "0.0000001")
  assert.equal(displayAmount("123456789012345678901234567890", 7), "12345678901234567890123.456789")
  assert.equal(displayAmount("10000000", 7), "1")
  const row: RecipientRow = { address: "GABC", amount_base_units: "1", status: "claimed", tx_hash: "abc" }
  assert.equal(explorerUrl(row, distribution), "https://stellar.expert/explorer/testnet/tx/abc")
  assert.equal(explorerUrl(row, { ...distribution, network: "mainnet" }), "https://stellar.expert/explorer/public/tx/abc")
  assert.equal(explorerUrl({ ...row, tx_hash: null }, distribution), "")
})

test("large export pulls only one bounded cursor page at a time and supports early cancellation", async () => {
  const count = CSV_BATCH_SIZE * 5 + 3
  let calls = 0
  let nextIndex = 0
  const cursor = {
    async query(sql: string, params: unknown[]) {
      calls++
      assert.match(sql, /ORDER BY address LIMIT \$3/)
      assert.equal(params[0], distribution.id)
      assert.equal(params[2], CSV_BATCH_SIZE)
      assert.equal(params[1], nextIndex ? String(nextIndex - 1).padStart(8, "0") : null)
      const rows: RecipientRow[] = []
      while (rows.length < CSV_BATCH_SIZE && nextIndex < count) {
        rows.push({ address: String(nextIndex++).padStart(8, "0"), amount_base_units: "10000000", status: "unclaimed", tx_hash: null })
      }
      return rows
    },
  }
  const stream = recipientCsv(cursor, { ...distribution, total_recipients: count })
  assert.deepEqual(await stream.next(), { value: CSV_HEADER, done: false })
  assert.equal(calls, 0)
  for (let i = 0; i < CSV_BATCH_SIZE; i++) assert.equal((await stream.next()).done, false)
  assert.equal(calls, 1)
  assert.equal((await stream.next()).done, false)
  assert.equal(calls, 2)
  await stream.return(undefined)
  assert.equal(calls, 2)

  calls = 0
  nextIndex = 0
  let lines = 0
  for await (const chunk of recipientCsv(cursor, { ...distribution, total_recipients: count })) {
    assert.ok(chunk.endsWith("\r\n"))
    lines++
  }
  assert.equal(lines, count + 1)
  assert.equal(calls, Math.ceil(count / CSV_BATCH_SIZE))
})

const load = () => import("../components/v1/distribution/distribution.export.controller")
function mockRunner(total = 2) {
  const events: string[] = []
  const rows: RecipientRow[] = [
    { address: "GA", amount_base_units: "10000000", status: "claimed", tx_hash: "abc" },
    { address: "GB", amount_base_units: "1", status: "unclaimed", tx_hash: null },
  ]
  const runner = {
    async connect() { events.push("connect") },
    async startTransaction() { events.push("transaction") },
    async rollbackTransaction() { events.push("rollback") },
    async release() { events.push("release") },
    async query(sql: string) {
      if (sql.startsWith("SET")) return []
      if (sql.includes('FROM "Distribution"')) return [distribution]
      if (sql.includes("count(*)")) { events.push("count"); return [{ count: String(total) }] }
      events.push("fetch")
      return rows
    },
  }
  return { runner, events }
}

function response() {
  let body = ""
  let statusCode = 200
  const headers = new Map<string, string>()
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      body += chunk.toString()
      callback()
    },
  })
  const res = Object.assign(stream, {
    headersSent: false,
    setHeader(name: string, value: string) { headers.set(name, value); return res },
    status(code: number) { statusCode = code; return res },
    json(value: unknown) { body = JSON.stringify(value); return res },
  })
  return { res, headers, get body() { return body }, get status() { return statusCode } }
}

test("non-owner receives 403 before opening the recipient cursor and releases the transaction", async () => {
  const { exportDistributionCsv } = await load()
  const { runner, events } = mockRunner()
  const result = response()
  await exportDistributionCsv(() => runner as any)({
    params: { id: distribution.id }, auth: { userId: "other", walletAddress: "0xdef" },
  } as any, result.res as any)
  assert.equal(result.status, 403)
  assert.equal(JSON.parse(result.body).error.code, "FORBIDDEN")
  assert.deepEqual(events, ["connect", "transaction", "rollback", "release"])
})

test("owner and admin receive the mixed claimed/unclaimed CSV", async () => {
  const { exportDistributionCsv } = await load()
  for (const auth of [{ userId: "owner", walletAddress: "0xABC" }, { userId: "admin", claims: { role: "admin" } }]) {
    const { runner, events } = mockRunner()
    const result = response()
    await exportDistributionCsv(() => runner as any)({ params: { id: distribution.id }, auth } as any, result.res as any)
    assert.equal(result.headers.get("Content-Type"), "text/csv; charset=utf-8")
    assert.equal(result.headers.get("Cache-Control"), "private, no-store")
    assert.equal(result.body, CSV_HEADER + '"GA","1","claimed","abc","https://stellar.expert/explorer/testnet/tx/abc"\r\n' + '"GB","0.0000001","unclaimed","",""\r\n')
    assert.deepEqual(events, ["connect", "transaction", "count", "fetch", "rollback", "release"])
  }
})

test("incomplete roster fails explicitly instead of returning misleading empty CSV", async () => {
  const { exportDistributionCsv } = await load()
  const { runner, events } = mockRunner(0)
  const result = response()
  await exportDistributionCsv(() => runner as any)({
    params: { id: distribution.id }, auth: { userId: "owner", walletAddress: "0xabc" },
  } as any, result.res as any)
  assert.equal(result.status, 409)
  assert.equal(JSON.parse(result.body).error.code, "RECIPIENT_ROSTER_INCOMPLETE")
  assert.ok(!events.includes("fetch"))
  assert.equal(events.at(-1), "release")
})
