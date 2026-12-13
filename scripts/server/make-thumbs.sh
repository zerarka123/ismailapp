#!/usr/bin/env bash
# One-time job on the Algeria server: gives every photo uploaded before stored thumbnails existed (PR #52)
# a 480px copy, so list screens load ~35 KB instead of ~150 KB per photo. Everything stays on this server:
# the server's own imgproxy makes the small copy, the server's own storage keeps it.
#
# For each old photo "<dir>/<name>.<ext>" (no "t-" prefix):
#   1. copy it to "<dir>/t-<name>.<ext>"                    (storage API, same bucket)
#   2. store a 480px copy at "<dir>/t-<name>.thumb.<ext>"     (made by imgproxy, same format)
#   3. point the database row to the new path
# The old file is kept (nothing is deleted); a later cleanup can remove it.
#
# Usage (on the server):
#   sudo bash make-thumbs.sh          # dry run: only counts and shows what would change
#   sudo RUN=1 LIMIT=1 bash make-thumbs.sh   # does ONE photo, to check it works
#   sudo RUN=1 bash make-thumbs.sh    # does all of them (safe to run again: done photos are skipped)
set -uo pipefail

API="${API:-http://127.0.0.1:8000}"   # the gateway on this machine (Caddy forwards api.marsadz.app here)
DB="${DB:-supabase-db}"
STORAGE="${STORAGE:-supabase-storage}"
WIDTH=480
QUALITY=70
RUN="${RUN:-0}"
LIMIT="${LIMIT:-0}"   # 0 = no limit

# service key from the storage container itself: never printed, never leaves the server
KEY="$(docker exec "$STORAGE" printenv SERVICE_KEY 2>/dev/null || true)"
if [ -z "$KEY" ]; then echo "Could not read SERVICE_KEY from container $STORAGE" >&2; exit 1; fi

sql() { docker exec -i "$DB" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -tAc "$1"; }
auth=(-H "Authorization: Bearer $KEY" -H "apikey: $KEY")

# table  bucket
TABLES=("listing_images listing-images" "professional_images pro-images" "portfolio_photos pro-images")

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
done_n=0; fail_n=0

for entry in "${TABLES[@]}"; do
  read -r table bucket <<<"$entry"
  if [ "$(sql "select to_regclass('public.$table') is not null")" != "t" ]; then echo "skip $table (no such table)"; continue; fi
  mapfile -t paths < <(sql "select distinct storage_path from public.$table where storage_path is not null and storage_path !~ '(^|/)t-[^/]+\$'")
  echo "== $table ($bucket): ${#paths[@]} old photos"
  [ "$RUN" = "1" ] || { printf '   e.g. %s\n' "${paths[@]:0:3}"; continue; }

  for old in "${paths[@]}"; do
    [ "$LIMIT" != "0" ] && [ $((done_n + fail_n)) -ge "$LIMIT" ] && break
    dir="${old%/*}"; base="${old##*/}"
    [ "$dir" = "$old" ] && dir="" || dir="$dir/"
    new="${dir}t-${base}"
    thumb="${new%.*}.thumb.${new##*.}"
    case "${base##*.}" in webp) type=image/webp ;; png) type=image/png ;; *) type=image/jpeg ;; esac

    # 1. small copy from imgproxy (same format as the original)
    code=$(curl -s -o "$tmp/t" -w '%{http_code}' "${auth[@]}" \
      "$API/storage/v1/render/image/public/$bucket/$old?width=$WIDTH&quality=$QUALITY&format=origin")
    if [ "$code" != "200" ] || [ ! -s "$tmp/t" ]; then echo "  FAIL render $old ($code)"; fail_n=$((fail_n+1)); continue; fi

    # 2. full copy under the new name
    code=$(curl -s -o /dev/null -w '%{http_code}' "${auth[@]}" -H 'Content-Type: application/json' \
      -d "{\"bucketId\":\"$bucket\",\"sourceKey\":\"$old\",\"destinationKey\":\"$new\"}" "$API/storage/v1/object/copy")
    if [ "$code" != "200" ]; then
      # already copied by an earlier, interrupted run? then go on
      have=$(curl -s -o /dev/null -w '%{http_code}' "$API/storage/v1/object/public/$bucket/$new")
      if [ "$have" != "200" ]; then echo "  FAIL copy $old ($code)"; fail_n=$((fail_n+1)); continue; fi
    fi

    # 3. upload the small copy
    code=$(curl -s -o /dev/null -w '%{http_code}' "${auth[@]}" -H "Content-Type: $type" \
      -H 'cache-control: max-age=31536000' -H 'x-upsert: true' --data-binary @"$tmp/t" \
      "$API/storage/v1/object/$bucket/$thumb")
    if [ "$code" != "200" ]; then echo "  FAIL thumb $old ($code)"; fail_n=$((fail_n+1)); continue; fi

    # 4. point the row(s) to the new path
    if sql "update public.$table set storage_path = '${new//\'/\'\'}' where storage_path = '${old//\'/\'\'}'" >/dev/null; then
      done_n=$((done_n+1))
      [ "$LIMIT" != "0" ] && echo "  ok: $old -> $new (+ $thumb)"
      [ $((done_n % 50)) -eq 0 ] && echo "  ... $done_n done"
    else
      echo "  FAIL db $old"; fail_n=$((fail_n+1))
    fi
  done
done

if [ "$RUN" = "1" ]; then echo "Done: $done_n photos, $fail_n failed (failed ones are unchanged and still work)."
else echo "Dry run only. To do it: sudo RUN=1 bash make-thumbs.sh"; fi
