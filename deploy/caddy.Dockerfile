# Caddy with two additions: limits by address, and the DNS provider that proves the wildcard certificate.
FROM caddy:2-builder AS build
ARG DNS_MODULE=github.com/caddy-dns/cloudflare
RUN xcaddy build --with github.com/mholt/caddy-ratelimit --with ${DNS_MODULE}

FROM caddy:2
COPY --from=build /usr/bin/caddy /usr/bin/caddy
COPY deploy/Caddyfile deploy/*.caddy /etc/caddy/
