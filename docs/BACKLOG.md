# DCTS Backlog

> Last updated: 2026-06-05

Living list of pending requirements distilled from working sessions. Items are
ranked by "next-up" vs "deferred", not by raw priority — re-rank as priorities
shift. Each item has a rough scope tag: **XS** (hours), **S** (1 day),
**M** (2-3 days), **L** (a week+).

---

## Active / next-up

### Small to medium

| # | Item | Scope | Notes |
|---|---|---|---|
| 1 | **Batch enhancements** | S | Show molecule + composition on batch records. Require explicit `schedule_class` on batch creation (don't only inherit from formulation — manufacturer must confirm). |
| 2 | **Transaction ID format** | M | Embed sender/receiver entity codes in `txn_id` (e.g. `MFG-ABC→CF-XYZ-0001`). Touches DB seed function, every display, audit log, search. |
| 3 | **Per-document expiry + firm-wide freeze** | M | Track expiry per `additional_license` row. When any license is expired past a 7-day grace → block ALL firm operations (dispatch, batch creation, returns). Allow only profile view + renewal submission. Banner on every page. |
| 4 | **Renewal flow for any license** | S | Today the renewal flow only handles the primary drug license. Extend so the firm can renew any specific `additional_license` (XLN_ID etc.); admin approval replaces that license's doc + validity. |
| 5 | **Smoke-test + verify Wave 6** | XS | Manually exercise: bell on `/dashboard` (firm) + `/admin` top bar; `/v1/firms/me/dashboard` and `/v1/firms/me/summary` return data; all 12 notification kinds fire end-to-end. |

### Large

| # | Item | Scope | Notes |
|---|---|---|---|
| 6 | **Admin-triggered recall** | L | Admin flags a bad batch → every transaction touching that batch freezes → stock can only flow back upstream → manufacturer destroys. Needs new state on batch + transaction, freeze guards in every txn endpoint, and notification fan-out to every holder in the chain. |
| 7 | **Email notifications (SES)** | M | Bell is in-app only today. Add SES delivery for the same 12 notification kinds. Needs opt-out preferences per kind and AWS SES infra. |
| 8 | **Per-drug license binding** | L | Each drug-license authorises specific molecules (real-world: XLN_ID covers Schedule X, etc.). Batch creation + dispatch gated on a valid per-drug license. Per-drug freeze (so expiry of license A blocks drug X but not drug Y). Needs `firm_license_drug` join table + admin mapping UI during license approval + renewal workflow updates. Architectural change — out of scope for #3 freeze. |

---

## Deferred / blocked

| # | Item | Why |
|---|---|---|
| 9 | **Inspector = location-scoped admin** | Needs district↔inspector mapping + permission rewrite. Design phase. Today inspector role is global. |
| 10 | **Geography master in registration form** | Retailer registration now exists (self sign-up + admin/inspector). Wire the admin-managed geography master into the registration district field. |
| 11 | **Pincode → district auto-fill on registration** | Blocked by #10. Decision: dropdown sourced from geography master, free-text pincode separately — no live API lookup (name-mismatch risk). |
| 12 | **Tier-1 backend tests** | Destruction state machine, transaction state machine, dashboard endpoint shape, permission checks. Backlog. |
| 13 | **Anomaly / alert engine** | Server-side job that scans for unusual patterns (off-hours dispatches, sudden volume spikes, etc.) and creates `ANOMALY_DETECTED` notifications. Wave C — not yet started. |

---

## Notifications — current state

### Wired today (in-app bell only)

| Kind | Trigger | Recipient |
|---|---|---|
| `TXN_RECEIVED` | Sender dispatches (txn enters INITIATED) | Receiver |
| `TXN_CONFIRMED` | Receiver accepts dispatch | Sender |
| `TXN_REJECTED` | Receiver rejects dispatch | Sender |
| `TXN_CANCELLED` | Sender cancels in-flight | Receiver |
| `DESTRUCTION_APPROVED` | Inspector approves Phase 1 (intent) | Firm |
| `DESTRUCTION_REJECTED` | Inspector rejects Phase 1 | Firm |
| `DESTRUCTION_COMPLETED` | Inspector approves Phase 2 (cert + stock written off) | Firm |
| `DESTRUCTION_DOC_REJECTED` | Inspector rejects the destruction certificate | Firm |
| `RENEWAL_APPROVED` | Admin approves drug-license renewal | Firm |
| `RENEWAL_REJECTED` | Admin rejects renewal | Firm |
| `FIRM_APPROVED` | Admin approves firm registration | Firm |
| `FIRM_REJECTED` | Admin rejects firm registration | Firm |

Polled every 30s by the bell (badge count); full list fetched only when the
dropdown opens. Atomic with the surrounding business transaction.

### Backlog (not yet wired)

| Trigger | Recipient | Kind to add | Depends on |
|---|---|---|---|
| License expires (T-30, T-7, T+0) | Firm | `LICENSE_EXPIRING_SOON`, `LICENSE_EXPIRED` | Cron / scheduler |
| Batch expires (T-30, T+0 with stock on hand) | Manufacturer | `BATCH_EXPIRING_SOON`, `BATCH_EXPIRED` | Cron / scheduler |
| New renewal request submitted | All admins | `RENEWAL_SUBMITTED` | Fan-out helper |
| New destruction request submitted | All inspectors | `DESTRUCTION_SUBMITTED` | Fan-out helper |
| New firm registers | All admins | `FIRM_REGISTERED` | Fan-out helper |
| Suspicious activity flagged | Admin | `ANOMALY_DETECTED` | #13 |
| Admin-triggered recall fires | Manufacturer + every chain holder | `BATCH_RECALLED` | #6 |
| Any of above via email | Same recipients | (email channel of existing kinds) | #7 |
