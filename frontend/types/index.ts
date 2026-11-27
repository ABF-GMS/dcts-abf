export type NodeType =
  | "MANUFACTURER"
  | "CF_AGENT"
  | "WHOLESALER"
  | "RETAILER"
  | "HOSPITAL"
  | "DE_ADDICTION_CENTER"
  | "INSPECTOR"
  | "ADMIN"

// Single source of truth for human-readable node-type labels.
export const NODE_TYPE_LABELS: Record<NodeType, string> = {
  MANUFACTURER: "Manufacturer",
  CF_AGENT: "C&F Agent",
  WHOLESALER: "Wholesaler",
  RETAILER: "Retailer",
  HOSPITAL: "Hospital",
  DE_ADDICTION_CENTER: "De-addiction Centre",
  INSPECTOR: "Inspector",
  ADMIN: "Admin",
}
export type NodeStatus = "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED"

export type DocVerificationStatus =
  | "PENDING"
  | "VERIFIED"
  | "MISMATCH"
  | "UNREADABLE"
  | "SKIPPED"

export type GstinVerificationStatus =
  | "PENDING"
  | "VERIFIED"
  | "MISMATCH"
  | "INACTIVE"
  | "NOT_FOUND"
  | "UNAVAILABLE"

export interface FirmLicense {
  license_id: string
  title: string
  license_no: string
  license_authority: string | null
  license_validity: string | null
  doc_s3_key: string
  verification_status: DocVerificationStatus
  verification_notes: string | null
}

export interface FirmPremisePhoto {
  photo_id: string
  s3_key: string
  caption: string | null
}

export interface FirmProfile {
  node_id: string
  ufid: string | null
  node_type: NodeType
  status: NodeStatus
  trade_name: string
  legal_name: string
  license_no: string
  license_authority: string
  license_validity: string
  cin: string | null
  gstin: string
  address: string
  district: string
  district_id: string
  state: string
  pincode: string
  police_station: string | null
  contact_name: string
  contact_phone: string
  contact_email: string
  drug_license_doc: string | null
  gst_cert_doc: string | null
  cin_doc_s3_key: string | null
  gstin_verification_status: GstinVerificationStatus
  gstin_verification_notes: string | null
  drug_license_verification_status: DocVerificationStatus
  gst_cert_verification_status: DocVerificationStatus
  additional_licenses: FirmLicense[]
  rejection_reason: string | null
  approved_at: string | null
  created_at: string
}

export interface FirmListItem {
  node_id: string
  ufid: string | null
  node_type: NodeType
  status: NodeStatus
  trade_name: string
  legal_name: string
  license_no: string
  license_authority: string
  license_validity: string
  gstin: string
  cin: string | null
  address: string
  district: string
  district_id: string
  state: string
  pincode: string
  police_station: string | null
  contact_name: string
  contact_email: string
  contact_phone: string
  drug_license_doc: string | null
  gst_cert_doc: string | null
  cin_doc_s3_key: string | null
  gstin_verification_status: GstinVerificationStatus
  gstin_verification_notes: string | null
  drug_license_verification_status: DocVerificationStatus
  gst_cert_verification_status: DocVerificationStatus
  additional_licenses: FirmLicense[]
  premise_photos: FirmPremisePhoto[]
  rejection_reason: string | null
  created_at: string
  approved_at: string | null
}

export interface FirmListResponse {
  items: FirmListItem[]
  total: number
  page: number
  page_size: number
}

export type ScheduleClass = "H" | "H1" | "X"

export interface Formulation {
  drug_code: string
  generic_name: string
  brand_name: string | null
  pack_size: string | null
  schedule_class: ScheduleClass
  controlled_flag: boolean
  low_stock_threshold: number | null
  high_stock_threshold: number | null
  created_at: string
  updated_at: string
}

// â”€â”€ Wholesaler / Retailer per-drug authorizations â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export interface DrugAuthorization {
  authorization_id: string
  node_id: string
  trade_name: string | null
  node_type: NodeType | null
  drug_code: string
  generic_name: string | null
  schedule_class: ScheduleClass | null
  doc_s3_key: string
  doc_expires_at: string
  license_group_id: string | null
  license_no: string | null
  license_authority: string | null
  status: MfrFormulationStatus
  reviewed_by: string | null
  reviewed_at: string | null
  review_notes: string | null
  created_at: string
}

export interface DrugAuthorizationListResponse {
  items: DrugAuthorization[]
  total: number
}

export interface DrugAuthorizationCreateRequest {
  drug_code?: string
  drug_codes?: string[]
  doc_s3_key: string
  doc_expires_at: string
  license_no?: string
  license_authority?: string
}

export interface DrugAuthorizationReuploadRequest {
  doc_s3_key: string
  doc_expires_at: string
  license_no?: string
  license_authority?: string
}

export interface OfficialOrderDrug {
  drug_code: string
  generic_name: string | null
  schedule_class: ScheduleClass | null
}

export interface OfficialOrder {
  order_id: string
  node_id: string
  trade_name: string | null
  order_no: string
  issuing_authority: string
  expires_at: string
  doc_s3_key: string
  status: MfrFormulationStatus
  drugs: OfficialOrderDrug[]
  reviewed_by: string | null
  reviewed_at: string | null
  review_notes: string | null
  created_at: string
}

export interface OfficialOrderListResponse {
  items: OfficialOrder[]
  total: number
}

export interface FormulationListResponse {
  items: Formulation[]
  total: number
}

export interface AuthTokens {
  access_token: string
  id_token: string
  refresh_token: string
  token_type: string
  expires_in: number
}

// â”€â”€â”€ Inventory â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export type TxnType = "SALE" | "TRANSFER" | "RETURN" | "ADJUSTMENT"
export type TxnStatus = "INITIATED" | "CONFIRMED" | "REJECTED" | "CANCELLED"

export type AckReasonCode =
  | "NEVER_RECEIVED"
  | "DAMAGED"
  | "WRONG_BATCH"
  | "WRONG_QTY"
  | "EXPIRED"
  | "DUPLICATE"
  | "DATA_ENTRY_ERROR"
  | "OTHER"

export type ReturnReasonCode =
  | "EXPIRED"
  | "DAMAGED"
  | "WRONG_SHIPMENT"
  | "OVERSTOCK"
  | "QUALITY_ISSUE"
  | "OTHER"

export interface BatchSummary {
  batch_id: string
  manufacturer_id: string
  drug_code: string
  drug_generic_name: string | null
  drug_schedule: ScheduleClass | null
  batch_no: string
  brand_name: string | null
  mfg_date: string
  expiry_date: string
  pack_size: number
  qty_produced: number
  qty_released: number
  qty_destroyed: number
  qty_in_hand: number
  is_expired: boolean
  created_at: string
}

export interface AcknowledgementSummary {
  ack_id: string
  txn_id: string
  new_status: TxnStatus
  acted_by_node_id: string
  acted_by_ufid: string | null
  acted_at: string
  reason_code: AckReasonCode | null
  reason_note: string | null
}

export interface InventoryTransaction {
  txn_id: string
  txn_type: TxnType
  status: TxnStatus
  from_node_id: string
  from_ufid: string | null
  from_trade_name: string | null
  to_node_id: string
  to_ufid: string | null
  to_trade_name: string | null
  batch_id: string
  batch_no: string | null
  pack_size: number | null
  drug_code: string
  drug_generic_name: string | null
  qty: number
  invoice_no: string
  invoice_date: string
  challan_ref: string | null
  vehicle_no: string | null
  logistics_partner: string | null
  logistics_phone: string | null
  invoice_doc_s3_key: string | null
  eway_bill_s3_key: string | null
  payment_mode: string | null
  payment_reference: string | null
  cheque_no: string | null
  cheque_image_s3_key: string | null
  payment_proof_s3_key: string | null
  original_txn_id: string | null
  reason_note: string | null
  logged_by: string
  logged_at: string
  latest_acknowledgement: AcknowledgementSummary | null
}

export interface StockLedgerRow {
  ledger_id: string
  node_id: string
  batch_id: string
  batch_no: string
  pack_size: number
  drug_code: string
  drug_generic_name: string
  drug_schedule: ScheduleClass
  expiry_date: string
  qty_in_hand: number
  qty_in_transit_in: number
  qty_in_transit_out: number
  qty_dispensed_out: number
  last_updated: string
  is_expired: boolean
}

export type ExpiryStockStatus = "expired" | "near_expiry"

export interface ExpiryStockTotals {
  batches: number
  holdings: number
  qty: number
}

export interface ExpiryStockItem {
  ledger_id: string
  batch_id: string
  batch_no: string
  drug_code: string
  generic_name: string
  schedule_class: ScheduleClass
  expiry_date: string
  days_to_expiry: number
  status: ExpiryStockStatus
  qty_in_hand: number
  holder_node_id: string
  holder_ufid: string | null
  holder_name: string
  holder_type: NodeType
  holder_district: string
}

export interface ExpiryStockResponse {
  expired: ExpiryStockTotals
  near_expiry: ExpiryStockTotals
  items: ExpiryStockItem[]
  total: number
  page: number
  page_size: number
  near_expiry_days: number
}

export interface CustomerSale {
  sale_id: string
  retailer_node_id: string
  batch_id: string
  batch_no: string | null
  drug_code: string
  drug_generic_name: string | null
  qty: number
  customer_name: string
  patient_mobile_masked: string | null
  patient_aadhaar_masked: string | null
  prescriber_name: string
  prescriber_registration_no: string
  prescription_doc_s3_key: string | null
  invoice_no: string
  invoice_date: string
  sold_at: string
}

// ─── Out-of-state manufacturers recorded by a C&F agent ───────────────────

export interface ExternalManufacturer {
  node_id: string
  ufid: string | null
  trade_name: string
  legal_name: string
  license_no: string
  license_authority: string
  license_validity: string
  address: string
  district: string
  district_id: string
  state: string
  pincode: string
  contact_name: string
  contact_phone: string
  contact_email: string
  gstin: string | null
  created_at: string
}

export interface ExternalManufacturerListResponse {
  items: ExternalManufacturer[]
  total: number
}

// ─── Inspector geography ──────────────────────────────────────────────────

export interface InspectorDistrict {
  district_id: string
  name: string
  is_primary: boolean
}

export interface InspectorDistrictsResponse {
  districts: InspectorDistrict[]
  primary_district_id: string | null
}

// ─── Transaction preview (server-side preflight checks) ───────────────────

export interface PreflightIssue {
  code: string
  message: string
  field: string | null
  params: Record<string, string | number>
}

export interface PreflightResult<TSummary> {
  ok: boolean
  errors: PreflightIssue[]
  warnings: PreflightIssue[]
  summary: TSummary
}

export interface PartySummary {
  node_id: string
  ufid: string | null
  trade_name: string
  node_type: NodeType
  district: string | null
}

export interface BatchSnapshot {
  batch_id: string
  batch_no: string
  drug_code: string
  drug_generic_name: string | null
  drug_schedule: ScheduleClass | null
  expiry_date: string
  pack_size: number
}

export interface BatchPreviewSummary {
  /** Set when a C&F agent registers for an out-of-state manufacturer. */
  manufacturer_name: string | null
  manufacturer_state: string | null
  drug_code: string | null
  drug_generic_name: string | null
  drug_schedule: ScheduleClass | null
  dosage_form: string | null
  strength: string | null
  xln_id: string | null
  batch_no: string
  brand_name: string | null
  mfg_date: string
  expiry_date: string
  pack_size: number
  num_packs: number
  qty_units: number
  shelf_life_days: number
}

export interface TransferPreviewSummary {
  txn_type: TxnType
  sender: PartySummary
  receiver: PartySummary | null
  batch: BatchSnapshot | null
  num_packs: number
  qty_units: number | null
  qty_in_hand_before: number | null
  qty_in_hand_after: number | null
}

/** What was read off the attached prescription, shown in the dispense preview. */
export interface PrescriptionSnapshot {
  prescription_id: string
  analysis_status: "OK" | "FAILED" | "TIMED_OUT" | "SKIPPED"
  is_prescription: boolean | null
  /** False when the prescription was already on record and so was not read again. */
  reading_available: boolean
  patient_name: string | null
  prescriber_name: string | null
  clinic: string | null
  prescription_date: string | null
  /** What was read where a date was expected, when it could not be
   *  interpreted. Transient: never stored. */
  prescription_date_text: string | null
  /** A date found in the page text when none was read. Awaiting the
   *  pharmacist's confirmation; not the prescription's date until then. */
  date_candidate: string | null
  date_source: "OCR" | "OCR_OVERRIDDEN" | "OCR_SCANNED" | "MANUAL" | null
  drugs: string[]
  legibility: string | null
  confidence: number | null
  dispensed_stamp_detected: boolean
  valid_days: number
  valid_until: string | null
  use_count: number
  last_used_at: string | null
  matching_prescriptions: number
}

export interface DispensePreviewSummary {
  dispenser: PartySummary
  batch: BatchSnapshot | null
  units_dispensed: number
  qty_in_hand_before: number | null
  qty_in_hand_after: number | null
  prescription: PrescriptionSnapshot | null
}

export interface FirmLookupSummary {
  node_id: string
  ufid: string | null
  trade_name: string
  legal_name: string
  node_type: NodeType
  district: string
  state: string
}

// â”€â”€â”€ Stock destruction â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export type DestructionStatus =
  | "PENDING"      // Awaiting Phase 1 inspector decision
  | "APPROVED"     // Phase 1 approved â€” manufacturer must upload cert
  | "REJECTED"     // Phase 1 rejected â€” terminal
  | "CANCELLED"    // Manufacturer cancelled while PENDING â€” terminal
  | "DOC_PENDING"  // Cert uploaded â€” awaiting Phase 2 inspector decision
  | "COMPLETED"    // Phase 2 approved â€” stock written off
  | "DOC_REJECTED" // Phase 2 rejected â€” manufacturer re-uploads

// â”€â”€â”€ Geography master â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface GeographyDistrict {
  district_id: string
  state: string
  name: string
  is_active: boolean
  created_at: string
}

export interface DistrictListResponse {
  items: GeographyDistrict[]
  total: number
}

// â”€â”€â”€ Admin inspector accounts â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface InspectorDistrictBrief {
  district_id: string
  name: string
}

export interface AdminInspectorItem {
  node_id: string
  ufid: string | null
  status: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED"
  trade_name: string
  legal_name: string
  contact_name: string
  contact_email: string
  contact_phone: string
  /** Primary / home district (matches the office address). */
  district: string
  district_id: string
  state: string
  /** Full set of districts this inspector covers. */
  districts: InspectorDistrictBrief[]
  created_at: string
  approved_at: string | null
}

export interface AdminInspectorDistrictsResponse {
  node_id: string
  districts: InspectorDistrictBrief[]
}

// â”€â”€â”€ C&F â†” Wholesaler partnership links â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export type CfWholesalerLinkStatus = "PENDING" | "APPROVED" | "REJECTED"

export interface WholesalerLink {
  link_id: string
  status: CfWholesalerLinkStatus
  direction: "incoming" | "outgoing"
  counterparty_node_id: string
  counterparty_ufid: string | null
  counterparty_trade_name: string
  counterparty_legal_name: string
  counterparty_district: string
  requested_at: string
  responded_at: string | null
  response_note: string | null
}

export interface WholesalerLinkListResponse {
  items: WholesalerLink[]
  total: number
}

export interface AdminInspectorListResponse {
  items: AdminInspectorItem[]
  total: number
}

export interface AdminCreateInspectorRequest {
  trade_name: string
  legal_name: string
  contact_name: string
  contact_email: string
  contact_phone: string
  district_id: string
  state?: string
  initial_password: string
}

export interface AdminCreateInspectorResponse {
  node_id: string
  ufid: string
  status: "APPROVED"
  cognito_username: string
  initial_password: string
}

// â”€â”€â”€ Manufacturer formulations (Phase 3) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export type DosageForm = string

export type StrengthUnit = string

export type MfrFormulationStatus =
  | "PENDING" | "ACTIVE" | "EXPIRED" | "SUSPENDED" | "REJECTED"

export const DOSAGE_FORMS: DosageForm[] = [
  "TABLET", "CAPSULE", "SYRUP", "SUSPENSION", "INJECTION",
  "VIAL", "AMPOULE", "DROPS", "OINTMENT", "CREAM",
  "POWDER", "INHALER", "PATCH",
]

export const STRENGTH_UNITS: StrengthUnit[] = [
  "MG", "MCG", "G", "ML", "IU",
  "MG_PER_ML", "MCG_PER_ML", "MG_PER_G", "PERCENT",
]

// Phase 3.1 model: per-MFR molecule approval (parent) + SKU children.

export interface SkuItem {
  sku_id: string
  dosage_form: DosageForm
  strength_value: string
  strength_unit: StrengthUnit
  created_at: string
}

export interface MoleculeApproval {
  approval_id: string
  mfr_node_id: string
  trade_name: string | null
  drug_code: string
  generic_name: string | null
  schedule_class: ScheduleClass | null
  xln_id: string | null
  doc_s3_key: string
  doc_expires_at: string
  status: MfrFormulationStatus
  /** Document date is past. May be true while `status` still reads ACTIVE,
   *  because the sweep that flips it runs on a schedule. */
  doc_expired: boolean
  reviewed_by: string | null
  reviewed_at: string | null
  review_notes: string | null
  skus: SkuItem[]
  created_at: string
}

export interface MoleculeApprovalListResponse {
  items: MoleculeApproval[]
  total: number
}

export interface MoleculeApprovalCreateRequest {
  drug_code: string
  doc_s3_key: string
  doc_expires_at: string
  /** Set only when a C&F agent acts for an out-of-state manufacturer. */
  mfr_node_id?: string | null
}

export interface MoleculeApprovalReuploadRequest {
  doc_s3_key: string
  doc_expires_at: string
  /** Set only when a C&F agent acts for an out-of-state manufacturer. */
  mfr_node_id?: string | null
}

export interface SkuCreateRequest {
  dosage_form: DosageForm
  strength_value: string
  strength_unit: StrengthUnit
}

export interface ActiveSkuOption {
  sku_id: string
  approval_id: string
  drug_code: string
  generic_name: string
  dosage_form: DosageForm
  strength_value: string
  strength_unit: StrengthUnit
  schedule_class: ScheduleClass
  label: string
}

export interface ActiveSkusResponse {
  items: ActiveSkuOption[]
  total: number
}

// â”€â”€â”€ Notifications â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export type NotificationKind =
  | "TXN_RECEIVED"
  | "TXN_CONFIRMED"
  | "TXN_REJECTED"
  | "TXN_CANCELLED"
  | "DESTRUCTION_APPROVED"
  | "DESTRUCTION_REJECTED"
  | "DESTRUCTION_COMPLETED"
  | "DESTRUCTION_DOC_REJECTED"
  | "RENEWAL_APPROVED"
  | "RENEWAL_REJECTED"
  | "FIRM_APPROVED"
  | "FIRM_REJECTED"
  | "FIRM_REGISTERED"
  | "EXCESS_STOCK"

export interface NotificationItem {
  notification_id: string
  kind: NotificationKind
  title: string
  body: string
  link: string | null
  is_read: boolean
  created_at: string
}

export interface NotificationListResponse {
  items: NotificationItem[]
  total: number
  unread: number
}

// â”€â”€â”€ Firm dashboard / summary â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface FirmDashboardStockByDrug {
  drug_code: string
  generic_name: string
  schedule_class: ScheduleClass
  qty: number
}

export interface FirmDashboardLowStockDrug {
  drug_code: string
  generic_name: string
  qty: number
  low_stock_threshold: number
}

export interface FirmDashboardHighStockDrug {
  drug_code: string
  generic_name: string
  qty: number
  high_stock_threshold: number
}

export interface FirmDashboard {
  stock: {
    total_qty_in_hand: number
    distinct_batches: number
    expiring_soon_batches: number
    expired_in_hand_batches: number
    expiring_30d_batches: number
    expiring_30d_qty: number
    by_drug: FirmDashboardStockByDrug[]
  }
  transactions: {
    total: number
    outbound_30d: number
    inbound_30d: number
    outbound_qty_7d: number
    outbound_qty_prev_7d: number
    inbound_qty_7d: number
    inbound_qty_prev_7d: number
  }
  pending: {
    inbound_acks: number
    outbound_acks: number
    returns_initiated_outbound: number
    rejected_outbound_30d: number
  }
  destruction: {
    doc_pending: number
    doc_rejected: number
    pending_review: number
  }
  alerts: {
    low_stock_drugs: FirmDashboardLowStockDrug[]
    high_stock_drugs: FirmDashboardHighStockDrug[]
  }
  license: {
    validity: string | null
    days_to_expiry: number | null
    pending_renewals: number
  }
}

export interface FirmSummaryBucket {
  count: number
  qty: number
}

export interface FirmSummary {
  in_transit: { outbound: FirmSummaryBucket; inbound: FirmSummaryBucket }
  accepted: { inbound: FirmSummaryBucket }
  returns: { outbound: FirmSummaryBucket; inbound: FirmSummaryBucket }
  destructions: Record<string, FirmSummaryBucket>
  filters: {
    drug_code: string | null
    from: string | null
    to: string | null
  }
}

// â”€â”€â”€ License renewal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export type LicenseRenewalStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED"

export interface LicenseRenewalRequest {
  renewal_id: string
  node_id: string
  trade_name: string | null
  ufid: string | null
  new_license_no: string
  new_license_authority: string
  new_license_validity: string
  new_doc_s3_key: string
  old_license_no: string
  old_license_authority: string
  old_license_validity: string
  old_doc_s3_key: string | null
  status: LicenseRenewalStatus
  submitted_at: string
  reviewed_by: string | null
  reviewed_at: string | null
  review_notes: string | null
}

export interface LicenseRenewalListResponse {
  items: LicenseRenewalRequest[]
  total: number
}

// â”€â”€â”€ Admin dashboard â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface AdminOnboardingStat {
  approved: number
  pending: number
  rejected: number
  suspended: number
  total: number
}

export interface AdminEnrolledStats {
  total: number
  by_type: Record<string, number>
  by_status: Record<string, number>
  onboarding: Record<string, AdminOnboardingStat>
}

export interface AdminTransaction {
  txn_id: string
  txn_type: TxnType | "DISPENSING"
  status: TxnStatus
  qty: number
  logged_at: string
  drug_code: string
  drug_generic_name: string
  batch_no: string | null
  vehicle_no: string | null
  logistics_partner: string | null
  logistics_phone: string | null
  payment_mode: string | null
  payment_reference: string | null
  cheque_no: string | null
  from_trade_name: string
  from_ufid: string | null
  from_district: string
  from_node_type: string
  to_trade_name: string
  to_ufid: string | null
  to_district: string
  to_node_type: string
}

export interface AdminTransactionsResponse {
  items: AdminTransaction[]
  total: number
  page: number
  page_size: number
}

export interface AdminStockByManufacturer {
  name: string
  qty: number
}

export interface AdminStockByMolecule {
  name: string
  qty: number
  low_threshold: number | null
  high_threshold: number | null
}

export interface AdminStockStats {
  total_qty_in_hand: number
  by_manufacturer: AdminStockByManufacturer[]
  by_molecule: AdminStockByMolecule[]
}

export interface AdminTransactionStats {
  total: number
  last_30_days: number
}

export interface AdminGeoSplit {
  punjab: number
  other: number
}

export interface AdminGeoStats {
  manufacturers_by_punjab: AdminGeoSplit
  cf_agents_by_punjab: AdminGeoSplit
}

export interface RecentTransaction {
  txn_id: string
  txn_type: TxnType
  status: TxnStatus
  qty: number
  logged_at: string
  from_trade_name: string | null
  from_ufid: string | null
  to_trade_name: string | null
  to_ufid: string | null
  drug_generic_name: string | null
}

export interface AdminAlerts {
  pending_approvals: number
  expiring_soon_batches: number
  pending_destructions: number
  licenses_expiring_30d: number
  suspicious_movements_24h: number
  expired_stock_not_destroyed: number
  firms_with_bad_docs: number
  pending_license_renewals: number
}

export interface AdminPulseBucket {
  hour: string
  count: number
}

export interface AdminPulse {
  txns_24h: number
  txns_24h_prev: number
  hourly: AdminPulseBucket[]
}

export interface AdminDashboard {
  enrolled: AdminEnrolledStats
  stock: AdminStockStats
  geo: AdminGeoStats
  transactions: AdminTransactionStats
  alerts: AdminAlerts
  pulse: AdminPulse
}

// â”€â”€â”€ Admin search â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface SearchFirmHit {
  node_id: string
  ufid: string | null
  trade_name: string
  legal_name: string
  node_type: NodeType
  status: NodeStatus
  license_no: string
  gstin: string
  district: string
  state: string
}

export interface SearchTxnHit {
  txn_id: string
  txn_type: TxnType
  status: TxnStatus
  qty: number
  invoice_no: string
  logged_at: string
  from_trade_name: string | null
  to_trade_name: string | null
  drug_generic_name: string | null
}

export interface AdminSearchResponse {
  firms: SearchFirmHit[]
  transactions: SearchTxnHit[]
}

export interface AdminNodeListResponse {
  items: FirmListItem[]
  total: number
  page: number
  page_size: number
}

export interface DestructionRequest {
  destruction_id: string
  node_id: string
  batch_id: string
  batch_no: string | null
  pack_size: number | null
  drug_generic_name: string | null
  drug_code: string | null
  qty_to_destroy: number
  reason: string
  status: DestructionStatus
  requested_at: string
  // Phase 1 review
  phase1_reviewed_by: string | null
  phase1_reviewed_at: string | null
  phase1_review_notes: string | null
  // Destruction certificate
  doc_s3_key: string | null
  doc_submitted_at: string | null
  // Phase 2 review
  phase2_reviewed_by: string | null
  phase2_reviewed_at: string | null
  phase2_review_notes: string | null
}

// â”€â”€â”€ Admin Â· stocks & insights (Wave 7) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface EntityHolding {
  node_id: string
  trade_name: string
  node_type: NodeType
  qty: number
}

export interface DistrictStockRow {
  district: string
  total_qty: number
  distinct_batches: number
  firm_count: number
  qty_dispensed: number
  schedule_split: Record<string, number>
  entities: EntityHolding[]
}

export interface DistrictStockResponse {
  items: DistrictStockRow[]
  filters: { drug_code: string | null; schedule_class: string | null; dispense_range: "all" | "30d" }
}

export interface ManufacturerStockRow {
  node_id: string
  trade_name: string
  district: string
  total_qty: number
  distinct_batches: number
  distinct_drugs: number
  schedule_split: Record<string, number>
}

export interface ManufacturerStockResponse {
  items: ManufacturerStockRow[]
  filters: { drug_code: string | null; schedule_class: string | null }
}

// Excess-stock is the only alert kind: controlled molecules (Tramadol /
// Tapentadol, oral solid) held above the per-licensee-category cap.
export type StockAlertBucket = "HIGH"

export interface StockAlertRow {
  node_id: string
  ufid: string | null
  trade_name: string
  district: string
  node_type: NodeType
  drug_code: string
  generic_name: string
  schedule_class: ScheduleClass
  qty_in_hand: number
  high_threshold: number   // the licensee-category excess cap
  bucket: StockAlertBucket
}

export interface StockAlertsResponse {
  items: StockAlertRow[]
  counts: Record<StockAlertBucket, number>
}

export type TrendMetric =
  | "dispatched_qty"
  | "accepted_qty"
  | "destroyed_qty"
  | "expired_stock"

export interface TrendPoint {
  bucket: string
  value: number
}

export interface TrendResponse {
  metric: TrendMetric
  interval: "day" | "week"
  filters: Record<string, string | null>
  series: TrendPoint[]
}

export interface FlowCell {
  from_district: string
  to_district: string
  qty: number
}

export interface FlowResponse {
  districts: string[]
  cells: FlowCell[]
  filters: Record<string, string | null>
}

export interface AuditLogItem {
  log_id: string
  node_id: string | null
  actor_email: string | null
  actor_role: string | null
  actor_name: string | null
  action: string
  category: string
  result: string
  summary: string | null
  entity_type: string
  entity_id: string
  old_value: Record<string, unknown> | null
  new_value: Record<string, unknown> | null
  route: string | null
  http_method: string | null
  request_id: string | null
  user_agent: string | null
  event_metadata: Record<string, unknown> | null
  logged_at: string
}

export interface AuditLogListResponse {
  items: AuditLogItem[]
  total: number
  page: number
  page_size: number
}

// ─── Admin monitoring: batch-tracking flowchart ─────────────────────────────

export interface FlowchartNode {
  node_id: string
  ufid: string | null
  trade_name: string
  node_type: NodeType
  district: string
  state: string
  dispatched_qty: number
  in_transit_qty: number
  children: FlowchartNode[]
}

export interface FlowchartResponse {
  roots: FlowchartNode[]
  filters: Record<string, string | null>
  total_dispatched_qty: number
  entity_count: number
  /**
   * Registered batches carrying the number searched for, ignoring the date
   * window. Distinguishes "no such batch" from "that batch did not move in
   * these dates", which would otherwise both render as an empty chart. Zero
   * when no batch number was given.
   */
  matching_batches: number
}

// ─── Admin monitoring: district heat map ────────────────────────────────────

export type HeatMetric = "sale" | "stock"
export type HeatPeriod =
  | "today"
  | "yesterday"
  | "last_7"
  | "last_30"
  | "this_month"
  | "last_month"
  | "custom"

/** The four dates a custom period needs. All or none. */
export interface HeatCustomRange {
  current_from: string
  current_to: string
  compare_from: string
  compare_to: string
}

export interface HeatRetailerStock {
  node_id: string
  ufid: string | null
  trade_name: string
  node_type: NodeType
  qty: number
}

export interface HeatDistrict {
  district: string
  current_value: number
  previous_value: number
  change_pct: number | null
  stock_in_hand: number
  retailers: HeatRetailerStock[]
}

export interface HeatLegendBucket {
  label: string
  min_value: number
  max_value: number
}

export interface HeatmapResponse {
  metric: HeatMetric
  period: HeatPeriod
  metric_label: string
  current_window: { from: string; to: string }
  previous_window: { from: string; to: string }
  districts: HeatDistrict[]
  legend: HeatLegendBucket[]
  filters: Record<string, string | null>
}

// ─── Admin monitoring: stakeholder single page ──────────────────────────────

export interface StakeholderListItem {
  node_id: string
  ufid: string | null
  trade_name: string
  node_type: NodeType
  district: string
  state: string
  is_external_manufacturer: boolean
}

export interface StakeholderListResponse {
  items: StakeholderListItem[]
  total: number
}

export interface StakeholderPartner {
  node_id: string
  ufid: string | null
  trade_name: string
  node_type: NodeType
  district: string
  direction: "upstream" | "downstream"
  txn_count: number
  qty: number
}

export interface StakeholderMonth {
  month: string
  inbound_qty: number
  outbound_qty: number
  sold_qty: number
}

export interface StakeholderStockRow {
  drug_code: string
  generic_name: string
  schedule_class: ScheduleClass
  qty: number
}

export interface StakeholderDistrictRow {
  district: string
  qty: number
}

export interface StakeholderResponse {
  node_id: string
  ufid: string | null
  trade_name: string
  legal_name: string
  node_type: NodeType
  district: string
  state: string
  contact_name: string
  contact_phone: string
  contact_email: string
  license_no: string
  license_validity: string
  is_external_manufacturer: boolean
  partners: StakeholderPartner[]
  history: StakeholderMonth[]
  stock: StakeholderStockRow[]
  total_stock_qty: number
  district_footprint: StakeholderDistrictRow[]
  filters: Record<string, string | null>
}
