export type NodeType = "MANUFACTURER" | "CF_AGENT" | "INSPECTOR"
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
  state: string
  pincode: string
  police_station: string | null
  contact_name: string
  contact_phone: string
  contact_email: string
  drug_license_doc: string | null
  gst_cert_doc: string | null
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
  state: string
  pincode: string
  police_station: string | null
  contact_name: string
  contact_email: string
  contact_phone: string
  drug_license_doc: string | null
  gst_cert_doc: string | null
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
  formulation: string
  strength: string
  pack_size: string | null
  schedule_class: ScheduleClass
  controlled_flag: boolean
  created_at: string
  updated_at: string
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
