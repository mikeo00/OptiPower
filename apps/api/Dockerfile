FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json* ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm install
COPY apps/api apps/api
RUN npm run db:generate --workspace=@optipower/api
EXPOSE 4000
CMD ["sh", "-c", "npm run db:deploy --workspace=@optipower/api && npm run dev --workspace=@optipower/api"]
