import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseDistributionRecipientsCsv } from './distribution-csv';
describe('parseDistributionRecipientsCsv', () => {
 it('accepts BOM and CRLF input', () => {
  const address = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  const result = parseDistributionRecipientsCsv(`\uFEFFaddress,amount\r\n${address},1.25\r\n`, 2);
  assert.equal(result.errors.length, 0); assert.equal(result.recipients.length, 1);
 });
 it('reports duplicate rows and malformed headers', () => {
  const address = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  const result = parseDistributionRecipientsCsv(`address,amount\n${address},1\n${address},2`, 2);
  assert.equal(result.errors[0]?.row, 3);
  assert.equal(parseDistributionRecipientsCsv('address;amount\n', 2).errors.length, 1);
 });
});
