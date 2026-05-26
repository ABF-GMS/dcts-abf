# Prod bootstrap runbook (remote VPS)

Use this when the prod database is empty and you need a working stack.
Targeted at: remote VPS (Hetzner / DigitalOcean / similar — **no IAM role**),
sharing the same Cognito pool as local.

## 1. AWS credentials on the VPS

Without an IAM role, boto3 needs explicit keys. Add them to
`backend/.env` on the VPS (this file is gitignored, never commit):

```
# ── AWS
AWS_REGION=ap-south-1
AWS_ACCESS_KEY_ID=AKIA…              # the same key your local oab_personal uses
AWS_SECRET_ACCESS_KEY=…
COGNITO_USER_POOL_ID=ap-south-1_jTLdId8Hv
COGNITO_CLIENT_ID=…
```

Then either:
- **Recommended**: edit `docker-compose.prod.yml` and remove the
  `~/.aws:/root/.aws:ro` mount on the backend service — it's pointless on a
  VPS that doesn't have that file. The `AWS_ACCESS_KEY_ID` / `_SECRET_ACCESS_KEY`
  env vars from `.env` take precedence.
- Or leave the mount and ensure `/root/.aws/credentials` doesn't exist on the
  VPS, so boto3 falls back to env vars.

## 2. Bring the stack up

```bash
docker compose -f docker-compose.prod.yml down -v   # nuke if you've got a broken DB
docker compose -f docker-compose.prod.yml up -d --build
```

The `migrate` service runs `alembic upgrade head` automatically. Confirm:

```bash
docker compose -f docker-compose.prod.yml logs migrate | tail -5
# should end with "i7g8h9j0k1l2, molecule-approval split: …"
```

## 3. Seed admin

```bash
docker compose -f docker-compose.prod.yml exec \
  -e ADMIN_EMAIL="admin@dcts.gov.in" \
  -e ADMIN_PASSWORD="<choose a strong password>" \
  -e ADMIN_NAME="System Administrator" \
  backend uv run python seed_admin.py
```

**Note**: `seed_admin.py` is now idempotent on Cognito — if the email already
exists in the pool (because you seeded local first), the seeder will reuse the
existing `sub`, **reset the password** to the one you pass here, and create a
fresh `node_registry` row. So you can use either:
- A different prod admin email (`admin-prod@dcts.gov.in`) for full isolation, or
- The same email — the password reset means whichever env you seeded last
  wins on login.

## 4. Seed inspector

```bash
docker compose -f docker-compose.prod.yml exec backend uv run python scripts/seed_inspector.py \
  --email "inspector@dcts.punjab.gov.in" \
  --password "<choose a strong password>" \
  --name "Ranjit Singh"
```

Same Cognito-idempotency story.

## 5. Seed demo data

Demo firms have `cognito_sub = NULL` (they can't log in — they're stage props).
Safe to run even if Cognito has other users.

```bash
docker compose -f docker-compose.prod.yml exec backend uv run python scripts/seed_demo.py --reset --yes
```

Generates 3 districts (Ludhiana, Gurdaspur, Bathinda), 39 firms,
~27k transactions, 382 batches, ~87 ACTIVE molecule approvals, 162 SKUs.

## 6. Smoke test

```bash
# Sign in as admin from outside the VPS
curl -s -X POST https://<prod-host>:10000/v1/auth/token \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@dcts.gov.in","password":"<the password you set>"}' | jq .data.access_token
```

If you get a token back, the bootstrap worked.

## Local + prod sharing one Cognito pool — gotchas

- **Last seed wins on password.** If you reseed prod after local, the local
  admin password is now whatever you passed prod. Re-seed local to flip it
  back, or use different emails per env.
- **`cognito_sub` is environment-specific via DB.** The same Cognito user
  has one `sub`, but each env has its own `node_registry.cognito_sub`
  pointing at that sub. So logins work in both envs independently — they
  just authenticate against the same Cognito identity.
- **Long-term fix**: create a separate prod Cognito user pool and put its
  `COGNITO_USER_POOL_ID` / `COGNITO_CLIENT_ID` in prod's `.env`. Then
  emails can collide freely.
