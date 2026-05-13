import axios from "axios"
import { apiGet, apiPost } from "@/lib/api"
import type { CfAgentListResponse, CfAgentSummary, NodeStatus } from "@/types"

// ─── C&F Agent API ─────────────────────────────────────────────────────────

export interface CfAgentCreatePayload {
  trade_name: string
  legal_name: string
  license_no: string
  license_authority: string
  license_validity: string
  cin: string
  gstin: string
  address: string
  district: string
  pincode: string
  police_station?: string | null
  contact_name: string
  contact_phone: string
  contact_email: string
  drug_license_doc: string
  gst_cert_doc: string
}

export interface CfAgentCreateResponse {
  node_id: string
  status: NodeStatus
  message: string
  cognito_username: string
  temp_password: string
}

interface PresignedUrlData {
  upload_url: string
  s3_key: string
  expires_in: number
}

export async function uploadTxnDoc(
  file: File,
  docType: "invoice" | "eway_bill",
): Promise<string> {
  const res = await apiPost<PresignedUrlData>(
    "/v1/inventory/transactions/upload-url",
    { doc_type: docType, filename: file.name, content_type: file.type },
  )
  await axios.put(res.upload_url, file, {
    headers: { "Content-Type": file.type },
  })
  return res.s3_key
}

export async function uploadDestructionCert(file: File): Promise<string> {
  const res = await apiPost<PresignedUrlData>(
    "/v1/inventory/transactions/upload-url",
    { doc_type: "destruction_cert", filename: file.name, content_type: file.type },
  )
  await axios.put(res.upload_url, file, {
    headers: { "Content-Type": file.type },
  })
  return res.s3_key
}

export async function uploadFirmDoc(
  file: File,
  docType: "drug_license" | "gst_cert",
): Promise<string> {
  const res = await apiPost<PresignedUrlData>(
    "/v1/firms/documents/upload-url",
    { doc_type: docType, filename: file.name, content_type: file.type },
  )
  await axios.put(res.upload_url, file, {
    headers: { "Content-Type": file.type },
  })
  return res.s3_key
}

export const manufacturerApi = {
  createCfAgent: (body: CfAgentCreatePayload) =>
    apiPost<CfAgentCreateResponse>("/v1/manufacturer/cf-agents", body),

  listCfAgents: (status?: NodeStatus) => {
    const qs = status ? `?status=${status}` : ""
    return apiGet<CfAgentListResponse>(`/v1/manufacturer/cf-agents${qs}`)
  },
}
