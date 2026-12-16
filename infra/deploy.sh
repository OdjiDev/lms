#!/usr/bin/env bash
# Déploiement sur le VPS — appelé par GitHub Actions ou à la main.
#
#   ./infra/deploy.sh
#
# Met à jour le code depuis origin/main, reconstruit les images et redémarre
# la pile. Ne touche ni à .env.production ni aux volumes de données.
set -euo pipefail

cd "$(dirname "$0")/.."
BRANCH="${DEPLOY_BRANCH:-main}"
COMPOSE=(docker compose --env-file .env.production -f docker-compose.prod.yml)

log() { printf '\n==> %s\n' "$*"; }

if [ ! -f .env.production ]; then
  echo "ERREUR : .env.production manquant (lancer d'abord infra/bootstrap-vps.sh)" >&2
  exit 1
fi

# Hôte disposant déjà d'un reverse proxy sur 80/443 (LMS_HOST_PROXY=1) :
# Caddy est désactivé et web/api rejoignent le réseau partagé `webnet`.
if grep -Eq '^LMS_HOST_PROXY=(1|true|yes)$' .env.production; then
  log "Mode reverse proxy existant (docker-compose.hostproxy.yml)"
  COMPOSE+=(-f docker-compose.hostproxy.yml)
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "ERREUR : Docker avec le plugin compose est requis" >&2
  exit 1
fi

log "Récupération du code ($BRANCH)"
git fetch --quiet origin "$BRANCH"
git reset --hard --quiet "origin/$BRANCH"

log "Construction et redémarrage des conteneurs"
"${COMPOSE[@]}" up -d --build --remove-orphans

log "Vérification de l'API"
for _ in $(seq 1 30); do
  if "${COMPOSE[@]}" exec -T api node -e \
    "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
    >/dev/null 2>&1; then
    log "API en ligne"
    "${COMPOSE[@]}" ps
    exit 0
  fi
  sleep 4
done

echo "ERREUR : l'API ne répond pas après le déploiement" >&2
"${COMPOSE[@]}" ps >&2 || true
"${COMPOSE[@]}" logs --tail=100 api >&2 || true
exit 1
