# Noyau en conteneur : un seul docker run, données et comptes des moteurs dans des volumes.
#   docker build -t noyau .
#   docker run -d --name noyau -p 4242:4242 -p 4243:4243 -v noyau-data:/data -v noyau-home:/home/noyau noyau
FROM node:22-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Dépendances natives (node-pty, sharp) compilées ou prises précompilées pour la cible de l'image.
RUN NOYAU_SKIP_PREPARE=1 npm ci --include=dev --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
# tmux : les agents y tournent ; git : projets et worktrees ; openssl : certificat HTTPS local ; curl : moteurs et santé.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tmux git openssl curl ca-certificates procps less \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --home-dir /home/noyau --shell /bin/bash noyau \
 && mkdir -p /data /workspace && chown noyau:noyau /data /workspace
COPY --from=build --chown=noyau:noyau /app /app
USER noyau
ENV NODE_ENV=production NOYAU_CONTAINER=1 MALLOC_ARENA_MAX=2 \
    NOYAU_DATA_DIR=/data \
    NOYAU_WORKSPACE_ROOT=/workspace \
    PATH=/home/noyau/.local/bin:$PATH
WORKDIR /workspace
VOLUME ["/data", "/home/noyau"]
EXPOSE 4242 4243
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD curl -fsS -o /dev/null http://127.0.0.1:4242/api/auth/profiles || exit 1
CMD ["node", "/app/apps/server/bin/noyau.mjs", "start", "--host", "0.0.0.0", "--port", "4242", "--data", "/data"]
