FROM node:20-alpine AS base
WORKDIR /app
# Prisma's engine needs OpenSSL, which the alpine image does not include.
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
EXPOSE 4000

FROM base AS dev
RUN npm ci
COPY apps/api apps/api
RUN npm run db:generate --workspace=@optipower/api
CMD ["sh", "-c", "npm run db:deploy --workspace=@optipower/api && npm run dev --workspace=@optipower/api"]

FROM base AS prod
ENV NODE_ENV=production
RUN npm ci --omit=dev --workspace=@optipower/api
COPY apps/api apps/api
WORKDIR /app/apps/api
RUN npx prisma generate
USER node
CMD ["sh", "-c", "npx prisma migrate deploy && exec node --import ./src/instrument.js src/server.js"]
