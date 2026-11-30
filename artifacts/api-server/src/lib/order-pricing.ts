export type OrderDiscountType = "PORCENTAJE" | "MONTO" | null;

type DiscountCalculation =
  | {
      ok: true;
      discountType: OrderDiscountType;
      discountValue: number | null;
      discountAmount: number;
      total: number;
    }
  | { ok: false; error: string };

export function calculateOrderDiscount(
  subtotal: number,
  discountType: OrderDiscountType,
  discountValue: number | null,
): DiscountCalculation {
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) {
    return { ok: false, error: "El subtotal debe ser un monto entero válido" };
  }

  if ((discountType === null) !== (discountValue === null)) {
    return { ok: false, error: "Selecciona el tipo y el valor del descuento" };
  }

  if (discountType === null || discountValue === null) {
    return {
      ok: true,
      discountType: null,
      discountValue: null,
      discountAmount: 0,
      total: subtotal,
    };
  }

  if (!Number.isSafeInteger(discountValue) || discountValue < 0) {
    return { ok: false, error: "El descuento debe ser un monto entero válido" };
  }

  if (discountType === "PORCENTAJE" && discountValue > 100) {
    return { ok: false, error: "El descuento porcentual debe estar entre 0 y 100" };
  }

  if (discountType === "MONTO" && discountValue > subtotal) {
    return { ok: false, error: "El descuento no puede superar el subtotal" };
  }

  const discountAmount = discountType === "PORCENTAJE"
    ? Number((BigInt(subtotal) * BigInt(discountValue) + 50n) / 100n)
    : discountValue;

  return {
    ok: true,
    discountType: discountAmount > 0 ? discountType : null,
    discountValue: discountAmount > 0 ? discountValue : null,
    discountAmount,
    total: subtotal - discountAmount,
  };
}

export function recalculateOrderDiscount(
  subtotal: number,
  discountType: OrderDiscountType,
  discountValue: number | null,
): DiscountCalculation {
  const appliedValue = discountType === "MONTO" && discountValue !== null
    ? Math.min(discountValue, subtotal)
    : discountValue;
  const calculation = calculateOrderDiscount(subtotal, discountType, appliedValue);
  if (!calculation.ok) return calculation;

  return {
    ...calculation,
    discountType,
    discountValue,
  };
}
