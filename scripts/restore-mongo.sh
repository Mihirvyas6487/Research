#!/usr/bin/env bash
set -euo pipefail

# Restore MongoDB from a gzip archive created by backup-mongo.sh
# Usage: MONGO_URI="mongodb+srv://..." ./scripts/restore-mongo.sh ./backups/painradar-YYYYMMDDTHHMMSSZ.archive.gz

ARCHIVE_FILE="${1:-}"

if [ -z "${MONGO_URI:-}" ]; then
  echo "Error: MONGO_URI environment variable is required." >&2
  exit 1
fi

if [ -z "$ARCHIVE_FILE" ] || [ ! -f "$ARCHIVE_FILE" ]; then
  echo "Error: Provide a valid backup archive path." >&2
  exit 1
fi

mongorestore --uri="$MONGO_URI" --archive="$ARCHIVE_FILE" --gzip --drop
echo "Restore completed from: $ARCHIVE_FILE"
