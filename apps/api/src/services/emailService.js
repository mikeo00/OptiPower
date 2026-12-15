import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

export async function sendAlertEmail({ to, subject, text, metadata = {} }) {
  if (!to) {
    return { status: 'SKIPPED', error: null };
  }
  if (!env.EMAIL_WEBHOOK_URL) {
    return { status: 'SKIPPED', error: 'External email provider (EMAIL_WEBHOOK_URL) is not configured' };
  }

  try {
    const controller = new globalThis.AbortController();
    const timeout = globalThis.setTimeout(() => controller.abort(), 5000);
    const response = await globalThis.fetch(env.EMAIL_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to,
        subject,
        text,
        metadata,
      }),
      signal: controller.signal,
    });
    globalThis.clearTimeout(timeout);

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      return {
        status: 'FAILED',
        error: `Email provider returned HTTP ${response.status}${errorText ? `: ${errorText.slice(0, 140)}` : ''}`,
      };
    }

    return { status: 'SENT', error: null };
  } catch (err) {
    logger.warn({ err, to, subject }, 'Alert email delivery failed');
    return {
      status: 'FAILED',
      error: err.message || 'Email delivery request failed',
    };
  }
}
