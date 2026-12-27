#!/usr/bin/env bash
# Runs Marsa's own Open-Meteo server next to Supabase, so the marine weather needs no paid plan.
# Open-Meteo allows self-hosting for commercial use (server AGPL-3.0, unmodified; data CC BY 4.0: keep the source shown in the app).
#
#   bash open-meteo.sh          install (safe to run again)
#   bash open-meteo.sh undo     go back to the public Open-Meteo address
#
# It starts one container ("open-meteo", ~100 MB of memory, 3 GB of disk, no public port), checks it, then tells the
# edge functions to use it through a small extra compose file. If the last check fails, everything goes back.
set -euo pipefail
PROJECT="${PROJECT:-$HOME/supabase-project}"
IMAGE="${OM_IMAGE:-ghcr.io/open-meteo/open-meteo@sha256:580d1da37525a0878fc9a9e6188c75a96523f109d1834886ff7d94e6f56b5d54}"
SEA_JS="${SEA_JS:-https://raw.githubusercontent.com/zerarka123/ismailapp/feat/plus-payment/supabase/functions/_shared/sea.js}"
MARK="# made by open-meteo.sh"
OVR=docker-compose.override.yml
say() { printf '\n== %s\n' "$*"; }
die() { printf '\nSTOP: %s\n' "$*" >&2; exit 1; }

cd "$PROJECT" || die "folder $PROJECT not found"
FN=$(docker compose ps -q functions) || die "docker compose does not work here"
[ -n "$FN" ] || die "the functions container is not running"

# Supabase set up with several compose files (COMPOSE_FILE=a.yml:b.yml in .env): our small file is added at the end of
# that list, because docker-compose.override.yml is ignored then.
LISTED=
if grep -q '^COMPOSE_FILE=' .env 2>/dev/null; then
  [ "$(grep -c '^COMPOSE_FILE=' .env)" = 1 ] || die "COMPOSE_FILE is written more than once in .env"
  grep -q '^COMPOSE_PATH_SEPARATOR=' .env && die "COMPOSE_PATH_SEPARATOR is set in .env: send this line to Claude"
  LISTED=$(sed -nE "s/^COMPOSE_FILE=[\"']?([A-Za-z0-9_.:\/-]+)[\"']?[[:space:]]*\$/\1/p" .env)
  [ -n "$LISTED" ] || die "the COMPOSE_FILE line of .env has an unexpected form: send this line to Claude"
  OVR=docker-compose.open-meteo.yml
fi
set_list() { # new COMPOSE_FILE value; the rest of .env is not touched
  cp -p .env .env.new
  sed -E "s|^COMPOSE_FILE=.*|COMPOSE_FILE=$1|" .env > .env.new
  cat .env.new > .env
  rm -f .env.new
}
undo() {
  if [ -f "$OVR" ] && head -1 "$OVR" | grep -qF "$MARK"; then
    case "$LISTED" in *":$OVR") LISTED=${LISTED%":$OVR"}; set_list "$LISTED" ;; esac
    rm -f "$OVR"
    docker compose up -d --no-deps functions
  fi
}
if [ "${1:-}" = undo ]; then undo; docker rm -f open-meteo >/dev/null 2>&1 || true; say "DONE: back to the public address"; exit 0; fi

# --- checks before touching anything
if [ -f "$OVR" ] && ! head -1 "$OVR" | grep -qF "$MARK"; then die "$OVR already exists: send this line to Claude"; fi
FILES=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$FN")
# the running container must come from the same files as the ones used now, or restarting it could change its settings
names() { tr ':,' '\n\n' | sed 's|.*/||' | grep -vxF "$OVR" | sort | tr '\n' ' '; }
NOW=$(printf '%s\n' "${LISTED:-docker-compose.yml}" | names)
WAS=$(printf '%s\n' "$FILES" | names)
[ "$NOW" = "$WAS" ] || die "running with: $WAS / configured now: $NOW - send this line to Claude"
FREE=$(df -Pm "$(docker info -f '{{.DockerRootDir}}')" 2>/dev/null | awk 'NR==2{print $4}' || true)
[ -z "$FREE" ] || [ "$FREE" -ge 6000 ] || die "only $FREE MB free on the disk, 6000 needed"
NET=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$FN" | awk '{print $1}')

say "1/4 weather server (first time: about 1 GB to download)"
docker pull -q "$IMAGE" >/dev/null
docker rm -f open-meteo >/dev/null 2>&1 || true
docker run -d --name open-meteo --restart unless-stopped --network "$NET" --memory 1500m --cap-drop ALL --security-opt no-new-privileges \
  -v open-meteo-data:/app/data -e REMOTE_DATA_DIRECTORY=https://openmeteo.s3.amazonaws.com/data/ -e CACHE_SIZE=2GB \
  -e REMOTE_DATA_MAX_CONCURRENT_FETCHES=48 -e REMOTE_DATA_HTTP_CONNECTIONS=64 \
  -e REMOTE_DATA_PRELOAD_MAX_AGE_SECONDS=50400 -e REMOTE_DATA_PRELOAD_MINIMUM_READS=1 \
  "$IMAGE" >/dev/null

say "2/4 first forecast of the 14 ports (up to 10 minutes, please wait)"
# the same requests as _shared/sea.js, so that everything is in the local cache before Marsa uses it
AT="latitude=35.13,35.33,35.76,35.97,36.56,36.63,36.81,36.8,36.92,36.78,36.85,36.93,36.93,36.93&longitude=-1.87,-1.4,-0.62,0.06,1.31,2.43,3.07,3.53,4.42,5.12,5.77,6.92,7.8,8.45&forecast_days=7&timezone=Africa/Algiers"
MARINE=wave_height,wave_direction,wave_period,swell_wave_height,swell_wave_direction,swell_wave_period,ocean_current_velocity,ocean_current_direction,sea_surface_temperature
WEATHER=wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m,pressure_msl,precipitation,visibility
ask() { docker exec open-meteo curl -fs -m "$1" "http://127.0.0.1:8080/v1/$2" || true; }
ok=
for _ in 1 2 3; do
  sleep 5
  ask 180 "marine?$AT&hourly=$MARINE" >/dev/null
  ask 180 "forecast?$AT&hourly=$WEATHER&cell_selection=sea" >/dev/null
  # now it must be fast
  if ask 20 "marine?$AT&hourly=$MARINE" | grep -q '"wave_height":\[[0-9]' && ask 20 "forecast?$AT&hourly=$WEATHER&cell_selection=sea" | grep -q '"wind_speed_10m":\[[0-9]'; then ok=1; break; fi
done
if [ -z "$ok" ]; then
  docker logs --tail 15 open-meteo || true
  docker rm -f open-meteo >/dev/null
  die "the weather server gives no data (nothing else was changed)"
fi

say "3/4 connect the functions"
cp volumes/functions/_shared/sea.js "$HOME/sea.js.before-open-meteo"
curl -fsSL "$SEA_JS" -o /tmp/sea.js.new
grep -q OPEN_METEO_URL /tmp/sea.js.new || die "the downloaded sea.js is not the right one"
cp /tmp/sea.js.new volumes/functions/_shared/sea.js
printf '%s\nservices:\n  functions:\n    environment:\n      OPEN_METEO_URL: http://open-meteo:8080\n' "$MARK" > "$OVR"
if [ -n "$LISTED" ]; then
  case "$LISTED" in
    *":$OVR") ;;
    *) cp -p .env .env.before-open-meteo; LISTED="$LISTED:$OVR"; set_list "$LISTED" ;;
  esac
fi
docker compose up -d --no-deps --force-recreate functions

say "4/4 final check through Marsa"
ok=
START=$(date +%s)
for i in 1 2 3 4 5 6; do
  sleep 6
  # a point at sea that is not in the cache: it must come from the new server now
  R=$(curl -s -m 70 -X POST http://127.0.0.1:8000/functions/v1/sea-forecast -H 'content-type: application/json' -d "{\"lat\":37.$((i + 1))5,\"lon\":3.$((RANDOM % 9))5}" || true)
  AT=$(printf '%s' "$R" | sed -n 's/.*"fetchedAt":"\([^"]*\)".*/\1/p')
  if [ -n "$AT" ] && printf '%s' "$R" | grep -q '"stale":false' && [ "$(date -d "$AT" +%s)" -ge "$START" ]; then ok=1; break; fi
done
if [ -z "$ok" ]; then
  printf 'last answer: %.200s\n' "$R"
  undo
  die "the forecast did not work: went back to the previous setup"
fi
say "DONE: Marsa now uses its own weather server"
