export type NodeType = "MANUFACTURER" | "CF_AGENT" | "INSPECTOR"
export type NodeStatus = "PENDING" | "APPROVED" | "REJECTED"

export interface FirmProfile {
  node_id: string
  ufid: string | null
  node_type: NodeType
  status: NodeStatus
  trade_name: string
  legal_name: string
  license_no: string
  license_authority: string
  license_validity: string   // ISO date string
  xln_id: string | null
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
  xln_id: string | null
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

export interface AuthTokens {
  access_token: string
  id_token: string
  refresh_token: string
  token_type: string
  expires_in: number
}
