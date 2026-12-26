import { Decimal } from 'decimal.js';
import { MuxedAccount, StrKey } from '@stellar/stellar-sdk';
export interface DistributionCsvRecipient { address: string; amount: string }
export interface CsvRowError { row: number; message: string }
const MAX_ROWS = Number(process.env.DISTRIBUTION_IMPORT_MAX_ROWS ?? 5000);
const MAX_BYTES = Number(process.env.DISTRIBUTION_IMPORT_MAX_BYTES ?? 1048576);
export function parseDistributionRecipientsCsv(input: string, tokenDecimals: number): { recipients: DistributionCsvRecipient[]; errors: CsvRowError[] } {
 const errors: CsvRowError[] = [];
 if (Buffer.byteLength(input, 'utf8') > MAX_BYTES) return { recipients: [], errors: [{ row: 0, message: 'CSV upload exceeds the maximum allowed size' }] };
 const lines = input.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((line, index, all) => line.length > 0 || index < all.length - 1);
 if (!lines.length || (lines[0] ?? '').trim().toLowerCase() !== 'address,amount') return { recipients: [], errors: [{ row: 1, message: 'CSV header must be address,amount' }] };
 const rows = lines.slice(1);
 if (rows.length > MAX_ROWS) return { recipients: [], errors: [{ row: 0, message: `CSV exceeds the maximum of ${MAX_ROWS} rows` }] };
 const recipients: DistributionCsvRecipient[] = []; const seen = new Set<string>();
 for (let index = 0; index < rows.length; index++) {
  const row = index + 2; const columns = (rows[index] ?? '').split(',').map(value => value.trim());
  const rawAddress = columns[0]; const rawAmount = columns[1];
  if (columns.length !== 2 || !rawAddress || !rawAmount) { errors.push({ row, message: 'Each row must contain address and amount' }); continue; }
  let address: string;
  try { address = StrKey.isValidEd25519PublicKey(rawAddress) ? rawAddress : MuxedAccount.fromAddress(rawAddress, '0').accountId(); } catch { errors.push({ row, message: 'Invalid Stellar account address' }); continue; }
  if (seen.has(address)) { errors.push({ row, message: 'Duplicate recipient address' }); continue; } seen.add(address);
  try { const amount = new Decimal(rawAmount); if (!amount.isFinite() || !amount.isPositive() || amount.decimalPlaces() > tokenDecimals) { errors.push({ row, message: `Amount must be positive and have at most ${tokenDecimals} decimal places` }); continue; } recipients.push({ address, amount: amount.toString() }); }
  catch { errors.push({ row, message: 'Amount must be a valid decimal number' }); }
 }
 return { recipients, errors };
}
