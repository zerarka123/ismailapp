# Sea danger alerts — cron on the server

Run `bash scripts/server/marsa-cron.sh` on the VPS (it saves the crontab first). Do not paste the line below by hand:
if the `;` is lost in the copy, `crontab -` receives nothing and empties the crontab. For reference:

```
cd ~/supabase-project
( crontab -l 2>/dev/null | grep -v sea-alert ; echo '5 */3 * * * cd $HOME/supabase-project && S=$(grep "^WEBHOOK_SECRET=" .env | head -1 | cut -d= -f2-) && curl -s -m 100 -X POST http://127.0.0.1:8000/functions/v1/sea-alert -H "x-webhook-secret: $S" >> $HOME/sea-alert.log 2>&1' ) | crontab -
```

Check: `curl` the same line by hand; the answer is `{"checked":14,"refreshed":N,"alerts":[...]}`.
