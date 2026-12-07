import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateMonthlySalesBonus,
  calculateVariableRentRate,
} from '../src/lib/financial-math.ts';

test('sales bonus starts at $8M gross and pays 14% only on net excess', () => {
  const below = calculateMonthlySalesBonus(7_999_999, 6_722_688, 0.19, 0.14, 1.28);
  assert.equal(below.activated, false);
  assert.equal(below.liquidPerEligiblePerson, 0);

  const atFloor = calculateMonthlySalesBonus(8_000_000, 6_722_689, 0.19, 0.14, 1.28);
  assert.equal(atFloor.activated, true);
  assert.equal(atFloor.netExcess, 0);
  assert.equal(atFloor.liquidPerEligiblePerson, 0);

  const above = calculateMonthlySalesBonus(8_100_000, 6_806_723, 0.19, 0.14, 1.28);
  assert.equal(above.activated, true);
  assert.equal(above.netExcess, 84_034);
  assert.equal(above.liquidPerEligiblePerson, 9_191);
});

test('variable rent uses net-sales brackets with the stated boundary values', () => {
  assert.equal(calculateVariableRentRate(5_999_999), 0);
  assert.equal(calculateVariableRentRate(6_000_000), 0.05);
  assert.equal(calculateVariableRentRate(8_000_000), 0.05);
  assert.equal(calculateVariableRentRate(8_000_001), 0.08);
});
