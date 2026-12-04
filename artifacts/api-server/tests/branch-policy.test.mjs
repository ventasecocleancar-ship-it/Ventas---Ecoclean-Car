import { test } from 'node:test';
import assert from 'node:assert/strict';
import { branchResource } from '../src/lib/branch-policy.ts';

test('scopes every order operation including Express numeric conversions and encoded identifiers', () => {
  for (const path of ['/orders/12', '/orders/12/payment', '/orders/12/receipt',
    '/orders/12/barcode.png', '/orders/12/backup-notification', '/orders/12/tracking-link',
    '/worker/orders/12/start', '/worker/orders/12/partner', '/worker/orders/12/finish',
    '/Orders/12/', '/orders/%31%32', '/orders/12.0/payment', '/orders/1.2e1']) {
    assert.equal(branchResource(path).orderId, 12, path);
    assert.equal(branchResource(path).invalid, false, path);
  }
});

test('scopes barcode lookup with trailing slashes, URL escapes, spaces, hyphens and mixed case', () => {
  for (const path of ['/orders/barcode/EC000012', '/Orders/Barcode/EC000012/',
    '/orders/barcode/EC%2D000012', '/orders/barcode/EC%20000012/']) {
    assert.equal(branchResource(path).orderId, 12, path);
  }
});

test('rejects invalid paths and never scopes collection routes as numeric IDs', () => {
  for (const path of ['/orders/nope', '/orders/0', '/orders/-1', '/orders/barcode/nope', '/orders/%ZZ']) {
    assert.equal(branchResource(path).invalid, true, path);
  }
  for (const path of ['/orders', '/worker/orders', '/orders/']) {
    assert.equal(branchResource(path).orderId, null, path);
  }
});

test('scopes tablet link generation and device revocation to the target worker', () => {
  assert.equal(branchResource('/Worker/Team/user_A/device/').workerUserId, 'user_A');
  assert.equal(branchResource('/worker/team/user_%41/pairing-code').workerUserId, 'user_A');
});
