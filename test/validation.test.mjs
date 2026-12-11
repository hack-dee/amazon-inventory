import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDelimited, validateListing, validateStock } from '../lib/validation.mjs';

test('parses quoted CSV cells and retains commas inside values', () => {
  assert.deepEqual(parseDelimited('SKU,Price,Description\r\nA1,12.50,"Bottle, large"\r\n'), [
    ['SKU', 'Price', 'Description'],
    ['A1', '12.50', 'Bottle, large']
  ]);
});

test('accepts a tab-delimited Seller Central report with required columns', () => {
  const parsed = validateListing(Buffer.from('\uFEFFseller-sku\tprice\tname\nA-1\t₹1,299\tItem\n'));
  assert.equal(parsed.rows.length, 1);
});

test('accepts literal quotes in tab-delimited Seller Central report fields', () => {
  const parsed = validateListing(Buffer.from('item-name\tseller-sku\tprice\n"12-inch item\tA-1\t12.50\n'));
  assert.equal(parsed.rows[0][0], '"12-inch item');
});

test('accepts the required Google Drive stock headers', () => {
  const parsed = validateStock(Buffer.from('SKU,On hand (current)\nA-1,4\n'));
  assert.equal(parsed.rows[0][1], '4');
});

test('rejects ambiguous duplicate SKU or price columns', () => {
  assert.throws(
    () => validateListing(Buffer.from('SKU,Seller SKU,Price\nA-1,A-1,10\n')),
    /one unambiguous SKU column/
  );
});

test('rejects files that have headers but no compatible data rows', () => {
  assert.throws(
    () => validateStock(Buffer.from('SKU,On hand (current)\nA-1,unknown\n')),
    /invalid SKU or numeric value/
  );
});

test('rejects malformed or non-text downloads', () => {
  assert.throws(() => validateListing(Buffer.from([0xff, 0x00, 0x80])), /not a readable text\/CSV file/);
});
