export type NodeType = "MANUFACTURER" | "CF_AGENT"
export type NodeStatus = "PENDING" | "APPROVED" | "REJECTED"

export interface FirmProfile {
  node_id: string
  node_type: NodeType
  status: NodeStatus
  trade_name: string
  legal_name: string
  license_no: string
  xln_id: string | null
  gstin: string
  address: string
  district: string
  pincode: string
  police_station: string | null
  contact_name: string
  contact_phone: string
  contact_email: string
  drug_license_doc: string | null
  gst_cert_doc: string | null
  created_at: string
}

export interface AuthTokens {
  access_token: string
  id_token: string
  refresh_token: string
  token_type: string
  expires_in: number
}
