"use client"

import Link from "next/link"
import { useParams } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, FileText, IndianRupee, Receipt, Truck } from "lucide-react"

import { toast } from "sonner"

import { apiGet } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { userErrorText } from "@/lib/errors"
import { PAYMENT_MODES, paymentModeLabel } from "@/lib/payments"
import type { InventoryTransaction } from "@/types"

function Value({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-sm font-medium text-gray-900 break-words">{value || "—"}</p>
    </div>
  )
}

async function openDoc(key: string) {
  try {
    const res = await apiGet<{ url: string }>(
      `/v1/admin/documents/view?key=${encodeURIComponent(key)}`,
    )
    window.open(res.url, "_blank", "noopener")
  } catch (err) {
    toast.error(userErrorText(err))
  }
}

/** A document row that opens the file itself instead of just saying "Attached". */
function DocValue({ label, s3Key }: { label: string; s3Key: string | null | undefined }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      {s3Key ? (
        <button
          type="button"
          onClick={() => openDoc(s3Key)}
          className="mt-1 text-sm font-medium text-violet-700 underline hover:text-violet-900"
        >
          View
        </button>
      ) : (
        <p className="mt-1 text-sm font-medium text-gray-900">Not attached</p>
      )}
    </div>
  )
}

export default function AdminTransactionDetailPage() {
  const params = useParams<{ txnId: string }>()
  const txnId = params.txnId
  const { data: txn, isLoading, error } = useQuery<InventoryTransaction>({
    queryKey: ["admin", "transaction", txnId],
    queryFn: () => apiGet(`/v1/admin/transactions/${txnId}`),
  })

  if (isLoading) return <div className="p-6 text-sm text-gray-500">Loading transaction…</div>
  if (!txn) return <div className="p-6 text-sm text-red-700">{error instanceof Error ? error.message : "Transaction not found"}</div>

  return (
    <div className="max-w-5xl mx-auto p-4 sm:p-6 space-y-5">
      <Link href="/admin/transactions"><Button variant="ghost" size="sm"><ArrowLeft className="mr-1 h-4 w-4" />Back to transactions</Button></Link>
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><Receipt className="h-6 w-6 text-violet-600" />Transaction details</h1>
        <p className="mt-1 font-mono text-sm text-gray-500">{txn.txn_id}</p>
      </header>
      <div className="grid gap-4 md:grid-cols-2">
        <Card><CardHeader><CardTitle className="text-base">Movement</CardTitle></CardHeader><CardContent className="grid grid-cols-2 gap-4">
          <Value label="Type" value={txn.txn_type} /><Value label="Status" value={txn.status} />
          <Value label="Quantity" value={`${txn.qty.toLocaleString("en-IN")} units`} /><Value label="Logged" value={new Date(txn.logged_at).toLocaleString("en-IN")} />
          <Value label="Drug" value={`${txn.drug_generic_name ?? txn.drug_code} (${txn.drug_code})`} /><Value label="Batch" value={txn.batch_no} />
          <Value label="Invoice" value={txn.invoice_no} /><Value label="Invoice date" value={txn.invoice_date} />
          <Value label="Challan reference" value={txn.challan_ref} /><Value label="Reason / note" value={txn.reason_note} />
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="text-base">Parties</CardTitle></CardHeader><CardContent className="space-y-4">
          <Value label="Sender" value={`${txn.from_trade_name ?? "—"}${txn.from_ufid ? ` (${txn.from_ufid})` : ""}`} />
          <Value label="Receiver" value={`${txn.to_trade_name ?? "—"}${txn.to_ufid ? ` (${txn.to_ufid})` : ""}`} />
          <Value label="Logged by" value={txn.logged_by} />
        </CardContent></Card>
      </div>
      <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Truck className="h-4 w-4" />Transport details</CardTitle></CardHeader><CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Value label="Logistics partner" value={txn.logistics_partner} /><Value label="Vehicle number" value={txn.vehicle_no} /><Value label="Logistics phone" value={txn.logistics_phone} />
      </CardContent></Card>
      <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><IndianRupee className="h-4 w-4" />Payment details</CardTitle></CardHeader><CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Value label="Payment mode" value={paymentModeLabel(txn.payment_mode)} />
          <Value label="Payment reference" value={txn.payment_reference} />
          <DocValue label="Payment proof" s3Key={txn.payment_proof_s3_key} />
          {txn.payment_mode === "CHEQUE" && (
            <>
              <Value label="Cheque number" value={txn.cheque_no} />
              <DocValue label="Cheque photo" s3Key={txn.cheque_image_s3_key} />
            </>
          )}
        </div>
        <p className="border-t pt-3 text-xs text-gray-500">
          <span className="font-medium uppercase tracking-wide">Payment modes:</span>{" "}
          {PAYMENT_MODES.map((mode) => paymentModeLabel(mode)).join(" · ")}
        </p>
      </CardContent></Card>
      <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><FileText className="h-4 w-4" />Documents</CardTitle></CardHeader><CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <DocValue label="Invoice document" s3Key={txn.invoice_doc_s3_key} />
        <DocValue label="E-way bill" s3Key={txn.eway_bill_s3_key} />
        <Value label="Original transaction" value={txn.original_txn_id} />
      </CardContent></Card>
    </div>
  )
}
