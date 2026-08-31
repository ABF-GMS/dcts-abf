import { apiGet, apiPost } from "@/lib/api"
import type {
  AckReasonCode,
  ActiveSkusResponse,
  BatchSummary,
  CustomerSale,
  FirmLookupSummary,
  InventoryTransaction,
  ReturnReasonCode,
  StockLedgerRow,
  TxnStatus,
  TxnType,
} from "@/types"

// ─── Batches ──────────────────────────────────────────────────────────────

export interface BatchRegisterPayload {
  /** sku_id from /v1/firms/me/molecule-approvals/active-skus */
  mfr_sku_id: string
  batch_no: string
  brand_name?: string | null
  mfg_date: string
  expiry_date: string
  pack_size: number
  num_packs: number
}

export const inventoryApi = {
  // batches
  listBatches: () => apiGet<BatchSummary[]>("/v1/inventory/batches"),
  registerBatch: (body: BatchRegisterPayload) =>
    apiPost<BatchSummary>("/v1/inventory/batches", body),

  // outward dispatch
  dispatchOutward: (body: {
    to_ufid: string
    batch_id: string
    num_packs: number
    invoice_no: string
    invoice_date: string
    challan_ref?: string | null
    vehicle_no: string
    logistics_partner: string
    logistics_phone?: string | null
    reason_note?: string | null
    invoice_doc_s3_key: string
    eway_bill_s3_key?: string | null
    payment_mode: string
    payment_reference: string
    payment_proof_s3_key: string
  }) => apiPost<InventoryTransaction>("/v1/inventory/transactions/outward", body),

  // customer sale (retailer → walk-in consumer, terminal)
  sellToCustomer: (body: {
    batch_id: string
    units_dispensed: number
    customer_name: string
    patient_mobile?: string | null
    patient_aadhaar?: string | null
    prescriber_name: string
    prescriber_registration_no: string
    prescription_doc_s3_key: string
    invoice_no: string
    invoice_date: string
  }) => apiPost<CustomerSale>("/v1/inventory/customer-sales", body),
  listCustomerSales: (params?: { limit?: number; offset?: number }) => {
    const qs = new URLSearchParams()
    if (params?.limit) qs.set("limit", String(params.limit))
    if (params?.offset) qs.set("offset", String(params.offset))
    const tail = qs.toString() ? `?${qs}` : ""
    return apiGet<CustomerSale[]>(`/v1/inventory/customer-sales${tail}`)
  },

  // returns
  initiateReturn: (body: {
    to_ufid: string
    batch_id: string
    num_packs: number
    invoice_no: string
    invoice_date: string
    vehicle_no: string
    logistics_partner: string
    logistics_phone?: string | null
    return_reason_code: ReturnReasonCode
    reason_note?: string | null
    original_txn_id?: string | null
    payment_mode: string
    payment_reference: string
    payment_proof_s3_key: string
  }) => apiPost<InventoryTransaction>("/v1/inventory/transactions/return", body),

  // acknowledgement
  accept: (txnId: string, body?: { note?: string | null }) =>
    apiPost<InventoryTransaction>(
      `/v1/inventory/transactions/${txnId}/accept`,
      body ?? {},
    ),
  reject: (
    txnId: string,
    body: { reason_code: AckReasonCode; note?: string | null },
  ) =>
    apiPost<InventoryTransaction>(
      `/v1/inventory/transactions/${txnId}/reject`,
      body,
    ),
  cancel: (
    txnId: string,
    body: { reason_code: AckReasonCode; note?: string | null },
  ) =>
    apiPost<InventoryTransaction>(
      `/v1/inventory/transactions/${txnId}/cancel`,
      body,
    ),

  // reads
  listTransactions: (params?: {
    direction?: "inbound" | "outbound"
    txn_type?: TxnType
    status?: TxnStatus
    limit?: number
    offset?: number
  }) => {
    const qs = new URLSearchParams()
    if (params?.direction) qs.set("direction", params.direction)
    if (params?.txn_type) qs.set("txn_type", params.txn_type)
    if (params?.status) qs.set("status", params.status)
    if (params?.limit) qs.set("limit", String(params.limit))
    if (params?.offset) qs.set("offset", String(params.offset))
    const tail = qs.toString() ? `?${qs}` : ""
    return apiGet<InventoryTransaction[]>(`/v1/inventory/transactions${tail}`)
  },
  getStock: () => apiGet<StockLedgerRow[]>("/v1/inventory/stock"),
  listProducts: () =>
    apiGet<
      {
        drug_code: string
        generic_name: string
        brand_name: string | null
        pack_size: string | null
        schedule_class: "H" | "H1" | "X"
      }[]
    >("/v1/inventory/products"),
  listActiveSkus: () =>
    apiGet<ActiveSkusResponse>("/v1/firms/me/molecule-approvals/active-skus"),
  lookupFirm: (ufid: string) =>
    apiGet<FirmLookupSummary>(
      `/v1/inventory/firms/lookup?ufid=${encodeURIComponent(ufid)}`,
    ),

  searchFirms: (q: string, nodeType?: "MANUFACTURER" | "CF_AGENT" | "WHOLESALER" | "RETAILER" | "HOSPITAL" | "DE_ADDICTION_CENTER") => {
    const params = new URLSearchParams({ q })
    if (nodeType) params.set("node_type", nodeType)
    return apiGet<FirmLookupSummary[]>(
      `/v1/inventory/firms/search?${params.toString()}`,
    )
  },

  listApprovedCfAgents: () =>
    apiGet<FirmLookupSummary[]>("/v1/inventory/cf-agents"),
}

// ─── Display helpers ─────────────────────────────────────────────────────

export const ACK_REASON_LABELS: Record<AckReasonCode, string> = {
  NEVER_RECEIVED: "Shipment never received",
  DAMAGED: "Damaged in transit",
  WRONG_BATCH: "Wrong batch / mismatch with invoice",
  WRONG_QTY: "Quantity mismatch",
  EXPIRED: "Past expiry on arrival",
  DUPLICATE: "Duplicate of a prior shipment",
  DATA_ENTRY_ERROR: "Data entry error / typo",
  OTHER: "Other",
}

export const RETURN_REASON_LABELS: Record<ReturnReasonCode, string> = {
  EXPIRED: "Expired stock",
  DAMAGED: "Damaged",
  WRONG_SHIPMENT: "Wrong shipment",
  OVERSTOCK: "Overstock",
  QUALITY_ISSUE: "Quality issue",
  OTHER: "Other",
}

export const TXN_STATUS_LABELS: Record<TxnStatus, string> = {
  INITIATED: "In transit",
  CONFIRMED: "Accepted",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
}

// ─── Pack-based quantity helpers ─────────────────────────────────────────

/** Number of whole packs an atomic quantity represents. */
export function packsOf(atomicQty: number, packSize: number | null): number {
  if (!packSize || packSize <= 0) return atomicQty
  return Math.floor(atomicQty / packSize)
}

/** Render an atomic quantity as packs, e.g. "10 packs (100 units)". */
export function fmtPacks(atomicQty: number, packSize: number | null): string {
  if (!packSize || packSize <= 0) return `${atomicQty} units`
  const packs = atomicQty / packSize
  return `${packs} ${packs === 1 ? "pack" : "packs"} (${atomicQty} units)`
}
