export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'OptiPower API',
    version: '1.0.0',
    description:
      'Multi-tenant energy management, real-time monitoring, forecasting, optimization, alerting, reporting, and support API.',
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
        properties: {
          success: { type: 'boolean', example: true },
          data: { type: 'object' },
        },
      },
      ErrorEnvelope: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string', example: 'Invalid request payload' },
            },
          },
        },
      },
    },
    responses: {
      Unauthorized: {
        description: 'Authentication required or session expired',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
      },
      Forbidden: {
        description: 'RBAC role or CSRF/tenant check failed',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
      },
      NotFound: {
        description: 'Resource not found within active tenant',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
      },
      RateLimited: {
        description: 'Too many requests',
        content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
      },
    },
  },
  security: [{ cookieAuth: [] }, { bearerAuth: [] }],
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Database and API liveness check',
        security: [],
        responses: { 200: { description: 'Service healthy' }, 503: { description: 'Database unavailable' } },
      },
    },
    '/health/system': {
      get: {
        tags: ['Health'],
        summary: 'System metrics, DB latency, and 24h failed background jobs',
        responses: { 200: { description: 'System telemetry' }, 401: { $ref: '#/components/responses/Unauthorized' } },
      },
    },
    '/auth/register': {
      post: {
        tags: ['Authentication'],
        summary: 'Register a new user and organization',
        security: [],
        responses: { 201: { description: 'Registered' }, 400: { description: 'Validation error' } },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Authentication'],
        summary: 'Authenticate user and issue session cookies',
        security: [],
        responses: { 200: { description: 'Authenticated' }, 401: { $ref: '#/components/responses/Unauthorized' } },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Authentication'],
        summary: 'Rotate refresh token and issue new access token',
        security: [],
        responses: { 200: { description: 'Refreshed' }, 401: { $ref: '#/components/responses/Unauthorized' } },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Authentication'],
        summary: 'Revoke current session',
        responses: { 200: { description: 'Logged out' } },
      },
    },
    '/organizations': {
      get: { tags: ['Organizations'], summary: 'List user organizations', responses: { 200: { description: 'Organizations' } } },
      post: { tags: ['Organizations'], summary: 'Create organization', responses: { 201: { description: 'Created' } } },
    },
    '/dashboard/overview': {
      get: { tags: ['Dashboard'], summary: 'Get filtered dashboard KPIs and charts', responses: { 200: { description: 'Overview data' } } },
    },
    '/facilities': {
      get: { tags: ['Facilities'], summary: 'List tenant facilities', responses: { 200: { description: 'Facilities' } } },
      post: { tags: ['Facilities'], summary: 'Create facility (OWNER, MANAGER)', responses: { 201: { description: 'Created' }, 403: { $ref: '#/components/responses/Forbidden' } } },
    },
    '/assets': {
      get: { tags: ['Assets'], summary: 'List energy assets', responses: { 200: { description: 'Assets' } } },
      post: { tags: ['Assets'], summary: 'Create energy asset', responses: { 201: { description: 'Created' } } },
    },
    '/monitoring/overview': {
      get: { tags: ['Monitoring'], summary: 'Get live & historical energy measurements', responses: { 200: { description: 'Monitoring data' } } },
    },
    '/monitoring/measurements': {
      post: { tags: ['Monitoring'], summary: 'Ingest measurement & detect anomalies', responses: { 201: { description: 'Recorded' }, 409: { description: 'Asset offline/fault' } } },
    },
    '/forecasting': {
      get: { tags: ['Forecasting'], summary: 'List forecast runs and algorithms', responses: { 200: { description: 'Forecast runs' } } },
    },
    '/forecasting/run': {
      post: { tags: ['Forecasting'], summary: 'Queue asynchronous forecast job', responses: { 202: { description: 'Queued' }, 403: { $ref: '#/components/responses/Forbidden' } } },
    },
    '/optimization': {
      get: { tags: ['Optimization'], summary: 'List optimization runs and recommendations', responses: { 200: { description: 'Optimization runs' } } },
    },
    '/optimization/run': {
      post: { tags: ['Optimization'], summary: 'Queue asynchronous optimization job', responses: { 202: { description: 'Queued' }, 400: { description: 'Invalid constraints' } } },
    },
    '/optimization/recommendations/{recommendationId}': {
      patch: { tags: ['Optimization'], summary: 'Approve or reject optimization recommendation', responses: { 200: { description: 'Updated' }, 404: { $ref: '#/components/responses/NotFound' } } },
    },
    '/alerts': {
      get: { tags: ['Alerts'], summary: 'List and filter alerts', responses: { 200: { description: 'Alerts' } } },
      post: { tags: ['Alerts'], summary: 'Create alert & attempt email notification', responses: { 201: { description: 'Created' } } },
    },
    '/alerts/{alertId}/acknowledge': {
      patch: { tags: ['Alerts'], summary: 'Acknowledge alert', responses: { 200: { description: 'Acknowledged' } } },
    },
    '/alerts/{alertId}/resolve': {
      patch: { tags: ['Alerts'], summary: 'Resolve alert', responses: { 200: { description: 'Resolved' } } },
    },
    '/reports': {
      get: { tags: ['Reports'], summary: 'List generated reports and schedules', responses: { 200: { description: 'Reports' } } },
    },
    '/reports/generate': {
      post: { tags: ['Reports'], summary: 'Queue asynchronous report generation', responses: { 202: { description: 'Queued' } } },
    },
    '/reports/{reportId}/export': {
      get: {
        tags: ['Reports'],
        summary: 'Export completed report as CSV or PDF',
        parameters: [{ name: 'format', in: 'query', schema: { type: 'string', enum: ['csv', 'pdf'] } }],
        responses: { 200: { description: 'File download' } },
      },
    },
    '/support/tickets': {
      get: { tags: ['Support'], summary: 'List tenant support tickets', responses: { 200: { description: 'Tickets' } } },
      post: { tags: ['Support'], summary: 'Create support ticket', responses: { 201: { description: 'Created' } } },
    },
    '/support/tickets/{ticketId}/messages': {
      post: { tags: ['Support'], summary: 'Add message to support ticket', responses: { 201: { description: 'Message added' } } },
    },
    '/audit-logs': {
      get: { tags: ['Audit'], summary: 'List organization audit logs (OWNER, MANAGER, SUPPORT)', responses: { 200: { description: 'Audit logs' }, 403: { $ref: '#/components/responses/Forbidden' } } },
    },
  },
};
