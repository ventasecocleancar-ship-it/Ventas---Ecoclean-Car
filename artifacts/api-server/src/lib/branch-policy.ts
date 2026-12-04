/** Match the same case-insensitive, decoded resource IDs that Express handlers consume. */
export function branchResource(path: string) {
  let decoded: string;
  try { decoded = decodeURIComponent(path); }
  catch { return { invalid: true, orderId: null, workerUserId: null }; }
  const direct = decoded.match(/^\/(?:worker\/)?orders\/(?!barcode(?:\/|$))([^/]+)(?:\/|$)/i);
  const barcode = decoded.match(/^\/orders\/barcode\/([^/]+)\/?$/i);
  const idText = barcode?.[1].trim().toUpperCase().replace(/[\s-]+/g, "").match(/^EC0*(\d+)$/)?.[1];
  const orderId = direct ? Number(direct[1]) : barcode ? Number(idText) : null;
  const worker = decoded.match(/^\/worker\/team\/([^/]+)\/(?:pairing-code|device)\/?$/i);
  return {
    invalid: orderId !== null && (!Number.isSafeInteger(orderId) || orderId <= 0),
    orderId,
    workerUserId: worker?.[1] ?? null,
  };
}
