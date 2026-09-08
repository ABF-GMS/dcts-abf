"use client"

import Link from "next/link"
import { useParams } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, FileText, Receipt, Truck } from "lucide-react"

import { apiGet } from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import type { InventoryTransaction } from "@/types"

function Value({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-sm font-medium text-gray-900 break-words">{value || "—"}</p>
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
      <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><FileText className="h-4 w-4" />Payment and documents</CardTitle></CardHeader><CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Value label="Payment mode" value={txn.payment_mode} /><Value label="Payment reference" value={txn.payment_reference} /><Value label="Payment proof" value={txn.payment_proof_s3_key ? "Attached" : "Not attached"} />
        <Value label="Invoice document" value={txn.invoice_doc_s3_key ? "Attached" : "Not attached"} /><Value label="E-way bill" value={txn.eway_bill_s3_key ? "Attached" : "Not attached"} /><Value label="Original transaction" value={txn.original_txn_id} />
      </CardContent></Card>
    </div>
  )
}
