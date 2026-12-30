import * as Sentry from '@sentry/node';
import { logger } from './logger.js';

// Logs the error and sends it to Sentry. Without SENTRY_DSN it is only logged.
export function captureException(error, context = {}, message = error?.message || 'Unhandled server error') {
  logger.error({ err: error, ...context }, message);
  Sentry.captureException(error, { extra: context });
}
