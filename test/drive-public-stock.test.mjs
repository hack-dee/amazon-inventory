import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  downloadLatestDriveStock,
  DRIVE_FOLDER_URL,
  parsePublicDriveFolder
} from '../lib/drive-public-stock.mjs';

const listingHtml = `<!doctype html><div class="flip-entries">
  <div class="flip-entry" id="entry-old-file"><div class="flip-entry-title">Stock &amp; old.csv</div><div class="flip-entry-last-modified"><div>Nov 25</div></div></div>
  <div class="flip-entry" id="entry-new-file"><div class="flip-entry-title">Daily stock.csv</div><div class="flip-entry-last-modified"><div>8:41 pm</div></div></div>
  <div class="flip-entry" id="entry-archive"><div class="flip-entry-title">Archive.zip</div></div>
</div>`;
const stockBytes = Buffer.from('SKU,On hand (current)\nA-1,4\n');
const now = new Date('2026-12-11T12:00:00Z');

function mockResponse(body, { status = 200, headers = {}, url = '' } = {}) {
  const response = new Response(body, { status, headers });
  Object.defineProperty(response, 'url', { value: url });
  return response;
}

test('parses CSV entries from a public Drive folder without opening file links', () => {
  assert.deepEqual(parsePublicDriveFolder(listingHtml), [
    { id: 'old-file', name: 'Stock & old.csv' },
    { id: 'new-file', name: 'Daily stock.csv' }
  ]);
  assert.throws(
    () => parsePublicDriveFolder('<html>Sign in</html>'),
    /Confirm the folder is shared with anyone who has the link/
  );
});

test('downloads the latest public CSV directly, validates it, and stages a local copy', async () => {
  const calls = [];
  const fetchImpl = async (input, options) => {
    const url = new URL(input);
    calls.push({ url, options });
    if (url.href === DRIVE_FOLDER_URL) {
      return mockResponse(listingHtml, { headers: { 'content-type': 'text/html' }, url: url.href });
    }
    const id = url.searchParams.get('id');
    if (options.method === 'HEAD') {
      const date = id === 'new-file' ? 'Fri, 11 Dec 2026 10:00:00 GMT' : 'Wed, 25 Nov 2026 10:00:00 GMT';
      return mockResponse(null, { headers: { 'last-modified': date }, url: url.href });
    }
    assert.equal(id, 'new-file');
    return mockResponse(stockBytes, {
      headers: { 'content-type': 'text/csv' },
      url: url.href
    });
  };
  const operations = [];
  const fileSystem = {
    mkdir: async () => { operations.push('mkdir'); },
    writeFile: async (file, bytes) => {
      operations.push(['writeFile', file, bytes]);
    },
    rename: async (from, to) => { operations.push(['rename', from, to]); },
    rm: async () => { throw new Error('A valid download should not be removed.'); }
  };

  const result = await downloadLatestDriveStock({
    fetchImpl,
    downloadsDir: '/downloads',
    jobId: 'job-123',
    fileSystem,
    now,
    onProgress: message => operations.push(message)
  });

  assert.deepEqual(result, { bytes: stockBytes, fileName: 'Daily stock.csv' });
  assert.equal(calls[0].url.href, DRIVE_FOLDER_URL);
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(calls.filter(call => call.options.method === 'HEAD').length, 2);
  assert.equal(calls.filter(call => call.options.method === 'GET').length, 2);
  assert.equal(calls.some(call => call.url.pathname.includes('/file/d/')), false);
  assert.deepEqual(
    operations.filter(item => Array.isArray(item) && item[0] === 'rename')[0].slice(1),
    [
      path.join('/downloads', '.stock-job-123.partial'),
      path.join('/downloads', 'drive-stock-latest.csv')
    ]
  );
});

test('rejects inaccessible folders and invalid CSVs', async () => {
  const privateFolder = await downloadLatestDriveStock({
    fetchImpl: async () => mockResponse('<html>Sign in</html>', {
      headers: { 'content-type': 'text/html' },
      url: DRIVE_FOLDER_URL
    }),
    now
  }).then(() => null, error => error);
  assert.match(privateFolder.message, /Confirm the folder is shared with anyone who has the link/);

  const invalidCsv = await downloadLatestDriveStock({
    fetchImpl: async (input, options) => {
      const url = new URL(input);
      if (url.href === DRIVE_FOLDER_URL) return mockResponse(listingHtml, { url: url.href });
      if (options.method === 'HEAD') {
        const date = url.searchParams.get('id') === 'new-file'
          ? 'Fri, 11 Dec 2026 10:00:00 GMT'
          : 'Wed, 25 Nov 2026 10:00:00 GMT';
        return mockResponse(null, {
          headers: { 'last-modified': date },
          url: url.href
        });
      }
      return mockResponse('not a stock CSV', { headers: { 'content-type': 'text/csv' }, url: url.href });
    },
    now
  }).then(() => null, error => error);
  assert.match(invalidCsv.message, /must contain one unambiguous SKU column/);
});

test('rejects Google redirects to an unexpected host', async () => {
  const error = await downloadLatestDriveStock({
    fetchImpl: async (input, options) => {
      const url = new URL(input);
      if (url.href === DRIVE_FOLDER_URL) return mockResponse(listingHtml, { url: url.href });
      if (options.method === 'HEAD') {
        return mockResponse(null, {
          headers: { 'last-modified': 'Fri, 11 Dec 2026 10:00:00 GMT' },
          url: 'https://example.invalid/file'
        });
      }
      throw new Error('Unexpected request');
    },
    now
  }).then(() => null, result => result);
  assert.match(error.message, /unexpected host/);
});
