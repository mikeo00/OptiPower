# OptiPower

OptiPower is a web app for managing electricity supply and usage across facilities. It supports consumer organizations and electricity providers, with facility and asset inventories, monitoring, forecasts, optimization advice, alerts, and reports.

## Run the full app with Docker

You need Docker Desktop with Docker Compose. From the repository root, run:

```bash
docker compose up -d --build
```

Open these local addresses:

- Web app: <http://localhost:5173>
- API health: <http://localhost:4000/api/v1/health>
- API documentation: <http://localhost:4000/api/v1/docs>
- RabbitMQ management: <http://localhost:15672>

To check service status or logs:

```bash
docker compose ps
docker compose logs -f api worker web
```

To stop the services while preserving database data:

```bash
docker compose down
```

PostgreSQL data is stored in the `postgres_data` Docker volume. `docker compose down -v` deletes that volume and its database contents; use it only when you intend to reset the local database.

## Run the web app and API without Docker

Install Node.js 20 or newer and npm, then install dependencies:

```bash
npm install
```

The API needs PostgreSQL. RabbitMQ is optional. Start both with Docker:

```bash
docker compose up -d db rabbitmq
```

Create a local API environment file from [`apps/api/.env.example`](apps/api/.env.example), set its database and RabbitMQ URLs to the local services, then prepare Prisma and start the web app and API:

```bash
npm run db:generate
npm run db:deploy -w @optipower/api
npm run dev
```

The development command starts the API and web app. If `RABBITMQ_URL` is empty, the API also runs the background work and you can skip the next step. Otherwise start the worker in a second terminal:

```bash
npm run worker -w @optipower/api
```

The worker saves modelled facility samples every ten minutes and handles scheduled background work. For a complete local setup, the Docker Compose command above starts the worker automatically.

## What the app does

- **Organizations and facilities:** Keep buildings, locations, facility types, operating schedules, and estimated load configuration together.
- **Assets:** Record facility equipment such as solar panels, batteries, generators, grid connections, and equipment loads. Provider organizations can configure shared supply assets.
- **Monitoring:** Shows a weather and inventory estimate alongside saved readings, source contributions, battery state, and alerts.
- **Forecasting:** Projects future demand and supply from available configuration and saved data.
- **Optimization:** Produces recommendations for review. Recommendations do not directly control electrical equipment.
- **Providers:** Manage service areas, supply assets, connection requests, capacity, tariffs, and connected facilities.
- **Reports and notifications:** Review saved operational information, alerts, and generated reports.

## Important: modelled data versus real meters

Unless a physical meter or another trusted telemetry source has been connected and is sending data, the values produced by the app are **modelled estimates**, not verified meter readings. The scheduled worker uses the facility configuration, assets, operating schedule, and weather information to create modelled samples. The app does not physically switch a facility on or off, dispatch a generator, or control a battery.

Solar output is expected to fall to zero at night. If available supply cannot cover estimated demand, the model can show unserved demand and create an outage alert. Treat that as a planning signal until real device telemetry is connected.

## Project layout

```text
apps/
  api/       Express API, Prisma schema, and background worker
  web/       React and Vite user interface
docs/        User and facility setup manual
docker-compose.yml       Local development
docker-compose.prod.yml  Production
```

## Useful commands

```bash
npm run lint       # lint API and web workspaces
npm run build      # build API and web workspaces
npm test           # run API and web test suites
```

For detailed browser workflows and calculation checks, see [`TESTING_GUIDE.md`](TESTING_GUIDE.md). For a plain-language setup walkthrough, see the [Organization and Facility Manual](docs/organization-and-facility-user-manual.md).

## Deploy

[`docker-compose.prod.yml`](docker-compose.prod.yml) runs the smallest setup: nginx with the built website, one API container, and PostgreSQL. It needs no RabbitMQ or worker. Put these in an untracked `.env.production` file:

```text
WEB_ORIGIN=https://your-domain
POSTGRES_PASSWORD=<letters and digits>
ACCESS_TOKEN_SECRET=<32 or more random characters>
EMAIL_WEBHOOK_URL=<service that sends email>
SENTRY_DSN=<key of the optipower-server project>
VITE_SENTRY_DSN=<key of the optipower-frontend project>
SENTRY_RELEASE=<version, for example the git commit>
SENTRY_ORG=<Sentry organization slug>
SENTRY_PROJECT_WEB=optipower-frontend
SENTRY_AUTH_TOKEN=<Sentry organization token, used only during the build>
```

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

- Put an HTTPS proxy or load balancer in front of port 8080. Sign-in cookies only work over HTTPS in production. Set `TRUST_PROXY=1` if nothing sits in front of nginx.
- Without `EMAIL_WEBHOOK_URL`, password reset emails are not sent.
- The `SENTRY_` values are optional. Without the two DSNs, no errors are reported. Without `SENTRY_AUTH_TOKEN`, website errors show minified code. For local work, put the DSNs in `.env`, `apps/api/.env` and `apps/web/.env`.
- Migrations run when the API starts. Back up the `production_data` volume first.
- Run one API container. Live updates are not shared between several.

## Configuration and security

Docker Compose includes local development credentials for the local database and RabbitMQ. They are not production credentials. For a deployed environment, set strong secrets and service credentials through the deployment environment, restrict network access, configure backups, and use HTTPS. Do not commit `.env` files, access tokens, or production credentials.
