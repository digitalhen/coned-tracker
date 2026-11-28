FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY data ./data
COPY public ./public
COPY src ./src
COPY scripts ./scripts
EXPOSE 3001
CMD ["npx", "tsx", "src/index.ts"]
