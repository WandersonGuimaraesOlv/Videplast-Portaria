# API do Controle de Portaria (Node/Express + PostgreSQL local + fotos em volume local)
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production TZ=America/Sao_Paulo FOTOS_DIR=/data/fotos
# Fuso horário de Brasília dentro do container (o servidor roda em UTC) e pasta do volume de fotos com dono node
RUN apk add --no-cache tzdata && mkdir -p /data/fotos && chown -R node:node /data
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev --no-audit --no-fund; fi
COPY src ./src
USER node
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:5000/api/health || exit 1
CMD ["node", "src/server.js"]
