# DCTS — Drug of Concern Tracking System

> Punjab State Drugs Controller · End-to-end supply chain tracking for 21 notified molecules.

---

## What is DCTS?

DCTS is a government web portal that tracks every gram of 21 controlled drug molecules (pregabalin, tramadol, alprazolam, codeine, etc.) from the point of manufacture in Punjab all the way to the patient. Every firm in the chain — manufacturers, C&F agents, wholesalers, retailers, hospitals — is registered and their stock movements are logged immutably. Anomalies trigger automatic alerts to Drug Inspectors and STF/ANTF.

---

## Quick start

```bash
docker compose up -d
```

| Service  | URL                   |
|----------|-----------------------|
| Frontend | http://localhost:3101 |
| Backend  | http://localhost:8101 |
| Postgres | localhost:5441        |

Run migrations (first run or after schema changes):

```bash
docker compose run --rm migrate
# or directly:
docker compose exec backend uv run alembic upgrade head
```

---

## Inspector credentials

| Field    | Value                          |
|----------|--------------------------------|
| Email    | `inspector@dcts.punjab.gov.in` |
| Password | `Inspector@2025`               |
| Role     | INSPECTOR                      |

To re-seed the inspector (e.g. after a DB reset):

```bash
docker compose exec backend uv run python scripts/seed_inspector.py
```

---

## Phase 1 — Firm onboarding & approval (complete)

### Option A — Self-registration (firm-initiated)

1. Firm visits `/sign-up`, picks Manufacturer or C&F Agent
2. Fills in all firm details, uploads Drug License and GST Certificate directly to S3 via presigned PUT URL
3. Account created in Cognito immediately — firm can sign in and track status
4. Registration starts at `status = PENDING`
5. If rejected, a **Update & reapply** button appears on the dashboard — the firm updates their details and re-submits (status resets to PENDING)

### Option B — Inspector-initiated registration (offline/in-person)

1. Inspector clicks **Register firm** on their dashboard (`/inspector/register`)
2. Fills in all firm details and sets an initial password to hand to the firm
3. Firm is created with `status = APPROVED` and a UFID is assigned immediately
4. A one-time success card shows the UFID, login email, and initial password (all copyable)

### Inspector dashboard (`/inspector`)

- Filter tabs: All · Pending · Approved · Rejected
- Paginated list (20 per page, Prev/Next controls)
- Expandable rows show every data point:
  - **Firm**: trade name, legal name, license no., issuing authority, expiry, GSTIN, XLN ID (C&F only)
  - **Address**: full address, district, state, pincode, police station
  - **Contact**: name, phone, email
  - **Documents**: Drug License and GST Certificate — click to open via 5-minute CloudFront signed URL
  - **Dates**: applied on, approved on
- **Approve** — confirmation dialog → `status = APPROVED`, UFID generated
- **Reject** — enter reason → confirmation dialog → `status = REJECTED`, reason stored and shown to firm

### Firm dashboard (`/dashboard`)

- Status banner: Pending / Approved / Rejected
- Rejected banner shows the inspector's exact rejection reason + reapply button
- Approved firms see their UFID
- All submitted firm details displayed

---

## Data collected at registration

| Field             | Manufacturer | C&F Agent |
|-------------------|:---:|:---:|
| Trade name        | ✓   | ✓   |
| Legal name        | ✓   | ✓   |
| Drug license no.  | ✓   | ✓   |
| License authority | ✓   | ✓   |
| License expiry    | ✓   | ✓   |
| GSTIN             | ✓   | ✓   |
| XLN ID            | —   | ✓   |
| Full address      | ✓   | ✓   |
| District          | ✓   | ✓   |
| Pincode           | ✓   | ✓   |
| Police station    | opt | opt |
| Contact name      | ✓   | ✓   |
| Contact phone     | ✓   | ✓   |
| Contact email     | ✓   | ✓   |
| Drug License doc  | ✓   | ✓   |
| GST Certificate   | ✓   | ✓   |

---

## API reference

Base URL (local): `http://localhost:8101`
Full interactive docs: http://localhost:8101/docs

All responses follow: `{ success, data, meta: { request_id, timestamp } }`

### Auth

| Method | Path                       | Auth | Description                              |
|--------|----------------------------|------|------------------------------------------|
| POST   | `/v1/auth/token`           | —    | Sign in → JWT tokens                     |
| POST   | `/v1/auth/refresh`         | —    | Exchange refresh token → new tokens      |
| POST   | `/v1/auth/forgot-password` | —    | Trigger password reset email             |
| POST   | `/v1/auth/reset-password`  | —    | Set new password with reset code         |

### Firms

| Method | Path                              | Auth      | Description                              |
|--------|-----------------------------------|-----------|------------------------------------------|
| POST   | `/v1/firms/register`              | —         | Option A self-registration               |
| GET    | `/v1/firms/me`                    | Firm JWT  | Own profile + registration status        |
| PUT    | `/v1/firms/reapply`               | Firm JWT  | Reapply after rejection                  |
| POST   | `/v1/firms/documents/upload-url`  | —         | Get presigned S3 PUT URL for a doc       |
| GET    | `/v1/firms/documents/view`        | Firm JWT  | CloudFront signed URL for own doc        |

### Inspector

| Method | Path                                   | Auth          | Description                              |
|--------|----------------------------------------|---------------|------------------------------------------|
| GET    | `/v1/inspector/firms`                  | Inspector JWT | List firms (filter by status, paginated) |
| PATCH  | `/v1/inspector/firms/{id}/approve`     | Inspector JWT | Approve a firm                           |
| PATCH  | `/v1/inspector/firms/{id}/reject`      | Inspector JWT | Reject with reason                       |
| POST   | `/v1/inspector/firms`                  | Inspector JWT | Option B: create + auto-approve          |
| GET    | `/v1/inspector/documents/view`         | Inspector JWT | CloudFront signed URL for any doc        |

### Error codes

| Code                    | HTTP | When                                            |
|-------------------------|------|-------------------------------------------------|
| `VALIDATION_ERROR`      | 422  | Request body fails schema validation            |
| `REGISTRATION_CONFLICT` | 409  | `license_no`, email, or `xln_id` already exists |
| `REAPPLY_ERROR`         | 409  | Reapply attempted when status is not REJECTED   |
| `INVALID_STATE`         | 409  | Approve/reject on wrong status                  |
| `FIRM_NOT_FOUND`        | 404  | Inspector action on unknown node_id             |
| `AUTH_FAILED`           | 401  | Wrong email or password                         |
| `INVALID_TOKEN`         | 401  | JWT expired, malformed, or wrong pool           |
| `MISSING_TOKEN`         | 401  | Authorization header absent                     |
| `ROLE_FORBIDDEN`        | 403  | JWT role doesn't have permission                |
| `FORBIDDEN`             | 403  | Firm trying to view another firm's document     |
| `VIEW_URL_ERROR`        | 503  | CloudFront not configured or signing failed     |

---

## Architecture

```
Browser
  │
  ├── Next.js 16 (App Router · TypeScript · Tailwind v4 · shadcn/ui)
  │     └── Calls FastAPI via HTTPS
  │
  └── Direct S3 PUT (presigned URL for doc uploads — no server in the middle)

FastAPI (Python 3.11 · async · uvicorn)
  │
  ├── Verifies JWT against Cognito JWKS on every request
  ├── PostgreSQL 16 (Aurora Serverless v2 in prod / Docker locally)
  ├── Boto3 → Cognito (user create, auth)
  ├── Boto3 → S3 (presigned PUT URL generation)
  └── CloudFront signed URLs (RSA-SHA1 via cryptography library)

AWS (ap-south-1 · Mumbai)
  ├── Cognito User Pool    — identity, JWT issuance
  ├── S3                   — document storage (private bucket)
  ├── CloudFront           — signed URL document delivery
  ├── IAM Role             — backend service permissions
  └── Terraform            — manages all AWS resources
```

---

## Repo structure

```
drug-tracking/
├── backend/
│   ├── alembic/versions/       DB migrations
│   ├── core/                   config, database session, JWT deps
│   ├── models/                 SQLAlchemy ORM (node_registry, audit_log, …)
│   ├── routers/                auth.py, firms.py, inspector.py
│   ├── schemas/                Pydantic request/response models
│   ├── services/               cognito_service, firm_service, inspector_service, s3_service
│   ├── scripts/seed_inspector.py
│   ├── Dockerfile
│   └── .env.example
│
├── frontend/
│   ├── app/
│   │   ├── (auth)/sign-in      Sign-in page
│   │   ├── (auth)/sign-up      Firm self-registration
│   │   ├── dashboard/          Firm status dashboard
│   │   ├── dashboard/reapply/  Reapply after rejection
│   │   ├── inspector/          Inspector approval dashboard
│   │   └── inspector/register/ Inspector creates firm (Option B)
│   ├── store/auth.ts           Zustand auth store (tokens + profile)
│   ├── lib/api.ts              Axios instance + apiGet/apiPost/apiPut
│   ├── types/index.ts          Shared TypeScript types
│   └── proxy.ts                Next.js middleware (auth guard + role redirect)
│
├── terraform/                  All AWS infrastructure
│
└── docker-compose.yml
```

---

## Environment variables

Copy `backend/.env.example` to `backend/.env`:

```env
# AWS
AWS_REGION=ap-south-1
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=

# Cognito
COGNITO_USER_POOL_ID=
COGNITO_CLIENT_ID=

# S3
S3_DOCUMENTS_BUCKET=

# CloudFront (for document viewing)
CLOUDFRONT_DOMAIN=
CLOUDFRONT_KEY_PAIR_ID=
CLOUDFRONT_PRIVATE_KEY=        # PEM with literal \n escaped as \\n

# Database
DATABASE_URL=postgresql+asyncpg://dcts:dcts@postgres:5432/dcts
```

---

## Database schema (Phase 1)

```
node_registry       — every firm/inspector; PENDING → APPROVED / REJECTED
product_master      — drug catalogue (21 notified molecules)
batch_registry      — manufacturer batches
transaction_log     — APPEND-ONLY drug movements between nodes
stock_ledger        — running qty_in_hand per (node, batch)
audit_log           — APPEND-ONLY record of every API action
```

`transaction_log` and `audit_log` have DB-level triggers blocking UPDATE and DELETE — no application code (including admin) can alter historical records.

---

## Key design decisions

| Decision | Reasoning |
|---|---|
| Cognito user created at registration, not after approval | Firm can sign in and track their own application status immediately |
| UFID assigned at approval, not registration | UFID (`MFR-YYYYMMDD-XXXXX`) is a public identifier; a rejected firm shouldn't have one |
| S3 presigned PUT — no proxy | Documents uploaded browser-to-S3 directly; server never handles file bytes |
| CloudFront signed URLs (5 min TTL) | S3 bucket stays private; docs served through CDN with time-limited access |
| Re-apply reuses existing Cognito account | Email is the Cognito login; a rejected firm signs in, updates details, and resubmits without creating a new account |
| `node_type` cookie alongside `access_token` | Proxy (Next.js middleware) can route inspectors to `/inspector` without decoding the JWT |

---

## What's next

| Phase | Scope |
|---|---|
| **2** | Wholesaler + Retailer + Hospital onboarding · Batch registration · Outward/Inward transactions · Stock ledger |
| **3** | Patient-level dispense · Prescription linkage · Hashed Aadhaar capture |
| **4** | Anomaly detection · ML fraud scoring · CDSCO integration |
