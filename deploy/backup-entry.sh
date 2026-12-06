#!/bin/sh
set -eu
umask 077
mkdir -p /backups
echo '0 2 * * * /bin/sh /opt/x-pulse/backup.sh' > /etc/crontabs/root
exec crond -f -l 8
