FROM alpine:3.22

RUN apk add --no-cache openssl
COPY cert-init.sh /usr/local/bin/cert-init.sh
ENTRYPOINT ["/bin/sh", "/usr/local/bin/cert-init.sh"]
