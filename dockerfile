FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm install tsx

COPY . .

EXPOSE 3000
ENV NODE_ENV=production

CMD ["npx", "tsx", "server.ts"]
