import axios from "axios"
import { apiPost } from "@/lib/api"

interface PresignedUrlData {
  upload_url: string
  s3_key: string
  expires_in: number
}

export async function uploadTxnDoc(
  file: File,
  docType: "invoice" | "eway_bill" | "payment_proof",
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

export async function uploadPrescription(file: File): Promise<string> {
  const res = await apiPost<PresignedUrlData>(
    "/v1/inventory/transactions/upload-url",
    { doc_type: "prescription", filename: file.name, content_type: file.type },
  )
  await axios.put(res.upload_url, file, { headers: { "Content-Type": file.type } })
  return res.s3_key
}
