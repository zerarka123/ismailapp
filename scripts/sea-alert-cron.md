# Sea danger alerts — cron on the server

Run once on the VPS after migration 029 and `docker compose restart functions`:

```
cd ~/supabase-project
( crontab -l 2>/dev/null | grep -v sea-alert ; echo '5 */3 * * * cd $HOME/supabase-project && S=$(grep "^WEBHOOK_SECRET=" .env | head -1 | cut -d= -f2-) && curl -s -m 100 -X POST http://127.0.0.1:8000/functions/v1/sea-alert -H "x-webhook-secret: $S" >> $HOME/sea-alert.log 2>&1' ) | crontab -
```

Check: `curl` the same line by hand; the answer is `{"checked":14,"refreshed":N,"alerts":[...]}`.
