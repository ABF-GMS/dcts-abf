#!/usr/bin/env bash
# ╔══════════════════════════════════════════════════════════════════════════════╗
# ║  DCTS — Deploy to production server                                        ║
# ║                                                                            ║
# ║  Usage:                                                                    ║
# ║    ./deploy.sh                     # deploy with defaults                  ║
# ║    ./deploy.sh --build             # force rebuild containers              ║
# ║    ./deploy.sh --logs              # deploy and tail logs                  ║
# ║                                                                            ║
# ║  First time? Set your SSH user below, then:                                ║
# ║    chmod +x deploy.sh && ./deploy.sh                                       ║
# ╚══════════════════════════════════════════════════════════════════════════════╝

set -euo pipefail

# ── Config (edit these) ────────────────────────────────────────────────────────
SERVER_USER="root"
SERVER_IP="46.225.136.102"
REMOTE_DIR="/opt/dcts"
COMPOSE_FILE="docker-compose.prod.yml"
# ───────────────────────────────────────────────────────────────────────────────

REMOTE="${SERVER_USER}@${SERVER_IP}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

# Parse flags
BUILD_FLAG="--build"
TAIL_LOGS=false
for arg in "$@"; do
  case "$arg" in
    --no-build) BUILD_FLAG="" ;;
    --build)    BUILD_FLAG="--build" ;;
    --logs)     TAIL_LOGS=true ;;
  esac
done

echo ""
echo "╔══════════════════════════════════════════════════╗"
echo "║  DCTS Deploy → ${SERVER_IP}                     "
echo "╚══════════════════════════════════════════════════╝"
echo ""

# ── Step 1: Sync files ────────────────────────────────────────────────────────
echo "⏳ Syncing files to ${REMOTE}:${REMOTE_DIR} ..."

rsync -avz --delete \
  --exclude '.git' \
  --exclude 'node_modules' \
  --exclude '.next' \
  --exclude '.venv' \
  --exclude '__pycache__' \
  --exclude '*.pyc' \
  --exclude '.DS_Store' \
  --exclude '.pytest_cache' \
  --exclude 'postgres_data' \
  --exclude 'frontend/tsconfig.tsbuildinfo' \
  "${SCRIPT_DIR}/" \
  "${REMOTE}:${REMOTE_DIR}/"

echo "✅ Files synced"
echo ""

# ── Step 2: Build & start on server ───────────────────────────────────────────
echo "⏳ Building and starting containers on server ..."

ssh "${REMOTE}" bash -s <<EOF
  set -euo pipefail
  cd ${REMOTE_DIR}

  echo "  → docker compose down (graceful) ..."
  docker compose -f ${COMPOSE_FILE} down --remove-orphans 2>/dev/null || true

  echo "  → docker compose up ${BUILD_FLAG} ..."
  docker compose -f ${COMPOSE_FILE} up -d ${BUILD_FLAG}

  echo ""
  echo "  → Waiting for containers to stabilise ..."
  sleep 5

  echo ""
  echo "  Container status:"
  docker compose -f ${COMPOSE_FILE} ps
EOF

echo ""
echo "╔══════════════════════════════════════════════════╗"
echo "║  ✅ Deploy complete!                            ║"
echo "║                                                 ║"
echo "║  Frontend : http://${SERVER_IP}:9000             "
echo "║  Backend  : http://${SERVER_IP}:10000             "
echo "║  Health   : http://${SERVER_IP}:10000/health      "
echo "╚══════════════════════════════════════════════════╝"
echo ""

# ── Optional: tail logs ───────────────────────────────────────────────────────
if [ "$TAIL_LOGS" = true ]; then
  echo "📋 Tailing logs (Ctrl+C to stop) ..."
  ssh "${REMOTE}" "cd ${REMOTE_DIR} && docker compose -f ${COMPOSE_FILE} logs -f --tail=50"
fi
