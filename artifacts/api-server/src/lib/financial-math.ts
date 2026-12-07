export const SALES_BONUS_GROSS_FLOOR = 8_000_000;
export const SALES_BONUS_RATE = 0.14;
export const EMPLOYER_FACTOR = 1.28;
export const RENT_NET_TIER_ONE = 6_000_000;
export const RENT_NET_TIER_TWO = 8_000_000;

export function netEquivalentOfGross(gross: number, ivaRate: number) {
  return Math.round(gross / (1 + ivaRate));
}

export function calculateMonthlySalesBonus(
  gross: number,
  net: number,
  ivaRate: number,
  bonusRate: number,
  employerFactor: number,
) {
  const activated = gross >= SALES_BONUS_GROSS_FLOOR;
  const netFloor = netEquivalentOfGross(SALES_BONUS_GROSS_FLOOR, ivaRate);
  const netExcess = activated ? Math.max(0, net - netFloor) : 0;
  return {
    activated,
    netFloor,
    netExcess,
    liquidPerEligiblePerson: Math.round((netExcess * bonusRate) / employerFactor),
  };
}

export function calculateVariableRentRate(net: number) {
  if (net < RENT_NET_TIER_ONE) return 0;
  if (net <= RENT_NET_TIER_TWO) return 0.05;
  return 0.08;
}
