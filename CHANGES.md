# DCTS — Development Session Changes

## 2026-11-12 — Textract & Cognito IAM gaps, honest OCR failure reporting

Two AWS actions the backend calls were absent from the Terraform-defined
backend role. On the current vendor-held account this goes unnoticed, because
the backend runs on the `oab_personal` profile's own broad credentials rather
than the role; on an account built purely by `terraform apply`, both calls
would have failed with `AccessDeniedException`.

- **`textract:DetectDocumentText`** — used by `DocumentVerificationService` to
  OCR a firm's drug licence and GST certificate at registration and confirm the
  declared number appears in the document. (Not the prescription path, which
  reads images with Gemini on Vertex AI.) Granted as its own
  `textract-document-ocr` policy. `Resource = "*"` is forced: Textract exposes
  no resource type to scope an action to, so least privilege here is the action
  list, not a narrower resource.
  No bucket-policy change is needed — the synchronous API fetches the S3 object
  under the caller's own permissions, which the existing `s3-documents-access`
  policy covers, and there is no Textract service principal for bucket reads.
  If the bucket ever moves from SSE-S3 (AES256) to a customer-managed KMS key,
  the role will also need `kms:Decrypt`.
- **`cognito-idp:AdminDeleteUser`** — called whenever an admin deletes a firm or
  an inspector (`routers/admin.py:882`, `:1735` via
  `CognitoService.admin_delete_user`). Added to `cognito-userpool-access`.
- **Async Textract actions deliberately not granted.** `StartDocumentAnalysis` /
  `GetDocumentAnalysis` (the multi-page / >10MB path the service docstring
  mentions) are unused, and the actions alone would not make that path work —
  it also needs an SNS topic, a Textract service role to publish to it, and
  `iam:PassRole`. Grant them together, if and when the code switches.

### A permissions failure no longer looks like a bad scan

Previously every `ClientError` returned `UNREADABLE` and logged at WARNING, so
an inspector seeing every firm's licence and GST certificate marked unreadable
would reasonably have concluded the firms were uploading bad scans — sending
them after the wrong party while the actual fault was our own IAM policy.
Textract error codes are now classified by cause:

| Cause | Status | Log |
|---|---|---|
| IAM / credentials (`AccessDeniedException`, `UnrecognizedClientException`, expired or invalid token) | `SKIPPED` | **ERROR** |
| Throttling / service-side (`ThrottlingException`, `InternalServerError`, …) | `SKIPPED` | WARNING |
| Object unfetchable (`InvalidS3ObjectException` — wrong key, wrong region, or missing `s3:GetObject`) | `UNREADABLE` | **ERROR** |
| Genuine document rejection (`UnsupportedDocumentException`, `DocumentTooLargeException`, …) | `UNREADABLE` | WARNING |

`BotoCoreError` (no credentials resolved, endpoint unreachable) is now caught
separately and also reports `SKIPPED` at ERROR. All ten classification paths
were exercised directly with the boto3 imports stubbed.

No migration or frontend change: `SKIPPED` is already in
`doc_verification_status_enum`, the `DocVerificationStatus` TS union and the
admin badge map.

**Why the status carries the signal rather than the note.** `node_registry` has
no notes column for the two main documents, so `_verify_documents` in
`verification_runner` persists `res.status` and drops `res.notes` for the drug
licence and GST certificate (only `firm_license` rows keep theirs). The status
is the *only* thing an inspector sees for those two. Adding the columns would
need a migration — not done here.

### ⚠ Terraform changes still unapplied

**No `terraform apply` has ever been run from this repository.** There is no
state file in `terraform/` (and `main.tf` declares no remote backend, so state
would be local), and the directory has been committed exactly once, in
`b50d810`. The live AWS resources the backend talks to are configured by hand
through `.env`, not by Terraform. The files below therefore describe intended
infrastructure that does not yet exist as described — the backend role
`dcts-<env>-backend-role` may not exist in the vendor account at all.

Pending on the Government-owned account, or on the first apply anywhere:

| Change | File |
|---|---|
| `textract:DetectDocumentText` | `terraform/iam.tf` |
| `cognito-idp:AdminDeleteUser` | `terraform/iam.tf` |
| `s3:DeleteObjectVersion`, `s3:ListBucketVersions` (versioned-bucket prescription deletion) | `terraform/iam.tf` |
| `expire-prescription-images` lifecycle rule | `terraform/s3.tf` |

Not AWS, but the same class of problem for handover: prescription reading
authenticates to Vertex AI with a **GCP service-account JSON file**
(`GOOGLE_APPLICATION_CREDENTIALS`, `gemini_project_id`). Nothing in Terraform
provisions it, so a Government-owned deployment needs that project, service
account and key established separately, or prescription reading fails the same
silent way.

### Also found while auditing `boto3.client(...)` against the policy, not fixed

Every `boto3` client in `backend/` was compared against the role's statements.
The backend uses exactly three services — `cognito-idp`, `s3` and `textract`.

- **`s3:HeadObject` is not a real IAM action.** `S3Service.key_exists` calls
  `head_object`, which is authorized by `s3:GetObject`; the entry in the
  `backend_s3` policy is inert. Harmless, but it reads as coverage that is not
  doing anything.
- **Four Cognito actions are granted but never called:** `ListUsers`,
  `AdminInitiateAuth`, `AdminDisableUser`, `AdminEnableUser`. The auth flows use
  the unauthenticated client APIs (`initiate_auth`, `change_password`,
  `confirm_sign_up`, `forgot_password`, `confirm_forgot_password`), which need
  no IAM at all. Worth trimming on the handover account.
- **SSM has a policy but no caller.** There is no `boto3.client("ssm")` in the
  backend; config comes from `.env`. `ssm-parameters-read` is currently unused.
- `inspector/firms/page.tsx` types the doc verification status as
  `"PENDING" | "VERIFIED" | "MISMATCH" | "FAILED"` — `"FAILED"` is not in the
  enum, and `UNREADABLE` / `SKIPPED` are missing from it.

## 2026-10-29 — Phase I point 3: prescription management

Implements Summary of Changes (21 Oct 2026) Phase I point 3: a prescription
cannot be dispensed against twice, expires after 30 days, and cannot be re-used
too soon. The prescription is read with Gemini on Vertex AI when the sale is
previewed, every rule is applied before it is saved, and **nothing about the
patient is kept** — not the name, not the drugs, not the image.

### How a repeat is recognised

Two independent layers, neither of which looks at the photograph:

1. **What the page says.** Four fields are read — patient, date, drugs, doctor
   — and three of the four agreeing is a match. Rather than scoring every
   prescription in the window, all four three-field combinations are stored as
   digests, so "three of four agree" is one indexed equality lookup.
2. **What is on the page.** A DISPENSED stamp says another pharmacy filled it,
   whatever the digests say. Its (pharmacy, date) digest identifies which
   dispensing; many prescriptions sharing one is a pad stamped in bulk, which
   is reported to an inspector rather than blocked.

Measured on the project's sample prescriptions, each read three times — as
supplied, turned sideways, and re-photographed (tilted, re-cropped, brightened,
re-encoded):

| | re-photographed pages caught |
|---|---|
| Layer 1 alone | 3 of 8 |
| Layer 2 alone | 3 of 8 |
| Both | **6 of 8** |

The two layers caught different pages. An exact re-upload is caught by the file
hash, so the realistic re-photograph is the hard case measured above. The two
escapes were both the date: one page where two readings disagreed on it, one
washed-out printout where nothing read at all.

**What was tried and rejected**, since the numbers are the argument:

- *All four fields in one hash*: matched **0 of 16** re-presentations. One
  differing field changes the hash, and the drug list agreed on only 1 of 16
  re-readings. Loosening the drug stem from five letters to three changed
  nothing — the failures are whole items appearing and disappearing, not
  spelling drift.
- *Two of four agreeing*: 12 of 16, and zero false positives on this sample —
  but only because these eight prescriptions carry different dates. Two
  patients seen by one doctor on one day already share two fields, so a busy
  clinic would generate false blocks by the dozen.
- *Perceptual image hashing*: it misses the case it exists for. A
  re-photographed page moved 21 to 34 bits on 6 of 12 samples, further apart
  than two unrelated documents sit. Turning the page a quarter turn moved it 33
  bits. Removed along with the stored images.
- *Gemini 3.5 Flash*: identical extraction rates on both sample sets, and it
  misread the **year** on both prescriptions where the two models disagreed.
  Stayed on 2.5 Flash; `GEMINI_MODEL` still selects it.

### Judged per drug, not per prescription

`prescription_use` records a dispense per `drug_code`, taken from the batch
rather than from the image — the transcribed drug list agreed on 1 of 16
readings, a drug code is exact. Only a repeat of the same molecule inside the
re-use window is a duplicate, so a prescription listing several drugs can
legitimately be filled at more than one pharmacy, and a second prescription
written the same day for something else is not refused.

### Nothing identifying is stored

- The `prescription` row holds digests, dates, how well it read, and the usage
  counters. No patient name, no doctor name, no drug list, no model response.
- Digests are **HMAC**, keyed by `PRESCRIPTION_HASH_PEPPER`: a patient name, a
  date or a clinic name is small enough to enumerate, so an unkeyed digest
  would be reversible by anyone who obtained the table. It cannot be rotated
  afterwards, because the plaintext it was built from is gone.
- The image is deleted once read. The bucket is versioned, so every version of
  the key goes, not merely the current one — an ordinary delete would leave it
  retrievable behind a delete marker. A lifecycle rule expiring
  `documents/prescription/` after a day is the backstop for an abandoned
  preview or a crash between reading and deleting.
- A firm's prescriptions are no longer served by `/v1/firms/documents/view`.
- The preview still shows the pharmacist the patient, doctor, clinic and drugs
  so they can check the paper against what the system understood. Those values
  live for the length of that one request.

### Still open

- **Schedule X retention.** Schedule X prescriptions may have to be retained for
  two years, unlike H and H1. Deleting the scan would breach that, so retention
  needs to be settled per schedule before this reaches production.
- `customer_sale.customer_name` and the encrypted Aadhaar are untouched, pending
  the same question about the Schedule H1 register.
- There is no override for a false block. Two prescriptions written for one
  patient, by one doctor, on one day, for the same drug would be refused.
- Layer 2 depends on pharmacies actually stamping. The lever that would make
  duplicates detectable by design is DCTS marking the paper itself at dispense
  time.

### Notes

- A dispense now needs a prescription date. Where it cannot be read, the form
  asks for it; `date_source` records whether a human or the reading supplied it.
- 197 tests. The model and S3 are stubbed, and the stub counts its calls — not
  reading one document twice is the design, not an optimisation. Boundaries are
  tested on both sides: 30 days passes and 31 does not; a re-use on day 15 is
  allowed and day 14 is not.

## 2026-10-27 — Phase I: inspector module, C&F inventory, payment & cheque

Implements Summary of Changes (21 Oct 2026) Phase I points 1, 2 and 4. Point 1's
"roles and responsibilities of administrators" is excluded (awaiting reply), so
no inspector hierarchy was introduced.

### Point 4 — Transaction & payment management

- **Payment mode is now validated.** New `PaymentModeEnum` (UPI, RTGS, NEFT,
  CHEQUE) replaces an unvalidated `String(30)`. Retired values
  (BANK_TRANSFER / CARD / CASH / OTHER) still read back on historical rows —
  `transaction_log` is append-only — but are no longer offered or accepted.
- **Cheque capture.** `transaction_log.cheque_no` + `cheque_image_s3_key`, with
  `chk_txn_cheque_details` keeping both empty for every other mode. The reverse
  rule (a cheque must carry both) lives in `PaymentDetailsMixin`, because old
  rows can't be backfilled. Preview requests relax only the photo, which is
  uploaded on confirm. New `cheque_image` document type.
- **Dedicated payment section.** The admin transaction detail page splits
  Payment from Documents and every document is now a working **View** link
  (invoice, e-way bill, payment proof, cheque photo) instead of the text
  "Attached". Payment mode / reference / cheque number added to the admin and
  inspector transaction list payloads — inspectors previously saw no payment
  data at all. `/v1/firms/documents/view` now also whitelists a firm's own
  invoice and e-way bill (it only allowed the payment proof, so a firm got 403
  on its own invoice).
- **Legend.** The admin transactions table gains a Payment column plus a
  payment-mode legend beneath it, and the detail page lists the modes. Mode
  labels moved out of hardcoded English into `en.json` / `pa.json`.

### Point 1 — Inspector module

District bonding is now actually enforced. Previously:

- `inspector_service.list_firms` / `_assert_in_scope` read the inspector's
  single primary district column, so a multi-district inspector could only see
  and act on one district. Both now read the `inspector_district` join table,
  like every other gate.
- `GET /v1/inventory/transactions` returned **every** transaction in the state
  to any inspector; `GET /v1/inventory/stock?target_node_id=` read **any**
  firm's ledger. Both are district-scoped now (admins unchanged).
- `GET /v1/inspector/documents/view` signed a CloudFront URL for **any** S3
  key. New `services/inspector_documents.py` resolves the owning firm and
  refuses documents outside the inspector's districts (and unknown keys).
- Inspectors could create, rename, deactivate and **delete districts** — the
  master that defines their own scope — and mutate the state-wide product
  master. Both are admin-only now.

Added: `PATCH /v1/admin/inspectors/{id}` (name / phone, the only inspector
field with no edit path) with an Edit details modal; `GET
/v1/inspector/me/districts` so an inspector can finally see their own covered
set, shown in the sidebar and a My districts card; `InspectorDistrictBrief`
gains `is_primary`; `proxy.ts` sends inspectors to `/inspector` instead of
bouncing them via `/admin`.

### Point 2 — Production verification & MFCR tracking

Punjab's tracked chain now starts at its C&F agents.

- **Out-of-state manufacturers** are recorded by a C&F agent as ordinary
  `node_registry` rows flagged `is_external_manufacturer`, with no Cognito
  account (they can never sign in), a non-Punjab state, and
  `created_by_node_id` = the recording C&F. Modelling them as real nodes means
  batches, molecule approvals, SKUs, reports and batch genealogy all work
  unchanged. `chk_node_external_manufacturer` enforces the three invariants.
  Their district is created on demand in `geography_district` (which already
  carries a `state` column for exactly this) and marked inactive so it stays
  out of the Punjab dropdowns.
- **Molecule approvals on behalf.** A C&F may create, re-upload, withdraw and
  add SKUs for a manufacturer it recorded, via an `mfr_node_id` on the existing
  `/v1/firms/me/molecule-approvals*` endpoints. The services needed no change —
  they key off the acting manufacturer node. Review routing and inspector scope
  follow the **recording C&F's** district, not the manufacturer's out-of-state
  one, so the local inspector reviews it instead of it falling to admins.
- **Batch registration on behalf.** `register_batch` now separates the
  *principal* (the manufacturer the batch belongs to, and the batch-number
  namespace) from the *holder* (whose ledger is credited). A C&F must name a
  manufacturer it recorded, hold a valid licence, and be authorized for the
  drug — the same bar as receiving a shipment of it. `qty_released` stays 0 for
  these batches, as it does for an ordinary one: the goods never sat with the
  manufacturer inside DCTS, and `qty_released + qty_destroyed <= qty_produced`
  means a full release would leave nothing destroyable. (That invariant is
  declared on the model as `chk_batch_qty` but is **not** in the schema — the
  initial migration created `batch_registry` by hand and left it out. Logged
  separately; it predates this work.) The audit row names both the acting C&F
  and the principal.
- **Frontend.** C&F inventory gains **Manufacturers** (record + list) and
  **Batches** tabs; the batch form grows a manufacturer picker that filters the
  SKU list; Molecule approvals is now in the C&F nav with a manufacturer
  selector driving every call.

### Verification

74 backend tests pass (`test_payment_cheque.py` 9, `test_inspector_scope.py` 9,
`test_cf_inventory.py` 15, plus the existing suites) against an isolated
`dcts_test` database. `tsc`, ESLint and `i18n:check` clean. Three migrations:
`y3z4a5b6c7d8` (cheque columns), `z4a5b6c7d8e9` (external-manufacturer flag).
`conftest.py` now clears `inspector_district` for test nodes — the replica-role
cleanup disables FK cascades, so assignments leaked between tests.
Not done: no manual run-through in the browser (needs a signed-in account).

## 2026-09-15 — Transaction preview with server checks + clear error messages

Every form that places a transaction now opens a **preview** before saving:
batch creation, outward dispatch (manufacturer, C&F, wholesaler, retailer →
hospital / de-addiction centre), return to supplier, and patient dispensing.
Accept / reject / cancel are unchanged.

- **Preflight checks.** `register_batch`, `dispatch_outward`, `initiate_return`
  and `sell_to_customer` are split into a shared `_check_*` step plus the
  existing write. `services/preflight.py` either raises on the first problem
  (save path — error codes and HTTP statuses unchanged) or collects every
  problem (preview path). The write still re-checks stock under `FOR UPDATE`.
- **New endpoints (write nothing, not audited).**
  `POST /v1/inventory/batches/validate`, `…/transactions/outward/validate`,
  `…/transactions/return/validate`, `…/customer-sales/validate` → `{ ok, errors,
  warnings, summary }`. Document S3 keys are optional (files upload on confirm).
  New checks surfaced up front: duplicate batch number / invoice / bill,
  stock on hand, near-expiry, future manufacture date, receiver stock-cap alert.
- **Clear errors.** Every integrity error in the save paths is mapped by
  constraint name (`DUPLICATE_BATCH`, `INVALID_BATCH_DATES`, `DUPLICATE_INVOICE`,
  `STOCK_CHANGED`, `RELEASED_EXCEEDS_PRODUCED`, `SAME_NODE`) with a
  `SAVE_CONFLICT` fallback instead of a 500. Errors carry `params` for
  translated, specific messages. 422s list every failed field
  (`error.errors[]` with type + limits). Error `meta.request_id` now matches the
  middleware's `X-Request-ID`; the generic 500 message says nothing was saved and
  gives that reference.
- **Frontend.** `components/TransactionPreviewDialog.tsx` (server summary,
  blocking errors with "Fix" → focuses the field, warnings, local file "View",
  upload/save progress, errors kept in the dialog) and
  `app/dashboard/inventory/_previews.tsx`. `lib/errors.ts` turns API, validation,
  S3 upload and network failures into plain messages; the API client attaches
  `params` / field errors / reference. ~40 new `apiErrors` and
  `inventory.preview` messages in English and Punjabi.
- **Retailer Dispatch tab restored** (removed in `64436ed`; the backend still
  allows retailer → hospital / de-addiction centre).
- **Return form Cancel** now clears the form.
- **Verification.** New `tests/test_preflight.py` (13 tests). 37/37 passing
  across preflight, customer sale, official orders, alerts/licence, audit trail
  and ORM mappings, against an isolated `dcts_test` database. `tsc`, ESLint and
  `i18n:check` clean. (`test_inventory_flow.py` remains broken — pre-existing.)

## 2026-06-16 — Retailer outbound (hospital / de-addiction / customer)

Extended the chain past the retailer. A retailer can now dispatch onward to two
new registered node types, or sell directly to a walk-in customer.

- **New node types.** `HOSPITAL` and `DE_ADDICTION_CENTER` self-register and are
  verified by an **inspector** (same PENDING → approve/reject → UFID lifecycle as
  Manufacturer / C&F), but with a healthcare document set: no CIN, GST optional
  (these establishments are frequently GST-exempt), plus required establishment
  licences (hospital registration; de-addiction registration + NDPS authorization).
  UFID prefixes `HOSP-` / `DAC-`. `inspector_service` now lists/acts on these
  types via a shared `INSPECTOR_MANAGED_TYPES`.
- **Supply edges.** `SUPPLY_EDGES` gains `RETAILER → {HOSPITAL, DE_ADDICTION_CENTER}`.
  These dispatches use the normal two-phase escrow + acknowledgement.
- **Customer sale.** New `customer_sale` table + `InventoryService.sell_to_customer`:
  a terminal, single-phase sale to a consumer with no UFID. Stock is decremented
  immediately, there is no acknowledgement, and it is kept out of the escrow
  `transaction_log` (whose invariants — non-null `to_node`, `from≠to`, ack
  lifecycle — don't apply). Batch genealogy is still recorded.
- **GST nullability.** `node_registry.gstin` relaxed to nullable; required-per-type
  enforced in the registration schema and the GSTIN verification step skips when
  absent.
- **Frontend.** Sign-up gains Hospital / De-addiction roles (optional GST,
  no CIN, establishment-licence guidance). Retailer inventory gains a **Dispatch**
  tab (→ hospital / de-addiction by UFID) and a **Customer sales** tab (list +
  terminal sale form).
- **Migration.** `m1n2o3p4q5r6` — adds `DE_ADDICTION_CENTER` enum value, makes
  `gstin` nullable, creates `customer_sale`.
- **Verification.** New `tests/test_customer_sale.py` (4 checks: ledger decrement,
  oversell block, drug-authorization gate, role guard) passing against dockerized
  Postgres. Also fixed the pre-existing `district_id` gap in the test fixtures.
  (Note: the older `test_inventory_flow.py` suite remains broken on unrelated
  `BatchRegisterRequest`/SKU drift — flagged separately.)

## 2026-06-05 — Wholesaler & Retailer supply chain

Extended the stock flow beyond Manufacturer ↔ C&F to the full chain
**Manufacturer → C&F → Wholesaler → Retailer**.

- **Supply-chain edge map.** Replaced the hard-coded pairwise dispatch/return
  checks in `inventory_service.py` with a single `SUPPLY_EDGES` graph
  (MFR→{C&F, WHL}, C&F→{WHL, RET}, WHL→{RET}); returns flow along the reverse.
- **Wholesaler** can now receive from manufacturers and C&F agents and return
  upstream. **C&F → Wholesaler** requires an approved partnership link;
  Manufacturer → Wholesaler does not.
- **Retailer** is a new node type: receives from C&F and wholesalers (never the
  manufacturer), returns to its supplier, and is a sink (no onward dispatch /
  no patient-dispense yet). Self-registers without a CIN.
- **`qty_released` correctness.** The batch counter now only moves when the
  *manufacturer* is the dispatcher (SALE) or confirmed-return receiver — reseller
  hops leave it untouched. Fixed in both the dispatch and acknowledgement paths.
- **Frontend.** Wholesaler + Retailer inventory views (stock / inbound /
  dispatch / returns); dispatch form sources reseller stock from the ledger;
  Retailer added to self sign-up and the admin "register firm on behalf" form
  (CIN optional). Shared `NODE_TYPE_LABELS` map fixes role mislabels across
  sidebar, profile, inspector, and admin lists.
- **Seed data.** New `scripts/seed_retailer_demo.py` — one real Cognito retailer
  (`test_retailer1@gmail.com` / `Sky@2025`) pre-loaded with stock + pending
  transactions, plus a DB-only supply chain.
- **Verification.** End-to-end smoke test through the live `InventoryService`
  against dockerized Postgres: 11/11 checks (edge rules, link gate, ledger math,
  `qty_released`). No DB migration required.

---

> Session date: 2026-05-12 / 2026-05-13 / 2026-05-14  
> Author: Dhananjay Panage

---

## Overview

This session covered three feature waves across the backend (FastAPI + PostgreSQL) and frontend (Next.js 14+).  
All changes build on the existing two-phase escrow inventory flow (INITIATED → CONFIRMED / REJECTED / CANCELLED).

---

## Wave 1 — C&F Agent Onboarding + Dispatch Documents ✅

### What was built

#### C&F Agent creation by manufacturer

- **`POST /v1/manufacturer/cf-agents`** — Manufacturer registers a new C&F agent.
  - Creates a Cognito user with a temporary password (shown once to the manufacturer).
  - Inserts a `NodeRegistry` row with `node_type = CF_AGENT` and `status = PENDING`.
  - `created_by_node_id` records which manufacturer onboarded the agent (audit trail only — not ownership; any manufacturer can dispatch to any approved C&F agent).
  - Fires background GSTIN + document verification via `run_verifications`.
- **`GET /v1/manufacturer/cf-agents`** — Lists agents the manufacturer onboarded, with optional `?status=` filter.
- **Frontend** — `/dashboard/cf-agents` page with `CreateCfAgentForm`, firm doc upload (drug license + GST cert), temp password reveal card, and status badges.
- **Dashboard card** — C&F Agents card added to manufacturer dashboard, only visible to `APPROVED` manufacturers.

#### Files added/changed
| File | Change |
|---|---|
| `backend/routers/manufacturer.py` | New router |
| `backend/schemas/manufacturer.py` | `CfAgentCreateRequest/Response`, `CfAgentListItem` |
| `backend/services/manufacturer_service.py` | `create_cf_agent`, `list_cf_agents` |
| `backend/main.py` | Registered manufacturer router |
| `backend/models/node_registry.py` | Added `created_by_node_id` FK, `creator` + `created_cf_agents` relationships |
| `frontend/app/dashboard/cf-agents/page.tsx` | New page |
| `frontend/lib/manufacturer.ts` | `manufacturerApi`, `uploadFirmDoc`, `uploadTxnDoc` |
| `frontend/app/dashboard/page.tsx` | Added C&F Agents card |

---

### Invoice + e-way bill upload on dispatch

- **`POST /v1/inventory/transactions/upload-url`** — Returns a presigned S3 PUT URL for `invoice` or `eway_bill` doc types.
- `OutwardDispatchRequest` extended with `invoice_doc_s3_key` (required) and `eway_bill_s3_key` (optional — sub-₹50k shipments may not need one).
- `TransactionResponse` returns both doc keys so the receiver can see them.
- **Frontend** — Invoice file picker (required) and e-way bill picker (optional, with ₹50k note) added to dispatch form. Files are uploaded to S3 before the transaction API call.
- **C&F agent picker** — Dispatch form now shows chips of all system-wide approved C&F agents (not just the manufacturer's own) — click to auto-fill UFID.

#### Alembic migrations
| Revision | Description |
|---|---|
| `a1b2c3d4e5f6` | Add `invoice_doc_s3_key`, `eway_bill_s3_key` to `transaction_log` |
| `b1c2d3e4f5a6` | Fixup migration — applied 4 missing parts of a prior lost revision: dropped stale `confirmed_by`/`confirmed_at` columns, renamed `adjustment_reason → reason_note`, added `uq_txn_sender_invoice` unique constraint, created `transaction_acknowledgement` table with triggers and indexes |

---

## GSTIN Verification ✅ (code complete) / ⚠️ (pending API credentials)

### What was built

The full verification pipeline is implemented and ready. It currently returns `UNAVAILABLE` everywhere because the upstream GSP (GST Suvidha Provider) API is not configured.

#### Real-time inline check during registration
- **`GET /v1/firms/gstin-check?gstin=&legal_name=`** — Public, no auth required.  
  Called from the sign-up and reapply forms on blur of the GSTIN field (once format is valid).  
  Returns `status`, `registered_name`, and `notes`.
- **Frontend feedback** (both sign-up and reapply forms):
  - ✓ Green "Verified — [Registered Name]" on name match
  - ⚠ Amber "Name mismatch — portal shows [X]" on active GSTIN with wrong name
  - ✗ Red "GSTIN not found" / "GSTIN not active" on hard failures
  - Silent (no message shown) when service is `UNAVAILABLE` — never blocks form submission

#### Background verification after registration
- `run_verifications` background task already calls `GstinService.verify()` after every firm registration or C&F agent creation.
- Results stored in `node_registry.gstin_verification_status` and `gstin_verification_notes`.

#### Inspector manual re-verify
- **`POST /v1/inspector/firms/{node_id}/reverify-gstin`** — Inspector can re-trigger verification at any time.
- **Inspector dashboard** — GSTIN section in the firm detail panel shows status badge (Verified / Name mismatch / Inactive / Not found / Unavailable) with the registered name and notes.
- **"Re-verify GSTIN" button** in the firm detail action bar (with spinner while in-flight).

### Why GSTIN verification is pending (real results)

The service reads two environment variables:

```
GSTIN_VERIFY_URL=     # Base URL of your GSP endpoint, e.g. https://api.example.com/gstin
GSTIN_VERIFY_API_KEY= # API key if the GSP requires auth
```

These are currently empty → the service short-circuits and returns `UNAVAILABLE`.  
**No code changes needed** — just set the env vars pointing to a paid GSP:

| Provider | Notes |
|---|---|
| Masters India | Popular GSP, REST API, paid plans |
| ClearTax | Also provides GST API access |
| KnowYourGST | RapidAPI-based, easier onboarding |
| Official GST Common Portal | Requires GSP empanelment (slow process) |

The response shape the service expects: `lgnm` or `legal_name` for legal name, `tradeNam` or `trade_name` for trade name, `sts` or `status` for registration status. Adjust field names in `backend/services/gstin_service.py` lines 122–126 if your provider uses different keys.

---

## Wave 3 — Expired Stock + Two-Phase Destruction Workflow ✅

### Status machine

```
PENDING
  ├─ CANCELLED    (manufacturer cancels before Phase 1 decision — terminal)
  ├─ REJECTED     (inspector Phase 1 rejects — terminal)
  └─ APPROVED     (inspector Phase 1 approves intent — manufacturer must upload cert)
       └─ DOC_PENDING  (manufacturer uploads destruction certificate)
            ├─ COMPLETED    (inspector Phase 2 approves — stock written off)
            └─ DOC_REJECTED (inspector Phase 2 rejects — manufacturer re-uploads, non-terminal)
                 └─ DOC_PENDING  (re-upload loop continues indefinitely)
```

**Key design decisions:**
- Stock is **only written off at COMPLETED** (Phase 2 final approval). Phase 1 approval does not decrement the ledger.
- Multiple destruction requests per batch are allowed as long as the sum of all active-status requests ≤ available qty in hand.
- The **same inspector** who did Phase 1 review must do Phase 2 — enforced at the service layer.
- **Expired batches are blocked from dispatch entirely** — the `dispatch_outward` method rejects them with `BATCH_EXPIRED`.
- **Batches with any active destruction request are blocked from dispatch** — prevents race between shipping and destroying the same units.

---

### Backend

#### Models & migrations

- **`DestructionStatusEnum`** in `models/enums.py` — 7 values: `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`, `DOC_PENDING`, `COMPLETED`, `DOC_REJECTED`.
- **`StockDestruction` model** (`backend/models/stock_destruction.py`):
  - Phase 1 columns: `phase1_reviewed_by` (FK → `node_registry`), `phase1_reviewed_at`, `phase1_review_notes`.
  - Destruction certificate columns: `doc_s3_key`, `doc_submitted_at`.
  - Phase 2 columns: `phase2_reviewed_by` (FK → `node_registry`), `phase2_reviewed_at`, `phase2_review_notes`.
  - `qty_to_destroy > 0` check constraint.

| Alembic revision | Description |
|---|---|
| `c1d2e3f4a5b6` | Creates `destruction_status_enum` (`PENDING`, `APPROVED`, `REJECTED`) and `stock_destruction` table with indexes |
| `d1e2f3a4b5c6` | Adds 4 new enum values; renames `reviewed_by/at/notes` → `phase1_*`; adds `phase2_reviewed_by/at/notes`, `doc_s3_key`, `doc_submitted_at` |

#### Service methods in `InventoryService`

| Method | Description |
|---|---|
| `request_destruction` | Sums qty already reserved in active-status requests; allows multiple requests if total ≤ available qty |
| `cancel_destruction` | Manufacturer cancels while `PENDING` only |
| `list_destruction_requests` | Manufacturers see own; inspectors see all |
| `approve_destruction_phase1` | `PENDING → APPROVED`; no stock change yet |
| `reject_destruction_phase1` | `PENDING → REJECTED`; terminal |
| `submit_destruction_doc` | `APPROVED / DOC_REJECTED → DOC_PENDING`; stores `doc_s3_key` |
| `approve_destruction_phase2` | Same-inspector check; `DOC_PENDING → COMPLETED`; decrements `stock_ledger.qty_in_hand` and increments `batch_registry.qty_destroyed` |
| `reject_destruction_phase2` | Same-inspector check; `DOC_PENDING → DOC_REJECTED`; non-terminal |

#### Dispatch guards added to `dispatch_outward`

- Expired batch (`expiry_date < today`) → `400 BATCH_EXPIRED`
- Batch has any active destruction request → `400 ACTIVE_DESTRUCTION_REQUEST`

#### Manufacturer endpoints (in `inventory` router)

| Endpoint | Description |
|---|---|
| `POST /v1/inventory/destruction-requests` | Submit a new destruction request |
| `GET /v1/inventory/destruction-requests` | List own requests (`?status=` filter) |
| `PATCH /v1/inventory/destruction-requests/{id}/cancel` | Cancel a `PENDING` request |
| `POST /v1/inventory/destruction-requests/{id}/doc` | Submit destruction certificate S3 key |
| `POST /v1/inventory/transactions/upload-url` | Extended to accept `doc_type = "destruction_cert"` |

#### Inspector endpoints (in `inspector` router)

| Endpoint | Description |
|---|---|
| `GET /v1/inspector/destruction-requests` | List all requests (`?status=` filter) |
| `PATCH /v1/inspector/destruction-requests/{id}/approve` | Phase 1 — approve intent (`PENDING → APPROVED`) |
| `PATCH /v1/inspector/destruction-requests/{id}/reject` | Phase 1 — reject intent (`PENDING → REJECTED`) |
| `PATCH /v1/inspector/destruction-requests/{id}/approve-phase2` | Phase 2 — approve cert (`DOC_PENDING → COMPLETED`) |
| `PATCH /v1/inspector/destruction-requests/{id}/reject-phase2` | Phase 2 — reject cert (`DOC_PENDING → DOC_REJECTED`) |

---

### Frontend

#### Shared

- **`types/index.ts`** — `DestructionStatus` expanded to all 7 values; `DestructionRequest` interface updated: removed old `review_notes` / `reviewed_by` / `reviewed_at`; added `phase1_reviewed_by/at/notes`, `doc_s3_key`, `doc_submitted_at`, `phase2_reviewed_by/at/notes`.
- **`lib/manufacturer.ts`** — Added `uploadDestructionCert(file)` helper (uses `doc_type: "destruction_cert"`).

#### Manufacturer inventory page (`/dashboard/inventory`)

- **`DestructionStatusBadge`** — 7-state badge (blue for Phase 1 approved, amber for cert under review, red-outline for cert rejected, green for completed, etc.).
- **Cancel button** on `PENDING` rows — calls `PATCH /destruction-requests/{id}/cancel`.
- **"Upload cert" button** on `APPROVED` and `DOC_REJECTED` rows — opens `UploadCertModal`:
  - File picker (PDF / image).
  - Uploads to S3 via presigned URL, then posts the key to `/destruction-requests/{id}/doc`.
  - If `DOC_REJECTED`, shows the inspector's Phase 2 rejection notes in the modal.
- **Phase 1 and Phase 2 review notes** displayed inline in the request history table.
- **Status filter** updated to include all 7 statuses.

#### Inspector dashboard (`/inspector`)

- **`DestructionStatusBadge`** — Same 7-state badge as manufacturer side.
- **`ReviewDestructionModal`** — Unified modal handles both phases:
  - Phase 1 (called from `PENDING` rows): posts to `/approve` or `/reject`.
  - Phase 2 (called from `DOC_PENDING` rows): posts to `/approve-phase2` or `/reject-phase2`.
  - Shows destruction certificate `DocLink` inline when reviewing Phase 2.
  - Action button labels and success toasts reflect the phase.
- **Phase 2 actions** in `DestructionTable` — `DOC_PENDING` rows show a `DocLink` to the certificate plus "Approve cert" / "Reject cert" buttons.
- **Status filter** updated to include all 7 statuses with human-readable labels (e.g. "Cert review (P2)", "Cert rejected").

---

## Wave 2 — In-Transit 3-Day Alert ⏸️ (deferred)

### What it is

If a dispatch stays in `INITIATED` status for more than 3 days (receiver has not accepted/rejected), an alert should be sent to the manufacturer and the district drug inspector.

### Why it was deferred

1. **Requires AWS SES setup** — Email sending is not yet configured. The existing codebase has no email infrastructure.
2. **Requires a background scheduler** — APScheduler or a cron job needs to be added to the backend container to poll periodically.
3. **Scope** — These two dependencies (SES + scheduler) make it a larger effort than the feature itself. Decided to ship Wave 1 and Wave 3 first and revisit.

### How it will be implemented (when ready)

1. Add APScheduler (or use a lightweight cron via `asyncio`) to `main.py` — runs every hour.
2. Query `transaction_log` for rows where `status = INITIATED` and `logged_at < NOW() - INTERVAL '3 days'`.
3. Load manufacturer and inspector emails.
4. Send via `boto3` SES (`send_email`): one alert per overdue shipment.
5. Add a `notifications` table (or a flag on `transaction_log`) to avoid duplicate alerts.
6. (Optional) Show a badge/count in the manufacturer and inspector dashboards.

---

## Wave 6 — Firm dashboard + Summary + In-app Notifications 🚧 (backend done, frontend in progress)

> Session date: 2026-05-19

### Goal
Give MANUFACTURER and CF_AGENT firms a real dashboard (not just a profile card), a dedicated stock-movement summary page, and an in-app bell-icon notification system covering transactions, destructions, license renewal, and firm-lifecycle events.

### Backend ✅

#### Firm dashboard endpoint
- **`GET /v1/firms/me/dashboard`** — aggregate stats scoped to the caller. Mirrors the admin dashboard shape but only for the caller's own data.
  - `stock`: total qty in hand, distinct batches, expiring-soon (30d), expired-in-hand, per-drug breakdown with schedule class.
  - `transactions`: total, last-30-day inbound/outbound counts.
  - `pending`: inbound ACKs (this firm needs to act), outbound ACKs (awaiting the other side).
  - `license`: validity date, days-to-expiry, pending renewal count.

#### Stock movement summary endpoint
- **`GET /v1/firms/me/summary?drug_code=&from=&to=`** — drives the new `/dashboard/summary` page.
  - In-transit (in / out), accepted (in), returns (in / out), destructions grouped by status.
  - All four sections honour the optional `drug_code` and date-range filters.

#### Notifications
- **New table** `notification` (migration `c9d0e1f2a3b4`) + `NotificationKindEnum` covering 12 event kinds.
- **New router** `/v1/notifications` — list (paginated, `?unread_only=true`), `unread-count` for the bell badge, bulk `mark-read`, single `{id}/read`.
- **New service** `services/notification_service.notify()` — flushes (not commits) by default so the surrounding business transaction stays atomic.
- **Triggers wired**:
  - Dispatch (txn INITIATED) → `TXN_RECEIVED` to receiver
  - ACK CONFIRMED / REJECTED → `TXN_CONFIRMED` / `TXN_REJECTED` to sender
  - ACK CANCELLED → `TXN_CANCELLED` to receiver
  - Destruction phase 1 approve / reject → `DESTRUCTION_APPROVED` / `DESTRUCTION_REJECTED` to firm
  - Destruction phase 2 approve / reject → `DESTRUCTION_COMPLETED` / `DESTRUCTION_DOC_REJECTED` to firm
  - License renewal approve / reject → `RENEWAL_APPROVED` / `RENEWAL_REJECTED` to firm
  - Admin approves / rejects firm → `FIRM_APPROVED` / `FIRM_REJECTED` to firm

#### Files added/changed (backend)
| File | Change |
|---|---|
| `backend/routers/firms.py` | `/me/dashboard` and `/me/summary` endpoints |
| `backend/routers/notifications.py` | New CRUD router for the bell dropdown |
| `backend/services/notification_service.py` | `notify()` helper |
| `backend/services/inventory_service.py` | Triggers on dispatch + ack + destruction (4 states) |
| `backend/routers/admin.py` | Triggers on firm approve/reject + renewal approve/reject |
| `backend/models/notification.py` | New `Notification` model |
| `backend/models/enums.py` | New `NotificationKindEnum` |
| `backend/models/__init__.py` | Export new model + enum |
| `backend/main.py` | Register notifications router |
| `backend/alembic/versions/c9d0e1f2a3b4_notifications.py` | Migration: table + enum + index |

### Frontend ✅

#### Notification bell
- **New component** `frontend/components/NotificationBell.tsx`.
  - Lightweight unread-count poll every 30 s (runs even when dropdown is closed).
  - Full notification list fetched only when the dropdown is open.
  - Icon + tint per `NotificationKind` (Truck for txn, FileBadge for renewal, etc.).
  - Click row → marks single notification read + navigates to its `link`.
  - "Mark all read" action.
  - Click-outside + Esc to close.
- Wired into **both** layouts:
  - `app/dashboard/page.tsx` header (only visible when firm is `APPROVED`).
  - `app/admin/layout.tsx` — new top bar above the page content.

#### Firm dashboard widgets
- **New `DashboardOverview` component** in `app/dashboard/page.tsx`:
  - 4 KPI tiles: stock on hand, pending ACKs (in + out), txns (30 d), license expiry (with traffic-light colour).
  - Expiry/expired-stock alert banner when relevant.
  - Per-drug stock table grouped by molecule with schedule-class badge.
- Existing license-renewal + recent-transactions cards retained.
- Inventory + Stock-summary launch cards in a 2-column layout below.

#### Stock summary page
- **New route** `app/dashboard/summary/page.tsx`:
  - Drug dropdown (sourced from `/me/dashboard` per-drug list) + from/to date filters.
  - 4 sections: in-transit (in / out), accepted (in), returns (in / out), destructions.
  - Destructions broken out by status with status-coloured badges.

#### Types
- `types/index.ts` — added `NotificationKind`, `NotificationItem`, `NotificationListResponse`, `FirmDashboard`, `FirmSummary`, `FirmSummaryBucket`.

#### Files added/changed (frontend)
| File | Change |
|---|---|
| `frontend/components/NotificationBell.tsx` | New self-contained bell component |
| `frontend/app/dashboard/page.tsx` | Bell in header + `DashboardOverview` + summary launch card |
| `frontend/app/dashboard/summary/page.tsx` | New summary page |
| `frontend/app/admin/layout.tsx` | New top bar with bell |
| `frontend/types/index.ts` | New notification + firm dashboard / summary types |

---

## Bug Fixes Made During This Session

| Bug | Root Cause | Fix |
|---|---|---|
| `column transaction_log.invoice_doc_s3_key does not exist` | Migration chain was broken — Alembic's `alembic_version` pointed to a lost revision `a59b763caffd`. | Stamped DB directly to `f3c4a8d72516` via SQL, updated migration to skip already-existing `created_by_node_id` column. |
| `column stock_ledger.updated_at does not exist` | `StockLedger` model had `mapped_column("updated_at", ...)` — explicit alias pointing to a column that doesn't exist; actual DB column is `last_updated`. | Removed the `"updated_at"` string alias. |
| `relation "transaction_acknowledgement" does not exist` | Prior lost migration had applied only part of `f3c4a8d72516`. | Created fix-up migration `b1c2d3e4f5a6` with idempotent `DO $$` guards. |
| React `setState during render` on C&F agents page | `router.replace("/dashboard")` called directly in render body. | Moved redirect into `useEffect`. |
| C&F agents page always redirecting | `useAuthStore().nodeType` doesn't exist on the auth store — evaluates to `undefined`, so redirect always fired. | Replaced with `useQuery` fetching `/v1/firms/me` (same pattern as the main dashboard). |
| `SQLAlchemy InvalidRequestError: no foreign keys linking NodeRegistry ↔ StockDestruction` | `StockDestruction.node_id` and `batch_id` columns had no `ForeignKey()` in SQLAlchemy ORM (only in the migration SQL). | Added `ForeignKey(...)` to both column definitions. |
| `asyncpg.DataError: expected str, got NodeRegistry` on destruction request | `_load_owned_batch(manufacturer_id, batch_id)` was called with arguments swapped: `_load_owned_batch(payload.batch_id, node)`. | Fixed argument order to `_load_owned_batch(node.node_id, payload.batch_id)`. |
| `asyncpg.DataError: can't subtract offset-naive and offset-aware datetimes` on destruction request | `requested_at` column was `DateTime` (no timezone) but `_now()` returns a timezone-aware datetime. | Added `DateTime(timezone=True)` to `requested_at` and all other datetime columns in `StockDestruction`. |
| Inspector router `approve_destruction` / `reject_destruction` calling non-existent service methods | Service methods were renamed to `approve_destruction_phase1` / `reject_destruction_phase1` during the two-phase redesign but the router still called the old names. | Updated router to call the renamed methods. |

---

## What Is Pending / Next Steps

| Item | Status | Notes |
|---|---|---|
| GSTIN verification (live results) | Waiting on credentials | Set `GSTIN_VERIFY_URL` + `GSTIN_VERIFY_API_KEY` env vars. No code changes needed. |
| Audit logging for destruction actions | Deferred | `AuditLog` model exists and is wired to firm/transaction actions. Destruction service methods do not yet insert audit rows. Low risk — add in a future session. |
| Wave 2 — In-transit 3-day alert | Deferred | Needs AWS SES + background scheduler. See design notes above. |
| Temp password delivery for new C&F agents | TODO in code | Currently shown on screen once. `TODO: send via SES` comment in `manufacturer_service.py`. |
| Wave 2 — Alert UI (dashboard badges) | Deferred | Depends on notifications table + Wave 2 backend. |
| Phase 2 nodes (Super Stockist, Distributor, etc.) | Out of scope | Enum values are defined; business logic not yet implemented. |
| Inspector geographical mapping | Out of scope | Same inspector handles both phases today. Phase 2–3 plan: map inspectors to districts; assign based on firm's district. |
