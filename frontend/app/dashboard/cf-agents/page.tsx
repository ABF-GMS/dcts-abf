"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  PlusCircle,
  CheckCircle2,
  XCircle,
  Clock,
  Users,
  Copy,
  Eye,
  EyeOff,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { useAuthStore } from "@/store/auth";
import { apiGet } from "@/lib/api";
import {
  manufacturerApi,
  uploadFirmDoc,
  type CfAgentCreatePayload,
} from "@/lib/manufacturer";
import type { CfAgentSummary, FirmProfile, NodeStatus } from "@/types";

// ─── Status badge ─────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: NodeStatus }) {
  if (status === "APPROVED") {
    return (
      <Badge className="bg-green-100 text-green-800 hover:bg-green-100 gap-1 text-xs">
        <CheckCircle2 className="h-3 w-3" /> Approved
      </Badge>
    );
  }
  if (status === "REJECTED") {
    return (
      <Badge variant="destructive" className="gap-1 text-xs">
        <XCircle className="h-3 w-3" /> Rejected
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="gap-1 text-xs">
      <Clock className="h-3 w-3" /> Pending approval
    </Badge>
  );
}

// ─── C&F agent row ────────────────────────────────────────────────────────────

function CfAgentRow({ agent }: { agent: CfAgentSummary }) {
  return (
    <div className="flex items-start justify-between py-4 px-5">
      <div className="space-y-0.5">
        <p className="font-medium text-sm">{agent.trade_name}</p>
        <p className="text-xs text-muted-foreground">{agent.legal_name}</p>
        <p className="text-xs text-muted-foreground">
          {agent.license_no} · {agent.district}
        </p>
        {agent.ufid && (
          <p className="text-xs font-mono text-blue-700">{agent.ufid}</p>
        )}
        {agent.rejection_reason && (
          <p className="text-xs text-red-700 mt-1">
            Rejected: {agent.rejection_reason}
          </p>
        )}
      </div>
      <StatusBadge status={agent.status} />
    </div>
  );
}

// ─── File picker ──────────────────────────────────────────────────────────────

function FilePicker({
  label,
  required,
  file,
  onChange,
}: {
  label: string;
  required?: boolean;
  file: File | null;
  onChange: (f: File | null) => void;
}) {
  return (
    <div>
      <Label>
        {label}
        {required && <span className="text-red-500 ml-1">*</span>}
      </Label>
      <input
        type="file"
        accept="application/pdf,image/jpeg,image/jpg,image/png"
        className="mt-1 block w-full text-sm text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-input file:text-sm file:cursor-pointer"
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
      {file && <p className="text-xs text-green-700 mt-1">✓ {file.name}</p>}
    </div>
  );
}

// ─── Create C&F agent form ────────────────────────────────────────────────────

function CreateCfAgentForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (tempPassword: string, username: string) => void;
}) {
  const [form, setForm] = useState({
    trade_name: "",
    legal_name: "",
    license_no: "",
    license_authority: "",
    license_validity: "",
    cin: "",
    gstin: "",
    address: "",
    district: "",
    pincode: "",
    police_station: "",
    contact_name: "",
    contact_phone: "",
    contact_email: "",
  });
  const [drugLicenseFile, setDrugLicenseFile] = useState<File | null>(null);
  const [gstCertFile, setGstCertFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const qc = useQueryClient();

  const submit = useMutation({
    mutationFn: async () => {
      if (!drugLicenseFile || !gstCertFile) {
        throw new Error("Drug license and GST certificate are required");
      }
      setUploading(true);
      const [drugLicenseKey, gstCertKey] = await Promise.all([
        uploadFirmDoc(drugLicenseFile, "drug_license"),
        uploadFirmDoc(gstCertFile, "gst_cert"),
      ]);
      setUploading(false);

      const payload: CfAgentCreatePayload = {
        ...form,
        police_station: form.police_station || null,
        drug_license_doc: drugLicenseKey,
        gst_cert_doc: gstCertKey,
      };
      return manufacturerApi.createCfAgent(payload);
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["cf-agents"] });
      onCreated(data.temp_password, data.cognito_username);
    },
    onError: (e: Error) => {
      setUploading(false);
      toast.error(e.message);
    },
  });

  const field = (k: keyof typeof form) => ({
    value: form[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm({ ...form, [k]: e.target.value }),
  });

  const formValid =
    form.trade_name &&
    form.legal_name &&
    form.license_no &&
    form.license_authority &&
    form.license_validity &&
    form.cin &&
    form.gstin &&
    form.address &&
    form.district &&
    form.pincode &&
    form.contact_name &&
    form.contact_phone &&
    form.contact_email &&
    drugLicenseFile &&
    gstCertFile;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Register new C&F agent</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <Label>
              Trade name <span className="text-red-500">*</span>
            </Label>
            <Input {...field("trade_name")} placeholder="ABC Pharma C&F" />
          </div>
          <div>
            <Label>
              Legal name <span className="text-red-500">*</span>
            </Label>
            <Input
              {...field("legal_name")}
              placeholder="ABC Pharmaceuticals Pvt Ltd"
            />
          </div>
          <div>
            <Label>
              Drug license number <span className="text-red-500">*</span>
            </Label>
            <Input {...field("license_no")} />
          </div>
          <div>
            <Label>
              License authority <span className="text-red-500">*</span>
            </Label>
            <Input
              {...field("license_authority")}
              placeholder="Punjab State Drug Controller"
            />
          </div>
          <div>
            <Label>
              License validity <span className="text-red-500">*</span>
            </Label>
            <Input type="date" {...field("license_validity")} />
          </div>
          <div>
            <Label>
              CIN <span className="text-red-500">*</span>
            </Label>
            <Input {...field("cin")} placeholder="U17110MH2020PTC123456" />
          </div>
          <div>
            <Label>
              GSTIN <span className="text-red-500">*</span>
            </Label>
            <Input {...field("gstin")} placeholder="27AAPCS1234A1Z5" />
          </div>
          <div>
            <Label>
              District <span className="text-red-500">*</span>
            </Label>
            <Input {...field("district")} />
          </div>
          <div>
            <Label>
              Pincode <span className="text-red-500">*</span>
            </Label>
            <Input {...field("pincode")} maxLength={6} />
          </div>
          <div>
            <Label>Police station (optional)</Label>
            <Input {...field("police_station")} />
          </div>
          <div className="md:col-span-2">
            <Label>
              Full address <span className="text-red-500">*</span>
            </Label>
            <Input {...field("address")} />
          </div>
        </div>

        <Separator />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <Label>
              Authorised contact name <span className="text-red-500">*</span>
            </Label>
            <Input {...field("contact_name")} />
          </div>
          <div>
            <Label>
              Contact phone <span className="text-red-500">*</span>
            </Label>
            <Input
              {...field("contact_phone")}
              placeholder="9XXXXXXXXX"
              maxLength={10}
            />
          </div>
          <div>
            <Label>
              Contact email <span className="text-red-500">*</span>
            </Label>
            <Input type="email" {...field("contact_email")} />
            <p className="text-xs text-muted-foreground mt-1">
              This will be the C&F agent's login email.
            </p>
          </div>
        </div>

        <Separator />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FilePicker
            label="Drug license document"
            required
            file={drugLicenseFile}
            onChange={setDrugLicenseFile}
          />
          <FilePicker
            label="GST certificate"
            required
            file={gstCertFile}
            onChange={setGstCertFile}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="ghost"
            onClick={onCancel}
            disabled={submit.isPending || uploading}
          >
            Cancel
          </Button>
          <Button
            onClick={() => submit.mutate()}
            disabled={!formValid || submit.isPending || uploading}
          >
            {uploading
              ? "Uploading docs…"
              : submit.isPending
                ? "Registering…"
                : "Register C&F agent"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Temp password reveal dialog ──────────────────────────────────────────────

function TempPasswordCard({
  username,
  password,
  onDismiss,
}: {
  username: string;
  password: string;
  onDismiss: () => void;
}) {
  const [visible, setVisible] = useState(false);

  function copyAll() {
    navigator.clipboard.writeText(
      `Username: ${username}\nPassword: ${password}`,
    );
    toast.success("Copied to clipboard");
  }

  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 space-y-3">
      <div className="flex items-start gap-3">
        <CheckCircle2 className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-amber-900">C&F agent registered</p>
          <p className="text-sm text-amber-700 mt-0.5">
            Share these credentials with the agent. This password will{" "}
            <strong>not</strong> be shown again.
          </p>
        </div>
      </div>
      <div className="rounded-lg bg-white border border-amber-200 p-4 space-y-2 font-mono text-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Username</span>
          <span>{username}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">Password</span>
          <span className="tracking-wider">
            {visible ? password : "••••••••••••"}
          </span>
        </div>
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => setVisible((v) => !v)}
          className="gap-1"
        >
          {visible ? (
            <EyeOff className="h-3.5 w-3.5" />
          ) : (
            <Eye className="h-3.5 w-3.5" />
          )}
          {visible ? "Hide" : "Reveal"}
        </Button>
        <Button size="sm" variant="outline" onClick={copyAll} className="gap-1">
          <Copy className="h-3.5 w-3.5" /> Copy both
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onDismiss}
          className="ml-auto"
        >
          Dismiss
        </Button>
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function CfAgentsPage() {
  const router = useRouter();
  const { accessToken, isHydrated } = useAuthStore();
  const [showForm, setShowForm] = useState(false);
  const [tempCred, setTempCred] = useState<{
    username: string;
    password: string;
  } | null>(null);

  const profile = useQuery<FirmProfile>({
    queryKey: ["firm-profile"],
    queryFn: () => apiGet<FirmProfile>("/v1/firms/me"),
    enabled: isHydrated && !!accessToken,
  });

  useEffect(() => {
    if (isHydrated && !accessToken) {
      router.replace("/sign-in");
    }
  }, [isHydrated, accessToken, router]);

  useEffect(() => {
    if (profile.data && profile.data.node_type !== "MANUFACTURER") {
      router.replace("/dashboard");
    }
  }, [profile.data, router]);

  const agents = useQuery({
    queryKey: ["cf-agents"],
    queryFn: () => manufacturerApi.listCfAgents(),
    enabled: profile.data?.node_type === "MANUFACTURER",
  });

  if (!isHydrated || profile.isLoading) {
    return (
      <div className="min-h-screen bg-muted/30 flex items-center justify-center">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </div>
    );
  }

  if (profile.data?.node_type !== "MANUFACTURER") return null;

  const items = agents.data?.items ?? [];
  const total = agents.data?.total ?? 0;

  return (
    <div className="min-h-screen bg-muted/30">
      <div className="max-w-4xl mx-auto px-4 py-8 space-y-6">
        {/* Header */}
        <div className="flex items-center gap-3">
          <Link href="/dashboard">
            <Button variant="ghost" size="icon">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div className="flex-1">
            <h1 className="text-xl font-semibold">C&F Agents</h1>
            <p className="text-sm text-muted-foreground">
              {total} agent{total !== 1 ? "s" : ""} registered by your firm
            </p>
          </div>
          {!showForm && (
            <Button
              size="sm"
              onClick={() => setShowForm(true)}
              className="gap-1"
            >
              <PlusCircle className="h-3.5 w-3.5" /> Add C&F agent
            </Button>
          )}
        </div>

        {/* Temp password reveal (shown immediately after creation) */}
        {tempCred && (
          <TempPasswordCard
            username={tempCred.username}
            password={tempCred.password}
            onDismiss={() => setTempCred(null)}
          />
        )}

        {/* Create form */}
        {showForm && (
          <CreateCfAgentForm
            onCancel={() => setShowForm(false)}
            onCreated={(password, username) => {
              setShowForm(false);
              setTempCred({ username, password });
              toast.success(
                "C&F agent registered — pending inspector approval",
              );
            }}
          />
        )}

        {/* List */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Users className="h-4 w-4" /> Your C&F agents
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {agents.isLoading && (
              <p className="text-sm text-muted-foreground px-5 py-4">
                Loading…
              </p>
            )}
            {!agents.isLoading && items.length === 0 && (
              <p className="text-sm text-muted-foreground px-5 py-8 text-center">
                No C&F agents registered yet. Click "Add C&F agent" to get
                started.
              </p>
            )}
            {items.map((agent, i) => (
              <div key={agent.node_id}>
                {i > 0 && <Separator />}
                <CfAgentRow agent={agent} />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
