# Stage 1: bundle the vendored Command Center engines (TypeScript) into dist/core.mjs
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY core ./core
RUN npm run build

# Stage 2: runtime
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.mjs fc.mjs ./
COPY --from=build /app/dist ./dist
ENV NODE_ENV=production
EXPOSE 3000
USER node
CMD ["node", "server.mjs"]
