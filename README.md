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

For detailed browser workflows and calculation checks, see [`TESTING_GUIDE.md`](TESTING_GUIDE.md). To see every optimization recommendation step by step, follow the [optimization demo guide](docs/optimization-demo-guide.md). For a plain-language setup walkthrough, see the [Organization and Facility Manual](docs/organization-and-facility-user-manual.md).

## Demo account

```bash
docker compose exec api npm run demo -w @optipower/api
```

This creates a clean consumer organization and a provider with three realistic facilities and 30 days of modelled history, then prints the sign-in emails and a password. Set `DEMO_PASSWORD` to choose the password. Running it again rebuilds only this demo account. On the production server, use `docker compose --env-file .env.production -f docker-compose.prod.yml exec api npm run demo`.

## Automatic checks

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs lint, all tests and the build on every push. One web test fails when a text has no Arabic translation; add the missing text to [`arabic.js`](apps/web/src/lib/arabic.js).

## Deploy

[`docker-compose.prod.yml`](docker-compose.prod.yml) runs the smallest setup: Caddy for HTTPS, nginx with the built website, one API container, and PostgreSQL. It needs no RabbitMQ or worker. One server with 2 GB of memory is enough to start.

1. Create a Linux server with Docker, for example on AWS Lightsail or EC2. Open ports 80 and 443 only, plus SSH for your own address.
2. Point the domain's DNS record to the server's fixed IP address.
3. Copy the project to `/srv/optipower` and put these in an untracked `.env.production` file:

```text
DOMAIN=your-domain
WEB_ORIGIN=https://your-domain
POSTGRES_PASSWORD=<letters and digits>
ACCESS_TOKEN_SECRET=<32 or more random characters>
BACKUP_S3_BUCKET=<private S3 bucket for backups>
RESEND_API_KEY=<Resend API key with sending access only, starts with re_>
EMAIL_FROM=<address on a domain verified in Resend>
CONTACT_EMAIL=<mailbox that receives contact messages>
SENTRY_DSN=<key of the optipower-server project>
VITE_SENTRY_DSN=<key of the optipower-frontend project>
SENTRY_RELEASE=<version, for example the git commit>
SENTRY_ORG=<Sentry organization slug>
SENTRY_PROJECT_WEB=optipower-frontend
SENTRY_AUTH_TOKEN=<Sentry organization token, used only during the build>
```

4. Start it. Caddy gets the certificate by itself:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml --profile https up -d --build
```

5. Check that `https://your-domain/api/v1/health` answers `"database":"connected"`.

- Sign-in cookies only work over HTTPS in production. If a load balancer already provides HTTPS, leave out `--profile https` and set `WEB_BIND=0.0.0.0`.
- Email goes through [Resend](https://resend.com). Without `RESEND_API_KEY`, password reset, contact, alert and report emails are not sent. Until a domain is verified in Resend, keep `EMAIL_FROM=onboarding@resend.dev`: it only delivers to the Resend account owner's own address. For local work, put the same three values in the root `.env`, then run `docker compose up -d api worker`.
- The password reset email is the published template `password-reset` in Resend, with the variable `RESET_LINK`. Edit its wording there. Another Resend account needs the same template.
- A visitor can send 2 contact messages and ask for 3 password resets a day, counted per visitor address and per email address. The counts restart when the API restarts.
- The `SENTRY_` values are optional. Without the two DSNs, no errors are reported. Without `SENTRY_AUTH_TOKEN`, website errors show minified code. For local work, put the DSNs in `.env`, `apps/api/.env` and `apps/web/.env`.
- Run one API container. Live updates are not shared between several.

### Backups

```bash
sh deploy/backup.sh                             # save now
sh deploy/restore.sh backups/<file>.dump --yes  # replace the database with a backup
```

- Run the backup every night with cron; the line to use is at the top of [`backup.sh`](deploy/backup.sh). It keeps 7 days on the server.
- For S3, install the AWS CLI and give the server permission to write to that one private bucket. Add a lifecycle rule on the bucket to delete old copies.
- The restore saves the current data first, and changes nothing if it fails. Try one restore before you depend on it.

### Update or roll back

Migrations run when the API starts, so back up first. Then get the new version and repeat step 4. To roll back, check out the previous version and repeat step 4; if the update changed the database, also restore the backup from before it.

## Configuration and security

Docker Compose includes local development credentials for the local database and RabbitMQ. They are not production credentials. For a deployed environment, set strong secrets and service credentials through the deployment environment, restrict network access, configure backups, and use HTTPS. Do not commit `.env` files, access tokens, or production credentials.
