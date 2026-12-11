import { INDIA_MARKETPLACE_ID } from '../../lib/sp-api-constants.mjs';

export const LWA_TOKEN_URL = 'https://api.amazon.com/auth/o2/token';
export const SP_API_EU_BASE_URL = 'https://sellingpartnerapi-eu.amazon.com';
export const LISTING_REPORT_TYPE = 'GET_MERCHANT_LISTINGS_ALL_DATA';
const API_VERSION = '2021-06-30';
const USER_AGENT = 'AmazonInventoryUpdater/1.0 (Language=JavaScript; Platform=Cloudflare Workers)';
const TERMINAL_FAILURES = new Set(['FATAL', 'CANCELLED', 'DONE_NO_DATA']);

function requiredCredentials(env) {
  const keys = ['SP_API_LWA_CLIENT_ID', 'SP_API_LWA_CLIENT_SECRET', 'SP_API_REFRESH_TOKEN'];
  const missing = keys.filter(key => !String(env[key] ?? '').trim());
  if (missing.length) {
    throw new Error(`Amazon SP-API is not configured. Add ${missing.join(', ')} as Cloudflare Pages secrets.`);
  }
  return {
    clientId: env.SP_API_LWA_CLIENT_ID.trim(),
    clientSecret: env.SP_API_LWA_CLIENT_SECRET.trim(),
    refreshToken: env.SP_API_REFRESH_TOKEN.trim()
  };
}

async function fetchWithoutLeaking(fetchImpl, url, options, failureMessage) {
  try {
    return await fetchImpl(url, options);
  } catch {
    throw new Error(failureMessage);
  }
}

async function parseJson(response, message) {
  try {
    return await response.json();
  } catch {
    throw new Error(message);
  }
}

function unwrapPayload(response) {
  if (response?.payload && typeof response.payload === 'object') return response.payload;
  return response;
}

async function requestAccessToken(env, fetchImpl) {
  const credentials = requiredCredentials(env);
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: credentials.refreshToken,
    client_id: credentials.clientId,
    client_secret: credentials.clientSecret
  });
  const response = await fetchWithoutLeaking(
    fetchImpl,
    LWA_TOKEN_URL,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body
    },
    'Could not connect to Login with Amazon. Check the network and retry.'
  );
  if (!response.ok) {
    throw new Error(`Login with Amazon rejected the configured credentials (HTTP ${response.status}). Verify the LWA client ID/secret, seller refresh token, and app authorization.`);
  }
  const data = await parseJson(response, 'Login with Amazon returned an invalid response.');
  if (typeof data.access_token !== 'string' || !data.access_token) {
    throw new Error('Login with Amazon did not return an access token. Verify the app credentials and seller authorization.');
  }
  return data.access_token;
}

function spApiFailure(operation, status) {
  if (status === 401) {
    return `Amazon SP-API rejected the access token during ${operation} (HTTP 401). Verify the LWA credentials and seller authorization.`;
  }
  if (status === 403) {
    return `Amazon SP-API denied ${operation} (HTTP 403). Confirm the seller authorized this app and that it has a role supported by GET_MERCHANT_LISTINGS_ALL_DATA, such as Product Listing or Inventory and Order Tracking.`;
  }
  if (status === 429) {
    return `Amazon SP-API rate-limited ${operation} (HTTP 429). Wait briefly, then retry.`;
  }
  if (status >= 500) {
    return `Amazon SP-API is temporarily unavailable during ${operation} (HTTP ${status}). Retry later.`;
  }
  return `Amazon SP-API ${operation} failed (HTTP ${status}). Verify the app authorization, marketplace, and report permissions.`;
}

async function callSpApi(accessToken, operation, pathname, { method = 'GET', body, fetchImpl }) {
  const url = `${SP_API_EU_BASE_URL}${pathname}`;
  const headers = {
    'x-amz-access-token': accessToken,
    'x-amz-date': new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''),
    'user-agent': USER_AGENT
  };
  const options = { method, headers };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetchWithoutLeaking(
    fetchImpl,
    url,
    options,
    `Could not connect to Amazon SP-API during ${operation}. Check the network and retry.`
  );
  if (!response.ok) throw new Error(spApiFailure(operation, response.status));
  return parseJson(response, `Amazon SP-API returned an invalid response during ${operation}.`);
}

export async function createAmazonListingReport(env, fetchImpl = globalThis.fetch) {
  const accessToken = await requestAccessToken(env, fetchImpl);
  const created = unwrapPayload(await callSpApi(accessToken, 'create report', `/reports/${API_VERSION}/reports`, {
    method: 'POST',
    body: {
      reportType: LISTING_REPORT_TYPE,
      marketplaceIds: [INDIA_MARKETPLACE_ID]
    },
    fetchImpl
  }));
  if (typeof created.reportId !== 'string' || !created.reportId) {
    throw new Error('Amazon accepted the report request but did not return a report ID.');
  }
  return created.reportId;
}

export async function getAmazonListingReportStatus(env, reportId, fetchImpl = globalThis.fetch) {
  const accessToken = await requestAccessToken(env, fetchImpl);
  return unwrapPayload(await callSpApi(
    accessToken,
    'check report status',
    `/reports/${API_VERSION}/reports/${encodeURIComponent(reportId)}`,
    { fetchImpl }
  ));
}

export async function downloadAmazonListingDocument(env, reportId, fetchImpl = globalThis.fetch) {
  const report = await getAmazonListingReportStatus(env, reportId, fetchImpl);
  if (report.processingStatus !== 'DONE') {
    throw new Error(`Amazon report is not ready to download (status ${report.processingStatus || 'unknown'}).`);
  }
  if (typeof report.reportDocumentId !== 'string' || !report.reportDocumentId) {
    throw new Error('Amazon marked the report complete but did not provide a report document.');
  }

  const accessToken = await requestAccessToken(env, fetchImpl);
  const document = unwrapPayload(await callSpApi(
    accessToken,
    'get report document',
    `/reports/${API_VERSION}/documents/${encodeURIComponent(report.reportDocumentId)}`,
    { fetchImpl }
  ));
  let documentUrl;
  try {
    documentUrl = new URL(document.url);
  } catch {
    throw new Error('Amazon returned an invalid report document link.');
  }
  if (documentUrl.protocol !== 'https:') {
    throw new Error('Amazon returned an insecure report document link; the file was not downloaded.');
  }
  const response = await fetchWithoutLeaking(
    fetchImpl,
    documentUrl.href,
    { method: 'GET' },
    'Could not download the Amazon report document. Retry the Amazon job.'
  );
  if (!response.ok) {
    throw new Error(`Amazon report document download failed (HTTP ${response.status}). Retry the Amazon job.`);
  }
  let bytes;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    throw new Error('Could not read the downloaded Amazon report document. Retry the Amazon job.');
  }

  let compressed = false;
  if (document.compressionAlgorithm === 'GZIP') {
    compressed = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  } else if (document.compressionAlgorithm) {
    throw new Error('Amazon returned an unsupported report compression format.');
  }
  return { bytes, compressed };
}

export function isTerminalAmazonFailure(status) {
  return TERMINAL_FAILURES.has(status);
}
