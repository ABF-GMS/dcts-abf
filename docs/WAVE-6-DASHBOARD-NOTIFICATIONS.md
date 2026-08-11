# Wave 6 — Firm Dashboard + Stock Summary + In-app Notifications

> Shipped: 2026-05-19
> Commits: `4757187` (backend) · `6876a47` (frontend)

This wave turns the firm-side experience from a static profile card into a real
operational dashboard, adds a dedicated stock-movement summary page, and wires
in the first in-app notification system covering transactions, destructions,
license renewals and firm-lifecycle events.

---

## Why

- Manufacturers and C&F agents could see *their profile* but nothing about
  *their day-to-day operations*: how much stock they hold, how many shipments
  await acknowledgement, whether their license is about to expire.
- State changes (a dispatch coming in, an inspector approving destruction, an
  admin rejecting a renewal) had no surfacing — users only learned by
  refreshing list pages or via out-of-band email.
- Operationally important roll-ups (in-transit vs accepted vs returned) were
  not aggregated anywhere; users had to scan the raw transaction list.

---

## What changed

### 1. Backend: firm dashboard endpoint

**`GET /v1/firms/me/dashboard`** — aggregate stats for the calling firm.

```jsonc
{
  "stock": {
    "total_qty_in_hand": 12450,
    "distinct_batches": 18,
    "expiring_soon_batches": 2,   // expiring within 30 days
    "expired_in_hand_batches": 1, // already expired, still in hand
    "by_drug": [
      { "drug_code": "DRG-005", "generic_name": "Tramadol", "schedule_class": "H1", "qty": 4200 },
      ...
    ]
  },
  "transactions": { "total": 312, "outbound_30d": 24, "inbound_30d": 11 },
  "pending":      { "inbound_acks": 3, "outbound_acks": 1 },
  "license":      { "validity": "2026-12-31", "days_to_expiry": 226, "pending_renewals": 0 }
}
```

### 2. Backend: stock movement summary endpoint

**`GET /v1/firms/me/summary?drug_code=&from=&to=`** — drives the new summary page.

Returns counts + quantities for:
- **In-transit** — outbound (you dispatched, awaiting receiver) + inbound (awaiting your ACK)
- **Accepted** — inbound CONFIRMED
- **Returns** — outbound + inbound
- **Destructions** — grouped by every `DestructionStatusEnum` value (PENDING, APPROVED, REJECTED, CANCELLED, DOC_PENDING, COMPLETED, DOC_REJECTED)

All four sections honour the same `drug_code` + date-range filters.

### 3. Backend: in-app notifications

**New table `notification`** (Alembic `c9d0e1f2a3b4`)
```
notification_id  pk
node_id          fk → node_registry (CASCADE)
kind             notification_kind_enum (12 values)
title            varchar(200)
body             text
link             varchar(255) nullable   — deeplink path the bell opens
is_read          bool
created_at       timestamptz
ix_notification_node_unread (node_id, is_read, created_at)
```

**New router `/v1/notifications`**
| Method | Path | Purpose |
|---|---|---|
| GET | `/notifications?unread_only=&limit=&offset=` | List own |
| GET | `/notifications/unread-count` | Bell badge poll |
| PATCH | `/notifications/mark-read` | Bulk (all or by id list) |
| PATCH | `/notifications/{id}/read` | Mark one |

**Notification kinds**
| Kind | Fired when | Sent to |
|---|---|---|
| `TXN_RECEIVED` | Sender dispatches (txn INITIATED) | Receiver |
| `TXN_CONFIRMED` | Receiver accepts | Sender |
| `TXN_REJECTED` | Receiver rejects | Sender |
| `TXN_CANCELLED` | Sender cancels in-flight | Receiver |
| `DESTRUCTION_APPROVED` | Inspector approves phase 1 | Firm |
| `DESTRUCTION_REJECTED` | Inspector rejects phase 1 | Firm |
| `DESTRUCTION_COMPLETED` | Inspector approves phase 2 (stock written off) | Firm |
| `DESTRUCTION_DOC_REJECTED` | Inspector rejects destruction cert | Firm |
| `RENEWAL_APPROVED` | Admin approves drug-license renewal | Firm |
| `RENEWAL_REJECTED` | Admin rejects renewal | Firm |
| `FIRM_APPROVED` | Admin approves a firm | Firm |
| `FIRM_REJECTED` | Admin rejects a firm | Firm |

**Atomicity** — the new `services/notification_service.notify()` helper
flushes (does not commit) inside the surrounding business transaction.
If the dispatch/ack/etc. rolls back, the notification rolls back with it.

**Files touched (backend)**
| File | Change |
|---|---|
| `backend/routers/firms.py` | `/me/dashboard` and `/me/summary` endpoints |
| `backend/routers/notifications.py` | New router |
| `backend/services/notification_service.py` | `notify()` helper |
| `backend/services/inventory_service.py` | Triggers on dispatch + ack + 4 destruction states |
| `backend/routers/admin.py` | Triggers on firm approve/reject + renewal approve/reject |
| `backend/models/notification.py` | New ORM model |
| `backend/models/enums.py` | New `NotificationKindEnum` |
| `backend/models/__init__.py` | Export new model + enum |
| `backend/main.py` | Register notifications router |
| `backend/alembic/versions/c9d0e1f2a3b4_notifications.py` | Migration |

### 4. Frontend: notification bell

**New component `frontend/components/NotificationBell.tsx`**

- Lightweight 30-second poll of `/notifications/unread-count` for the badge,
  runs even when the dropdown is closed.
- Full list (`/notifications?limit=20`) only fetched when the dropdown opens.
- Per-kind icon + tinted background (Truck for transactions, FileBadge for
  renewals, Trash2 for destructions, etc.).
- Clicking a row marks just that row read and navigates to its `link`.
- "Mark all read" header button.
- Click-outside and Escape-key close.

**Wired into both layouts**
- `app/dashboard/page.tsx` header — only visible when firm is `APPROVED`.
- `app/admin/layout.tsx` — new sticky top bar above the page content area.

### 5. Frontend: firm dashboard overhaul

**New `DashboardOverview` component (in `app/dashboard/page.tsx`)**
- 4 KPI tiles:
  - **Stock on hand** — total qty in hand · "N batches" subtext
  - **Pending ACKs** — `inbound + outbound`, with breakdown
  - **Txns (30d)** — sum of inbound + outbound
  - **License expiry** — formatted date + traffic-light colour:
    green (>90d), amber (≤90d), red (≤30d or expired)
- **Expiry alert banner** appears when there are batches expiring within 30
  days or already-expired batches still in hand.
- **Stock-by-drug table** — molecule, code, schedule-class badge, quantity.

Existing license-renewal + recent-transactions cards retained. Inventory and
Stock-summary launch cards now sit in a 2-column layout below the overview.

### 6. Frontend: stock summary page

**New route `app/dashboard/summary/page.tsx`**
- Top bar with back link to dashboard.
- Filter card: drug dropdown (sourced from the per-drug list in
  `/me/dashboard`) + From/To date inputs + Clear button.
- Four sections of stat tiles:
  - **In-transit** — Outbound (awaiting receiver) · Inbound (awaiting your ACK)
  - **Accepted** — Inbound accepted
  - **Returns** — Outbound (you sent upstream) · Inbound (you received)
  - **Destructions** — table grouped by status with coloured badges

### 7. Types

`frontend/types/index.ts` — added `NotificationKind`, `NotificationItem`,
`NotificationListResponse`, `FirmDashboard`, `FirmDashboardStockByDrug`,
`FirmSummary`, `FirmSummaryBucket`.

---

## How to verify

1. **Migration**
   ```bash
   docker compose --profile migrate run --rm migrate
   docker compose restart backend
   ```

2. **Endpoints**
   ```bash
   # As any approved firm:
   curl -H "Authorization: Bearer $TOKEN" http://localhost:8101/v1/firms/me/dashboard | jq
   curl -H "Authorization: Bearer $TOKEN" http://localhost:8101/v1/firms/me/summary | jq
   curl -H "Authorization: Bearer $TOKEN" http://localhost:8101/v1/notifications/unread-count
   ```

3. **End-to-end notification**
   - Sign in as a manufacturer. Note the bell shows 0 unread.
   - In another session, have an admin reject one of their renewals.
   - Within 30 s the bell badge ticks to 1; click it → the renewal-rejected
     entry is present and links back to `/dashboard`.

4. **Two-party trigger**
   - Manufacturer dispatches a batch to a C&F.
   - C&F sees `TXN_RECEIVED` notification within 30 s.
   - C&F accepts → manufacturer sees `TXN_CONFIRMED`.

---

## Not in this wave (deferred)

- Email delivery for notifications (SES). The bell is the first surface; email
  arrives in Wave C (alerts).
- Push / browser notifications.
- "Mute kind X" per-user preferences.
- Server-sent events to push instead of poll (30 s poll is fine for first
  release).
- Per-document expiry tracking + freeze (was queued but user pivoted to this
  wave first — still on the backlog).

---

## File map (full)

```
backend/
  alembic/versions/c9d0e1f2a3b4_notifications.py     [new]
  models/notification.py                              [new]
  models/enums.py                                     [+NotificationKindEnum]
  models/__init__.py                                  [+exports]
  routers/firms.py                                    [+dashboard, +summary]
  routers/notifications.py                            [new]
  routers/admin.py                                    [+notify in approve/reject/renewal]
  services/notification_service.py                    [new]
  services/inventory_service.py                       [+notify in dispatch, ack, destruction]
  main.py                                             [+register router]

frontend/
  app/dashboard/page.tsx                              [+bell, +DashboardOverview, +summary card]
  app/dashboard/summary/page.tsx                      [new]
  app/admin/layout.tsx                                [+top bar with bell]
  components/NotificationBell.tsx                     [new]
  types/index.ts                                      [+notification + dashboard + summary types]
```
