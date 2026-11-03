import { apiGet, apiPost } from "@/lib/api"
import type {
  AckReasonCode,
  ActiveSkusResponse,
  BatchPreviewSummary,
  BatchSummary,
  CustomerSale,
  DispensePreviewSummary,
  ExternalManufacturer,
  ExternalManufacturerListResponse,
  FirmLookupSummary,
  InventoryTransaction,
  PreflightResult,
  ReturnReasonCode,
  StockLedgerRow,
  TransferPreviewSummary,
  TxnStatus,
  TxnType,
} from "@/types"

// ─── Batches ──────────────────────────────────────────────────────────────

export interface BatchRegisterPayload {
  /** sku_id from /v1/firms/me/molecule-approvals/active-skus */
  mfr_sku_id: string
  /**
   * C&F agents only: the out-of-state manufacturer this batch belongs to.
   * Manufacturers leave it unset — the batch is always their own.
   */
  mfr_node_id?: string | null
  batch_no: string
  brand_name?: string | null
  mfg_date: string
  expiry_date: string
  pack_size: number
  num_packs: number
}

export interface ChequeFields {
  /** Required when payment_mode is CHEQUE, must be null otherwise. */
  cheque_no?: string | null
  cheque_image_s3_key?: string | null
}

export interface DispatchPayload extends ChequeFields {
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
}

export interface CustomerSalePayload {
  batch_id: string
  units_dispensed: number
  customer_name: string
  patient_mobile?: string | null
  patient_aadhaar?: string | null
  prescriber_name: string
  prescriber_registration_no: string
  prescription_doc_s3_key: string
  /** Only needed when the date could not be read off the prescription. */
  prescription_date?: string | null
  invoice_no: string
  invoice_date: string
}

export interface ReturnPayload extends ChequeFields {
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
}

// Preview bodies: documents are only uploaded once the user confirms.
export type DispatchPreviewPayload = Omit<DispatchPayload, "invoice_doc_s3_key" | "payment_proof_s3_key" | "eway_bill_s3_key" | "cheque_image_s3_key">
// Unlike the other documents, the prescription is uploaded before the check
// runs: it is what the check is about, so the preview needs its key.
export type CustomerSalePreviewPayload =
  Omit<CustomerSalePayload, "prescription_doc_s3_key"> & {
    prescription_doc_s3_key?: string | null
  }
export type ReturnPreviewPayload = Omit<ReturnPayload, "payment_proof_s3_key" | "cheque_image_s3_key">

export const inventoryApi = {
  // batches
  listBatches: () => apiGet<BatchSummary[]>("/v1/inventory/batches"),
  registerBatch: (body: BatchRegisterPayload) =>
    apiPost<BatchSummary>("/v1/inventory/batches", body),
  validateBatch: (body: BatchRegisterPayload) =>
    apiPost<PreflightResult<BatchPreviewSummary>>("/v1/inventory/batches/validate", body),

  // outward dispatch
  dispatchOutward: (body: DispatchPayload) =>
    apiPost<InventoryTransaction>("/v1/inventory/transactions/outward", body),
  validateDispatch: (body: DispatchPreviewPayload) =>
    apiPost<PreflightResult<TransferPreviewSummary>>("/v1/inventory/transactions/outward/validate", body),

  // customer sale (retailer → walk-in consumer, terminal)
  sellToCustomer: (body: CustomerSalePayload) =>
    apiPost<CustomerSale>("/v1/inventory/customer-sales", body),
  validateCustomerSale: (body: CustomerSalePreviewPayload) =>
    apiPost<PreflightResult<DispensePreviewSummary>>("/v1/inventory/customer-sales/validate", body),
  listCustomerSales: (params?: { limit?: number; offset?: number }) => {
    const qs = new URLSearchParams()
    if (params?.limit) qs.set("limit", String(params.limit))
    if (params?.offset) qs.set("offset", String(params.offset))
    const tail = qs.toString() ? `?${qs}` : ""
    return apiGet<CustomerSale[]>(`/v1/inventory/customer-sales${tail}`)
  },

  // returns
  initiateReturn: (body: ReturnPayload) =>
    apiPost<InventoryTransaction>("/v1/inventory/transactions/return", body),
  validateReturn: (body: ReturnPreviewPayload) =>
    apiPost<PreflightResult<TransferPreviewSummary>>("/v1/inventory/transactions/return/validate", body),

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
  listActiveSkus: (mfrNodeId?: string | null) =>
    apiGet<ActiveSkusResponse>(
      "/v1/firms/me/molecule-approvals/active-skus"
      + (mfrNodeId ? `?mfr_node_id=${encodeURIComponent(mfrNodeId)}` : ""),
    ),

  // Out-of-state manufacturers a C&F agent has recorded
  listExternalManufacturers: () =>
    apiGet<ExternalManufacturerListResponse>("/v1/firms/me/external-manufacturers"),
  createExternalManufacturer: (body: {
    trade_name: string
    legal_name: string
    license_no: string
    license_authority: string
    license_validity: string
    address: string
    district: string
    state: string
    pincode: string
    contact_name: string
    contact_phone: string
    contact_email: string
    gstin?: string | null
  }) => apiPost<ExternalManufacturer>("/v1/firms/me/external-manufacturers", body),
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
