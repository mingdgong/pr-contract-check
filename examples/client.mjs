export function renderReceipt(receipt) {
  if (!Number.isSafeInteger(receipt.totalCents)) {
    throw new TypeError("Receipt renderer requires integer totalCents.");
  }
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(receipt.totalCents / 100);
}
