import { promises as fs } from 'node:fs';
import path from 'node:path';
import { chooseLatest } from './latest.mjs';
import { validateStock } from './validation.mjs';

export const DRIVE_FOLDER_ID = '16JhBzj-A1vbSyLPZSfhG2n4xBEnSciaT';
export const DRIVE_FOLDER_URL = `https://drive.google.com/embeddedfolderview?id=${DRIVE_FOLDER_ID}`;
const GOOGLE_DOWNLOAD_HOSTS = new Set(['drive.google.com', 'drive.usercontent.google.com']);

function decodeHtmlText(value) {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (entity, number) => {
      const codePoint = Number(number);
      return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
    })
    .replace(/&#x([\da-f]+);/gi, (entity, number) => {
      const codePoint = Number.parseInt(number, 16);
      return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function parsePublicDriveFolder(html) {
  const entryPattern = /<div\b(?=[^>]*\bclass="[^"]*\bflip-entry(?:\s|")[^"]*")[^>]*>/gi;
  const entries = Array.from(html.matchAll(entryPattern));
  if (!entries.length) {
    throw new Error('Could not read the public Google Drive folder listing. Confirm the folder is shared with anyone who has the link.');
  }

  const files = entries.map((entry, index) => {
    const id = entry[0].match(/\bid="entry-([A-Za-z0-9_-]+)"/)?.[1];
    const start = entry.index + entry[0].length;
    const end = entries[index + 1]?.index ?? html.length;
    const markup = html.slice(start, end);
    const nameMarkup = markup.match(/<div class="flip-entry-title">([\s\S]*?)<\/div>/i)?.[1];
    const name = nameMarkup ? decodeHtmlText(nameMarkup) : '';
    if (!id || !name) {
      throw new Error('Google Drive changed its folder listing format. The latest CSV could not be identified safely.');
    }
    return { id, name };
  });
  const csvFiles = files.filter(file => /\.csv$/i.test(file.name));
  if (!csvFiles.length) {
    throw new Error('The public Google Drive folder has no visible CSV files.');
  }
  return csvFiles;
}

async function fetchGoogle(url, method, fetchImpl, operation) {
  let response;
  try {
    response = await fetchImpl(url, {
      method,
      redirect: 'follow',
      signal: AbortSignal.timeout(45_000)
    });
  } catch {
    throw new Error(`Could not connect to Google Drive to ${operation}. Check the network and retry.`);
  }
  if (!response.ok) {
    throw new Error(`Google Drive could not ${operation} (HTTP ${response.status}). Confirm the folder is public, then retry.`);
  }
  let responseUrl;
  try {
    responseUrl = new URL(response.url || url);
  } catch {
    throw new Error(`Google Drive returned an invalid URL while attempting to ${operation}.`);
  }
  if (responseUrl.protocol !== 'https:' || !GOOGLE_DOWNLOAD_HOSTS.has(responseUrl.hostname)) {
    throw new Error(`Google Drive redirected ${operation} to an unexpected host; the file was not used.`);
  }
  return response;
}

function fileDownloadUrl(fileId) {
  const url = new URL('https://drive.google.com/uc');
  url.searchParams.set('export', 'download');
  url.searchParams.set('id', fileId);
  return url.href;
}

async function mapConcurrent(items, limit, mapper) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await mapper(items[index]);
    }
  }));
  return results;
}

async function addModifiedDates(files, fetchImpl) {
  return mapConcurrent(files, 6, async file => {
    const url = fileDownloadUrl(file.id);
    const response = await fetchGoogle(url, 'HEAD', fetchImpl, 'check a CSV modification date');
    const value = response.headers.get('last-modified');
    const date = value ? new Date(value) : null;
    if (!date || !Number.isFinite(date.getTime())) {
      throw new Error(`Google Drive did not provide a readable modified date for ${file.name}.`);
    }
    return { ...file, date, url };
  });
}

export async function downloadLatestDriveStock({
  fetchImpl = globalThis.fetch,
  downloadsDir,
  jobId,
  fileSystem = fs,
  onProgress = () => {},
  now = new Date()
} = {}) {
  onProgress('Checking the public Google Drive folder…');
  const folderResponse = await fetchGoogle(DRIVE_FOLDER_URL, 'GET', fetchImpl, 'read the folder listing');
  let html;
  try {
    html = await folderResponse.text();
  } catch {
    throw new Error('Could not read the Google Drive folder listing. Retry the stock download.');
  }
  const files = parsePublicDriveFolder(html);
  onProgress(`Checking modified dates for ${files.length} CSV file${files.length === 1 ? '' : 's'}…`);
  const latest = chooseLatest(await addModifiedDates(files, fetchImpl), 'Google Drive stock CSV', now);
  onProgress(`Downloading the latest Google Drive CSV: ${latest.name}…`);
  const response = await fetchGoogle(latest.url, 'GET', fetchImpl, 'download the latest CSV');
  if (/text\/html/i.test(response.headers.get('content-type') || '')) {
    throw new Error('Google Drive returned a web page instead of the CSV. Confirm the folder and file are publicly accessible.');
  }
  let bytes;
  try {
    bytes = Buffer.from(await response.arrayBuffer());
  } catch {
    throw new Error('Could not read the downloaded Google Drive CSV. Retry the stock download.');
  }
  validateStock(bytes);

  if (downloadsDir) {
    await fileSystem.mkdir(downloadsDir, { recursive: true });
    const partial = path.join(downloadsDir, `.stock-${jobId}.partial`);
    const destination = path.join(downloadsDir, 'drive-stock-latest.csv');
    try {
      await fileSystem.writeFile(partial, bytes);
      await fileSystem.rename(partial, destination);
    } catch (error) {
      await fileSystem.rm(partial, { force: true });
      throw error;
    }
  }
  return { bytes, fileName: latest.name };
}
