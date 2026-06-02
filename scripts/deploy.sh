#!/usr/bin/env bash
#
# deploy.sh — rsync the repo to a remote server, then on the server:
#   1. tear down docker stack + WIPE the postgres volume
#   2. rebuild & start fresh
#   3. apply all alembic migrations
#   4. reseed every account in the right order (admin → inspector → test firms → demo)
#
# Cognito users are assumed to ALREADY EXIST in the pool with the
# passwords listed below. Each seed script handles "user already in
# Cognito" by linking the existing sub and resetting the password to
# the one supplied here.
#
# Overrides (env vars):
#   SSH_KEY         path to your private SSH key       (default: ~/.ssh/id_ed25519_hetzner)
#   SSH_TARGET      user@host                          (default: root@46.225.136.102)
#   REMOTE_DIR      absolute path on the server        (default: /root/workspace/drug-tracking)
#   COMPOSE_FILE    compose file used on the server    (default: docker-compose.prod.yml)
#   ADMIN_EMAIL     admin's Cognito email              (default: admin@dcts.gov.in)
#   ADMIN_PASSWORD  admin password to set on Cognito   (default: Sky@2025)
#   INSPECTOR_EMAIL inspector's Cognito email          (default: inspector@dcts.punjab.gov.in)
#   INSPECTOR_PASSWORD                                  (default: Sky@2025)
#   SKIP_DEMO       1 = skip seed_demo.py              (default: 0)
#   SKIP_RSYNC      1 = skip the code push step        (default: 0)
#   ASSUME_YES      1 = don't prompt for confirmation  (default: 0)
#
# Usage:
#   scripts/deploy.sh                       # full deploy with prompts
#   ASSUME_YES=1 scripts/deploy.sh          # CI / unattended
#   SKIP_DEMO=1 scripts/deploy.sh           # only the test firms, no demo data
#   SKIP_RSYNC=1 scripts/deploy.sh          # re-run remote steps without resending code

set -euo pipefail

# ── Config ─────────────────────────────────────────────────────────────────────

SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519_hetzner}"
SSH_TARGET="${SSH_TARGET:-root@46.225.136.102}"
REMOTE_DIR="${REMOTE_DIR:-/root/workspace/drug-tracking}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"

ADMIN_EMAIL="${ADMIN_EMAIL:-admin@dcts.gov.in}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-Sky@2025}"
INSPECTOR_EMAIL="${INSPECTOR_EMAIL:-inspector@dcts.punjab.gov.in}"
INSPECTOR_PASSWORD="${INSPECTOR_PASSWORD:-Sky@2025}"

SKIP_DEMO="${SKIP_DEMO:-0}"
SKIP_RSYNC="${SKIP_RSYNC:-0}"
ASSUME_YES="${ASSUME_YES:-0}"

# ── Sanity ─────────────────────────────────────────────────────────────────────

if [[ ! -f "$SSH_KEY" ]]; then
  echo "SSH key not found: $SSH_KEY" >&2
  exit 1
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

if [[ ! -f "$COMPOSE_FILE" ]]; then
  echo "Compose file not found in repo: $COMPOSE_FILE" >&2
  exit 1
fi

# ── Confirm ────────────────────────────────────────────────────────────────────

cat <<EOF

═══════════════════════════════════════════════════════════════════════
  DCTS deployment
═══════════════════════════════════════════════════════════════════════
  Target host       : $SSH_TARGET
  Remote dir        : $REMOTE_DIR
  Compose file      : $COMPOSE_FILE
  Admin             : $ADMIN_EMAIL
  Inspector         : $INSPECTOR_EMAIL
  Rsync code        : $([[ "$SKIP_RSYNC" == "1" ]] && echo "skip" || echo "yes")
  Demo data         : $([[ "$SKIP_DEMO"  == "1" ]] && echo "skip" || echo "yes (~30k rows)")

  *** THIS WILL DESTROY THE POSTGRES VOLUME ON THE TARGET HOST ***
  All existing app data, transactions, and notifications will be gone.
  Cognito user pool is NOT touched.

EOF

if [[ "$ASSUME_YES" != "1" ]]; then
  read -r -p "Type 'wipe' to proceed: " confirm
  [[ "$confirm" == "wipe" ]] || { echo "Aborted."; exit 1; }
fi

# ── Stage 1: rsync code ────────────────────────────────────────────────────────

if [[ "$SKIP_RSYNC" != "1" ]]; then
  echo
  echo "▸ Rsyncing code to $SSH_TARGET:$REMOTE_DIR …"
  rsync -avz --delete \
    --exclude '.git' \
    --exclude '.venv' \
    --exclude 'node_modules' \
    --exclude '__pycache__' \
    --exclude '.next' \
    --exclude '.pytest_cache' \
    --exclude '.mypy_cache' \
    --exclude '.DS_Store' \
    --exclude 'dump*.sql.gz' \
    --exclude 'full-dump.sql.gz' \
    --exclude 'backend/.env' \
    --exclude 'frontend/.env*' \
    --exclude 'tsconfig.tsbuildinfo' \
    -e "ssh -i $SSH_KEY -o StrictHostKeyChecking=no" \
    ./ "$SSH_TARGET:$REMOTE_DIR/"
  echo "✓ Code synced (backend/.env preserved on remote)"
fi

# ── Stage 2: run remote setup ──────────────────────────────────────────────────

echo
echo "▸ Running remote setup over SSH …"

# Pass config through env so the heredoc remains literal.
ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no "$SSH_TARGET" \
  "REMOTE_DIR='$REMOTE_DIR' \
   COMPOSE_FILE='$COMPOSE_FILE' \
   ADMIN_EMAIL='$ADMIN_EMAIL' \
   ADMIN_PASSWORD='$ADMIN_PASSWORD' \
   INSPECTOR_EMAIL='$INSPECTOR_EMAIL' \
   INSPECTOR_PASSWORD='$INSPECTOR_PASSWORD' \
   SKIP_DEMO='$SKIP_DEMO' \
   bash -s" <<'REMOTE_SCRIPT'
set -euo pipefail

cd "$REMOTE_DIR"

dc() { docker compose -f "$COMPOSE_FILE" "$@"; }

# 1) Verify backend/.env exists — Cognito + S3 creds live there.
if [[ ! -f backend/.env ]]; then
  echo "✗ backend/.env missing on remote. Create it before deploying." >&2
  exit 1
fi

echo "▸ Tearing down stack + wiping postgres volume …"
dc down -v
echo "✓ Volumes destroyed"

echo
echo "▸ Building + starting stack …"
dc up -d --build
echo "✓ Stack started"

echo
echo "▸ Waiting for backend to come up …"
# Resolve the host-side port the backend is mapped to (prod uses 10000:8000,
# dev uses 8000:8000). Read it from `docker compose port` so we don't have
# to keep the script in sync with the compose file.
BACKEND_PORT="$(dc port backend 8000 2>/dev/null | awk -F: '{print $NF}' | head -1)"
BACKEND_PORT="${BACKEND_PORT:-8000}"
echo "  backend mapped to host port $BACKEND_PORT"
for i in $(seq 1 60); do
  # /health is always on; /docs is gated by DEBUG=true and 404s in prod.
  if curl -sf "http://localhost:$BACKEND_PORT/health" > /dev/null 2>&1; then
    echo "✓ Backend ready"
    break
  fi
  if [[ $i -eq 60 ]]; then
    echo "✗ Backend did not become ready in 120s" >&2
    dc logs --tail=80 backend >&2
    exit 1
  fi
  sleep 2
done

echo
echo "▸ Verifying alembic is at head …"
# The 'migrate' service already runs `alembic upgrade head` during `up -d`
# (it's a depends_on with condition: service_completed_successfully on
# backend). We re-run here as a belt-and-suspenders no-op so the deploy
# is self-contained even when someone runs it against an older compose
# file without the migrate service.
dc exec -T backend uv run alembic upgrade head
echo "✓ Migrations at head"

echo
echo "▸ Seeding admin ($ADMIN_EMAIL) …"
dc exec -T \
  -e ADMIN_EMAIL="$ADMIN_EMAIL" \
  -e ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  -e ADMIN_NAME="System Administrator" \
  backend uv run python seed_admin.py
echo "✓ Admin seeded"

echo
echo "▸ Seeding inspector ($INSPECTOR_EMAIL) + multi-district link …"
dc exec -T backend uv run python scripts/seed_inspector.py \
  --email "$INSPECTOR_EMAIL" \
  --password "$INSPECTOR_PASSWORD" \
  --name "Drug Inspector"
echo "✓ Inspector seeded"

echo
echo "▸ Seeding test firms (MFRs, C&F agents, Wholesaler) …"
dc exec -T backend uv run python scripts/seed_test_firms.py
echo "✓ Test firms seeded"

if [[ "$SKIP_DEMO" != "1" ]]; then
  echo
  echo "▸ Seeding demo data (~30k rows + wholesalers + partnerships) …"
  dc exec -T backend uv run python scripts/seed_demo.py --yes
  echo "✓ Demo data seeded"
else
  echo
  echo "▸ Skipping demo data (SKIP_DEMO=1)"
fi

echo
echo "▸ Final stack status …"
dc ps

# Resolve the frontend's host-side port for the summary message.
FRONTEND_PORT="$(dc port frontend 3000 2>/dev/null | awk -F: '{print $NF}' | head -1)"
FRONTEND_PORT="${FRONTEND_PORT:-3000}"
HOST_IP="$(hostname -I | awk '{print $1}')"

cat <<EOF

═══════════════════════════════════════════════════════════════════════
  Deployment complete.
═══════════════════════════════════════════════════════════════════════
  Backend       : http://${HOST_IP}:${BACKEND_PORT}/health
  Frontend      : http://${HOST_IP}:${FRONTEND_PORT}

  Sign in with any of:
    admin@dcts.gov.in              · Sky@2025  (admin)
    inspector@dcts.punjab.gov.in   · Sky@2025  (inspector — Ludhiana)
    abc@gmail.com                  · Sky@2025  (manufacturer)
    test_manu1@gmail.com           · Sky@2025  (manufacturer)
    test_cfa1@gmail.com            · Sky@2025  (C&F agent — Gurdaspur)
    test_cfa2@gmail.com            · Sky@2025  (C&F agent — Bathinda)
    test_whl1@gmail.com            · Sky@2025  (wholesaler — Ludhiana, created on first run)

  Tail logs:    docker compose -f $COMPOSE_FILE logs -f backend
EOF
REMOTE_SCRIPT

echo
echo "✓ Deployment finished on $SSH_TARGET"
