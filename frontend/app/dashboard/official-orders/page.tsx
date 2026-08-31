"use client"

import { useRef, useState } from "react"
import axios from "axios"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { FileCheck2, Plus, Upload, X } from "lucide-react"
import { toast } from "sonner"
import { apiGet, apiPost } from "@/lib/api"
import { inventoryApi } from "@/lib/inventory"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import type { OfficialOrderListResponse, MfrFormulationStatus } from "@/types"

const TOMORROW = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
const STATUS: Record<MfrFormulationStatus, string> = {
  PENDING: "bg-amber-100 text-amber-800", ACTIVE: "bg-emerald-100 text-emerald-800",
  EXPIRED: "bg-orange-100 text-orange-800", SUSPENDED: "bg-slate-200 text-slate-800",
  REJECTED: "bg-red-100 text-red-700",
}

async function uploadOrder(file: File) {
  const res = await apiPost<{ upload_url: string; s3_key: string }>("/v1/firms/documents/upload-url", {
    doc_type: "official_order", filename: file.name, content_type: file.type,
  })
  await axios.put(res.upload_url, file, { headers: { "Content-Type": file.type } })
  return res.s3_key
}

export default function OfficialOrdersPage() {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [orderNo, setOrderNo] = useState("")
  const [authority, setAuthority] = useState("")
  const [expiresAt, setExpiresAt] = useState("")
  const [drugCodes, setDrugCodes] = useState<string[]>([])
  const [file, setFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const orders = useQuery({
    queryKey: ["official-orders"],
    queryFn: () => apiGet<OfficialOrderListResponse>("/v1/firms/me/official-orders"),
  })
  const products = useQuery({ queryKey: ["official-order-products"], queryFn: inventoryApi.listProducts })
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!file || !orderNo.trim() || !authority.trim() || !expiresAt || drugCodes.length === 0) {
      toast.error("Complete all fields, select at least one drug, and upload the official order.")
      return
    }
    setSaving(true)
    try {
      const doc_s3_key = await uploadOrder(file)
      await apiPost("/v1/firms/me/official-orders", {
        order_no: orderNo.trim(), issuing_authority: authority.trim(), expires_at: expiresAt,
        doc_s3_key, drug_codes: drugCodes,
      })
      toast.success("Official order submitted for review")
      setOpen(false); setOrderNo(""); setAuthority(""); setExpiresAt(""); setDrugCodes([]); setFile(null)
      qc.invalidateQueries({ queryKey: ["official-orders"] })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not submit official order")
    } finally { setSaving(false) }
  }
  const toggle = (code: string) => setDrugCodes((current) => current.includes(code)
    ? current.filter((item) => item !== code) : [...current, code])

  return (
    <div className="px-4 sm:px-6 py-6 max-w-5xl mx-auto">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div className="flex gap-3">
          <div className="h-10 w-10 rounded-lg bg-violet-600 flex items-center justify-center"><FileCheck2 className="h-5 w-5 text-white" /></div>
          <div><h1 className="text-xl font-semibold">Official orders</h1><p className="text-sm text-muted-foreground">Temporary authority to handle selected drugs when normal drug authorization is unavailable.</p></div>
        </div>
        <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4 mr-1" /> Add official order</Button>
      </div>
      <div className="rounded-lg border bg-white overflow-hidden">
        {orders.isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading…</p> : (orders.data?.items.length ?? 0) === 0 ? <p className="p-6 text-sm text-muted-foreground">No official orders submitted.</p> : (
          <div className="divide-y">{orders.data?.items.map((order) => <div key={order.order_id} className="p-4 grid gap-2 md:grid-cols-4">
            <div><p className="font-medium">{order.order_no}</p><p className="text-xs text-muted-foreground">{order.issuing_authority}</p></div>
            <div className="text-sm">Expires {new Date(order.expires_at).toLocaleDateString()}</div>
            <div className="text-sm">{order.drugs.map((drug) => drug.generic_name ?? drug.drug_code).join(", ")}</div>
            <div><Badge className={STATUS[order.status]}>{order.status}</Badge>{order.review_notes && <p className="text-xs text-muted-foreground mt-1">{order.review_notes}</p>}</div>
          </div>)}</div>
        )}
      </div>
      {open && <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
        <form onSubmit={submit} className="bg-white rounded-lg w-full max-w-2xl max-h-[90vh] overflow-y-auto">
          <div className="p-5 border-b flex justify-between items-center"><h2 className="font-semibold">Add official order</h2><Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}><X className="h-4 w-4" /></Button></div>
          <div className="p-5 space-y-4">
            <div className="grid sm:grid-cols-2 gap-4"><div><Label>Order number</Label><Input value={orderNo} onChange={(e) => setOrderNo(e.target.value)} required /></div><div><Label>Issuing authority</Label><Input value={authority} onChange={(e) => setAuthority(e.target.value)} required /></div></div>
            <div><Label>Expiry date</Label><Input type="date" min={TOMORROW} value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} required /></div>
            <div><Label>Authorized drugs</Label><div className="mt-1 max-h-56 overflow-y-auto rounded border divide-y">{products.data?.map((drug) => <label key={drug.drug_code} className="flex gap-3 p-2 text-sm cursor-pointer hover:bg-slate-50"><input type="checkbox" checked={drugCodes.includes(drug.drug_code)} onChange={() => toggle(drug.drug_code)} />{drug.generic_name} <span className="text-muted-foreground">({drug.drug_code})</span></label>)}</div></div>
            <div><Label>Official order document</Label><div className="mt-1 flex gap-2 items-center"><input ref={fileRef} type="file" accept="application/pdf,image/*" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /><Button type="button" variant="outline" onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4 mr-1" /> {file ? "Change file" : "Choose file"}</Button>{file && <span className="text-xs">{file.name}</span>}</div></div>
          </div>
          <div className="p-5 border-t flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={saving}>{saving ? "Uploading…" : "Submit for review"}</Button></div>
        </form>
      </div>}
    </div>
  )
}
