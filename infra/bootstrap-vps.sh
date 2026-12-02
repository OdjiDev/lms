#!/usr/bin/env bash
# Prépare un VPS Ubuntu 24.04 (ou Debian 12) pour héberger le LMS :
# Docker, swap, pare-feu, clone du dépôt, fichier .env.production avec secrets.
#
#   sudo ./infra/bootstrap-vps.sh lms.exemple.com
#
# Le script est idempotent : on peut le relancer sans casser une instance
# existante (le fichier .env.production n'est jamais réécrit).
set -euo pipefail

DOMAIN="${1:-${DOMAIN:-}}"
REPO="${LMS_REPO:-https://github.com/OdjiDev/lms.git}"
TARGET_DIR="${LMS_DIR:-/srv/lms}"
SWAP_GB="${LMS_SWAP_GB:-2}"

log() { printf '\n==> %s\n' "$*"; }
warn() { printf '\n!!  %s\n' "$*" >&2; }

if [ "$(id -u)" -ne 0 ]; then
  warn "Ce script doit être lancé en root : sudo ./infra/bootstrap-vps.sh <domaine>"
  exit 1
fi

if [ -z "$DOMAIN" ]; then
  warn "Domaine manquant. Exemple : sudo ./infra/bootstrap-vps.sh lms.exemple.com"
  exit 1
fi

# ── 1. Paquets de base ───────────────────────────────────────────────────────
log "Installation des paquets de base"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl git ufw openssl >/dev/null

# ── 2. Swap (le build Next.js peut dépasser la RAM disponible) ───────────────
if [ "$(swapon --show --noheadings | wc -l)" -eq 0 ] && [ "$SWAP_GB" -gt 0 ]; then
  log "Création d'un swap de ${SWAP_GB} Go"
  if ! fallocate -l "${SWAP_GB}G" /swapfile 2>/dev/null; then
    dd if=/dev/zero of=/swapfile bs=1M count=$((SWAP_GB * 1024)) status=none
  fi
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10 >/dev/null
  grep -q '^vm.swappiness' /etc/sysctl.conf || echo 'vm.swappiness=10' >> /etc/sysctl.conf
else
  log "Swap déjà présent, rien à faire"
fi

# ── 3. Docker Engine + compose ───────────────────────────────────────────────
if ! command -v docker >/dev/null 2>&1; then
  log "Installation de Docker"
  curl -fsSL https://get.docker.com | sh
else
  log "Docker déjà installé : $(docker --version)"
fi

if ! docker compose version >/dev/null 2>&1; then
  warn "Le plugin 'docker compose' est absent : apt-get install -y docker-compose-plugin"
  exit 1
fi

# ── 4. Pare-feu : SSH, HTTP, HTTPS uniquement ────────────────────────────────
if command -v ufw >/dev/null 2>&1; then
  log "Configuration du pare-feu (22, 80, 443)"
  ufw allow OpenSSH >/dev/null
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw allow 443/udp >/dev/null
  ufw --force enable >/dev/null
  ufw status numbered | sed -n '1,12p'
fi

# ── 5. Code source ───────────────────────────────────────────────────────────
if [ -d "$TARGET_DIR/.git" ]; then
  log "Mise à jour du dépôt dans $TARGET_DIR"
  git -C "$TARGET_DIR" fetch --quiet origin
  git -C "$TARGET_DIR" reset --hard --quiet origin/main
else
  log "Clone du dépôt dans $TARGET_DIR"
  mkdir -p "$(dirname "$TARGET_DIR")"
  git clone --quiet "$REPO" "$TARGET_DIR"
fi

# ── 6. Configuration de production ───────────────────────────────────────────
cd "$TARGET_DIR"
if [ -f .env.production ]; then
  log ".env.production existe déjà : conservé tel quel"
else
  log "Génération de .env.production pour $DOMAIN"
  cp .env.production.example .env.production

  # Secrets en hexadécimal : aucun caractère à échapper dans les URLs ni sed.
  PG_PASSWORD="$(openssl rand -hex 24)"

  sed -i "s|^DOMAIN=.*|DOMAIN=${DOMAIN}|" .env.production
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${PG_PASSWORD}|" .env.production
  sed -i "s|^DATABASE_URL=.*|DATABASE_URL=postgresql://lms:${PG_PASSWORD}@postgres:5432/lms?schema=public|" .env.production
  sed -i "s|^WEB_ORIGIN=.*|WEB_ORIGIN=https://${DOMAIN}|" .env.production
  sed -i "s|^MEDIA_PUBLIC_URL=.*|MEDIA_PUBLIC_URL=https://${DOMAIN}/api/v1|" .env.production
  sed -i "s|^JWT_ACCESS_SECRET=.*|JWT_ACCESS_SECRET=$(openssl rand -hex 48)|" .env.production
  sed -i "s|^MEDIA_SIGNING_SECRET=.*|MEDIA_SIGNING_SECRET=$(openssl rand -hex 32)|" .env.production
  chmod 600 .env.production
fi

# ── 7. Suite ─────────────────────────────────────────────────────────────────
cat <<EOF

VPS prêt.

  Code        : $TARGET_DIR
  Domaine     : $DOMAIN
  Configuration : $TARGET_DIR/.env.production (chmod 600)

Avant de démarrer, vérifiez que le DNS pointe bien vers ce serveur :

  dig +short $DOMAIN

Puis lancez la mise en ligne (10 à 15 min selon la machine) :

  cd $TARGET_DIR
  docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
  docker compose --env-file .env.production -f docker-compose.prod.yml ps

Chargement du contenu de démonstration :

  docker compose --env-file .env.production -f docker-compose.prod.yml \\
    exec -T api node_modules/.bin/ts-node prisma/seed.ts

Puis remplacement du mot de passe public des comptes de démo :

  docker compose --env-file .env.production -f docker-compose.prod.yml \\
    exec -T api node_modules/.bin/ts-node prisma/secure-demo.ts 'VotreMotDePasse123'

Sauvegardes quotidiennes (crontab -e) :

  0 3 * * * cd $TARGET_DIR && ./infra/backup.sh >> backups/backup.log 2>&1

EOF
