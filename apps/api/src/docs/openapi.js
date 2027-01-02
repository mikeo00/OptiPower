const ERRORS = {
  400: ['BadRequest', 'VALIDATION_ERROR', 'The request is invalid or no organization is selected', 'email: Invalid email address'],
  401: ['Unauthorized', 'UNAUTHENTICATED', 'Not signed in, or the session expired', 'Sign in to continue'],
  403: ['Forbidden', 'ROLE_FORBIDDEN', 'The role, organization or CSRF check failed', 'Your organization role cannot perform this action'],
  404: ['NotFound', 'NOT_FOUND', 'The record does not exist in the active organization', 'This record no longer exists'],
  409: ['Conflict', 'CONFLICT', 'The request conflicts with the current state', 'This record already exists'],
  429: ['RateLimited', 'RATE_LIMITED', 'Too many requests', 'Too many requests, please try again shortly.'],
  500: ['ServerError', 'INTERNAL_ERROR', 'Unexpected server error', 'An unexpected error occurred'],
  502: ['BadGateway', 'WEATHER_UNAVAILABLE', 'The weather service did not answer', 'Weather data is unavailable'],
  503: ['Unavailable', 'DATABASE_UNAVAILABLE', 'The database or email service is unavailable', 'Database is unavailable'],
};

const PUBLIC = [];
const SIGNED_IN = [{ cookieAuth: [] }, { bearerAuth: [] }];
const SIGNED_IN_WRITE = [{ cookieAuth: [], csrfToken: [] }, { bearerAuth: [] }];
const CSRF_ONLY = [{ csrfToken: [] }];

// [method and path, summary, success status, errors besides 429 and 500, security].
// Without a security entry the route needs a signed-in user with an active organization, so 400, 401 and 403 are added.
const ROUTES = {
  Health: [
    ['GET /health', 'Database and API liveness check', 200, [503], PUBLIC],
    ['GET /health/system', 'System metrics, database latency and failed jobs in the last 24 hours', 200, [401, 503], SIGNED_IN],
  ],
  Authentication: [
    ['POST /auth/register', 'Register a new user and organization', 201, [400, 403, 409], PUBLIC],
    ['POST /auth/login', 'Sign in and set the session cookies', 200, [400, 401, 403], PUBLIC],
    ['POST /auth/refresh', 'Rotate the refresh token and issue a new access token', 200, [401, 403], CSRF_ONLY],
    ['POST /auth/logout', 'End the current session', 200, [403], CSRF_ONLY],
    ['GET /auth/me', 'Get the signed-in user and their organizations', 200, [401], SIGNED_IN],
    ['POST /auth/password-reset/request', 'Ask for a password reset link (3 a day)', 200, [400, 403], PUBLIC],
    ['POST /auth/password-reset/complete', 'Set a new password with a reset token', 200, [400, 403], PUBLIC],
    ['POST /auth/organizations/{organizationId}/switch', 'Change the active organization', 200, [400, 401, 403], SIGNED_IN_WRITE],
  ],
  Contact: [
    ['POST /contact', 'Send a message from the contact page (2 a day)', 200, [400, 403, 503], PUBLIC],
  ],
  Organizations: [
    ['GET /organizations', 'List your organizations', 200, [401], SIGNED_IN],
    ['POST /organizations', 'Create an organization', 201, [400, 401, 403], SIGNED_IN_WRITE],
    ['POST /organizations/invitations/accept', 'Accept an invitation', 200, [400, 401, 403, 409], SIGNED_IN_WRITE],
    ['GET /organizations/{organizationId}', 'Get the organization', 200, [404]],
    ['PATCH /organizations/{organizationId}', 'Rename the organization (OWNER)', 200, []],
    ['GET /organizations/{organizationId}/facilities', 'List the organization\'s facilities', 200, []],
    ['POST /organizations/{organizationId}/facilities', 'Create a facility from a name only (OWNER, MANAGER)', 201, []],
    ['GET /organizations/{organizationId}/members', 'List members (OWNER, MANAGER)', 200, []],
    ['PATCH /organizations/{organizationId}/members/{userId}', 'Change a member\'s role (OWNER)', 200, [404, 409]],
    ['DELETE /organizations/{organizationId}/members/{userId}', 'Remove a member (OWNER)', 200, [404, 409]],
    ['POST /organizations/{organizationId}/workers', 'Create a worker account (OWNER, MANAGER)', 201, [409]],
    ['GET /organizations/{organizationId}/invitations', 'List invitations (OWNER)', 200, []],
    ['POST /organizations/{organizationId}/invitations', 'Invite a person (OWNER)', 201, [409]],
  ],
  Dashboard: [
    ['GET /dashboard/overview', 'Get filtered dashboard figures and charts', 200, [404]],
    ['GET /dashboard/layout', 'Get your saved dashboard layout', 200, []],
    ['PUT /dashboard/layout', 'Save your dashboard layout', 200, []],
    ['DELETE /dashboard/layout', 'Reset your dashboard layout', 200, []],
  ],
  Facilities: [
    ['GET /facilities', 'List facilities', 200, []],
    ['POST /facilities', 'Create a facility (OWNER, MANAGER)', 201, [404]],
    ['GET /facilities/members', 'List people who can be assigned to facilities', 200, []],
    ['GET /facilities/{facilityId}', 'Get a facility', 200, [404]],
    ['PATCH /facilities/{facilityId}', 'Update a facility (OWNER, MANAGER)', 200, [404]],
    ['DELETE /facilities/{facilityId}', 'Delete a facility (OWNER)', 200, [404]],
    ['PUT /facilities/{facilityId}/assignments', 'Set the people assigned to a facility (OWNER, MANAGER)', 200, [404]],
  ],
  Assets: [
    ['GET /assets', 'List energy assets', 200, []],
    ['POST /assets', 'Create an energy asset (OWNER, MANAGER, TECHNICIAN)', 201, [404]],
    ['GET /assets/diagrams/{facilityId}', 'Get a facility\'s energy diagram', 200, [404]],
    ['PUT /assets/diagrams/{facilityId}', 'Save a facility\'s energy diagram (OWNER, MANAGER, TECHNICIAN)', 200, [404]],
    ['GET /assets/{assetId}', 'Get an asset', 200, [404]],
    ['PATCH /assets/{assetId}', 'Update an asset (OWNER, MANAGER, TECHNICIAN)', 200, [404]],
    ['DELETE /assets/{assetId}', 'Delete an asset (OWNER, MANAGER)', 200, [404]],
  ],
  Monitoring: [
    ['GET /monitoring/overview', 'Get live and historical energy measurements', 200, [404]],
    ['POST /monitoring/measurements', 'Record a measurement and check it for anomalies', 201, [404, 409]],
    ['POST /monitoring/simulate', 'Create a simulated measurement (not available in production)', 201, [404]],
  ],
  Forecasting: [
    ['GET /forecasting', 'List forecast runs and algorithms', 200, []],
    ['POST /forecasting/run', 'Queue a forecast (OWNER, MANAGER, ANALYST)', 202, [404]],
    ['GET /forecasting/{runId}', 'Get a forecast run', 200, [404]],
    ['POST /forecasting/{runId}/reconcile', 'Compare a forecast with what was measured', 200, [404]],
  ],
  Optimization: [
    ['GET /optimization', 'List optimization runs and recommendations', 200, []],
    ['POST /optimization/run', 'Queue an optimization (OWNER, MANAGER, ANALYST)', 202, [404, 409]],
    ['GET /optimization/{runId}', 'Get an optimization run', 200, [404]],
    ['PATCH /optimization/recommendations/{recommendationId}', 'Approve, reject or submit a recommendation', 200, [404, 409]],
  ],
  Alerts: [
    ['GET /alerts', 'List and filter alerts', 200, []],
    ['POST /alerts', 'Create an alert (OWNER, MANAGER, TECHNICIAN)', 201, [404]],
    ['POST /alerts/mark-all-read', 'Mark every alert as read', 200, []],
    ['PATCH /alerts/{alertId}/read', 'Mark an alert as read', 200, [404]],
    ['PATCH /alerts/{alertId}/acknowledge', 'Acknowledge an alert', 200, [404, 409]],
    ['PATCH /alerts/{alertId}/resolve', 'Resolve an alert', 200, [404, 409]],
  ],
  Reports: [
    ['GET /reports', 'List reports and schedules', 200, []],
    ['POST /reports/generate', 'Queue a report', 202, [404]],
    ['GET /reports/{reportId}', 'Get a report', 200, [404]],
    ['GET /reports/{reportId}/export', 'Download a completed report as CSV or PDF', 200, [404, 409]],
    ['POST /reports/schedules', 'Create a report schedule', 201, [404]],
    ['DELETE /reports/schedules/{scheduleId}', 'Delete a report schedule (OWNER, MANAGER)', 200, [404]],
    ['POST /reports/schedules/{scheduleId}/run', 'Run a scheduled report now', 202, [404]],
  ],
  Support: [
    ['GET /support/tickets', 'List support tickets', 200, []],
    ['POST /support/tickets', 'Create a support ticket', 201, [404]],
    ['GET /support/tickets/{ticketId}', 'Get a ticket and its messages', 200, [404]],
    ['PATCH /support/tickets/{ticketId}', 'Update a ticket', 200, [404]],
    ['POST /support/tickets/{ticketId}/messages', 'Add a message to a ticket', 201, [404]],
  ],
  Providers: [
    ['GET /providers', 'List electricity providers', 200, []],
    ['GET /providers/dashboard', 'Get the provider dashboard (providers only)', 200, []],
    ['PATCH /providers/supply-assets', 'Update supply assets (providers only)', 200, []],
    ['PATCH /providers/service-areas', 'Update the cities served (providers only)', 200, []],
    ['PATCH /providers/connections/{facilityId}', 'Approve or reject a connection request (providers only)', 200, [404, 409]],
    ['POST /providers/tariffs', 'Create a tariff plan (providers only)', 201, []],
    ['DELETE /providers/tariffs/{planId}', 'Delete a tariff plan (OWNER)', 200, [404, 409]],
    ['POST /providers/invoices', 'Issue an invoice (providers only)', 201, [404, 409]],
    ['PATCH /providers/invoices/{invoiceId}', 'Correct an unpaid invoice and send it again (OWNER, MANAGER)', 200, [404, 409]],
    ['POST /providers/invoices/{invoiceId}/resend', 'Send a reminder for an unpaid invoice (OWNER, MANAGER)', 200, [404, 409]],
    ['POST /providers/invoices/{invoiceId}/void', 'Cancel an invoice (OWNER, MANAGER)', 200, [404, 409]],
    ['GET /providers/my-invoices', 'List invoices sent to your organization', 200, []],
    ['PATCH /providers/invoices/{invoiceId}/pay', 'Mark an invoice as paid (OWNER, MANAGER)', 200, [404, 409]],
    ['POST /providers/notifications', 'Notify connected customers (providers only)', 201, [404]],
  ],
  Weather: [
    ['GET /weather/locations', 'Search for a city', 200, [502]],
    ['GET /weather/estimate-totals', 'Get estimated totals for all facilities', 200, []],
    ['GET /weather/facilities/{facilityId}/estimate', 'Get the weather-based estimate for a facility', 200, [404, 502]],
  ],
  Audit: [
    ['GET /audit-logs', 'List audit logs (OWNER, MANAGER, SUPPORT)', 200, []],
  ],
};

const paths = {};
for (const [tag, routes] of Object.entries(ROUTES)) {
  for (const [route, summary, successStatus, errors, security] of routes) {
    const [method, path] = route.split(' ');
    const statuses = [...(security ? [] : [400, 401, 403]), ...errors, 429, 500];
    const success = path === '/reports/{reportId}/export'
      ? { 'text/csv': { schema: { type: 'string' } }, 'application/pdf': { schema: { type: 'string', format: 'binary' } } }
      : { 'application/json': { schema: { $ref: '#/components/schemas/SuccessEnvelope' } } };
    paths[path] ??= {};
    paths[path][method.toLowerCase()] = {
      tags: [tag],
      summary,
      security: security ?? (method === 'GET' ? SIGNED_IN : SIGNED_IN_WRITE),
      parameters: [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      responses: {
        [successStatus]: { description: 'Success', content: success },
        ...Object.fromEntries(statuses.map((status) => [status, { $ref: `#/components/responses/${ERRORS[status][0]}` }])),
      },
    };
  }
}
paths['/reports/{reportId}/export'].get.parameters.push({ name: 'format', in: 'query', schema: { type: 'string', enum: ['csv', 'pdf'] } });

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'OptiPower API',
    version: '1.0.0',
    description: 'Multi-tenant energy management, monitoring, forecasting, optimization, alerting, reporting, and support API. Every error has the same JSON shape: `success`, and `error` with `status`, `code` and `message`.',
  },
  servers: [{ url: '/api/v1', description: 'API v1' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      cookieAuth: { type: 'apiKey', in: 'cookie', name: 'op_access' },
      csrfToken: { type: 'apiKey', in: 'header', name: 'X-CSRF-Token' },
    },
    schemas: {
      SuccessEnvelope: {
        type: 'object',
        required: ['success', 'data'],
        properties: { success: { type: 'boolean', example: true }, data: { type: 'object' } },
      },
      ErrorEnvelope: {
        type: 'object',
        required: ['success', 'error'],
        properties: {
          success: { type: 'boolean', example: false },
          error: {
            type: 'object',
            required: ['status', 'code', 'message'],
            properties: { status: { type: 'integer', example: 400 }, code: { type: 'string', example: 'VALIDATION_ERROR' }, message: { type: 'string' } },
          },
        },
      },
    },
    responses: Object.fromEntries(Object.entries(ERRORS).map(([status, [name, code, description, message]]) => [name, {
      description,
      content: { 'application/json': {
        schema: { $ref: '#/components/schemas/ErrorEnvelope' },
        example: { success: false, error: { status: Number(status), code, message } },
      } },
    }])),
  },
  paths,
};
