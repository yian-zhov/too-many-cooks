# An ssh client and nothing else.
FROM alpine:3.23
RUN apk add --no-cache openssh-client-default && adduser -D -H -u 10022 tunnel
COPY ssh_config /etc/ssh/tunnel_config
USER tunnel
ENTRYPOINT ["ssh", "-F", "/etc/ssh/tunnel_config"]
