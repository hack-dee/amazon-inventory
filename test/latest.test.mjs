import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseLatest } from '../lib/latest.mjs';

const now = new Date('2026-12-11T12:00:00.000Z');

test('chooses the newest available dated candidate, even when it is old', () => {
  const latest = { name: 'older report', date: new Date('2020-01-01T00:00:00.000Z') };
  const selected = chooseLatest([
    latest,
    { name: 'oldest report', date: new Date('2019-01-01T00:00:00.000Z') }
  ], 'report', now);
  assert.equal(selected, latest);
});

test('rejects future dates', () => {
  assert.throws(
    () => chooseLatest([{ date: new Date('2026-12-12T00:00:00.000Z') }], 'report', now),
    /future date/
  );
});

test('rejects ties at the newest date', () => {
  assert.throws(
    () => chooseLatest([
      { date: new Date('2026-12-10T00:00:00.000Z') },
      { date: new Date('2026-12-10T00:00:00.000Z') }
    ], 'report', now),
    /share the latest date/
  );
});

test('requires a readable date on every candidate', () => {
  assert.throws(
    () => chooseLatest([{ date: new Date('2026-12-10T00:00:00.000Z') }, { date: null }], 'report', now),
    /verify the date/
  );
});
