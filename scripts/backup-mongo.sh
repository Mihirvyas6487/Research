#!/usr/bin/env bash
set -euo pipefail

# Daily MongoDB backup script with 14-day retention (FR-EXP-3)
# Usage: MONGO_URI="mongodb+srv://..." ./scripts/backup-mongo.sh

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/painradar-${TIMESTAMP}.archive.gz"

if [ -z "${MONGO_URI:-}" ]; then
  echo "Error: MONGO_URI environment variable is required." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
mongodump --uri="$MONGO_URI" --archive="$OUT_FILE" --gzip
echo "Backup created: $OUT_FILE"

find "$BACKUP_DIR" -name "painradar-*.archive.gz" -type f -mtime +"$RETENTION_DAYS" -delete
echo "Pruned backups older than ${RETENTION_DAYS} days."
