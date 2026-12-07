import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCompleteServiceOrder } from '../src/lib/service-order.ts';

test('accepts a complete custom order of every catalog service', () => {
  assert.equal(isCompleteServiceOrder([3, 1, 2], [1, 2, 3]), true);
});

test('rejects duplicate, missing, unknown, and empty service orders', () => {
  assert.equal(isCompleteServiceOrder([1, 1, 3], [1, 2, 3]), false);
  assert.equal(isCompleteServiceOrder([1, 3], [1, 2, 3]), false);
  assert.equal(isCompleteServiceOrder([1, 2, 4], [1, 2, 3]), false);
  assert.equal(isCompleteServiceOrder([], [1]), false);
});
