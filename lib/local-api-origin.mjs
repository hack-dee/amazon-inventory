export function isSameOriginLocalRequest(headers, expectedOrigin) {
  const expectedHost = new URL(expectedOrigin).host;
  if (headers.host !== expectedHost) return false;
  if (headers.origin && headers.origin !== expectedOrigin) return false;
  if (headers.secFetchSite && headers.secFetchSite !== 'same-origin') return false;
  return headers.origin === expectedOrigin || headers.secFetchSite === 'same-origin';
}
