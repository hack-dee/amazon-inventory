import { createServer } from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isSameOriginRequest, normalizePublicOrigin } from './lib/local-api-origin.mjs';
import { downloadAmazonListingReport } from './lib/sp-api.mjs';
import { downloadLatestDriveStock } from './lib/drive-public-stock.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const BUILD_DIR = path.join(ROOT, 'dist');
let localEnvLoadError = false;
if (typeof process.loadEnvFile !== 'function') {
  localEnvLoadError = true;
} else {
  try {
    process.loadEnvFile(path.join(ROOT, '.env'));
  } catch (error) {
    if (error.code !== 'ENOENT') localEnvLoadError = true;
  }
}
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 4177);
const LOCAL_ORIGIN = `http://${HOST}:${PORT}`;
const PUBLIC_ORIGIN = normalizePublicOrigin(process.env.APP_ORIGIN);
const ALLOWED_HOSTS = new Set([
  new URL(LOCAL_ORIGIN).host,
  ...(PUBLIC_ORIGIN ? [new URL(PUBLIC_ORIGIN).host] : [])
]);
const DOWNLOADS = path.join(os.homedir(), 'Downloads', 'Amazon-Inventory-Tool');
const DEFAULT_TEMPLATE_NAME = 'PriceAndQuantity (6).xlsm';
const DEFAULT_TEMPLATE_PATH = path.join(os.homedir(), 'Downloads', DEFAULT_TEMPLATE_NAME);
const JOB_KINDS = new Set(['listing', 'stock']);
const PAGE_FILES = new Map([
  ['/', 'index.html'],
  ['/dropshipper', 'dropshipper.html'],
  ['/dropshipper/', 'dropshipper.html'],
  ['/dropshipper.html', 'dropshipper.html']
]);
const jobs = new Map();
let queue = Promise.resolve();
let latestAmazonListingBytes;
let latestDriveStockBytes;

function publicJob(job) {
  const result = {
    id: job.id,
    kind: job.kind,
    status: job.status,
    message: job.message,
    createdAt: job.createdAt,
    completedAt: job.completedAt ?? null
  };
  return result;
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(JSON.stringify(value));
}

function requestOriginIsAllowed(request) {
  const headers = {
    host: request.headers.host,
    origin: request.headers.origin,
    secFetchSite: request.headers['sec-fetch-site']
  };
  return isSameOriginRequest(headers, LOCAL_ORIGIN) ||
    (PUBLIC_ORIGIN !== null && isSameOriginRequest(headers, PUBLIC_ORIGIN));
}

function setJob(job, status, message) {
  job.status = status;
  job.message = message;
  if (status === 'complete' || status === 'error') job.completedAt = new Date().toISOString();
}

async function runJob(job) {
  try {
    if (job.kind === 'listing') {
      setJob(job, 'running', 'Checking local Amazon SP-API configuration…');
      latestAmazonListingBytes = await downloadAmazonListingReport({
        configurationError: localEnvLoadError,
        onProgress: message => setJob(job, 'running', message)
      });
      setJob(job, 'complete', 'Amazon listing report validated and loaded. The report remains in memory only and is not saved to disk.');
      return;
    }
    const stock = await downloadLatestDriveStock({
      downloadsDir: DOWNLOADS,
      jobId: job.id,
      onProgress: message => setJob(job, 'running', message)
    });
    latestDriveStockBytes = stock.bytes;
    setJob(job, 'complete', `Downloaded and validated ${stock.fileName}; added to the stock file block and saved to Downloads/Amazon-Inventory-Tool/drive-stock-latest.csv.`);
  } catch (error) {
    setJob(job, 'error', error.message || 'The download failed. Check the source page and retry.');
  }
}

function enqueue(job) {
  queue = queue.then(() => runJob(job), () => runJob(job));
}

async function serveFile(response, kind) {
  if (kind === 'template') {
    let bytes;
    try {
      bytes = await fs.readFile(DEFAULT_TEMPLATE_PATH);
    } catch (error) {
      const missing = error.code === 'ENOENT';
      sendJson(response, missing ? 404 : 500, {
        error: missing
          ? `Default template not found. Place ${DEFAULT_TEMPLATE_NAME} in your Downloads folder.`
          : `Could not read ${DEFAULT_TEMPLATE_NAME}. Check the file and its permissions.`
      });
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'application/vnd.ms-excel.sheet.macroEnabled.12',
      'Content-Disposition': `attachment; filename="${DEFAULT_TEMPLATE_NAME}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    response.end(bytes);
    return;
  }
  if (kind === 'listing') {
    if (!latestAmazonListingBytes) {
      sendJson(response, 404, { error: 'No completed Amazon report is available in memory yet.' });
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="seller-listing-latest.csv"',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    response.end(latestAmazonListingBytes);
    return;
  }
  if (!latestDriveStockBytes) {
    sendJson(response, 404, { error: 'No completed download is available yet.' });
    return;
  }
  response.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="drive-stock-latest.csv"',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(latestDriveStockBytes);
}

async function readPage(pageFile) {
  try {
    return await fs.readFile(path.join(BUILD_DIR, pageFile));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return fs.readFile(path.join(ROOT, pageFile));
  }
}

const server = createServer(async (request, response) => {
  const host = request.headers.host;
  if (!ALLOWED_HOSTS.has(host)) {
    sendJson(response, 403, { error: 'Requests must use the configured local or public host.' });
    return;
  }
  const url = new URL(request.url, `http://${HOST}:${PORT}`);
  if (url.pathname.startsWith('/api/')) {
    if (!requestOriginIsAllowed(request)) {
      sendJson(response, 403, { error: 'Only same-origin requests from a configured updater origin may access the companion API.' });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/api/status') {
      sendJson(response, 200, { ok: true, jobs: Array.from(jobs.values()).map(publicJob) });
      return;
    }
    if (request.method === 'POST' && /^\/api\/jobs\/(listing|stock)$/.test(url.pathname)) {
      const kind = url.pathname.split('/').at(-1);
      if (!JOB_KINDS.has(kind)) {
        sendJson(response, 404, { error: 'Unknown job.' });
        return;
      }
      const job = { id: randomUUID(), kind, status: 'queued', message: 'Waiting for the other browser job to finish…', createdAt: new Date().toISOString() };
      jobs.set(job.id, job);
      enqueue(job);
      if (jobs.size > 30) {
        const old = Array.from(jobs.values()).find(item => item.status === 'complete' || item.status === 'error');
        if (old) jobs.delete(old.id);
      }
      sendJson(response, 202, publicJob(job));
      return;
    }
    const jobMatch = url.pathname.match(/^\/api\/jobs\/([0-9a-f-]+)$/i);
    if (request.method === 'GET' && jobMatch) {
      const job = jobs.get(jobMatch[1]);
      if (!job) sendJson(response, 404, { error: 'Job not found.' });
      else sendJson(response, 200, publicJob(job));
      return;
    }
    const fileMatch = url.pathname.match(/^\/api\/files\/(listing|stock|template)$/);
    if (request.method === 'GET' && fileMatch) {
      await serveFile(response, fileMatch[1]);
      return;
    }
    sendJson(response, 404, { error: 'Not found.' });
    return;
  }
  const pageFile = request.method === 'GET' ? PAGE_FILES.get(url.pathname) : undefined;
  if (!pageFile) {
    response.writeHead(404);
    response.end('Not found');
    return;
  }
  try {
    const html = await readPage(pageFile);
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'"
    });
    response.end(html);
  } catch {
    sendJson(response, 500, { error: `Could not serve ${pageFile}.` });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Amazon Inventory Updater companion: http://${HOST}:${PORT}`);
  console.log(`Downloads: ${DOWNLOADS}`);
  console.log('Google Drive CSVs are fetched directly; no browser window is opened.');
});

async function shutdown() {
  server.close();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
