#!/usr/bin/env bash
# The move to the Algeria server copied the database (storage.objects rows) but not every file.
# This finds each public file whose row exists here but whose file is missing, downloads it from the
# old Supabase project, and stores it on this server under the same name. Data only comes INTO Algeria.
#
#   sudo bash restore-missing-files.sh            # dry run: counts missing files per bucket
#   sudo RUN=1 bash restore-missing-files.sh      # restores them (safe to run again)
set -uo pipefail

OLD="${OLD:-https://gtpwelsnccmxjuadjdmf.supabase.co}"
API="${API:-http://127.0.0.1:8000}"
DB="${DB:-supabase-db}"
STORAGE="${STORAGE:-supabase-storage}"
BUCKETS="${BUCKETS:-pro-images listing-images announcements portfolio-videos}"
RUN="${RUN:-0}"

KEY="$(docker exec "$STORAGE" printenv SERVICE_KEY 2>/dev/null || true)"
if [ -z "$KEY" ]; then echo "Could not read SERVICE_KEY from container $STORAGE" >&2; exit 1; fi
sql() { docker exec -i "$DB" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -tAc "$1"; }
auth=(-H "Authorization: Bearer $KEY" -H "apikey: $KEY")
enc() { local p="$1"; p="${p// /%20}"; printf '%s' "$p"; }

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
total_ok=0; total_fail=0; total_missing=0

for bucket in $BUCKETS; do
  mapfile -t rows < <(sql "select name || '|' || coalesce(metadata->>'mimetype','') from storage.objects where bucket_id = '$bucket' order by name")
  missing=0; ok=0; fail=0
  for row in "${rows[@]}"; do
    name="${row%|*}"; type="${row##*|}"
    [ -z "$name" ] && continue
    url="$(enc "$name")"
    here=$(curl -s -o /dev/null -r 0-0 -w '%{http_code}' "$API/storage/v1/object/public/$bucket/$url")
    if [ "$here" = "200" ] || [ "$here" = "206" ]; then continue; fi
    missing=$((missing+1))
    [ "$RUN" = "1" ] || continue

    code=$(curl -s -o "$tmp/f" -w '%{http_code}' "$OLD/storage/v1/object/public/$bucket/$url")
    if [ "$code" != "200" ] || [ ! -s "$tmp/f" ]; then echo "  not on old server: $bucket/$name ($code)"; fail=$((fail+1)); continue; fi
    [ -z "$type" ] && type="application/octet-stream"
    code=$(curl -s -o "$tmp/r" -w '%{http_code}' "${auth[@]}" -H "Content-Type: $type" \
      -H 'cache-control: max-age=31536000' -H 'x-upsert: true' --data-binary @"$tmp/f" \
      "$API/storage/v1/object/$bucket/$url")
    if [ "$code" = "200" ]; then ok=$((ok+1)); else echo "  FAIL upload $bucket/$name ($code: $(head -c 200 "$tmp/r"))"; fail=$((fail+1)); fi
  done
  echo "== $bucket: ${#rows[@]} files, $missing missing$([ "$RUN" = "1" ] && echo ", $ok restored, $fail failed")"
  total_missing=$((total_missing+missing)); total_ok=$((total_ok+ok)); total_fail=$((total_fail+fail))
done

if [ "$RUN" = "1" ]; then echo "Done: $total_ok restored, $total_fail failed."
else echo "Dry run: $total_missing missing. To restore: sudo RUN=1 bash restore-missing-files.sh"; fi
