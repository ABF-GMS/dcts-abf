# DCTS — Drug of Concern Tracking System

> Punjab State Drugs Controller · End-to-end supply chain tracking for 21 notified molecules.

---

## What is DCTS?

DCTS is a government web portal that tracks every gram of 21 controlled drug molecules (pregabalin, tramadol, alprazolam, codeine, etc.) from the point of manufacture in Punjab all the way to the patient. Every firm in the chain — manufacturers, C&F agents, wholesalers, retailers, hospitals — is registered and their stock movements are logged immutably. Anomalies trigger automatic alerts to Drug Inspectors and STF/ANTF.

---

## Phase 1 — What's built

Phase 1 covers **Manufacturer and C&F Agent onboarding only**. No transactions yet.

### The flow

```
Firm fills sign-up form
        │
        ▼
POST /v1/firms/register
  • NodeRegistry row created  →  status = PENDING
  • Cognito user created      →  firm can sign in immediately
  • AuditLog entry written
        │
        ▼
Firm signs in  (POST /v1/auth/token)
  • Cognito validates email + password
  • Returns: access_token, id_token, refresh_token
        │
        ▼
Firm hits GET /v1/firms/me
  • JWT verified against Cognito JWKS
  • NodeRegistry row returned  →  status = PENDING
  • UI shows "Registration under review"
        │
        ▼
[Phase 1b — Inspector approves]
  PATCH /v1/firms/{node_id}/approve  →  status = APPROVED
  Firm can now log transactions
```

### Key design decisions

| Decision | Reasoning |
|---|---|
| **Cognito user created at registration (not after approval)** | Firm can sign in and track their own application status. Better UX. The API blocks all transaction endpoints until `status = APPROVED`. |
| **UFID format: `MFR-YYYYMMDD-XXXXX`** | Human-readable, time-sortable, unique. Issued at registration time, not approval time. |
| **S3 + CloudFront for documents** | Drug license and GST cert uploaded directly from the browser to S3 via presigned PUT URL. CloudFront serves them back via signed URLs — Inspector can view docs without S3 being public. |
| **Append-only audit + transaction tables** | DB-level triggers block any UPDATE or DELETE on `audit_log` and `transaction_log`. Corrections are new rows with `txn_type = ADJUSTMENT`. |
| **JWT claims carry `node_id` + `node_type`** | Backend never trusts the request body for identity. Role and node are always extracted from the verified JWT. |

---

## Architecture

```
Browser
  │
  ├── Next.js 16 (App Router · TypeScript · Tailwind)
  │     └── Calls FastAPI via HTTPS
  │
  └── Direct S3 PUT (presigned URL for doc uploads — no server in the middle)

FastAPI (Python 3.11 · async · uvicorn)
  │
  ├── Verifies JWT against Cognito JWKS on every request
  ├── PostgreSQL (Aurora Serverless v2 in prod / Docker locally)
  ├── Boto3 → Cognito (user create, auth, refresh)
  └── Boto3 → S3 (presigned URL generation)

AWS (ap-south-1 · Mumbai)
  ├── Cognito User Pool    — identity, JWT issuance
  ├── S3                   — document storage (private)
  ├── CloudFront           — signed URL document delivery
  ├── IAM Role             — backend service permissions
  └── SSM Parameter Store  — runtime config (pool ID, bucket, CF key)

Terraform manages all AWS resources.
```

---

## Repo structure

```
drug-tracking/
├── backend/                    FastAPI application
│   ├── alembic/                DB migrations
│   │   └── versions/
│   │       └── af2e5…_initial_schema.py
│   ├── core/
│   │   ├── config.py           Env-driven settings (pydantic-settings)
│   │   ├── database.py         Async SQLAlchemy session
│   │   ├── cognito.py          JWKS fetcher + JWT verifier
│   │   └── deps.py             FastAPI dependencies (get_current_node, require_roles)
│   ├── models/                 SQLAlchemy ORM models
│   │   ├── node_registry.py    Every firm/inspector/admin in the system
│   │   ├── audit_log.py        Append-only action log
│   │   ├── batch_registry.py   Manufacturer batch records
│   │   ├── transaction_log.py  Append-only drug movements
│   │   ├── stock_ledger.py     Running balance per node+batch
│   │   └── product_master.py   Drug catalogue
│   ├── routers/
│   │   ├── auth.py             /v1/auth/*
│   │   └── firms.py            /v1/firms/*
│   ├── schemas/
│   │   ├── common.py           ApiResponse / ErrorResponse envelope
│   │   ├── auth.py             Sign-in, refresh, password reset
│   │   └── firms.py            Registration + profile schemas
│   ├── services/
│   │   ├── cognito_service.py  Thin boto3 wrapper for Cognito calls
│   │   ├── firm_service.py     Registration business logic
│   │   └── s3_service.py       Presigned upload URL generation
│   ├── main.py                 App entry point, exception handlers
│   ├── Dockerfile
│   ├── pyproject.toml
│   └── .env.example            Template — copy to .env and fill in values
│
├── frontend/                   Next.js application (Phase 1a UI)
│   ├── app/
│   │   ├── (auth)/             Sign-in + sign-up pages
│   │   ├── onboarding/         Registration form (Manufacturer / C&F)
│   │   └── dashboard/          Post-login status page
│   └── ...
│
├── terraform/                  All AWS infrastructure
│   ├── cognito.tf
│   ├── s3.tf
│   ├── cloudfront.tf
│   ├── iam.tf
│   ├── ssm.tf
│   ├── variables.tf
│   └── outputs.tf
│
└── docker-compose.yml          Local dev: Postgres + FastAPI backend
```

---

## API reference (Phase 1)

Base URL (local): `http://localhost:8000`  
All responses follow: `{ success, data, meta: { request_id, timestamp } }`

### Auth

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/v1/auth/token` | ✗ | Sign in with email + password → JWT tokens |
| `POST` | `/v1/auth/refresh` | ✗ | Exchange refresh token → new access + id tokens |
| `POST` | `/v1/auth/confirm-email` | ✗ | Submit Cognito email verification code |
| `POST` | `/v1/auth/forgot-password` | ✗ | Trigger password reset email |
| `POST` | `/v1/auth/reset-password` | ✗ | Set new password with reset code |

### Firms

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/v1/firms/register` | ✗ | Register a new Manufacturer or C&F Agent |
| `GET` | `/v1/firms/me` | ✓ JWT | Get own firm profile + registration status |
| `POST` | `/v1/firms/documents/upload-url` | ✗ | Get presigned S3 PUT URL for a document |

### Registration request body

```jsonc
{
  "node_type": "MANUFACTURER",       // or "CF_AGENT"
  "trade_name": "Sun Pharma Punjab",
  "legal_name": "Sun Pharmaceutical Industries Ltd",
  "license_no": "PB/MFR/2024/001",  // Required for all
  "xln_id": null,                    // Required if node_type = CF_AGENT
  "gstin": "03AABCU9603R1ZV",        // 15-char GSTIN
  "address": "Plot 12, Industrial Area, Ludhiana",
  "district": "Ludhiana",
  "pincode": "141003",
  "police_station": "Division 3",    // Optional
  "contact_name": "Dilip Kumar",
  "contact_phone": "9988776655",
  "contact_email": "dilip@sunpharma.com",
  "drug_license_doc": "documents/drug_license/abc123.pdf",  // S3 key, optional
  "gst_cert_doc": "documents/gst_cert/def456.pdf"          // S3 key, optional
}
```

### Response envelope

```jsonc
// Success
{ "success": true, "data": { ... }, "meta": { "request_id": "uuid", "timestamp": "ISO8601" } }

// Error
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "...", "field": "gstin" } }
```

### Error codes

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_ERROR` | 422 | Request body fails schema validation |
| `REGISTRATION_CONFLICT` | 409 | `license_no`, `email`, or `xln_id` already registered |
| `AUTH_FAILED` | 401 | Wrong email or password |
| `INVALID_TOKEN` | 401 | JWT expired, malformed, or wrong pool |
| `MISSING_TOKEN` | 401 | `Authorization` header absent |
| `FIRM_NOT_APPROVED` | 403 | Firm tries a transaction endpoint before approval |
| `ROLE_FORBIDDEN` | 403 | JWT role doesn't have permission for this endpoint |
| `INTERNAL_ERROR` | 500 | Unhandled exception (stack trace never exposed) |

---

## Running locally

### Prerequisites
- Docker + Docker Compose
- AWS CLI configured (`aws configure --profile oab_personal`)
- Terraform (`~/bin/terraform` or in PATH)

### 1. Provision AWS infrastructure

```bash
cd terraform
terraform init
terraform apply
# Note the outputs — you'll need them for .env
```

### 2. Configure the backend

```bash
cp backend/.env.example backend/.env
# Fill in: COGNITO_USER_POOL_ID, COGNITO_CLIENT_ID, S3_DOCUMENTS_BUCKET,
#          CLOUDFRONT_DOMAIN, CLOUDFRONT_KEY_PAIR_ID, CLOUDFRONT_PRIVATE_KEY
```

### 3. Start services

```bash
# Start Postgres + backend (with hot reload)
docker compose up -d

# Run DB migrations (first time only)
DATABASE_URL=postgresql+asyncpg://dcts:dcts@localhost:5433/dcts \
  uv run alembic upgrade head
```

### 4. Start the frontend

```bash
cd frontend
npm install
npm run dev
# → http://localhost:3000
```

### 5. Verify

```bash
curl http://localhost:8000/health
# → {"status":"ok","env":"dev"}

# Swagger UI (dev mode only)
open http://localhost:8000/docs
```

---

## Database schema (Phase 1)

```
node_registry       — every firm/inspector/admin; status: PENDING→APPROVED→REJECTED
product_master      — drug catalogue (21 notified molecules)
batch_registry      — manufacturer batches (linked to node_registry + product_master)
transaction_log     — APPEND-ONLY drug movements between nodes
stock_ledger        — running qty_in_hand per (node, batch) pair
audit_log           — APPEND-ONLY record of every API action
```

Immutability is enforced at the **database level** via triggers — no application code can UPDATE or DELETE rows in `transaction_log` or `audit_log`, including the Admin role.

---

## What's next

| Phase | Scope |
|---|---|
| **1b** | Inspector approval endpoint · Firm approval queue UI |
| **2** | Wholesaler + Retailer + Hospital onboarding · Batch registration · Outward/Inward transactions · Stock ledger |
| **3** | Patient-level dispense · Prescription linkage · Hashed Aadhaar capture |
| **4** | Anomaly detection · ML fraud scoring · CDSCO integration |
