# Technical Documentation — DCTS

Engineering reference for the Drug & Controlled-substance Tracking System.
For the plain-English version of the workflows, see
[SYSTEM-OVERVIEW.md](./SYSTEM-OVERVIEW.md).

---

## 1. Architecture

DCTS is a three-tier web application: a Next.js frontend, a FastAPI backend, and
a PostgreSQL database. AWS Cognito handles authentication; AWS S3 stores uploaded
documents; CloudFront serves them back via short-lived signed URLs.

```mermaid
graph TD
    subgraph Browser
        FE[Next.js frontend<br/>React 19 · port 3000]
    end
    subgraph Server
        BE[FastAPI backend<br/>Python 3.11 · port 8000]
        DB[(PostgreSQL 16<br/>port 5432)]
    end
    subgraph AWS
        COG[Cognito<br/>user pool / JWT]
        S3[S3<br/>document storage]
        CF[CloudFront<br/>signed view URLs]
    end
    EXT[GST verification API]

    FE -->|REST /v1/*| BE
    FE -->|sign-in / refresh| COG
    BE -->|verify JWT JWKS| COG
    BE -->|admin user mgmt| COG
    BE -->|SQLAlchemy async| DB
    BE -->|presigned upload URLs| S3
    BE -->|signed view URLs| CF
    BE -->|GSTIN check| EXT
```

**Request flow:** the browser gets JWTs directly from Cognito (or via the
backend's `/v1/auth/*` proxy endpoints), then calls the backend with a
`Bearer` token. The backend verifies the token against Cognito's JWKS, looks up
the matching `node_registry` row, and enforces role/status rules before running
the request inside a single database transaction.

---

## 2. Tech stack

### Backend (`backend/`)

| Concern | Choice |
|---------|--------|
| Language | Python 3.11+ |
| Web framework | FastAPI ≥ 0.115 |
| ASGI server | Uvicorn (`--reload` in dev) |
| ORM | SQLAlchemy 2.x (async) |
| DB driver | asyncpg |
| Migrations | Alembic |
| Validation | Pydantic v2 + pydantic-settings |
| Auth | AWS Cognito + `python-jose` for JWT verification |
| AWS SDK | boto3 / botocore (Cognito, S3, CloudFront) |
| HTTP client | httpx (Cognito JWKS, GSTIN API) |
| IDs | `ulid-py` (ULIDs for primary keys) |
| Package manager | `uv` |

### Frontend (`frontend/`)

| Concern | Choice |
|---------|--------|
| Framework | Next.js 16 (App Router) |
| UI library | React 19 |
| Styling | Tailwind CSS 4 |
| Components | Radix UI primitives |
| Forms | React Hook Form + Zod |
| Data fetching | TanStack React Query |
| Client state | Zustand |
| HTTP | Axios |
| Charts | Recharts |
| Icons | lucide-react |
| Toasts | Sonner |

> **Note:** `frontend/AGENTS.md` warns that this Next.js version has breaking
> changes from older releases — consult `node_modules/next/dist/docs/` before
> changing framework-level code.

### Infrastructure

- **PostgreSQL 16** (Alpine image in Docker Compose).
- **AWS Cognito** — user pool; passwords never touch our DB.
- **AWS S3** — uploaded documents (licences, GST certs, premise photos, invoices,
  e-way bills, destruction certificates).
- **AWS CloudFront** — short-lived signed URLs for viewing those documents.

---

## 3. Running the system

The whole stack runs through Docker Compose (`docker-compose.yml` at the repo
root). The backend and frontend source directories are bind-mounted, so code
changes hot-reload without a rebuild.

```bash
# Start everything (Postgres, backend, frontend)
docker compose up -d --build

# Frontend → http://localhost:3000
# Backend  → http://localhost:8000   (OpenAPI docs at /docs)
# Postgres → localhost:5433 on the host (5432 inside the network)
```

### Database migrations

Alembic migrations live in `backend/alembic/versions/`. They do **not** run
automatically — apply them explicitly:

```bash
docker compose exec backend uv run alembic upgrade head
docker compose exec backend uv run alembic current     # show applied revision
docker compose exec backend uv run alembic history      # show the chain
```

There is also a one-shot `migrate` service (Compose profile `migrate`) that runs
`alembic upgrade head` and exits.

### Seeding staff accounts

```bash
# Admin
docker compose exec backend sh -c 'ADMIN_EMAIL=admin@dcts.gov.in \
  ADMIN_PASSWORD="SecurePass123!" ADMIN_NAME="System Administrator" \
  uv run python seed_admin.py'

# Inspector
docker compose exec backend uv run python scripts/seed_inspector.py \
  --email inspector@dcts.punjab.gov.in --password "Inspector@2025" --name "Ranjit Singh"
```

Both seeders are idempotent. See [CREDENTIALS.md](./CREDENTIALS.md).

### Configuration

Backend config is read from `backend/.env` via `pydantic-settings`
(`core/config.py`). Key values: `DATABASE_URL`, AWS region / Cognito pool / S3
bucket / CloudFront settings, `API_V1_PREFIX` (`/v1`), `DEBUG`, `APP_ENV`. The
frontend reads `NEXT_PUBLIC_API_URL`.

### Tests

`backend/tests/` holds DB-backed integration tests (e.g.
`test_inventory_flow.py`) that exercise the two-phase escrow end to end against
a real Postgres. Run with `uv run pytest` from `backend/` with a database
available.

---

## 4. Authentication & authorization

### Authentication

- Login (`POST /v1/auth/token`) proxies to Cognito `initiate_auth` and returns
  the access / id / refresh tokens.
- `POST /v1/auth/refresh` exchanges a refresh token for new tokens.
- The backend never stores passwords — Cognito owns them.

### JWT verification

`core/cognito.py` provides a cached `CognitoJWTVerifier`:

1. Fetches the Cognito JWKS (cached in-process; re-fetched if an unknown `kid`
   appears).
2. Decodes the `Bearer` token header, finds the matching public key by `kid`.
3. Verifies the signature and validates `aud`, `iss`, and `token_use`.

### Authorization dependencies (`core/deps.py`)

| Dependency | Effect |
|------------|--------|
| `get_current_node` | Verifies the JWT, loads the `NodeRegistry` row by `cognito_sub`, returns it. The base of every authenticated endpoint. |
| `require_approved` | `get_current_node` **and** `status == APPROVED`. Used by all inventory/transaction endpoints. |
| `require_roles(*roles)` | `get_current_node` **and** `node_type` ∈ `roles`. Used by inspector / admin / manufacturer routers. |

Router-level guards:

- `routers/inspector.py` → `require_roles(INSPECTOR)`
- `routers/admin.py` → `require_roles(ADMIN)`
- `routers/manufacturer.py` → `require_roles(MANUFACTURER)`
- `routers/inventory.py` → `require_approved` (role checks happen in the service)
- `routers/firms.py` → `get_current_node` (mostly public / self-service)
- `routers/auth.py` → unauthenticated

---

## 5. Data model

All tables are defined as SQLAlchemy models in `backend/models/`. Primary keys
are ULID/UUID strings. `TimestampMixin` adds `created_at` / `updated_at`.

### Enumerations (`models/enums.py`)

| Enum | Values |
|------|--------|
| `NodeTypeEnum` | `MANUFACTURER`, `CF_AGENT`, `SUPER_STOCKIST`, `DISTRIBUTOR`, `WHOLESALER`, `RETAILER`, `HOSPITAL`, `INSPECTOR`, `ADMIN` *(only the first two + INSPECTOR + ADMIN are active in this phase)* |
| `NodeStatusEnum` | `PENDING`, `APPROVED`, `REJECTED`, `SUSPENDED` |
| `ScheduleClassEnum` | `H`, `H1`, `X` |
| `TxnTypeEnum` | `SALE`, `RETURN`, `ADJUSTMENT`, `TRANSFER` |
| `TxnStatusEnum` | `INITIATED`, `CONFIRMED`, `REJECTED`, `CANCELLED` |
| `AckReasonCodeEnum` | `NEVER_RECEIVED`, `DAMAGED`, `WRONG_BATCH`, `WRONG_QTY`, `EXPIRED`, `DUPLICATE`, `DATA_ENTRY_ERROR`, `OTHER` |
| `ReturnReasonCodeEnum` | `EXPIRED`, `DAMAGED`, `WRONG_SHIPMENT`, `OVERSTOCK`, `QUALITY_ISSUE`, `OTHER` |
| `DestructionStatusEnum` | `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`, `DOC_PENDING`, `COMPLETED`, `DOC_REJECTED` |
| `AuditActionEnum` | `CREATE`, `UPDATE`, `APPROVE`, `REJECT`, `SUSPEND`, `LOGIN`, `LOGOUT` |
| verification status enums | `PENDING`, `VERIFIED`, `MISMATCH`, … (GSTIN / document checks) |

### Entity-relationship overview

```mermaid
erDiagram
    NODE_REGISTRY ||--o{ BATCH_REGISTRY : produces
    NODE_REGISTRY ||--o{ STOCK_LEDGER : holds
    NODE_REGISTRY ||--o{ TRANSACTION_LOG : "from / to"
    NODE_REGISTRY ||--o{ STOCK_DESTRUCTION : requests
    NODE_REGISTRY ||--o{ FIRM_LICENSE : has
    NODE_REGISTRY ||--o{ FIRM_PREMISE_PHOTO : has
    NODE_REGISTRY ||--o{ AUDIT_LOG : acts
    NODE_REGISTRY ||--o{ NODE_REGISTRY : "creates / approves"
    PRODUCT_MASTER ||--o{ BATCH_REGISTRY : "drug code"
    BATCH_REGISTRY ||--o{ STOCK_LEDGER : "tracked in"
    BATCH_REGISTRY ||--o{ TRANSACTION_LOG : "moved by"
    BATCH_REGISTRY ||--o{ STOCK_DESTRUCTION : "destroyed via"
    TRANSACTION_LOG ||--o{ TRANSACTION_ACKNOWLEDGEMENT : "finalized by"
```

### Tables

**`node_registry`** — every firm and staff user.
Key fields: `node_id` (PK), `ufid` (unique, null until approved), `node_type`,
`status`, `cognito_sub`, licence fields (`license_no`, `license_authority`,
`license_validity`), `cin`, `gstin`, `trade_name`, `legal_name`, address fields,
contact fields, `drug_license_doc` / `gst_cert_doc` (S3 keys), verification
status fields, `created_by_node_id` (for C&F agents created by a manufacturer),
`approved_by`, `approved_at`, `rejection_reason`.

**`product_master`** — the official list of controlled drugs ("formulations").
`drug_code` (PK), `generic_name`, `brand_name`, `formulation`, `strength`,
`pack_size` (descriptive text), `schedule_class`, `controlled_flag`.

**`batch_registry`** — one production run of one drug.
`batch_id` (PK), `manufacturer_id` (FK), `drug_code` (FK), `batch_no`,
`brand_name`, `mfg_date`, `expiry_date`, **`pack_size`** (units per pack),
`qty_produced`, `qty_released`, `qty_destroyed`.
Constraints: `qty_released + qty_destroyed ≤ qty_produced`,
`expiry_date > mfg_date`, `pack_size > 0`, `UNIQUE(manufacturer_id, batch_no)`.

**`stock_ledger`** — live position: one row per `(node, batch)`.
`ledger_id` (PK), `node_id` (FK), `batch_id` (FK), `drug_code` (FK),
`qty_in_hand`, `last_txn_id`, `last_updated`.
Constraints: `UNIQUE(node_id, batch_id)`, `qty_in_hand >= 0`.

**`transaction_log`** — append-only record of every stock movement.
`txn_id` (PK), `from_node_id` / `to_node_id` (FK, must differ), `batch_id` (FK),
`drug_code` (FK), `qty` (atomic units), invoice fields, document S3 keys,
`txn_type`, `status`, `original_txn_id` (FK, for ADJUSTMENT/RETURN refs),
`reason_note`, `logged_by`, `logged_at`, `ip_address`.
Constraints: `from_node_id <> to_node_id`,
`UNIQUE(from_node_id, invoice_no, invoice_date)` (idempotency guard).
A DB trigger (`fn_block_mutation`) blocks all `UPDATE`/`DELETE`.

**`transaction_acknowledgement`** — append-only side table holding state
transitions on a transaction. `ack_id` (PK), `txn_id` (FK), `new_status`
(`CONFIRMED`/`REJECTED`/`CANCELLED` — never `INITIATED`), `acted_by_node_id`,
`acted_at`, `reason_code`, `reason_note`, `ip_address`.
Constraint: `CONFIRMED` ⇒ `reason_code IS NULL`; `REJECTED`/`CANCELLED` ⇒
`reason_code IS NOT NULL`. Also trigger-protected against mutation.
The transaction's *effective* status is derived from its latest acknowledgement.

**`stock_destruction`** — two-phase destruction requests.
`destruction_id` (PK), `node_id` (FK), `batch_id` (FK), `qty_to_destroy`,
`reason`, `status`, `requested_at`, `ip_address`; phase-1 fields
(`phase1_reviewed_by/at/notes`); document fields (`doc_s3_key`,
`doc_submitted_at`); phase-2 fields (`phase2_reviewed_by/at/notes`).
Constraint: `qty_to_destroy > 0`.

**`firm_license`** — additional licences attached to a firm.
`license_id` (PK), `node_id` (FK, cascade delete), `title`, `license_no`,
`license_authority`, `license_validity`, `doc_s3_key`, `verification_status`,
`verification_notes`.

**`firm_premise_photo`** — premises photographs.
`photo_id` (PK), `node_id` (FK, cascade delete), `s3_key`, `caption`.

**`audit_log`** — append-only audit trail of significant actions.
`log_id` (PK), `node_id` (FK — actor), `action`, `entity_type`, `entity_id`,
`old_value` / `new_value` (JSONB snapshots), `ip_address`, `user_agent`,
`logged_at`. Trigger-protected against mutation.

---

## 6. Core domain concepts

### 6.1 Pack-based inventory

Inventory is counted in **whole packs**, not loose units. Each batch carries an
immutable `pack_size`; the atomic total is always `num_packs × pack_size`.

- The API speaks in **packs**: batch registration takes `pack_size` + `num_packs`;
  dispatch / return / destruction take `num_packs` (or `num_packs_to_destroy`).
- The service multiplies by the batch's `pack_size` to get atomic units, which is
  what every `qty_*` column actually stores.
- Because a batch has exactly one `pack_size` and every movement is a whole
  number of packs, every ledger balance stays an exact multiple of `pack_size` —
  you cannot end up with a partial pack.

This keeps the escrow / locking / constraint machinery (below) working purely in
atomic integers while the user-facing unit is the pack.

### 6.2 Two-phase escrow

Every stock movement between firms is a two-phase commit. See
`backend/services/inventory_service.py`.

```mermaid
stateDiagram-v2
    [*] --> INITIATED : sender dispatches/returns
    INITIATED --> CONFIRMED : receiver accepts
    INITIATED --> REJECTED : receiver rejects
    INITIATED --> CANCELLED : sender cancels
    CONFIRMED --> [*]
    REJECTED --> [*]
    CANCELLED --> [*]
```

- **INITIATED** — sender's ledger decremented; receiver **not** credited. The qty
  lives on the `transaction_log` row only ("in transit").
- **CONFIRMED** — receiver's ledger credited. For a `RETURN`, the batch's
  `qty_released` is decremented here (goods back with the manufacturer).
- **REJECTED / CANCELLED** — sender's ledger re-credited; for a `SALE` the
  `qty_released` bump applied at INITIATED is reversed.

The `transaction_log` row stays `INITIATED` at rest (it's immutable). State
transitions are recorded as new `transaction_acknowledgement` rows; the effective
status is the latest ack. `INITIATED` quantities are summed on read to produce
the "in transit" columns of the stock ledger.

### 6.3 Ledger locking discipline

The single most important rule in `inventory_service.py`: any method that mutates
`stock_ledger` must `SELECT … FOR UPDATE` on every ledger row it will
read-then-write, **before** doing any quantity arithmetic, and hold the lock
until commit. Rows are always locked in ascending `(node_id, batch_id)` order to
avoid deadlocks. The `CHECK (qty_in_hand >= 0)` constraint is a safety net, not a
substitute for the lock.

### 6.4 Append-only / immutability

`transaction_log`, `transaction_acknowledgement`, and `audit_log` are append-only.
A PostgreSQL trigger function `fn_block_mutation` raises an exception on any
`UPDATE` or `DELETE`. Corrections are made by inserting new rows
(`ADJUSTMENT` transactions, new acknowledgements), never by editing history. This
is also why the pack-size migration had to temporarily disable those triggers to
wipe seed data.

### 6.5 UFID lifecycle

A `ufid` is generated **only at approval time** (`firm_service.generate_ufid`),
format `{PREFIX}-{YYYYMMDD}-{5 random chars}` where the prefix is `MFR`, `CNF`, or
`FRM`. A `PENDING` or `REJECTED` firm has `ufid = NULL`; reapplying after
rejection does not change a firm's identity because it never had a UFID yet.

---

## 7. API reference

Base path: **`/v1`** (configurable via `API_V1_PREFIX`). All responses use a
standard envelope: `{ success, data, error, meta }`. Interactive OpenAPI docs are
served at `/docs` when the backend is running.

### 7.1 Authentication — `/v1/auth` (`routers/auth.py`)

| Method | Path | Purpose | Auth |
|--------|------|---------|------|
| POST | `/auth/token` | Sign in (email + password) → tokens | Public |
| POST | `/auth/refresh` | Exchange refresh token for new tokens | Public |
| POST | `/auth/confirm-email` | Confirm email with verification code | Public |
| POST | `/auth/forgot-password` | Start password reset | Public |
| POST | `/auth/reset-password` | Complete password reset | Public |

### 7.2 Firm onboarding — `/v1/firms` (`routers/firms.py`)

| Method | Path | Purpose | Auth |
|--------|------|---------|------|
| POST | `/firms/register` | Self-service firm registration (creates Cognito user + `PENDING` node) | Public |
| GET | `/firms/me` | Current firm's profile + status + verification results | Authenticated |
| PUT | `/firms/reapply` | Resubmit details after rejection; resets status to `PENDING` | Authenticated (`REJECTED` only) |
| POST | `/firms/documents/upload-url` | Presigned S3 URL for uploading a registration document | Public |
| GET | `/firms/documents/view` | CloudFront signed URL to view a document (`?key=`) | Authenticated |
| GET | `/firms/gstin-check` | Real-time GSTIN verification (`?gstin=&legal_name=`) | Public |

### 7.3 Inventory — `/v1/inventory` (`routers/inventory.py`)

All require `require_approved`; the service enforces the role noted below.

**Batches**

| Method | Path | Purpose | Role |
|--------|------|---------|------|
| POST | `/inventory/batches` | Register a production batch (`pack_size` + `num_packs`) | Manufacturer |
| GET | `/inventory/batches` | List own batches | Manufacturer |

**Transactions (two-phase escrow)**

| Method | Path | Purpose | Role |
|--------|------|---------|------|
| POST | `/inventory/transactions/outward` | Dispatch packs to a C&F agent (creates `INITIATED` txn) | Manufacturer |
| POST | `/inventory/transactions/return` | Return packs to a manufacturer (creates `INITIATED` txn) | C&F Agent |
| POST | `/inventory/transactions/{txn_id}/accept` | Accept an incoming txn → `CONFIRMED` | Receiver |
| POST | `/inventory/transactions/{txn_id}/reject` | Reject an incoming txn → `REJECTED` (sender re-credited) | Receiver |
| POST | `/inventory/transactions/{txn_id}/cancel` | Cancel a still-`INITIATED` txn → `CANCELLED` | Sender |
| GET | `/inventory/transactions` | List transactions (filters: `direction`, `txn_type`, `status`, `limit`, `offset`) | Own; Inspector/Admin see all |
| POST | `/inventory/transactions/upload-url` | Presigned S3 URL for invoice / e-way bill | Approved |

**Reads & lookups**

| Method | Path | Purpose | Role |
|--------|------|---------|------|
| GET | `/inventory/stock` | Caller's stock ledger (Inspector/Admin may pass `target_node_id`) | Approved |
| GET | `/inventory/products` | The official drug list (for batch-registration dropdowns) | Approved |
| GET | `/inventory/cf-agents` | All approved C&F agents (dispatch destination picker) | Approved |
| GET | `/inventory/firms/lookup` | Resolve a UFID → firm summary (`?ufid=`) | Approved |

**Stock destruction**

| Method | Path | Purpose | Role |
|--------|------|---------|------|
| POST | `/inventory/destruction-requests` | Request destruction of a batch (`num_packs_to_destroy`) → `PENDING` | Manufacturer |
| GET | `/inventory/destruction-requests` | List destruction requests (own; Inspector sees all) | Approved |
| PATCH | `/inventory/destruction-requests/{id}/cancel` | Cancel a `PENDING` request | Manufacturer |
| POST | `/inventory/destruction-requests/{id}/doc` | Submit the destruction certificate → `DOC_PENDING` | Manufacturer |

### 7.4 Inspector — `/v1/inspector` (`routers/inspector.py`)

All require `require_roles(INSPECTOR)`.

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/inspector/firms` | List all firms (filters: `status`; paging + sorting) |
| PUT | `/inspector/firms/{node_id}` | Edit any firm's profile, licences, premise photos |
| PATCH | `/inspector/firms/{node_id}/approve` | Approve a firm → `APPROVED`, assigns UFID |
| PATCH | `/inspector/firms/{node_id}/reject` | Reject a firm (reason required) |
| POST | `/inspector/firms` | Create + auto-approve a firm in person; returns one-time password |
| POST | `/inspector/firms/{node_id}/reverify-gstin` | Re-run GSTIN verification immediately |
| GET | `/inspector/formulations` | List the product master |
| POST | `/inspector/formulations` | Add a formulation |
| PUT | `/inspector/formulations/{drug_code}` | Update a formulation |
| DELETE | `/inspector/formulations/{drug_code}` | Delete a formulation |
| GET | `/inspector/documents/view` | CloudFront signed URL to view any firm document (`?key=`) |
| GET | `/inspector/destruction-requests` | List all destruction requests (filter: `status`) |
| PATCH | `/inspector/destruction-requests/{id}/approve` | Phase 1: approve the destruction intent → `APPROVED` |
| PATCH | `/inspector/destruction-requests/{id}/reject` | Phase 1: reject the intent → `REJECTED` |
| PATCH | `/inspector/destruction-requests/{id}/approve-phase2` | Phase 2: approve the certificate → `COMPLETED` (stock written off) |
| PATCH | `/inspector/destruction-requests/{id}/reject-phase2` | Phase 2: reject the certificate → `DOC_REJECTED` (re-upload loop) |

### 7.5 Manufacturer — `/v1/manufacturer` (`routers/manufacturer.py`)

All require `require_roles(MANUFACTURER)`.

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/manufacturer/cf-agents` | Create a C&F agent (starts `PENDING`, linked via `created_by_node_id`) |
| GET | `/manufacturer/cf-agents` | List C&F agents this manufacturer created |

### 7.6 Admin — `/v1/admin` (`routers/admin.py`)

All require `require_roles(ADMIN)`.

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/admin/dashboard` | System-wide aggregate stats (enrolment, stock, transactions, alerts) |
| GET | `/admin/nodes` | List every node, any type/status (filters + paging + sorting) |
| PUT | `/admin/nodes/{node_id}` | Edit any node's profile |
| DELETE | `/admin/nodes/{node_id}` | Hard-delete a node (Cognito + DB); blocked if it has linked data |
| PATCH | `/admin/nodes/{node_id}/suspend` | Suspend a node |
| PATCH | `/admin/nodes/{node_id}/approve` | Approve a node (assigns UFID if missing) |
| PATCH | `/admin/nodes/{node_id}/reject` | Reject a node (reason required) |

### 7.7 Health

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Liveness check (no `/v1` prefix) |

---

## 8. Frontend structure

App Router pages under `frontend/app/`:

| Route | Audience | Purpose |
|-------|----------|---------|
| `/` | Public | Landing page |
| `/(auth)/sign-in` | Public | Login (routes to the right dashboard by role) |
| `/(auth)/sign-up` | Public | Self-service firm registration |
| `/dashboard` | Manufacturer / C&F | Firm dashboard |
| `/dashboard/reapply` | Rejected firms | Resubmit after rejection |
| `/dashboard/cf-agents` | Manufacturer | Create / list C&F agents |
| `/dashboard/inventory` | Manufacturer / C&F | Batches, stock, dispatch, returns, destruction (role-aware tabs) |
| `/inspector` | Inspector | Firm approvals, formulations CRUD, destruction reviews |
| `/admin` | Admin | System dashboard with charts |
| `/admin/nodes` | Admin | Node listing and lifecycle management |

Shared frontend modules: `lib/api.ts` (Axios wrapper + envelope unwrapping),
`lib/inventory.ts` (inventory API client + pack-display helpers `fmtPacks` /
`packsOf`), `store/auth.ts` (Zustand auth store + post-login redirect),
`types/index.ts` (shared TypeScript types).

---

## 9. Repository layout

```
drug-tracking/
├── docker-compose.yml          # postgres + backend + frontend + migrate
├── docs/                       # this documentation set
├── backend/
│   ├── main.py                 # FastAPI app, router registration, /health
│   ├── pyproject.toml          # deps (managed by uv)
│   ├── alembic/versions/       # database migrations
│   ├── core/                   # config, database, deps, cognito, s3
│   ├── models/                 # SQLAlchemy ORM models + enums
│   ├── schemas/                # Pydantic request/response schemas
│   ├── routers/                # API endpoints (auth, firms, inventory, inspector, manufacturer, admin)
│   ├── services/               # business logic (inventory_service, firm_service, …)
│   ├── tests/                  # DB-backed integration tests
│   ├── seed_admin.py           # admin seeder
│   └── scripts/seed_inspector.py
└── frontend/
    ├── app/                    # Next.js App Router pages
    ├── components/             # UI components
    ├── lib/                    # API clients, helpers
    ├── store/                  # Zustand stores
    └── types/                  # shared TypeScript types
```

---

## 10. Migration history

Alembic revisions in `backend/alembic/versions/`, oldest → newest:

| Revision | What it did |
|----------|-------------|
| `af2e52155794` | Initial schema + `fn_block_mutation` immutability triggers |
| `c4d1e7f82b3a` | UFID and licence fields |
| `d8f2a1c93b50` | CIN, additional licences, verification fields |
| `e9a3b2d41c87` | Seed the product master (notified molecules) |
| `f3c4a8d72516` | Inventory cancel status, acknowledgement table, invoice uniqueness |
| `a1b2c3d4e5f6` | Wave 1 — C&F agent support, invoice/e-way doc keys |
| `b7a9c3e1d2f4` | Firm premise photos |
| `b1c2d3e4f5a6` | Fixup — missing acknowledgement table parts |
| `c1d2e3f4a5b6` | Wave 3 — `stock_destruction` table + enum |
| `d1e2f3a4b5c6` | Wave 3 — two-phase destruction (doc + phase-2 fields) |
| `e5a1b2c3d4f6` | **Pack-based inventory** — adds `batch_registry.pack_size`; wipes prior inventory data |

> `e5a1b2c3d4f6` deletes all pre-existing inventory rows (batches, ledger,
> transactions, acknowledgements, destruction requests). Firm registrations and
> staff accounts are untouched.
