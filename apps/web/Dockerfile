FROM node:20-alpine AS dev
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci
COPY apps/web apps/web
EXPOSE 5173
CMD ["npm", "run", "dev", "--workspace=@optipower/web"]

FROM dev AS build
ARG VITE_SENTRY_DSN
ARG SENTRY_RELEASE
ARG SENTRY_ORG
ARG SENTRY_PROJECT_WEB
# The upload token is a build secret, so it is not stored in the image.
RUN --mount=type=secret,id=sentry_auth_token,env=SENTRY_AUTH_TOKEN npm run build --workspace=@optipower/web

FROM nginx:1.28-alpine AS prod
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
