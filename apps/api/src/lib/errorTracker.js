import { env } from '../config/env.js';
import { logger } from './logger.js';

function parseDsn(dsn) {
  try {
    const url = new globalThis.URL(dsn);
    const projectId = url.pathname.replace(/^\/+/, '');
    const publicKey = url.username;
    if (!projectId || !publicKey) return null;
    return {
      endpoint: `${url.protocol}//${url.host}/api/${projectId}/store/`,
      authHeader: `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=optipower-api/1.0`,
    };
  } catch {
    return null;
  }
}

export async function captureException(error, context = {}) {
  logger.error({ err: error, ...context }, error?.message || 'Unhandled server error');

  if (!env.GLITCHTIP_DSN) return;
  const target = parseDsn(env.GLITCHTIP_DSN);
  if (!target) return;

  try {
    const controller = new globalThis.AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 3000);
    await globalThis.fetch(target.endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-sentry-auth': target.authHeader,
      },
      body: JSON.stringify({
        platform: 'node',
        level: 'error',
        environment: env.NODE_ENV,
        message: error?.message || 'Unhandled error',
        extra: context,
        exception: {
          values: [
            {
              type: error?.name || 'Error',
              value: error?.message || 'Unknown error',
            },
          ],
        },
        timestamp: Math.floor(Date.now() / 1000),
      }),
      signal: controller.signal,
    });
    globalThis.clearTimeout(timer);
  } catch (err) {
    logger.warn({ err }, 'Failed sending error event to GlitchTip');
  }
}
