# Login Credentials

> **Sensitive file.** These are working logins for the DCTS staff accounts.
> Do not share outside the team. Change the passwords before any real deployment.

The system has four kinds of users: **Manufacturer**, **C&F Agent**, **Inspector**,
and **Admin**. Manufacturers and C&F Agents sign themselves up through the website.
The two **staff** accounts below (Inspector and Admin) are created by a seed script —
they cannot self-register, so their logins are recorded here.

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

## Test firm accounts (Manufacturer / C&F Agent)

There are **no pre-seeded** manufacturer or C&F agent logins. To get one:

- **Self sign-up:** go to `/sign-up`, fill in the firm details, and choose a
  password. The account starts as *Pending* until the Inspector approves it.
- **Inspector-created:** the Inspector can create a firm in person from the
  inspector dashboard. The system generates a one-time password that is shown
  to the Inspector once — record it when you do this.

If you create test firms, note their credentials here:

| Role          | Email | Password | UFID | Status |
|---------------|-------|----------|------|--------|
| Manufacturer  |       |          |      |        |
| C&F Agent     |       |          |      |        |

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
