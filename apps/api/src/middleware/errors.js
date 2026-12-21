import { captureException } from '../lib/errorTracker.js';
import { logger } from '../lib/logger.js';

export function notFoundHandler(_req, res) {
  res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Route not found' } });
}

export function errorHandler(error, req, res, _next) {
  const status = Number.isInteger(error.status) ? error.status : error?.name === 'ZodError' ? 400 : ['P2002', 'P2034'].includes(error?.code) ? 409 : 500;
  const code = error.code && typeof error.code === 'string' && !['P2002', 'P2034'].includes(error.code) ? error.code : error?.name === 'ZodError' ? 'VALIDATION_ERROR' : status === 409 ? 'CONFLICT' : 'INTERNAL_ERROR';
  if (status >= 500) {
    logger.error({ err: error, path: req?.originalUrl, method: req?.method, requestId: req?.id }, 'Unhandled request error');
    captureException(error, { path: req?.originalUrl, method: req?.method, requestId: req?.id });
  }
  res.status(status).json({
    success: false,
    error: { code, message: status === 500 ? 'An unexpected error occurred' : error.message },
  });
}
