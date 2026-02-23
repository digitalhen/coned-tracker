FROM node:22-slim AS client-build

WORKDIR /app

COPY client/package*.json ./client/
RUN cd client && npm ci

COPY client/ ./client/
RUN cd client && npm run build

FROM node:22-slim

WORKDIR /app

COPY server/package*.json ./server/
RUN cd server && npm ci --omit=dev

COPY server/src ./server/src
COPY --from=client-build /app/client/dist ./client/dist

WORKDIR /app/server

EXPOSE 3001
CMD ["npx", "tsx", "src/index.ts"]
