# Loupe: the static pages, the room relay (WebSocket) and the Simulator, in one Node process.
# No dependencies to install. Put it behind an HTTPS proxy (Dokploy, Traefik, Caddy...): phones
# need HTTPS for the camera, and the pages then use wss:// for the room on the same address.
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY . .

EXPOSE 3000
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/ >/dev/null 2>&1 || exit 1
CMD ["node", "server.mjs"]
