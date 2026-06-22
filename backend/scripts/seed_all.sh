#!/usr/bin/env sh
# One-shot bootstrap: schema migrations + every seed, in dependency order.
#
# Runs INSIDE the backend container (workdir = /app = backend/). Use:
#
#   docker compose exec backend sh scripts/seed_all.sh
#   docker compose exec backend sh scripts/seed_all.sh --reset   # wipe demo/test data first
#
# Everyone gets the same password (PASS, default Sky@2025). Override with env:
#   docker compose exec -e PASS='Other@123' backend sh scripts/seed_all.sh
#
# Order matters: migrations first, then admin (every firm references it as
# approver), then inspector, then the firm seeds.
set -e

PASS="${PASS:-Sky@2025}"
ADMIN_EMAIL="${ADMIN_EMAIL:-admin@dcts.gov.in}"
INSPECTOR_EMAIL="${INSPECTOR_EMAIL:-inspector@dcts.punjab.gov.in}"

# Pass --reset through to the demo seeders if the caller asked for it.
RESET=""
if [ "$1" = "--reset" ]; then
  RESET="--reset"
fi

echo "==> [1/6] Schema migrations (alembic upgrade head)"
uv run alembic upgrade head

echo "==> [2/6] Admin ($ADMIN_EMAIL)"
ADMIN_EMAIL="$ADMIN_EMAIL" ADMIN_PASSWORD="$PASS" uv run python seed_admin.py

echo "==> [3/6] Inspector ($INSPECTOR_EMAIL)"
uv run python scripts/seed_inspector.py --email "$INSPECTOR_EMAIL" --password "$PASS"

echo "==> [4/6] Test firms (2 real Cognito logins per type, password $PASS)"
uv run python scripts/seed_test_firms.py

echo "==> [5/6] Bulk demo data (~30k txns, DB-only, no login)"
uv run python scripts/seed_demo.py --yes $RESET

echo "==> [6/6] Retailer demo (loaded retailer login: test_retailer1@gmail.com / $PASS)"
uv run python scripts/seed_retailer_demo.py --yes $RESET

echo ""
echo "============================================================"
echo "  Seed complete. All passwords: $PASS"
echo "  Admin:     $ADMIN_EMAIL"
echo "  Inspector: $INSPECTOR_EMAIL"
echo "  Logins:    abc@gmail.com, test_manu1, test_cfa1/2, test_whl1/2,"
echo "             test_ret1/2, test_hosp1/2, test_dac1/2  (all @gmail.com)"
echo "  Loaded retailer (stock+auth): test_retailer1@gmail.com"
echo "============================================================"
