#!/bin/sh
set -eu

/bin/sh /usr/local/bin/cert-init.sh

# Keep signing and fixture secrets in the API's private volume.
for secret in /certs/demo-jwt-secret /certs/demo-account-seed; do
  if [ ! -s "$secret" ]; then
    umask 077
    pending=$(mktemp "$secret.XXXXXX")
    trap 'rm -f "$pending"' EXIT
    openssl rand -hex 32 > "$pending"
    chown 1000:1000 "$pending"
    mv "$pending" "$secret"
    trap - EXIT
  fi
done

# Nginx receives just the public certificate in its own read-only mount.
cp /certs/localhost-cert.pem /public-cert/localhost-cert.pem
chmod 644 /public-cert/localhost-cert.pem
