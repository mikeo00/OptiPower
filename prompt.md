# OptiPower — Full-Stack Development Master Plan

## Project Overview

Build **OptiPower**, a modern, interactive, multi-tenant energy management and optimization platform.

OptiPower allows organizations to monitor, analyze, forecast, and optimize their energy consumption across multiple facilities.

Target customers include:
- Factories
- Hotels
- Hospitals
- Commercial buildings
- Industrial facilities

The platform should support different energy sources and assets:
- Electricity grid
- Solar panels
- Battery storage systems
- Diesel generators
- Energy meters and sensors

The application should provide meaningful energy insights, consumption forecasting, optimization recommendations, alerts, reports, and facility-level management.

This must be a real, functional full-stack application, not merely a static UI prototype.

---

# 1. Technical Architecture

### Frontend
- React
- Vite
- JavaScript
- Tailwind CSS
- Reusable component architecture
- React Router
- TanStack Query for server state
- Zustand for client-side state where appropriate
- Recharts for data visualization
- React Flow for interactive energy-system diagrams
- dnd-kit for drag-and-drop functionality
- Framer Motion for animations
- Socket.IO Client for real-time functionality when needed

### Backend
- Node.js
- Express.js
- PostgreSQL
- Prisma ORM
- Zod validation
- Helmet
- CORS
- Pino structured logging
- OpenAPI specification
- Swagger UI
- Socket.IO
- RabbitMQ
- One background worker

### Infrastructure
- AWS EC2
- Docker and Docker Compose
- Nginx reverse proxy
- PostgreSQL persistent storage using EBS
- RabbitMQ
- AWS S3 for backups
- AWS Systems Manager Parameter Store
- CloudWatch
- GlitchTip for error tracking

### Architectural Principles
- Modular monolith rather than microservices.
- Multi-tenant architecture.
- Role-based access control.
- Tenant isolation at the backend and database-access layers.
- Reusable frontend components.
- Separation of business logic, controllers, routes, and data-access logic.
- Keep infrastructure simple enough for one developer to maintain.
- Avoid unnecessary AWS services and infrastructure costs.

---

# 2. User Roles and Permissions

Implement the following roles:

### Owner
- Full organization access.
- Manage organization settings.
- Invite and remove users.
- Manage subscriptions and facilities.
- View all analytics and reports.
- Configure energy assets.
- Access optimization settings.

### Manager
- Manage assigned facilities.
- Monitor energy consumption.
- View reports and forecasts.
- Manage operational alerts.
- Review optimization recommendations.

### Analyst
- Access energy analytics.
- View historical consumption.
- Analyze forecasts.
- Compare facilities.
- Generate reports.

### Technician
- View assigned facilities and assets.
- Monitor equipment status.
- Review technical alerts.
- Update maintenance status.

### Support
- Access authorized support information.
- View relevant operational logs.
- Assist with customer issues.
- No unrestricted access to tenant data.

Permissions must be enforced on the backend, not just hidden in the frontend.

---

# MILESTONE 0 — Project Inspection and Foundation

Before implementing anything:

1. Inspect the existing repository.
2. Understand the current directory structure.
3. Identify existing functionality.
4. Identify incomplete features and technical debt.
5. Inspect existing dependencies.
6. Identify existing API endpoints and database schemas.
7. Preserve working code wherever possible.
8. Create a development plan based on the existing repository.

### Tasks
- Establish frontend/backend boundaries.
- Configure environment variables.
- Configure Docker Compose.
- Configure PostgreSQL.
- Configure Prisma.
- Configure Express.
- Configure React and Vite.
- Configure ESLint.
- Configure Pino.
- Configure Zod.
- Configure Helmet.
- Configure CORS.
- Establish a consistent API response format.
- Configure centralized error handling.
- Establish database migrations.

### Deliverables
- Working React frontend.
- Working Express backend.
- Working PostgreSQL connection.
- Docker Compose development environment.
- Health-check endpoint.
- Environment configuration template.
- Initial documentation.

### Acceptance Criteria
- Frontend starts successfully.
- Backend starts successfully.
- Database connection works.
- Docker Compose starts all required services.
- No secrets are committed to Git.

---

# MILESTONE 1 — UI/UX Design System and Application Shell

Build a polished, professional SaaS interface.

The visual direction should resemble modern enterprise analytics software.

### Design Direction
- Clean, modern, professional.
- Primarily light interface with dark text.
- Energy-inspired green accents.
- Neutral backgrounds.
- Subtle borders and shadows.
- Consistent spacing.
- Responsive layouts.
- Clear visual hierarchy.
- Smooth transitions.
- Avoid excessive gradients and unnecessary decoration.

### Tasks

**1. Application Layout**
- Create a persistent sidebar.
- Create a top navigation bar.
- Add organization selector.
- Add facility selector.
- Add user profile dropdown.
- Add notifications panel.
- Add breadcrumbs.
- Add responsive mobile navigation.

**2. Sidebar Navigation**

Include:
- Overview
- Facilities
- Energy Monitoring
- Assets
- Forecasting
- Optimization
- Reports
- Notifications
- Support
- Settings

Navigation should depend on user permissions.

**3. Design System**

Create reusable:
- Buttons
- Inputs
- Selects
- Dropdowns
- Modals
- Drawers
- Tooltips
- Cards
- Tables
- Tabs
- Badges
- Toast notifications
- Loading skeletons
- Empty states
- Confirmation dialogs

**4. Interaction**

Implement:
- Hover states.
- Click feedback.
- Smooth navigation.
- Modal transitions.
- Expandable sections.
- Keyboard accessibility.
- Loading indicators.
- Error states.

### Acceptance Criteria
- Consistent visual design across pages.
- Responsive layout.
- Reusable components.
- Functional navigation.
- No dead buttons or decorative controls pretending to work.

---

# MILESTONE 2 — Authentication and Multi-Tenancy

Implement secure authentication and organization isolation.

### Tasks

**Authentication**
- Registration.
- Login.
- Logout.
- Password hashing.
- Access-token authentication.
- Refresh-token rotation.
- Session management.
- Password reset flow.
- Protected frontend routes.

**Organizations**
- Create organizations.
- Organization settings.
- Organization membership.
- Invite users.
- Accept invitations.
- Remove users.
- Switch between organizations.

**Multi-Tenancy**
- Assign users to organizations.
- Associate facilities with organizations.
- Associate energy assets with facilities.
- Enforce tenant isolation.
- Prevent cross-tenant data access.
- Implement centralized tenant middleware.

**RBAC**
- Implement Owner, Manager, Analyst, Technician, and Support permissions.
- Create centralized permission checks.
- Restrict API endpoints.
- Restrict frontend navigation and actions.

### Acceptance Criteria
- Users can authenticate.
- Organizations can be created.
- Users can belong to organizations.
- Permissions work correctly.
- Cross-tenant access is prevented.
- Unauthorized requests return appropriate HTTP status codes.

---

# MILESTONE 3 — Interactive Overview Dashboard

This is one of the most important milestones.

Build an interactive energy-management dashboard.

### Dashboard Widgets

Implement widgets for:

- Total energy consumption.
- Current power demand.
- Energy costs.
- Renewable energy contribution.
- Grid dependency.
- Battery charge level.
- Carbon emissions.
- Active alerts.
- Energy efficiency score.
- Predicted energy consumption.

### Interactive Charts

Implement:
- Hourly energy consumption.
- Daily consumption.
- Weekly consumption.
- Monthly consumption.
- Energy cost trends.
- Renewable versus grid energy.
- Historical versus predicted consumption.
- Facility comparisons.

### Advanced Dashboard Interactions

**Drag-and-Drop Dashboard**

Users should be able to:
- Drag dashboard widgets.
- Rearrange widgets.
- Resize widgets.
- Add widgets.
- Remove widgets.
- Restore default layouts.
- Save their dashboard layout.
- Have different layouts per user.

Persist layouts in the backend.

**Filters**
- Date range selector.
- Facility selector.
- Energy-source selector.
- Time-period selector.

Charts must update based on selected filters.

**Chart Interactions**
- Hover tooltips.
- Clickable data points where useful.
- Zooming or range selection where appropriate.
- Legends that toggle individual data series.
- Comparison modes.

### Acceptance Criteria
- Dashboard data comes from the API.
- Widgets can be rearranged.
- Layouts persist after refreshing.
- Filters affect the displayed data.
- Charts work with realistic datasets.
- Loading, empty, and error states are implemented.

---

# MILESTONE 4 — Facility Management

Implement complete facility management.

### Tasks

**Facility CRUD**
- Create facilities.
- Edit facilities.
- Delete facilities with confirmation.
- View facility details.
- Assign managers and technicians.

**Facility Information**
- Facility name.
- Address.
- Facility type.
- Building area.
- Operating schedule.
- Energy tariff.
- Grid connection information.
- Time zone.

**Facility Dashboard**

Each facility should have its own dashboard containing:
- Current consumption.
- Energy costs.
- Energy assets.
- Consumption history.
- Alerts.
- Forecasts.
- Efficiency indicators.

**Interactive Facility Management**
- Search facilities.
- Filter by facility type.
- Sort facilities.
- Display facilities as cards or tables.
- Switch between views.
- Display facility locations on a map.

### Acceptance Criteria
- Full CRUD functionality.
- Facility data is tenant-isolated.
- Facility dashboards display facility-specific data.
- Search and filters work.

---

# MILESTONE 5 — Energy Assets and Interactive Energy Diagrams

This milestone should make OptiPower visually distinctive.

Implement an interactive energy-system editor.

### Energy Asset Types
- Grid connection.
- Solar panels.
- Battery storage.
- Diesel generators.
- Energy meters.
- Smart sensors.
- Main electrical distribution.

### Asset Management

Users should be able to:
- Add assets.
- Edit asset properties.
- Remove assets.
- Assign assets to facilities.
- View asset status.
- Configure asset capacities.
- View historical performance.

### Interactive Energy System Editor

Use React Flow.

Create a canvas where users can:

- Drag energy assets from a component sidebar.
- Drop assets onto the canvas.
- Connect assets using visual edges.
- Move nodes freely.
- Zoom and pan.
- Select individual assets.
- Open an asset configuration panel.
- Delete connections.
- Rearrange the energy system.
- Save and reload diagrams.

### Example Energy Flow

Grid → Main Distribution → Factory

Solar Panels → Main Distribution

Battery → Main Distribution

Generator → Main Distribution

The editor should visually represent the facility's energy infrastructure.

### Energy Flow Visualization

- Show energy direction.
- Display power values on connections.
- Animate active energy flows.
- Use different visual indicators for energy sources.
- Display disconnected or inactive assets.
- Highlight faults and warnings.
- Show battery charge levels.

### Important

The diagram must represent actual configured relationships and available measurements. Do not invent real-time values.

Persist:
- Node positions.
- Node types.
- Node configuration.
- Connections.
- Facility association.

### Acceptance Criteria
- Drag-and-drop works.
- Connections can be created and deleted.
- Asset configurations persist.
- Diagrams reload correctly.
- Energy flows are derived from available data.

---

# MILESTONE 6 — Energy Monitoring and Real-Time Data

Implement energy monitoring.

### Tasks

**Data Management**
- Record energy consumption.
- Record power demand.
- Record voltage and current where available.
- Record renewable production.
- Record battery state of charge.
- Record grid imports and exports.
- Associate measurements with assets and facilities.

**Monitoring Dashboard**
- Live consumption.
- Historical consumption.
- Energy source breakdown.
- Facility comparisons.
- Asset-level monitoring.
- Abnormal consumption detection.

**Real-Time Functionality**
- Implement Socket.IO.
- Broadcast relevant measurement updates.
- Update dashboard widgets.
- Update energy-flow visualizations.
- Send relevant notifications.
- Implement reconnect behavior.

### Data Sources

Prepare an abstraction layer for:
- Actual sensor integrations.
- Simulated development data.
- External energy APIs.

Do not tightly couple the frontend to a particular data provider.

### Acceptance Criteria
- Measurements are stored.
- Historical queries work.
- Realtime updates work where supported.
- Simulated data is clearly identified.
- Disconnected sensors are not represented as healthy.

---

# MILESTONE 7 — Forecasting

Implement energy consumption forecasting.

### Tasks
- Create forecasting module.
- Retrieve historical consumption.
- Prepare datasets.
- Implement forecasting service.
- Generate hourly forecasts.
- Generate daily forecasts.
- Compare predictions with actual consumption.
- Calculate forecasting error.
- Store forecasting results.
- Schedule background forecasting jobs through RabbitMQ.

### Visualization
- Historical consumption line.
- Predicted consumption line.
- Confidence intervals where supported.
- Forecasted peak demand.
- Forecasted energy costs.
- Actual versus predicted comparison.

### Important
Design the backend so forecasting algorithms can be replaced or improved without rewriting the application.

Do not present dummy forecasts as actual ML predictions.

Clearly distinguish:
- Simulated forecasts.
- Baseline forecasts.
- Actual model-generated predictions.

### Acceptance Criteria
- Forecasting jobs execute asynchronously.
- Results are stored.
- Forecasts are facility-specific.
- Charts display historical and predicted values separately.

---

# MILESTONE 8 — Energy Optimization Engine

Implement energy optimization functionality.

### Objectives
- Reduce energy costs.
- Improve renewable energy utilization.
- Reduce peak demand.
- Optimize battery charging and discharging.
- Optimize generator usage.
- Consider grid electricity pricing.
- Consider operational constraints.

### Tasks

**Optimization Inputs**
- Energy demand.
- Electricity prices.
- Solar generation forecasts.
- Battery capacity.
- Battery state of charge.
- Battery charge/discharge limits.
- Generator constraints.
- Facility operating requirements.

**Optimization Process**
- Retrieve relevant data.
- Validate optimization constraints.
- Execute optimization.
- Generate recommendations.
- Calculate estimated savings.
- Store results.
- Execute optimization jobs asynchronously.

**Optimization Dashboard**
- Recommended operating schedule.
- Current versus optimized energy costs.
- Expected savings.
- Battery charging schedule.
- Generator operating schedule.
- Renewable energy utilization.
- Peak demand reduction.

**Interactive Controls**
- Adjust optimization objectives.
- Configure energy tariffs.
- Modify operational constraints.
- Compare optimization scenarios.
- Run optimization manually.
- Review recommendations.
- Approve or reject recommendations.

Do not automatically control real equipment. Initially, optimization should generate recommendations and simulated schedules.

### Acceptance Criteria
- Optimization uses explicit constraints.
- Results are explainable.
- Recommendations are stored.
- Estimated savings are calculated from stated assumptions.
- Optimization execution does not block API requests.

---

# MILESTONE 9 — Notifications and Alert Management

Implement an alerting system.

### Alert Categories
- High energy consumption.
- Unusual demand.
- Equipment failure.
- Battery low charge.
- Generator problems.
- Sensor disconnection.
- Forecasted peak demand.
- Optimization recommendations.

### Tasks
- Create alerts.
- Assign severity.
- Associate alerts with facilities and assets.
- Mark alerts as read.
- Acknowledge alerts.
- Resolve alerts.
- Filter notifications.
- Store notification history.
- Implement realtime notifications.
- Send email notifications through an external provider.

### Acceptance Criteria
- Alerts are stored.
- Users receive only authorized notifications.
- Alert status persists.
- Realtime notifications work.
- Email delivery failures are handled.

---

# MILESTONE 10 — Reports and Analytics

Implement reporting functionality.

### Tasks
- Energy consumption reports.
- Energy cost reports.
- Facility comparison reports.
- Renewable energy reports.
- Carbon emissions reports.
- Forecasting reports.
- Optimization reports.

### Features
- Date-range filtering.
- Facility filtering.
- Chart-based summaries.
- Tables.
- PDF exports.
- CSV exports.
- Scheduled report generation.
- Background report processing.

### Acceptance Criteria
- Reports use actual stored data.
- Users can export reports.
- Long-running reports execute asynchronously.
- Access permissions are respected.

---

# MILESTONE 11 — Support Chat and Operational Management

### Tasks
- Implement support conversations.
- Create support tickets.
- Assign tickets.
- Track ticket status.
- Add messages.
- Implement realtime message updates.
- Store conversation history.
- Restrict support access appropriately.

### Acceptance Criteria
- Conversations persist.
- Messages are tenant-aware.
- Ticket status works.
- Realtime messaging works.

---

# MILESTONE 12 — Security, API Documentation and Quality

### Security
- Helmet.
- CORS configuration.
- Authentication.
- RBAC.
- Tenant isolation.
- Zod validation.
- Rate limiting.
- Secure password handling.
- Secure refresh-token handling.
- SQL injection prevention.
- Input sanitization where appropriate.
- Audit logging.
- Secure environment configuration.

### API Documentation
- OpenAPI specification.
- Swagger UI.
- Document endpoints.
- Document request and response schemas.
- Document authentication.
- Document error responses.
- Keep API documentation synchronized with implementation.

### Logging and Monitoring
- Pino structured logs.
- GlitchTip error tracking.
- CloudWatch logs.
- Health checks.
- Background-job failure tracking.
- Basic system monitoring.

### Testing
- Backend unit tests.
- API integration tests.
- Authentication tests.
- Tenant isolation tests.
- RBAC tests.
- Frontend component tests.
- Critical user-flow tests.
- Background-job tests.

### Code Quality
- ESLint.
- Consistent naming.
- Reusable components.
- Centralized error handling.
- No unnecessary duplication.
- No hardcoded production secrets.

### Acceptance Criteria
- Critical APIs have tests.
- Tenant isolation is tested.
- API documentation is available.
- Errors are logged.
- Security middleware is configured correctly.

---

# MILESTONE 13 — Deployment and Production Readiness

Deploy using a single EC2 instance initially.

### Docker Compose Services
- Nginx.
- React frontend (built static assets).
- Express backend.
- PostgreSQL.
- RabbitMQ.
- Background worker.

### AWS Infrastructure
- EC2.
- EBS persistent storage.
- S3 backups.
- Systems Manager Parameter Store.
- CloudWatch.

### Tasks
- Configure production Dockerfiles.
- Configure Nginx.
- Configure HTTPS.
- Configure environment variables.
- Configure database persistence.
- Configure PostgreSQL backups.
- Configure container restart policies.
- Configure basic monitoring.
- Configure deployment scripts.
- Configure database migrations.
- Document backup restoration.
- Document deployment and rollback procedures.

### Deployment Goals
- Keep infrastructure inexpensive.
- Avoid multiple EC2 instances initially.
- Avoid unnecessary managed services.
- Ensure persistent database storage.
- Ensure backups can be restored.
- Make deployment repeatable.

---

# 3. Development Rules

These rules are mandatory throughout the project.

1. Do not attempt to implement all milestones simultaneously.
2. Complete one milestone at a time.
3. Inspect existing code before modifying it.
4. Never overwrite working functionality without understanding its purpose.
5. Use reusable React components.
6. Keep backend modules independent and organized.
7. Keep business logic out of Express controllers.
8. Use Zod for request validation.
9. Use Prisma migrations for database changes.
10. Never trust frontend permissions.
11. Never allow cross-tenant data access.
12. Never use hardcoded mock data in production.
13. Development seed data must be clearly separated from production data.
14. Never create decorative controls that do nothing.
15. Every interactive element must have a defined behavior.
16. Include loading, error, empty, and success states.
17. Avoid unnecessary dependencies.
18. Avoid unnecessary AWS infrastructure.
19. Optimize for maintainability by one developer.
20. Do not claim a feature is completed without testing it.

---

# 4. Milestone Execution Protocol

For every milestone:

**Step 1 — Inspection**
- Inspect relevant existing files.
- Identify dependencies.
- Identify affected database models.
- Identify affected API endpoints.
- Identify possible regressions.

**Step 2 — Planning**
- Break the milestone into smaller tasks.
- Identify implementation order.
- Identify frontend and backend dependencies.

**Step 3 — Implementation**
- Implement backend functionality.
- Implement database changes.
- Implement frontend functionality.
- Connect frontend and backend.
- Implement error handling.

**Step 4 — Testing**
- Run relevant tests.
- Test actual user interactions.
- Test API responses.
- Test authorization.
- Test database persistence.
- Fix discovered issues.

**Step 5 — Documentation**
- Update README.
- Update API documentation.
- Document environment variables.
- Document completed functionality.

**Step 6 — Completion Report**

At the end of each milestone, report:
- Completed tasks.
- Files created.
- Files modified.
- Dependencies added.
- Database changes.
- Tests executed.
- Known issues.
- Remaining tasks.

Do not start the next milestone until the current milestone has passed its acceptance criteria.

---

# 5. Final Product Vision

OptiPower should feel like a polished, interactive enterprise energy-management platform.

The most important visual experiences are:

1. A customizable drag-and-drop analytics dashboard.
2. Interactive facility dashboards.
3. A visual energy-system editor with draggable assets and connections.
4. Animated energy-flow diagrams.
5. Interactive consumption and forecasting charts.
6. An optimization interface where users can modify constraints and compare scenarios.
7. Real-time notifications and operational status.

The platform must be functional, responsive, secure, and maintainable.

**Priority:** Build a reliable and impressive core product before implementing every advanced feature.

Start with Milestone 0. Do not skip ahead or generate the entire application in one attempt.
