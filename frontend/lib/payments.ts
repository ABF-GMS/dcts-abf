import { translateMessage } from "@/i18n/client"

/**
 * Payment instruments offered on a stock movement. These four are the modes
 * the regulator maintains; the backend `PaymentModeEnum` accepts only these.
 */
export const PAYMENT_MODES = ["UPI", "RTGS", "NEFT", "CHEQUE"] as const
export type PaymentMode = (typeof PAYMENT_MODES)[number]

export const DEFAULT_PAYMENT_MODE: PaymentMode = "UPI"

/**
 * Modes retired from the form. `transaction_log` is append-only, so historical
 * rows keep these values and still need a readable label.
 */
export const RETIRED_PAYMENT_MODES = ["BANK_TRANSFER", "CARD", "CASH", "OTHER"] as const

export function isChequePayment(mode: string | null | undefined): boolean {
  return mode === "CHEQUE"
}

/** Human-readable label in the active locale; falls back to the raw code. */
export function paymentModeLabel(mode: string | null | undefined): string {
  if (!mode) return "—"
  return translateMessage(`inventory.paymentModes.${mode}`) ?? mode
}
