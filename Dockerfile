# Зависимостей нет: только Node.js и встроенный модуль node:sqlite.
FROM node:24-alpine

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DATA_DIR=/data

WORKDIR /app

COPY package.json ./
COPY server.js ./
COPY server ./server
COPY index.html admin.html styles.css admin.css app.js admin.js sw.js manifest.webmanifest favicon.svg ./
COPY assets ./assets
COPY icons ./icons

RUN mkdir -p /data && chown -R node:node /data /app
USER node

VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
