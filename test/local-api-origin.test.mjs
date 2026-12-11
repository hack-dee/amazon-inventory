import test from 'node:test';
import assert from 'node:assert/strict';
import { isSameOriginRequest, normalizePublicOrigin } from '../lib/local-api-origin.mjs';

const expectedOrigin = 'http://127.0.0.1:4177';
const localHost = '127.0.0.1:4177';

test('allows same-origin fetch metadata', () => {
  assert.equal(isSameOriginRequest({
    host: localHost,
    origin: expectedOrigin,
    secFetchSite: 'same-origin'
  }, expectedOrigin), true);
});

test('allows same-origin fetch metadata when only Sec-Fetch-Site is present', () => {
  assert.equal(isSameOriginRequest({
    host: localHost,
    secFetchSite: 'same-origin'
  }, expectedOrigin), true);
});

test('rejects cross-site and same-site browser requests', () => {
  for (const secFetchSite of ['cross-site', 'same-site', 'none']) {
    assert.equal(isSameOriginRequest({
      host: localHost,
      secFetchSite
    }, expectedOrigin), false);
  }
  assert.equal(isSameOriginRequest({
    host: localHost,
    origin: expectedOrigin,
    secFetchSite: 'cross-site'
  }, expectedOrigin), false);
});

test('rejects foreign Origin and missing browser request metadata', () => {
  assert.equal(isSameOriginRequest({
    host: localHost,
    origin: 'https://attacker.example',
    secFetchSite: 'same-origin'
  }, expectedOrigin), false);
  assert.equal(isSameOriginRequest({ host: localHost }, expectedOrigin), false);
});

test('rejects a non-loopback Host header', () => {
  assert.equal(isSameOriginRequest({
    host: 'localhost:4177',
    origin: expectedOrigin,
    secFetchSite: 'same-origin'
  }, expectedOrigin), false);
});

test('allows an exact configured HTTPS public origin', () => {
  const publicOrigin = 'https://inventory.example.com';
  assert.equal(normalizePublicOrigin(`${publicOrigin}/`), publicOrigin);
  assert.equal(isSameOriginRequest({
    host: 'inventory.example.com',
    origin: publicOrigin,
    secFetchSite: 'same-origin'
  }, publicOrigin), true);
  assert.equal(isSameOriginRequest({
    host: 'inventory.example.com',
    origin: 'https://attacker.example',
    secFetchSite: 'same-origin'
  }, publicOrigin), false);
});

test('requires a clean HTTPS origin for public deployment', () => {
  for (const value of [
    'http://inventory.example.com',
    'https://inventory.example.com/app',
    'https://user:password@inventory.example.com',
    'not an origin'
  ]) {
    assert.throws(() => normalizePublicOrigin(value), /valid HTTPS origin/);
  }
  assert.equal(normalizePublicOrigin(''), null);
});
