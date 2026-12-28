#!/usr/bin/env bash
# Puts the 15-day sea forecast on the server: 3 files of the edge functions, nothing else.
#   bash sea-15-days.sh <commit>        install (safe to run again)
#   bash sea-15-days.sh undo            put the previous files back
# The current files are saved first; if the last check fails they are put back.
set -euo pipefail
PROJECT="${PROJECT:-$HOME/supabase-project}"
RAW="${RAW:-https://raw.githubusercontent.com/zerarka123/ismailapp}"
DB="${DB:-supabase-db}"
API="${API:-http://127.0.0.1:8000}"
SAVE="$HOME/marsa-sea-before-15-days"
FILES="_shared/sea.js sea-forecast/index.ts sea-alert/index.ts"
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
grep -q 'FORECAST_DAYS = 15' "$TMP/_shared/sea.js" || die "the downloaded file is not the right one"

say "2/4 first long forecast (up to 5 minutes, please wait)"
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

say "3/4 install"
if [ ! -d "$SAVE" ]; then for f in $FILES; do mkdir -p "$SAVE/$(dirname "$f")"; cp "$f" "$SAVE/$f"; done; fi
for f in $FILES; do cp "$TMP/$f" "$f"; done
restart
# the saved forecasts are only marked as old: they stay as a fallback and are fetched again
docker exec "$DB" psql -U postgres -d postgres -qc "update public.sea_cache set fetched_at = fetched_at - interval '1 day'; update public.sea_cell_cache set fetched_at = fetched_at - interval '1 day';"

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
say "DONE: 15 days"
