import type { QueryRunner } from "typeorm"

export const CSV_BATCH_SIZE = 256
export const CSV_HEADER = "address,amount,status,tx_hash,explorer_url\r\n"

export interface ExportDistribution {
  id: string
  user_address: string
  token_decimals: number
  total_recipients: number
  chain_name: string
  network: string
}

export interface RecipientRow {
  address: string
  amount_base_units: string
  status: "claimed" | "unclaimed"
  tx_hash: string | null
}

/** Compare EVM addresses case-insensitively; other wallet identifiers exactly. */
export function sameWallet(left: unknown, right: unknown): boolean {
  if (typeof left !== "string" || typeof right !== "string" || !left || !right) return false
  if (/^0x[0-9a-f]+$/i.test(left) && /^0x[0-9a-f]+$/i.test(right)) {
    return left.toLowerCase() === right.toLowerCase()
  }
  return left === right
}

/** RFC 4180 escaping, with spreadsheet formula neutralization before quoting. */
export function csvCell(value: string | null): string {
  let text = value ?? ""
  if (/^[\s\uFEFF]*[=+\-@]/u.test(text) || /^[\t\r\n]/u.test(text)) text = "'" + text
  return '"' + text.replace(/"/g, '""') + '"'
}

/** Format integer atomic units exactly, without Number or rounded decimal arithmetic. */
export function displayAmount(value: string, decimals: number): string {
  if (!/^\d+$/.test(value) || !Number.isInteger(decimals) || decimals < 0 || decimals > 30) {
    throw new Error("Invalid stored recipient amount or token decimals")
  }
  const digits = value.replace(/^0+(?=\d)/, "")
  if (decimals === 0) return digits
  const padded = digits.padStart(decimals + 1, "0")
  const whole = padded.slice(0, -decimals)
  const fraction = padded.slice(-decimals).replace(/0+$/, "")
  return fraction ? whole + "." + fraction : whole
}

/** Link only recognized networks; never treat stored text as an arbitrary URL. */
export function explorerUrl(row: RecipientRow, distribution: ExportDistribution): string {
  if (!row.tx_hash) return ""
  const hash = encodeURIComponent(row.tx_hash)
  const chain = distribution.chain_name.trim().toLowerCase()
  const network = distribution.network
  const stellar = chain === "stellar" || (!chain && /^[GC][A-Z2-7]{55}$/.test(row.address))
  if (stellar && (network === "mainnet" || network === "testnet")) {
    return "https://stellar.expert/explorer/" + (network === "mainnet" ? "public" : "testnet") + "/tx/" + hash
  }
  if (chain === "ethereum" && network === "mainnet") return "https://etherscan.io/tx/" + hash
  if (chain === "starknet" && network === "mainnet") return "https://starkscan.co/tx/" + hash
  if (network === "polygon") return "https://polygonscan.com/tx/" + hash
  if (network === "bsc") return "https://bscscan.com/tx/" + hash
  if (network === "arbitrum") return "https://arbiscan.io/tx/" + hash
  if (network === "optimism") return "https://optimistic.etherscan.io/tx/" + hash
  return ""
}

export function formatRecipient(row: RecipientRow, distribution: ExportDistribution): string {
  return [
    row.address,
    displayAmount(row.amount_base_units, distribution.token_decimals),
    row.status,
    row.tx_hash,
    explorerUrl(row, distribution),
  ].map(csvCell).join(",") + "\r\n"
}

export type ExportRunner = Pick<QueryRunner, "connect" | "startTransaction" | "query" | "rollbackTransaction" | "release">

/**
 * Keyset cursor over the composite primary key, inside a repeatable-read
 * transaction opened by the controller. A page is fetched only as the consumer
 * advances; no offset scan or full-result materialization in the application.
 */
export async function* recipientCsv(
  runner: Pick<ExportRunner, "query">,
  distribution: ExportDistribution,
): AsyncGenerator<string> {
  yield CSV_HEADER
  let after: string | null = null
  let emitted = 0
  while (emitted < distribution.total_recipients) {
    const rows: RecipientRow[] = await runner.query(
      'SELECT address, amount_base_units::text, status, tx_hash FROM distribution_recipient ' +
      'WHERE distribution_id = $1 AND ($2::text IS NULL OR address > $2) ORDER BY address LIMIT $3',
      [distribution.id, after, CSV_BATCH_SIZE],
    )
    if (!rows.length) throw new Error("Recipient roster ended unexpectedly")
    for (const row of rows) {
      yield formatRecipient(row, distribution)
      emitted++
    }
    const lastRow = rows[rows.length - 1]
    if (!lastRow) throw new Error("Recipient roster page unexpectedly empty")
    after = lastRow.address
  }
}
