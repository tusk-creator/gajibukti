# GajiBukti LIVE demo server — generic Docker host (Render/Railway/HF-style).
# Secrets are NEVER baked in: T3N_API_KEY etc. come from the host's
# environment/secret settings at runtime. .dockerignore excludes .env.
FROM node:22-slim

WORKDIR /app

# Dependencies first (cache-friendly). tsx is a runtime dependency.
COPY app/package.json app/package-lock.json ./app/
RUN cd app && npm ci --omit=dev && npm cache clean --force

# App + dashboard only. Contract source, tests and local files stay out.
COPY app/src ./app/src
COPY web ./web

# Hosts override PORT (Render/Railway inject it; 7860 is the HF default).
ENV PORT=7860
EXPOSE 7860

# Run as the unprivileged node user (uid 1000).
USER node

CMD ["./app/node_modules/.bin/tsx", "app/src/server.ts"]
