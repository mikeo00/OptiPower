import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { rateLimit } from 'express-rate-limit';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { healthRouter } from './routes/health.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { authRouter } from './routes/auth.js';
import { organizationRouter } from './routes/organizations.js';
import { dashboardRouter } from './routes/dashboard.js';
import { facilitiesRouter } from './routes/facilities.js';
import { assetsRouter } from './routes/assets.js';
import { monitoringRouter } from './routes/monitoring.js';
import { forecastingRouter } from './routes/forecasting.js';
import { optimizationRouter } from './routes/optimization.js';
import { alertsRouter } from './routes/alerts.js';
import { reportsRouter } from './routes/reports.js';
import { supportRouter } from './routes/support.js';
import { auditLogsRouter } from './routes/auditLogs.js';
import { providersRouter } from './routes/providers.js';
import { weatherRouter } from './routes/weather.js';
import { openApiSpec } from './docs/openapi.js';
import { QUEUES, registerLocalJobHandler } from './lib/jobQueue.js';
import { executeForecastRun } from './services/forecastingEngine.js';
import { executeOptimizationRun } from './services/optimizationEngine.js';
import { executeReportJob } from './services/reportService.js';

registerLocalJobHandler(QUEUES.FORECASTING, ({ forecastRunId }, ctx) =>
  executeForecastRun(forecastRunId, ctx)
);
registerLocalJobHandler(QUEUES.OPTIMIZATION, ({ optimizationRunId }, ctx) =>
  executeOptimizationRun(optimizationRunId, ctx)
);
registerLocalJobHandler(QUEUES.REPORTS, ({ reportId }, ctx) =>
  executeReportJob(reportId, ctx)
);

export const app = express();
app.use(helmet());
app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use('/api/v1', rateLimit({
  windowMs: 60 * 1000,
  max: env.NODE_ENV === 'test' ? 10_000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again shortly.' } },
}));
app.use(pinoHttp({
  logger,
  serializers: {
    req(req) { return { id: req.id, method: req.method, url: req.url, remoteAddress: req.remoteAddress, userAgent: req.headers['user-agent'] }; },
    res(res) { return { statusCode: res.statusCode }; },
  },
}));
app.get('/api/v1', (_req, res) => res.json({ success: true, data: { name: 'OptiPower API', version: 'v1', docs: '/api/v1/docs', openapi: '/api/v1/openapi.json' } }));
app.get('/api/v1/openapi.json', (_req, res) => res.json(openApiSpec));
app.use('/api/v1/docs', helmet({ contentSecurityPolicy: false }), swaggerUi.serve, swaggerUi.setup(openApiSpec));
app.use('/api/v1/health', healthRouter);
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/organizations', organizationRouter);
app.use('/api/v1/dashboard', dashboardRouter);
app.use('/api/v1/facilities', facilitiesRouter);
app.use('/api/v1/assets', assetsRouter);
app.use('/api/v1/monitoring', monitoringRouter);
app.use('/api/v1/forecasting', forecastingRouter);
app.use('/api/v1/optimization', optimizationRouter);
app.use('/api/v1/alerts', alertsRouter);
app.use('/api/v1/reports', reportsRouter);
app.use('/api/v1/support', supportRouter);
app.use('/api/v1/audit-logs', auditLogsRouter);
app.use('/api/v1/providers', providersRouter);
app.use('/api/v1/weather', weatherRouter);
app.use(notFoundHandler);
app.use(errorHandler);
