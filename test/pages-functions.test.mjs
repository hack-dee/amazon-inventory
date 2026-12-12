import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { onRequest } from '../functions/_middleware.js';
import { onRequestGet as getDropshipper } from '../functions/dropshipper.js';
import { onRequestGet as getFile } from '../functions/api/files/[kind].js';
import {
  onRequestGet as getJob,
  onRequestPost as startJob
} from '../functions/api/jobs/[id].js';
import {
  createAmazonListingReport,
  downloadAmazonListingDocument,
  LWA_TOKEN_URL,
  SP_API_EU_BASE_URL
} from '../functions/_shared/sp-api.mjs';
import {
  downloadPublicDriveStock,
  findLatestPublicDriveStock
} from '../functions/_shared/drive-stock.mjs';

const credentials = {
  SP_API_LWA_CLIENT_ID: 'test-client-id',
  SP_API_LWA_CLIENT_SECRET: 'test-client-secret',
  SP_API_REFRESH_TOKEN: 'test-refresh-token'
};
const listingBytes = new TextEncoder().encode('seller-sku\tprice\nSKU-1\t12.50\n');
const listingHtml = `<div class="flip-entry" id="entry-old-file"><div class="flip-entry-title">Old stock.csv</div></div>
<div class="flip-entry" id="entry-new-file"><div class="flip-entry-title">Daily stock.csv</div></div>`;
const driveFolderUrl = 'https://drive.google.com/embeddedfolderview?id=16JhBzj-A1vbSyLPZSfhG2n4xBEnSciaT';
const stockBytes = new TextEncoder().encode('SKU,On hand (current)\nA-1,4\n');

function mockResponse(body, { status = 200, headers = {}, url = '' } = {}) {
  const response = new Response(body, { status, headers });
  Object.defineProperty(response, 'url', { value: url });
  return response;
}

test('Pages authentication fails closed and requires same-origin API requests', async () => {
  const unconfigured = await onRequest({
    request: new Request('https://inventory.pages.dev/'),
    env: {},
    next: async () => new Response('asset')
  });
  assert.equal(unconfigured.status, 503);

  const password = 'Long-random-password-1234567890';
  const authorization = `Basic ${Buffer.from(`inventory:${password}`).toString('base64')}`;
  const unauthorized = await onRequest({
    request: new Request('https://inventory.pages.dev/'),
    env: { APP_PASSWORD: password },
    next: async () => new Response('asset')
  });
  assert.equal(unauthorized.status, 401);
  assert.match(unauthorized.headers.get('www-authenticate'), /Basic realm=/);

  const crossOrigin = await onRequest({
    request: new Request('https://inventory.pages.dev/api/jobs/stock', {
      method: 'POST',
      headers: { Origin: 'https://attacker.example', Authorization: authorization }
    }),
    env: { APP_PASSWORD: password },
    next: async () => new Response('should not run')
  });
  assert.equal(crossOrigin.status, 403);

  const authenticated = await onRequest({
    request: new Request('https://inventory.pages.dev/', { headers: { Authorization: authorization } }),
    env: { APP_PASSWORD: password },
    next: async () => new Response('asset')
  });
  assert.equal(await authenticated.text(), 'asset');
  assert.equal(authenticated.headers.get('cache-control'), 'private, no-store');
  assert.equal(authenticated.headers.get('x-content-type-options'), 'nosniff');
});

test('Pages clean dropshipper route serves the static directory index without redirecting', async () => {
  let assetUrl;
  const response = await getDropshipper({
    request: new Request('https://inventory.pages.dev/dropshipper'),
    env: {
      ASSETS: {
        fetch: async input => {
          assetUrl = new URL(input);
          return new Response('dropshipper page');
        }
      }
    }
  });
  assert.equal(response.status, 200);
  assert.equal(assetUrl.pathname, '/dropshipper/');
  assert.equal(await response.text(), 'dropshipper page');
});

test('Cloudflare LWA helper creates a report and returns GZIP data for browser decompression', async () => {
  const calls = [];
  const gzipBytes = gzipSync(listingBytes);
  const fetchImpl = async (input, options = {}) => {
    const url = new URL(input);
    calls.push({ url, options });
    if (url.href === LWA_TOKEN_URL) {
      return Response.json({ access_token: 'test-access-token' });
    }
    if (url.pathname === '/reports/2021-06-30/reports' && options.method === 'POST') {
      return Response.json({ payload: { reportId: 'report-1' } }, { status: 202 });
    }
    if (url.pathname === '/reports/2021-06-30/reports/report-1') {
      return Response.json({ payload: { processingStatus: 'DONE', reportDocumentId: 'document-1' } });
    }
    if (url.pathname === '/reports/2021-06-30/documents/document-1') {
      return Response.json({ payload: { url: 'https://download.example/report', compressionAlgorithm: 'GZIP' } });
    }
    if (url.href === 'https://download.example/report') return new Response(gzipBytes);
    throw new Error('Unexpected mocked URL');
  };

  assert.equal(await createAmazonListingReport(credentials, fetchImpl), 'report-1');
  const document = await downloadAmazonListingDocument(credentials, 'report-1', fetchImpl);
  assert.deepEqual(document.bytes, Uint8Array.from(gzipBytes));
  assert.equal(document.compressed, true);
  assert.equal(calls.filter(call => call.url.href === LWA_TOKEN_URL).length, 3);
  assert.equal(calls.some(call => call.url.origin === SP_API_EU_BASE_URL), true);
});

test('Cloudflare Drive helper selects the uniquely latest public CSV and returns its bytes', async () => {
  const fetchImpl = async (input, options = {}) => {
    const url = new URL(input);
    if (url.href === driveFolderUrl) {
      return mockResponse(listingHtml, { url: url.href });
    }
    const id = url.searchParams.get('id');
    if (options.method === 'HEAD') {
      const lastModified = id === 'new-file'
        ? 'Fri, 11 Dec 2026 10:00:00 GMT'
        : 'Wed, 25 Nov 2026 10:00:00 GMT';
      return mockResponse(null, { headers: { 'last-modified': lastModified }, url: url.href });
    }
    return mockResponse(stockBytes, { headers: { 'content-type': 'text/csv' }, url: url.href });
  };

  const latest = await findLatestPublicDriveStock({
    fetchImpl,
    now: new Date('2026-12-11T12:00:00Z')
  });
  assert.equal(latest.id, 'new-file');
  assert.equal(latest.name, 'Daily stock.csv');
  assert.deepEqual(await downloadPublicDriveStock(latest.id, fetchImpl), stockBytes);
  await assert.rejects(downloadPublicDriveStock('https://attacker.example/file', fetchImpl), /file ID is invalid/);
});

test('Pages job endpoints return actionable configuration errors and reject unknown IDs', async () => {
  const missingCredentials = await startJob({
    params: { id: 'listing' },
    env: {}
  });
  assert.equal(missingCredentials.status, 502);
  assert.match((await missingCredentials.json()).error, /as Cloudflare Pages secrets/);

  const unknownJob = await getJob({
    params: { id: 'not-a-job' },
    env: {}
  });
  assert.equal(unknownJob.status, 404);
});

test('Pages template endpoint reads only the configured private R2 object', async () => {
  const missing = await getFile({
    params: { kind: 'template' },
    request: new Request('https://inventory.pages.dev/api/files/template'),
    env: {}
  });
  assert.equal(missing.status, 503);

  const response = await getFile({
    params: { kind: 'template' },
    request: new Request('https://inventory.pages.dev/api/files/template'),
    env: {
      TEMPLATES: {
        get: async key => key === 'PriceAndQuantity (6).xlsm'
          ? { body: new Uint8Array([1, 2, 3]) }
          : null
      }
    }
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/vnd.ms-excel.sheet.macroEnabled.12');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array([1, 2, 3]));
});
