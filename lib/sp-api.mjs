import { gunzipSync } from 'node:zlib';
import { validateListing } from './validation.mjs';
import { INDIA_MARKETPLACE_ID } from './sp-api-constants.mjs';

export { INDIA_MARKETPLACE_ID };

export const LWA_TOKEN_URL = 'https://api.amazon.com/auth/o2/token';
export const SP_API_EU_BASE_URL = 'https://sellingpartnerapi-eu.amazon.com';
export const LISTING_REPORT_TYPE = 'GET_MERCHANT_LISTINGS_ALL_DATA';
const API_VERSION = '2021-06-30';
const USER_AGENT = 'AmazonInventoryUpdater/1.0 (Language=JavaScript; Platform=Node.js)';

function requiredCredentials(env) {
  const keys = ['SP_API_LWA_CLIENT_ID', 'SP_API_LWA_CLIENT_SECRET', 'SP_API_REFRESH_TOKEN'];
  const missing = keys.filter(key => !String(env[key] ?? '').trim());
  if (missing.length) {
    throw new Error(`Amazon SP-API is not configured. Add ${missing.join(', ')} to the local .env file and restart the companion.`);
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

async function requestAccessToken(credentials, fetchImpl) {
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
    throw new Error(`Login with Amazon rejected the local app credentials (HTTP ${response.status}). Verify the LWA client ID/secret, seller refresh token, and app authorization.`);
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

function isGzip(bytes) {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export async function downloadAmazonListingReport({
  env = process.env,
  configurationError = false,
  fetchImpl = globalThis.fetch,
  sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  onProgress = () => {},
  pollIntervalMs = 5_000,
  maxPollAttempts = 120
} = {}) {
  if (configurationError) {
    throw new Error('Could not read the local .env file. Check its format and restart the companion.');
  }
  const credentials = requiredCredentials(env);
  onProgress('Requesting a short-lived Amazon access token using local app credentials…');
  const accessToken = await requestAccessToken(credentials, fetchImpl);
  onProgress('Requesting a fresh Amazon merchant listings report…');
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

  let report;
  for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
    if (attempt > 0) {
      onProgress('Amazon is preparing the report; checking again shortly…');
      await sleep(pollIntervalMs);
    }
    report = unwrapPayload(await callSpApi(accessToken, 'check report status', `/reports/${API_VERSION}/reports/${encodeURIComponent(created.reportId)}`, {
      fetchImpl
    }));
    if (report.processingStatus === 'DONE') break;
    if (report.processingStatus === 'FATAL' || report.processingStatus === 'CANCELLED' || report.processingStatus === 'DONE_NO_DATA') {
      throw new Error(`Amazon report processing ended with status ${report.processingStatus}. Check Seller Central report permissions and listing data, then retry.`);
    }
    if (report.processingStatus !== 'IN_QUEUE' && report.processingStatus !== 'IN_PROGRESS') {
      throw new Error('Amazon returned an unexpected report status. Retry later or check Seller Central reports.');
    }
  }
  if (report?.processingStatus !== 'DONE') {
    throw new Error('Amazon did not finish generating the listing report within the polling window. Retry later.');
  }
  if (typeof report.reportDocumentId !== 'string' || !report.reportDocumentId) {
    throw new Error('Amazon marked the report complete but did not provide a report document.');
  }

  onProgress('Downloading the completed report securely into memory…');
  const document = unwrapPayload(await callSpApi(accessToken, 'get report document', `/reports/${API_VERSION}/documents/${encodeURIComponent(report.reportDocumentId)}`, {
    fetchImpl
  }));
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
    bytes = Buffer.from(await response.arrayBuffer());
  } catch {
    throw new Error('Could not read the downloaded Amazon report document. Retry the Amazon job.');
  }
  let listingValidated = false;
  if (document.compressionAlgorithm === 'GZIP') {
    if (isGzip(bytes)) {
      try {
        bytes = gunzipSync(bytes);
      } catch {
        throw new Error('The Amazon report document could not be decompressed. Retry the Amazon job.');
      }
    } else {
      try {
        validateListing(bytes);
        listingValidated = true;
      } catch {
        throw new Error('Amazon marked the report as GZIP but the document could not be decompressed.');
      }
    }
  } else if (document.compressionAlgorithm) {
    throw new Error('Amazon returned an unsupported report compression format.');
  }
  if (!listingValidated) validateListing(bytes);
  return bytes;
}
