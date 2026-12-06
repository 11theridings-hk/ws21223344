# Railway / production image: cloud-gateway + contracts only (no local-agent / demo runtime).
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/cloud-gateway/package.json packages/cloud-gateway/
COPY packages/local-agent/package.json packages/local-agent/
COPY packages/demo-project/package.json packages/demo-project/

RUN npm ci --workspace=@wa-gateway/contracts --workspace=@wa-gateway/cloud-gateway --include-workspace-root

COPY packages/contracts packages/contracts
COPY packages/cloud-gateway packages/cloud-gateway

RUN npm run build -w @wa-gateway/contracts \
  && npm run build -w @wa-gateway/cloud-gateway

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/contracts ./packages/contracts
COPY --from=build /app/packages/cloud-gateway ./packages/cloud-gateway

WORKDIR /app/packages/cloud-gateway
EXPOSE 8080
CMD ["node", "dist/index.js"]
