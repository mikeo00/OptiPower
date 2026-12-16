# OptiPower

OptiPower is a multi-tenant energy management platform. The repository starts as a modular monolith with a React/Vite web app, Express API, and PostgreSQL database.

## Prerequisites

- Node.js 20 or newer
- npm 10 or newer
- Docker Desktop with Compose (for PostgreSQL)

## Development

1. Copy `apps/api/.env.example` to `apps/api/.env`.
2. Install dependencies: `npm install`.
3. Generate Prisma client: `npm run db:generate`.
4. Start PostgreSQL: `docker compose up -d db`.
5. Apply the initial schema: `npm run db:migrate -- --name init`.
6. Start the API and web app: `npm run dev`.

The web app is at http://localhost:5173, the API at http://localhost:4000, Swagger UI at http://localhost:4000/api/v1/docs, and the health checks at http://localhost:4000/api/v1/health and http://localhost:4000/api/v1/health/system.

To run all services in containers (`web`, `api`, `worker`, `db`, `rabbitmq`), use `docker compose up -d --build`. The database data persists in the `postgres_data` volume.

## Testing & Verification

- Lint all workspaces: `npm run lint`
- Build all workspaces: `npm run build`
- Run backend & frontend tests: `npm test`

## Structure

- `apps/web`: React frontend and Vite development server.
- `apps/api`: Express API, Prisma schema, background worker (`src/worker.js`), OpenAPI specification (`src/docs/openapi.js`), and database client.
- `docker-compose.yml`: Persistent PostgreSQL, RabbitMQ, API, background worker, and web services.

## Configuration

See `apps/api/.env.example` for environment variables (`DATABASE_URL`, `ACCESS_TOKEN_SECRET`, `RABBITMQ_URL`, `EMAIL_WEBHOOK_URL`, `EMAIL_FROM`, `GLITCHTIP_DSN`). Never commit `.env` files or production credentials. API responses use `{ success, data }` on success and `{ success, error: { code, message } }` on failure.

## User guide

For a start-to-finish walkthrough of organization and facility setup, equipment records, the energy map, readings, dashboard, forecasting, and optimization, see [the Organization and Facility Manual](docs/organization-and-facility-user-manual.md).

## Milestone 0 — Foundation

The repository has a React/Vite frontend, Express API, Prisma/PostgreSQL connection, structured logging, baseline security middleware, database-aware health endpoint, and a persistent local database volume.

## Milestone 1 — Application shell

The responsive workspace shell includes role-filtered navigation, breadcrumbs, organization and facility selectors, notification and profile panels, reusable UI primitives, and a Settings page. The organization/facility choices and role switcher are explicitly marked as previews. The role switcher only changes frontend navigation; server-side authentication and authorization are not implemented yet. Settings preferences are saved in the current browser and include profile details, time zone, interface density, and notification preferences.

Overview and workspace module routes are available from the sidebar. Product modules display an empty setup state until their planned milestones connect real data. The health indicator checks the API and database and offers a retry when unavailable. On narrow screens, the sidebar becomes a keyboard-accessible navigation drawer and retains organization and facility switching.

## Next milestone

Milestone 2 adds authentication, organization membership, and backend-enforced role and tenant access.
