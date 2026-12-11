import test from 'node:test';
import assert from 'node:assert/strict';
import { isSameOriginLocalRequest } from '../lib/local-api-origin.mjs';

const expectedOrigin = 'http://127.0.0.1:4177';
const localHost = '127.0.0.1:4177';

test('allows same-origin fetch metadata', () => {
  assert.equal(isSameOriginLocalRequest({
    host: localHost,
    origin: expectedOrigin,
    secFetchSite: 'same-origin'
  }, expectedOrigin), true);
});

test('allows same-origin fetch metadata when only Sec-Fetch-Site is present', () => {
  assert.equal(isSameOriginLocalRequest({
    host: localHost,
    secFetchSite: 'same-origin'
  }, expectedOrigin), true);
});

test('rejects cross-site and same-site browser requests', () => {
  for (const secFetchSite of ['cross-site', 'same-site', 'none']) {
    assert.equal(isSameOriginLocalRequest({
      host: localHost,
      secFetchSite
    }, expectedOrigin), false);
  }
  assert.equal(isSameOriginLocalRequest({
    host: localHost,
    origin: expectedOrigin,
    secFetchSite: 'cross-site'
  }, expectedOrigin), false);
});

test('rejects foreign Origin and missing browser request metadata', () => {
  assert.equal(isSameOriginLocalRequest({
    host: localHost,
    origin: 'https://attacker.example',
    secFetchSite: 'same-origin'
  }, expectedOrigin), false);
  assert.equal(isSameOriginLocalRequest({ host: localHost }, expectedOrigin), false);
});

test('rejects a non-loopback Host header', () => {
  assert.equal(isSameOriginLocalRequest({
    host: 'localhost:4177',
    origin: expectedOrigin,
    secFetchSite: 'same-origin'
  }, expectedOrigin), false);
});
