"use client"

import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslations } from "next-intl"
import { Factory, PlusCircle, RefreshCw } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { userErrorText } from "@/lib/errors"
import { inventoryApi } from "@/lib/inventory"
import { INDIAN_STATES } from "@/lib/states"
import type { ExternalManufacturer } from "@/types"

/** Punjab manufacturers register themselves, so they are not offered here. */
const OUTSIDE_PUNJAB_STATES = INDIAN_STATES.filter((s) => s !== "Punjab")

const EMPTY_FORM = {
  trade_name: "",
  legal_name: "",
  license_no: "",
  license_authority: "",
  license_validity: "",
  address: "",
  district: "",
  state: "",
  pincode: "",
  contact_name: "",
  contact_phone: "",
  contact_email: "",
  gstin: "",
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric", month: "short", year: "numeric",
  })
}

/**
 * The C&F agent's "create inventory" starting point: the out-of-state
 * manufacturers it receives stock from. Each one is recorded once, then used
 * for molecule approvals and batch registration.
 */
export function ManufacturersSection() {
  const t = useTranslations("inventory")
  const tCommon = useTranslations("common")
  const qc = useQueryClient()
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)

  const { data, isLoading } = useQuery({
    queryKey: ["inventory", "external-manufacturers"],
    queryFn: () => inventoryApi.listExternalManufacturers(),
  })

  const create = useMutation({
    mutationFn: () =>
      inventoryApi.createExternalManufacturer({
        trade_name: form.trade_name.trim(),
        legal_name: form.legal_name.trim(),
        license_no: form.license_no.trim(),
        license_authority: form.license_authority.trim(),
        license_validity: form.license_validity,
        address: form.address.trim(),
        district: form.district.trim(),
        state: form.state,
        pincode: form.pincode.trim(),
        contact_name: form.contact_name.trim(),
        contact_phone: form.contact_phone.trim(),
        contact_email: form.contact_email.trim(),
        gstin: form.gstin.trim() || null,
      }),
    onSuccess: () => {
      toast.success(t("manufacturerAdded"))
      setShowForm(false)
      setForm(EMPTY_FORM)
      qc.invalidateQueries({ queryKey: ["inventory", "external-manufacturers"] })
      qc.invalidateQueries({ queryKey: ["inventory", "active-skus"] })
    },
    onError: (err) => toast.error(userErrorText(err)),
  })

  const valid =
    form.trade_name.trim().length >= 2 &&
    form.legal_name.trim().length >= 2 &&
    form.license_no.trim().length >= 2 &&
    form.license_authority.trim().length >= 2 &&
    form.license_validity &&
    form.address.trim().length >= 4 &&
    form.district.trim().length >= 2 &&
    form.state &&
    /^[0-9]{6}$/.test(form.pincode.trim()) &&
    form.contact_name.trim().length >= 2 &&
    /^[6-9][0-9]{9}$/.test(form.contact_phone.trim()) &&
    form.contact_email.trim().includes("@")

  const rows: ExternalManufacturer[] = data?.items ?? []

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold">{t("externalManufacturersTitle")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("externalManufacturersDescription")}
          </p>
        </div>
        <Button size="sm" className="gap-1 shrink-0" onClick={() => setShowForm((s) => !s)}>
          <PlusCircle className="h-3.5 w-3.5" />
          {showForm ? tCommon("cancel") : t("addManufacturer")}
        </Button>
      </div>

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("newExternalManufacturer")}</CardTitle>
            <CardDescription>{t("externalManufacturersDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label>{t("mfrTradeName")}</Label>
              <Input
                value={form.trade_name}
                onChange={(e) => setForm({ ...form, trade_name: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("mfrLegalName")}</Label>
              <Input
                value={form.legal_name}
                onChange={(e) => setForm({ ...form, legal_name: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("mfrLicenseNo")}</Label>
              <Input
                value={form.license_no}
                onChange={(e) => setForm({ ...form, license_no: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("mfrLicenseAuthority")}</Label>
              <Input
                value={form.license_authority}
                onChange={(e) => setForm({ ...form, license_authority: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("mfrLicenseValidity")}</Label>
              <Input
                type="date"
                value={form.license_validity}
                onChange={(e) => setForm({ ...form, license_validity: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("mfrState")}</Label>
              <select
                className="w-full h-10 px-3 border border-input rounded-md text-sm bg-background"
                value={form.state}
                onChange={(e) => setForm({ ...form, state: e.target.value })}
              >
                <option value="">{t("mfrStatePlaceholder")}</option>
                {OUTSIDE_PUNJAB_STATES.map((state) => (
                  <option key={state} value={state}>{state}</option>
                ))}
              </select>
            </div>
            <div>
              <Label>{t("mfrDistrict")}</Label>
              <Input
                value={form.district}
                onChange={(e) => setForm({ ...form, district: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("mfrPincode")}</Label>
              <Input
                value={form.pincode}
                onChange={(e) => setForm({ ...form, pincode: e.target.value })}
              />
            </div>
            <div className="md:col-span-2">
              <Label>{t("mfrAddress")}</Label>
              <Textarea
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("mfrGstinOptional")}</Label>
              <Input
                value={form.gstin}
                onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
              />
            </div>
            <div>
              <Label>{t("mfrContactName")}</Label>
              <Input
                value={form.contact_name}
                onChange={(e) => setForm({ ...form, contact_name: e.target.value })}
              />
            </div>
            <div>
              <Label>{t("mfrContactPhone")}</Label>
              <Input
                value={form.contact_phone}
                onChange={(e) => setForm({ ...form, contact_phone: e.target.value })}
                placeholder={t("mfrPhonePlaceholder")}
              />
            </div>
            <div>
              <Label>{t("mfrContactEmail")}</Label>
              <Input
                type="email"
                value={form.contact_email}
                onChange={(e) => setForm({ ...form, contact_email: e.target.value })}
              />
            </div>

            <div className="md:col-span-2 flex justify-end">
              <Button onClick={() => create.mutate()} disabled={!valid || create.isPending}>
                {create.isPending && <RefreshCw className="mr-2 h-3.5 w-3.5 animate-spin" />}
                {t("addManufacturer")}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-10">
          <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : rows.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center">
            <Factory className="h-10 w-10 mx-auto text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground mt-3">
              {t("noExternalManufacturers")}
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="text-left font-medium px-4 py-2">{t("manufacturer")}</th>
                  <th className="text-left font-medium px-4 py-2">{t("mfrLicenseNo")}</th>
                  <th className="text-left font-medium px-4 py-2">{t("mfrState")}</th>
                  <th className="text-left font-medium px-4 py-2">{t("mfrLicenseValidity")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.node_id} className="border-t">
                    <td className="px-4 py-2">
                      <div className="font-medium">{row.trade_name}</div>
                      <div className="text-xs text-muted-foreground">
                        {row.legal_name}
                        {row.ufid ? ` · ${row.ufid}` : ""}
                      </div>
                    </td>
                    <td className="px-4 py-2 font-mono text-xs">{row.license_no}</td>
                    <td className="px-4 py-2">
                      {row.district}, {row.state}
                    </td>
                    <td className="px-4 py-2 text-xs">{fmtDate(row.license_validity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
