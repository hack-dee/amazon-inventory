export function normalizePublicOrigin(value) {
  const configuredOrigin = String(value ?? '').trim();
  if (!configuredOrigin) return null;

  let url;
  try {
    url = new URL(configuredOrigin);
  } catch {
    throw new Error('APP_ORIGIN must be a valid HTTPS origin without a path.');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error('APP_ORIGIN must be a valid HTTPS origin without a path.');
  }
  return url.origin;
}

export function isSameOriginRequest(headers, expectedOrigin) {
  const expectedHost = new URL(expectedOrigin).host;
  if (headers.host !== expectedHost) return false;
  if (headers.origin && headers.origin !== expectedOrigin) return false;
  if (headers.secFetchSite && headers.secFetchSite !== 'same-origin') return false;
  return headers.origin === expectedOrigin || headers.secFetchSite === 'same-origin';
}
