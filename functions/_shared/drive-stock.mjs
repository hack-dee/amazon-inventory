import { chooseLatest } from '../../lib/latest.mjs';
import { DRIVE_FOLDER_URL, parsePublicDriveFolder } from '../../lib/drive-public-stock-core.mjs';

const GOOGLE_DOWNLOAD_HOSTS = new Set(['drive.google.com', 'drive.usercontent.google.com']);

function fileDownloadUrl(fileId) {
  const url = new URL('https://drive.google.com/uc');
  url.searchParams.set('export', 'download');
  url.searchParams.set('id', fileId);
  return url.href;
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

export async function findLatestPublicDriveStock({ fetchImpl = globalThis.fetch, now = new Date() } = {}) {
  const folderResponse = await fetchGoogle(DRIVE_FOLDER_URL, 'GET', fetchImpl, 'read the folder listing');
  const files = parsePublicDriveFolder(await folderResponse.text());
  const candidates = await Promise.all(files.map(async file => {
    const url = fileDownloadUrl(file.id);
    const response = await fetchGoogle(url, 'HEAD', fetchImpl, 'check a CSV modification date');
    const value = response.headers.get('last-modified');
    const date = value ? new Date(value) : null;
    if (!date || !Number.isFinite(date.getTime())) {
      throw new Error(`Google Drive did not provide a readable modified date for ${file.name}.`);
    }
    return { ...file, date };
  }));
  return chooseLatest(candidates, 'Google Drive stock CSV', now);
}

export async function downloadPublicDriveStock(fileId, fetchImpl = globalThis.fetch) {
  if (!/^[A-Za-z0-9_-]+$/.test(fileId)) {
    throw new Error('The Google Drive file ID is invalid.');
  }
  const response = await fetchGoogle(fileDownloadUrl(fileId), 'GET', fetchImpl, 'download the latest CSV');
  if (/text\/html/i.test(response.headers.get('content-type') || '')) {
    throw new Error('Google Drive returned a web page instead of the CSV. Confirm the folder and file are publicly accessible.');
  }
  let bytes;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    throw new Error('Could not read the downloaded Google Drive CSV. Retry the stock download.');
  }
  return bytes;
}
