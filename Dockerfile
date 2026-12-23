# The game server. The same image also runs the way out to the model providers, see compose.yaml.
# Node 22.21 or later: it is the first that sends fetch through a proxy when NODE_USE_ENV_PROXY=1.
FROM node:22-slim

ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server ./server
COPY public ./public
# The cook with a key, until the players' browsers ask the providers themselves.
COPY tools/key-cook.mjs ./tools/key-cook.mjs

# A new named volume gets the owner of this folder. It is the only place the server writes to.
RUN mkdir /data && chown node:node /data
ENV EVENT_LOG=/data/events.jsonl LISTEN_HOST=0.0.0.0 PORT=4747
EXPOSE 4747
USER node

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --start-interval=1s \
  CMD ["node", "-e", "require('node:http').get({ host: '127.0.0.1', port: process.env.PORT, path: '/words' }, (res) => process.exit(res.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"]

# Not "npm start": npm would stand between Docker and the server, which has to hear the signal to stop.
CMD ["node", "server/index.mjs"]
