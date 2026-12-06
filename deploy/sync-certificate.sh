#!/bin/sh
set -eu
umask 077
case "${PUBLIC_HOST:-}" in ''|*[!a-zA-Z0-9.-]*) echo 'Invalid certificate hostname' >&2; exit 1;; esac
source="/etc/letsencrypt/live/$PUBLIC_HOST"
test -f "$source/fullchain.pem" && test -f "$source/privkey.pem"
mkdir -p /tls
cp "$source/fullchain.pem" /tls/fullchain.pem.new
cp "$source/privkey.pem" /tls/privkey.pem.new
chmod 644 /tls/fullchain.pem.new
chmod 600 /tls/privkey.pem.new
mv /tls/fullchain.pem.new /tls/fullchain.pem
mv /tls/privkey.pem.new /tls/privkey.pem
