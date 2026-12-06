#!/bin/sh
set -eu
while :; do
  certbot renew --webroot -w /var/www/certbot --deploy-hook '/bin/sh /opt/x-pulse/sync-certificate.sh' || echo 'Certificate renewal requires attention' >&2
  sleep 43200 & wait $!
done
