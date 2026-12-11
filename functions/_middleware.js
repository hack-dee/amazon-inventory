function constantTimeEqual(left, right) {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let difference = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    difference |= (a[index] || 0) ^ (b[index] || 0);
  }
  return difference === 0;
}

function basicCredentials(header) {
  const match = /^Basic\s+([A-Za-z0-9+/]+=*)$/i.exec(header || '');
  if (!match) return null;
  try {
    const binary = atob(match[1]);
    const decoded = new TextDecoder().decode(Uint8Array.from(binary, character => character.charCodeAt(0)));
    const separator = decoded.indexOf(':');
    if (separator < 0) return null;
    return { username: decoded.slice(0, separator), password: decoded.slice(separator + 1) };
  } catch {
    return null;
  }
}

function textResponse(body, status, headers = {}) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers
    }
  });
}

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/')) {
    const origin = request.headers.get('Origin');
    const fetchSite = request.headers.get('Sec-Fetch-Site');
    if ((origin && origin !== url.origin) || (fetchSite && fetchSite !== 'same-origin') || (!origin && fetchSite !== 'same-origin')) {
      return textResponse('API requests must come from this site.', 403);
    }
  }

  const password = env.APP_PASSWORD;
  if (!password || password.length < 20 || /[^\x20-\x7e]/.test(password)) {
    return textResponse('The site administrator must configure a strong ASCII APP_PASSWORD secret before using this site.', 503);
  }
  const credentials = basicCredentials(request.headers.get('Authorization'));
  if (
    !credentials ||
    !constantTimeEqual(credentials.username, 'inventory') ||
    !constantTimeEqual(credentials.password, password)
  ) {
    return textResponse('Authentication required.', 401, {
      'WWW-Authenticate': 'Basic realm="Amazon Inventory Updater", charset="UTF-8"'
    });
  }

  const response = await next();
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}
