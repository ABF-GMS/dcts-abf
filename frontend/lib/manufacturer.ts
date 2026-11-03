import axios from "axios"
import { apiPost } from "@/lib/api"
import { UploadError } from "@/lib/errors"

interface PresignedUrlData {
  upload_url: string
  s3_key: string
  expires_in: number
}

type TxnDocType =
  | "invoice"
  | "eway_bill"
  | "payment_proof"
  | "cheque_image"
  | "destruction_cert"
  | "prescription"

/**
 * Presign on our API, then PUT the file straight to S3. API errors (e.g. an
 * unsupported file type) surface as-is; a failed S3 PUT becomes an UploadError
 * naming the file, instead of a raw "Request failed with status code 403".
 */
async function uploadDocument(file: File, docType: TxnDocType): Promise<string> {
  const res = await apiPost<PresignedUrlData>(
    "/v1/inventory/transactions/upload-url",
    { doc_type: docType, filename: file.name, content_type: file.type },
  )
  try {
    await axios.put(res.upload_url, file, {
      headers: { "Content-Type": file.type },
    })
  } catch (err) {
    throw new UploadError(file.name, err)
  }
  return res.s3_key
}

export function uploadTxnDoc(
  file: File,
  docType: "invoice" | "eway_bill" | "payment_proof" | "cheque_image",
): Promise<string> {
  return uploadDocument(file, docType)
}

export function uploadDestructionCert(file: File): Promise<string> {
  return uploadDocument(file, "destruction_cert")
}

export function uploadPrescription(file: File): Promise<string> {
  return uploadDocument(file, "prescription")
}
