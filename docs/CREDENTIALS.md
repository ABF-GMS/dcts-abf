# Login Credentials

> **Sensitive file.** These are working logins for the DCTS staff accounts.
> Do not share outside the team. Change the passwords before any real deployment.

The system has these kinds of users: **Manufacturer**, **C&F Agent**,
**Wholesaler**, **Retailer**, **Inspector**, and **Admin**. The four firm types
(Manufacturer, C&F Agent, Wholesaler, Retailer) sign themselves up through the
website. The two **staff** accounts below (Inspector and Admin) are created by a
seed script — they cannot self-register, so their logins are recorded here.

All users log in at the same place: **`/sign-in`** on the website
(`http://localhost:3000/sign-in` in local development). The system reads the
account type after login and sends each person to the right dashboard.

---

## Staff accounts

### Admin

| Field | Value |
|-----------|------------------------------|
| Email     | `admin@dcts.gov.in`          |
| Password  | `SecurePass123!`             |
| Name      | System Administrator         |
| Goes to   | `/admin` (admin dashboard)   |

The Admin can see system-wide statistics and manage **every** firm — approve,
reject, suspend, edit, or delete any account.

### Inspector

| Field | Value |
|-----------|--------------------------------------|
| Email     | `inspector@dcts.punjab.gov.in`       |
| Password  | `Inspector@2025`                     |
| Name      | Ranjit Singh                         |
| Goes to   | `/inspector` (inspector dashboard)   |

The Inspector reviews and approves firm registrations, manages the master list
of controlled drugs, and signs off on stock-destruction requests.

---

## Test firm accounts (Manufacturer / C&F Agent / Wholesaler / Retailer)

To get a firm login:

- **Self sign-up:** go to `/sign-up`, pick the firm type (Manufacturer, C&F
  Agent, Wholesaler, or Retailer), fill in the details, and choose a password.
  The account starts as *Pending* until the Inspector approves it. (Retailers
  register without a CIN; the other three require one.)
- **Inspector / Admin created:** the Inspector (or Admin, via *Register firm on
  behalf*) can create a firm in person. The system generates a one-time password
  shown once — record it when you do this.

### Seeded retailer demo (real login)

`backend/scripts/seed_retailer_demo.py` creates **one real Cognito retailer**
pre-loaded with stock, pending inbound shipments, and a pending return — plus a
DB-only supply chain (manufacturer, C&F, wholesaler, two more retailers) that
**cannot** log in. Run it after the admin seed:

```bash
# from backend/
uv run python scripts/seed_retailer_demo.py --yes
# re-seed: uv run python scripts/seed_retailer_demo.py --reset --yes
```

| Role     | Email                      | Password   | Notes |
|----------|----------------------------|------------|-------|
| Retailer | `test_retailer1@gmail.com` | `Sky@2025` | Seeded with inventory + pending txns |

`backend/scripts/seed_test_firms.py` similarly seeds real Manufacturer / C&F /
Wholesaler logins (also password `Sky@2025`) — skeleton accounts with no stock.

If you create other test firms, note their credentials here:

| Role          | Email | Password | UFID | Status |
|---------------|-------|----------|------|--------|
| Manufacturer  |       |          |      |        |
| C&F Agent     |       |          |      |        |
| Wholesaler    |       |          |      |        |
| Retailer      |       |          |      |        |

---

## How these accounts were created

Both staff accounts live in **two places**: AWS Cognito (which checks the
password) and the application database (which holds the profile). They were
created by running the seed scripts once:

```bash
# Admin — run from backend/
ADMIN_EMAIL=admin@dcts.gov.in \
ADMIN_PASSWORD='SecurePass123!' \
ADMIN_NAME="System Administrator" \
uv run python seed_admin.py

# Inspector — run from backend/
uv run python scripts/seed_inspector.py \
  --email inspector@dcts.punjab.gov.in \
  --password 'Inspector@2025' \
  --name "Ranjit Singh"
```

Both scripts are safe to re-run — they skip creation if the account already exists.

## Changing a password

Passwords are stored (hashed) in AWS Cognito, **not** in the database, so they
cannot be read back — only reset. To change one, either use the
"Forgot password" flow on the sign-in page, or reset it directly in the AWS
Cognito console for the user pool. Update this file afterwards.
