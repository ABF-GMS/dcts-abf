# DCTS Documentation

Welcome. This folder is the single source of truth for understanding and
operating the **Drug & Controlled-substance Tracking System** (DCTS) — an online
system used by the Punjab State Drugs Controller to track controlled medicines
from manufacturer to C&F agent.

Pick the document that matches what you need:

| Document | For whom | What it covers |
|----------|----------|----------------|
| **[SYSTEM-OVERVIEW.md](./SYSTEM-OVERVIEW.md)** | Anyone — no technical background needed | What the system does and the full workflow in plain English, with flow diagrams. Start here. |
| **[TECHNICAL.md](./TECHNICAL.md)** | Engineers | Architecture, tech stack, data model, every API endpoint, how to run and migrate the system. |
| **[CREDENTIALS.md](./CREDENTIALS.md)** | Team members who need to sign in | Working logins for the Admin and Inspector accounts. **Sensitive — do not share externally.** |
| **[WAVE-6-DASHBOARD-NOTIFICATIONS.md](./WAVE-6-DASHBOARD-NOTIFICATIONS.md)** | Engineers, PMs | Firm dashboard endpoint, stock summary page, in-app notification bell — shipped 2026-05-19. |
| **[BACKLOG.md](./BACKLOG.md)** | Engineers, PMs | Living list of pending requirements + notification triggers (wired vs backlog). |

---

## Quick orientation

- **Users.** Four roles: **Manufacturer**, **C&F Agent**, **Inspector** (the
  regulator), and **Admin**. Manufacturers and C&F agents sign themselves up;
  Inspectors and Admins are seeded.
- **Unit of trade.** Stock is always counted in **whole packs**. Each batch
  carries a fixed `pack_size`; atomic total = `num_packs × pack_size`.
- **Stock movements.** Every shipment between firms is a **two-phase handshake**:
  the sender initiates (stock leaves their inventory but is not yet on the
  receiver's), and the receiver then accepts or rejects.
- **Destruction.** Removing stock requires the Inspector to approve **twice** —
  once for the intent, once for the destruction certificate.
- **History is permanent.** Transactions, acknowledgements, and the audit log
  are append-only at the database level; corrections happen by adding new rows,
  never by editing old ones.

## Running the system in one minute

```bash
docker compose up -d --build
docker compose exec backend uv run alembic upgrade head
# Frontend → http://localhost:3000
# Backend  → http://localhost:8000   (OpenAPI docs at /docs)
```

Sign in with the accounts in [CREDENTIALS.md](./CREDENTIALS.md).

Full setup details — including seed scripts, configuration, and tests — are in
[TECHNICAL.md § 3 "Running the system"](./TECHNICAL.md#3-running-the-system).
