FROM node:22.15-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY app ./app
COPY public ./public
COPY tgcloud/lib ./tgcloud/lib
COPY index.html vite.config.ts tsconfig.json ./
RUN npm run build

FROM node:22.15-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV PORT=8787
ENV GAME_DB_PATH=/data/wanger-game.sqlite
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY standalone ./standalone
COPY tgcloud/lib/games ./tgcloud/lib/games
COPY tgcloud/lib/words ./tgcloud/lib/words
RUN mkdir -p /data && chown -R node:node /app /data
USER node
EXPOSE 8787
CMD ["node","standalone/server.mjs"]
