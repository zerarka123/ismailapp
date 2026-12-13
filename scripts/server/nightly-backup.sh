#!/usr/bin/env bash
# Nightly backup on the Algeria server: database + uploaded files, kept 7 days in /root/backups.
# Nothing leaves the server. Installed by install-nightly-backup.sh (runs every night at 03:30 server time).
set -euo pipefail

DIR=/root/backups
KEEP_DAYS=7
DAY=$(date +%F)
mkdir -p "$DIR"

# 1. database (all schemas: auth, storage, public...)
docker exec supabase-db pg_dumpall -U postgres | gzip > "$DIR/marsa-$DAY.sql.gz.part"
mv "$DIR/marsa-$DAY.sql.gz.part" "$DIR/marsa-$DAY.sql.gz"

# 2. uploaded files (photos, videos)
SRC=$(docker inspect supabase-storage --format '{{range .Mounts}}{{if eq .Destination "/var/lib/storage"}}{{.Source}}{{end}}{{end}}')
if [ -n "$SRC" ] && [ -d "$SRC" ]; then
  tar czf "$DIR/storage-$DAY.tar.gz.part" -C "$SRC" .
  mv "$DIR/storage-$DAY.tar.gz.part" "$DIR/storage-$DAY.tar.gz"
fi

# 3. keep only the last KEEP_DAYS days
find "$DIR" -maxdepth 1 -type f \( -name 'marsa-*.sql.gz' -o -name 'storage-*.tar.gz' -o -name '*.part' \) -mtime +$((KEEP_DAYS - 1)) -delete

echo "$(date -Is) backup ok: $(du -sh "$DIR" | cut -f1) in $DIR"
