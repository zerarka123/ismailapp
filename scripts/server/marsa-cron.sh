#!/usr/bin/env bash
# Marsa's scheduled jobs on the server (the user's crontab).
#   bash marsa-cron.sh        puts back / adds Marsa's two jobs; every other line of the crontab is kept.
#                             Then lists the commands cron ran in the last 35 days that are NOT in the crontab now.
# A copy of the crontab is saved first in ~/crontab-backups. Safe to run again.
set -euo pipefail
DIR="$HOME/crontab-backups"; mkdir -p "$DIR"; chmod 700 "$DIR"
OLD="$DIR/$(date +%F-%H%M%S).txt"
crontab -l > "$OLD" 2>/dev/null || true
echo "== before: $(grep -cvE '^\s*(#|$)' "$OLD" || true) job(s), saved in $OLD"

NEW=$(mktemp); trap 'rm -f "$NEW"' EXIT
cat "$OLD" > "$NEW"
[ -z "$(tail -c1 "$NEW")" ] || echo >> "$NEW"
add() { # marker, line
  if grep -v '^\s*#' "$NEW" | grep -qF "$1"; then echo "   already there: $1"; else printf '%s\n' "$2" >> "$NEW"; echo "   added: $1"; fi
}
# danger alerts for the ports, every 3 hours (scripts/sea-alert-cron.md)
add 'functions/v1/sea-alert' '5 */3 * * * cd $HOME/supabase-project && S=$(grep "^WEBHOOK_SECRET=" .env | head -1 | cut -d= -f2-) && curl -s -m 100 -X POST http://127.0.0.1:8000/functions/v1/sea-alert -H "x-webhook-secret: $S" >> $HOME/sea-alert.log 2>&1'
# Marsa Plus payments nobody confirmed: ring the admins every 12 hours (checked every hour)
add 'marsa_plus_remind' '7 * * * * docker exec supabase-db psql -U postgres -d postgres -c "select public.marsa_plus_remind()" >/dev/null 2>&1'
crontab "$NEW"
echo "== now: $(crontab -l | grep -cvE '^\s*(#|$)') job(s)"

echo "== checking the reminder"
docker exec supabase-db psql -U postgres -d postgres -Atc "select 'reminder ok: ' || public.marsa_plus_remind()" || echo "   the reminder does not work: send this to Claude"

echo "== commands cron ran before for $USER that are missing now (your password may be asked)"
LOG=$(mktemp)
sudo journalctl -t CRON -t cron --since '35 days ago' --no-pager -o short-iso > "$LOG" 2>/dev/null || true
CRONTXT=$(crontab -l) ME="$USER" python3 - "$LOG" <<'PY'
import os, re, sys
now = os.environ['CRONTXT']; me = os.environ['ME']; seen = {}
for l in open(sys.argv[1], errors='replace'):
    m = re.match(r'(\S+) .*?: \(' + re.escape(me) + r'\) CMD \((.*)\)\s*$', l)
    if m: seen.setdefault(m[2].strip(), []).append(m[1][:16])
if not seen: print('   no history found')
lost = {c: t for c, t in seen.items() if c not in now}
for c, t in lost.items():
    c = re.sub(r'(?i)((?:key|token|secret|pass(?:word|wd)?)\w*\s*[=:]\s*)[^\s"\'$]+', r'\1***', c)
    c = re.sub(r'(://[^:/\s]+:)[^@\s]+@', r'\1***@', c)
    print(f'   MISSING ({len(t)} runs, last: {", ".join(t[-3:])})\n      {c}')
if seen and not lost: print('   nothing is missing')
PY
rm -f "$LOG"
echo "== DONE"
