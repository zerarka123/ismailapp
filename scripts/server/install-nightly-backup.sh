#!/usr/bin/env bash
# Installs the nightly backup: sudo bash install-nightly-backup.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
install -m 700 -o root -g root "$here/nightly-backup.sh" /usr/local/bin/marsa-backup
cat > /etc/cron.d/marsa-backup <<'EOF'
# Marsa: database + files backup every night at 03:30 (server time), log in /var/log/marsa-backup.log
30 3 * * * root /usr/local/bin/marsa-backup >> /var/log/marsa-backup.log 2>&1
EOF
chmod 644 /etc/cron.d/marsa-backup
echo "Installed. Test it now with: sudo /usr/local/bin/marsa-backup"
