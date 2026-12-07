import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBreakEvenNet,
  calculateMonthlySalesBonus,
  calculateVariableRentRate,
  grossBreakEvenIncludingIva,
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

test('break-even includes three liquid salaries, quality bonuses, rent tiers and VAT', () => {
  const employerFactor = 1.28;
  const payrollCompanyCost = Math.round((2 * 553_000 + 650_000) * employerFactor);
  const qualityBonusCompanyCost = Math.round(3 * (15_000 + 15_000) * employerFactor);
  const fixedRent = Math.round(28.56 * 40_266);
  const monthlyOverhead = 1_875_000 + 200_000 + 500_000 + 150_000;
  const fixedCompanyCosts = payrollCompanyCost + qualityBonusCompanyCost + fixedRent + monthlyOverhead;
  assert.equal(fixedCompanyCosts, 6_237_877);
  const netBreakEven = calculateBreakEvenNet(fixedCompanyCosts, true, 6_000_000, 8_000_000, 0.05, 0.08);
  assert.equal(netBreakEven, 6_566_186);
  assert.equal(grossBreakEvenIncludingIva(netBreakEven, 0.19), 7_814_000);
  assert.equal(calculateBreakEvenNet(8_100_000, true, 6_000_000, 8_000_000, 0.05, 0.08), 8_804_348);
  assert.equal(calculateBreakEvenNet(fixedCompanyCosts, false, 6_000_000, 8_000_000, 0.05, 0.08), fixedCompanyCosts);
});
