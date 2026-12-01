#!/usr/bin/env bash
# Sauvegarde PostgreSQL + médias pour le déploiement docker compose de production.
#
#   ./infra/backup.sh
#
# À planifier en cron (voir docs/deploiement-vps.md) :
#   0 3 * * * cd /srv/lms && ./infra/backup.sh >> backups/backup.log 2>&1
set -euo pipefail

cd "$(dirname "$0")/.."

COMPOSE="docker compose --env-file .env.production -f docker-compose.prod.yml"
STAMP="$(date +%Y%m%d-%H%M%S)"
DIR="backups"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

mkdir -p "$DIR"

echo "[$(date -Is)] sauvegarde PostgreSQL"
# Les variables POSTGRES_* sont déjà présentes dans le conteneur.
$COMPOSE exec -T postgres sh -c \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' \
  | gzip > "$DIR/postgres-$STAMP.dump.gz"

echo "[$(date -Is)] sauvegarde des médias"
$COMPOSE exec -T api sh -c 'tar czf - -C /data media' > "$DIR/media-$STAMP.tar.gz"

echo "[$(date -Is)] purge des sauvegardes de plus de ${RETENTION_DAYS} jours"
find "$DIR" -maxdepth 1 -name 'postgres-*.dump.gz' -mtime +"$RETENTION_DAYS" -delete
find "$DIR" -maxdepth 1 -name 'media-*.tar.gz' -mtime +"$RETENTION_DAYS" -delete

echo "[$(date -Is)] terminé"
