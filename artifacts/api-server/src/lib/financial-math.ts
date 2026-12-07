export const SALES_BONUS_GROSS_FLOOR = 8_000_000;
export const SALES_BONUS_RATE = 0.14;
export const EMPLOYER_FACTOR = 1.28;
export const RENT_NET_TIER_ONE = 6_000_000;
export const RENT_NET_TIER_TWO = 8_000_000;
export const BASELINE_OPERATOR_COUNT = 2;
export const BASELINE_SUPERVISOR_COUNT = 1;
export const DEFAULT_OPERATOR_LIQUID_BASE = 553_000;
export const DEFAULT_SUPERVISOR_LIQUID_BASE = 650_000;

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

export function calculateBreakEvenNet(
  fixedCosts: number,
  rentEnabled: boolean,
  rentTierOneNet: number,
  rentTierTwoNet: number,
  rentRateTierTwo: number,
  rentRateTierThree: number,
) {
  if (!rentEnabled || fixedCosts < rentTierOneNet) return Math.round(fixedCosts);
  const fivePercentCandidate = fixedCosts / (1 - rentRateTierTwo);
  return Math.round(
    fivePercentCandidate <= rentTierTwoNet
      ? fivePercentCandidate
      : fixedCosts / (1 - rentRateTierThree),
  );
}

export function grossBreakEvenIncludingIva(netBreakEven: number, ivaRate: number) {
  return Math.ceil((netBreakEven * (1 + ivaRate)) / 1_000) * 1_000;
}
