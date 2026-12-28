#!/usr/bin/env bash
# Puts the 15-day sea forecast (ports and map) on the server, and opens Marsa Plus to admins:
# 4 files of the edge functions and migration 034.
#   bash sea-15-days.sh <commit>        install (safe to run again)
#   bash sea-15-days.sh undo            put the previous files back (migration 034 stays, it is harmless)
# The current files are saved first; if the last check fails they are put back.
set -euo pipefail
PROJECT="${PROJECT:-$HOME/supabase-project}"
RAW="${RAW:-https://raw.githubusercontent.com/zerarka123/ismailapp}"
DB="${DB:-supabase-db}"
API="${API:-http://127.0.0.1:8000}"
SAVE="$HOME/marsa-before-plus-map"
FILES="_shared/sea.js sea-forecast/index.ts sea-alert/index.ts sea-grid/index.ts"
SQL=scripts/migrations/034_admin_is_plus.sql
say() { printf '\n== %s\n' "$*"; }
die() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }
cd "$PROJECT/volumes/functions" || die "functions folder not found"
restart() { (cd "$PROJECT" && docker compose restart functions); }
back() { for f in $FILES; do cp "$SAVE/$f" "$f"; done; restart; }

if [ "${1:-}" = undo ]; then [ -d "$SAVE" ] || die "nothing saved"; back; say "DONE: previous files are back"; exit 0; fi
printf '%s' "${1:-}" | grep -qE '^[0-9a-f]{40}$' || die "the commit is missing"
for f in $FILES; do [ -f "$f" ] || die "$f not found"; done
docker inspect open-meteo >/dev/null 2>&1 || die "the weather server (open-meteo) is not running"

say "1/4 download"
TMP=$(mktemp -d)
for f in $FILES; do mkdir -p "$TMP/$(dirname "$f")"; curl -fsSL "$RAW/$1/supabase/functions/$f" -o "$TMP/$f"; done
curl -fsSL "$RAW/$1/$SQL" -o "$TMP/034.sql"
grep -q marsa_is_plus "$TMP/034.sql" || die "migration 034 was not downloaded"
grep -q 'FORECAST_DAYS = 15' "$TMP/_shared/sea.js" || die "the downloaded file is not the right one"

say "2/4 first long forecast (up to 10 minutes, please wait)"
AT="latitude=35.13,35.33,35.76,35.97,36.56,36.63,36.81,36.8,36.92,36.78,36.85,36.93,36.93,36.93&longitude=-1.87,-1.4,-0.62,0.06,1.31,2.43,3.07,3.53,4.42,5.12,5.77,6.92,7.8,8.45&timezone=Africa/Algiers"
FROM=$(TZ=Africa/Algiers date -d '+8 days' +%F); TO=$(TZ=Africa/Algiers date -d '+15 days' +%F)
ask() { docker exec open-meteo curl -fs -m 150 "http://127.0.0.1:8080/v1/$1&$AT&start_date=$FROM&end_date=$TO" || true; }
MARINE="marine?models=ncep_gfswave016&hourly=wave_height,wave_direction,wave_period,swell_wave_height,swell_wave_direction,swell_wave_period"
WIND="forecast?models=ecmwf_ifs025&cell_selection=sea&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m,pressure_msl,precipitation,visibility"
ok=
for _ in 1 2; do
  if ask "$MARINE" | grep -q '"wave_height":\[[0-9]' && ask "$WIND" | grep -q '"wind_speed_10m":\[[0-9]'; then ok=1; break; fi
done
[ -n "$ok" ] || die "the weather server gives no long forecast (nothing was changed)"

# the map: 60 points in 3 requests of each kind, as sea-grid asks for them (only to fill the weather server's cache)
LATS=(); LONS=()
for la in 35.5 36.25 37 37.75; do for i in $(seq 0 14); do LATS+=("$la"); LONS+=("$(LC_ALL=C awk "BEGIN{print -2+0.75*$i}")"); done; done
join() { local IFS=,; echo "$*"; }
OCEAN=",ocean_current_velocity,ocean_current_direction,sea_surface_temperature"
for i in 0 25 50; do
  AT="latitude=$(join "${LATS[@]:i:25}")&longitude=$(join "${LONS[@]:i:25}")&timezone=Africa/Algiers"
  ask "$MARINE" >/dev/null; ask "$WIND" >/dev/null
  near() { docker exec open-meteo curl -fs -m 150 "http://127.0.0.1:8080/v1/$1&$AT&forecast_days=8" >/dev/null || true; }
  near "${MARINE/models=ncep_gfswave016&/}$OCEAN"; near "${WIND/models=ecmwf_ifs025&/}"
done

say "3/4 install"
if [ ! -d "$SAVE" ]; then for f in $FILES; do mkdir -p "$SAVE/$(dirname "$f")"; cp "$f" "$SAVE/$f"; done; fi
for f in $FILES; do cp "$TMP/$f" "$f"; done
docker exec -i "$DB" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < "$TMP/034.sql"
restart
# the saved forecasts are only marked as old: they stay as a fallback and are fetched again
docker exec "$DB" psql -U postgres -d postgres -qc "update public.sea_cache set fetched_at = fetched_at - interval '1 day'; update public.sea_cell_cache set fetched_at = fetched_at - interval '1 day'; update public.sea_grid set fetched_at = fetched_at - interval '1 day', refreshing_at = null;"

say "4/4 check the 14 ports"
sleep 8
bad=
for p in 13 46 31 27 2 42 16 35 15 6 18 21 23 36; do
  n=0
  for _ in 1 2 3; do
    R=$(curl -s -m 70 -X POST "$API/functions/v1/sea-forecast" -H 'content-type: application/json' -d "{\"port\":$p}" || true)
    n=$(printf '%s' "$R" | { grep -o '"date":' || true; } | wc -l)
    if [ "$n" -ge 14 ]; then break; fi
    sleep 4
  done
  echo "port $p: $n days"
  if [ "$n" -lt 14 ]; then bad="$bad $p"; fi
done
if [ -n "$bad" ]; then back; die "not enough days for port(s)$bad: the previous files are back"; fi
echo "map: waiting for the new days"
steps=0
for _ in $(seq 1 18); do
  curl -s -m 30 -o /dev/null -X POST "$API/functions/v1/sea-grid" -H 'content-type: application/json' -d '{}' || true
  sleep 10
  steps=$(docker exec "$DB" psql -U postgres -d postgres -qAtc "select coalesce(jsonb_array_length(data->'steps'), 0) from public.sea_grid where id = 1" || echo 0)
  case "$steps" in ''|*[!0-9]*) steps=0 ;; esac
  if [ "$steps" -ge 50 ]; then break; fi
done
if [ "$steps" -ge 50 ]; then echo "map: $steps steps"; else echo "map: only $steps steps for now, it fills itself later"; fi
say "DONE: 15 days"
