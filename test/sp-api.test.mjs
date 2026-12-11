import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import {
  downloadAmazonListingReport,
  INDIA_MARKETPLACE_ID,
  LISTING_REPORT_TYPE,
  LWA_TOKEN_URL,
  SP_API_EU_BASE_URL
} from '../lib/sp-api.mjs';

const credentials = {
  SP_API_LWA_CLIENT_ID: 'test-client-id',
  SP_API_LWA_CLIENT_SECRET: 'test-client-secret',
  SP_API_REFRESH_TOKEN: 'test-refresh-token'
};
const listingBytes = Buffer.from('seller-sku\tprice\nSKU-1\t12.50\n');
const documentUrl = 'https://download.example/report?signature=do-not-log';

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function reportFetch({
  statuses = ['DONE'],
  compressionAlgorithm,
  documentBytes = listingBytes,
  documentStatus = 200,
  wrappedResponses = true
} = {}) {
  const calls = [];
  let pollIndex = 0;
  const modelResponse = payload => wrappedResponses ? { payload } : payload;
  const fetchImpl = async (input, options = {}) => {
    const url = new URL(input);
    calls.push({ url, options });
    if (url.href === LWA_TOKEN_URL) return jsonResponse({ access_token: 'test-access-token' });
    if (url.pathname === '/reports/2021-06-30/reports' && options.method === 'POST') {
      return jsonResponse(modelResponse({ reportId: 'report-1' }), 202);
    }
    if (url.pathname === '/reports/2021-06-30/reports/report-1') {
      const processingStatus = statuses[Math.min(pollIndex, statuses.length - 1)];
      pollIndex += 1;
      return jsonResponse(modelResponse({
        processingStatus,
        ...(processingStatus === 'DONE' ? { reportDocumentId: 'document-1' } : {})
      }));
    }
    if (url.pathname === '/reports/2021-06-30/documents/document-1') {
      return jsonResponse(modelResponse({ url: documentUrl, ...(compressionAlgorithm ? { compressionAlgorithm } : {}) }));
    }
    if (url.href === documentUrl) return new Response(documentBytes, { status: documentStatus });
    throw new Error('Unexpected mocked URL');
  };
  return { calls, fetchImpl };
}

test('requests and polls the India listing report, then decompresses and validates GZIP in memory', async () => {
  const { calls, fetchImpl } = reportFetch({
    statuses: ['IN_QUEUE', 'IN_PROGRESS', 'DONE'],
    compressionAlgorithm: 'GZIP',
    documentBytes: gzipSync(listingBytes)
  });
  const delays = [];
  const progress = [];
  const result = await downloadAmazonListingReport({
    env: credentials,
    fetchImpl,
    sleep: async milliseconds => delays.push(milliseconds),
    pollIntervalMs: 25,
    onProgress: message => progress.push(message)
  });

  assert.deepEqual(result, listingBytes);
  assert.deepEqual(delays, [25, 25]);
  assert.equal(progress.length >= 3, true);
  const tokenCall = calls.find(call => call.url.href === LWA_TOKEN_URL);
  const tokenForm = new URLSearchParams(tokenCall.options.body);
  assert.equal(tokenForm.get('grant_type'), 'refresh_token');
  assert.equal(tokenForm.get('refresh_token'), credentials.SP_API_REFRESH_TOKEN);
  assert.equal(tokenForm.get('client_id'), credentials.SP_API_LWA_CLIENT_ID);
  assert.equal(tokenForm.get('client_secret'), credentials.SP_API_LWA_CLIENT_SECRET);

  const createCall = calls.find(call => call.url.pathname === '/reports/2021-06-30/reports');
  assert.equal(createCall.url.origin, SP_API_EU_BASE_URL);
  assert.deepEqual(JSON.parse(createCall.options.body), {
    reportType: LISTING_REPORT_TYPE,
    marketplaceIds: [INDIA_MARKETPLACE_ID]
  });
  assert.equal(calls.filter(call => call.url.pathname === '/reports/2021-06-30/reports/report-1').length, 3);
  const fileCall = calls.find(call => call.url.href === documentUrl);
  assert.equal(fileCall.options.headers, undefined);
});

test('accepts a plain report document when compression is not specified', async () => {
  const { fetchImpl } = reportFetch();
  const result = await downloadAmazonListingReport({
    env: credentials,
    fetchImpl,
    sleep: async () => {}
  });
  assert.deepEqual(result, listingBytes);
});

test('accepts top-level Reports API models as a compatibility fallback', async () => {
  const { fetchImpl } = reportFetch({ wrappedResponses: false });
  const result = await downloadAmazonListingReport({
    env: credentials,
    fetchImpl,
    sleep: async () => {}
  });
  assert.deepEqual(result, listingBytes);
});

test('accepts GZIP-marked data that the fetch implementation already decompressed', async () => {
  const { fetchImpl } = reportFetch({
    compressionAlgorithm: 'GZIP',
    documentBytes: listingBytes
  });
  const result = await downloadAmazonListingReport({
    env: credentials,
    fetchImpl,
    sleep: async () => {}
  });
  assert.deepEqual(result, listingBytes);
});

test('reports Amazon terminal report failures without requesting a document', async () => {
  const { calls, fetchImpl } = reportFetch({ statuses: ['FATAL'] });
  await assert.rejects(
    downloadAmazonListingReport({ env: credentials, fetchImpl, sleep: async () => {} }),
    /status FATAL/
  );
  assert.equal(calls.some(call => call.url.pathname.endsWith('/documents/document-1')), false);
});

test('reports Reports-role API errors without echoing Amazon response bodies', async () => {
  const fetchImpl = async input => {
    if (String(input) === LWA_TOKEN_URL) return jsonResponse({ access_token: 'test-access-token' });
    return new Response('test-access-token do-not-echo', { status: 403 });
  };
  const error = await downloadAmazonListingReport({
    env: credentials,
    fetchImpl
  }).then(() => null, result => result);
  assert.match(error.message, /GET_MERCHANT_LISTINGS_ALL_DATA.*Product Listing or Inventory and Order Tracking/);
  assert.equal(error.message.includes('test-access-token'), false);
  assert.equal(error.message.includes('do-not-echo'), false);
});

test('fails before network access when local credentials are missing', async () => {
  let called = false;
  await assert.rejects(
    downloadAmazonListingReport({ env: {}, fetchImpl: async () => { called = true; } }),
    /SP_API_LWA_CLIENT_ID, SP_API_LWA_CLIENT_SECRET, SP_API_REFRESH_TOKEN/
  );
  assert.equal(called, false);
});

test('fails before network access when local .env parsing failed', async () => {
  let called = false;
  await assert.rejects(
    downloadAmazonListingReport({
      env: credentials,
      configurationError: true,
      fetchImpl: async () => { called = true; }
    }),
    /Could not read the local \.env file/
  );
  assert.equal(called, false);
});

test('does not echo LWA errors or pre-signed document URLs in failures', async () => {
  const failingLwa = await downloadAmazonListingReport({
    env: credentials,
    fetchImpl: async () => jsonResponse({ error_description: 'secret-value' }, 401)
  }).then(() => null, error => error);
  assert.match(failingLwa.message, /HTTP 401/);
  assert.equal(failingLwa.message.includes('secret-value'), false);

  const { fetchImpl } = reportFetch({ documentStatus: 403 });
  const documentFailure = await downloadAmazonListingReport({
    env: credentials,
    fetchImpl,
    sleep: async () => {}
  }).then(() => null, error => error);
  assert.match(documentFailure.message, /HTTP 403/);
  assert.equal(documentFailure.message.includes('do-not-log'), false);
});
