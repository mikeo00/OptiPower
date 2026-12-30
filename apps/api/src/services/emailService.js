import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Resend } from 'resend';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

// Reserved names such as the demo account's never receive email; sending to them would hurt the sender's reputation.
const UNDELIVERABLE = /[.@](local|test|example|invalid|localhost)$|@example\.(com|net|org)$/i;
const ATTEMPTS = 3;
const LONGEST_WAIT_SECONDS = 5;

// Text from people is only sent as plain text: Resend puts template variables into the HTML without escaping them.
export async function sendAlertEmail({ to, subject, text, replyTo, template }) {
  if (!to) {
    return { status: 'SKIPPED', error: null };
  }
  if (!env.RESEND_API_KEY) {
    return { status: 'SKIPPED', error: 'Email (RESEND_API_KEY) is not configured' };
  }
  if (UNDELIVERABLE.test(to)) {
    return { status: 'SKIPPED', error: 'This is a sample address that cannot receive email' };
  }

  const resend = new Resend(env.RESEND_API_KEY);
  // The same key on every attempt, so a retry never delivers the email twice.
  const idempotencyKey = randomUUID();
  let failure;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    let retryAfter;
    try {
      const { data, error, headers } = await resend.emails.send(
        { from: `OptiPower <${env.EMAIL_FROM}>`, to, subject, replyTo, ...(template ? { template } : { text }) },
        { idempotencyKey, signal: globalThis.AbortSignal.timeout(5000) },
      );
      if (!error) {
        logger.info({ emailId: data.id }, 'Email sent');
        return { status: 'SENT', error: null };
      }
      failure = error.message;
      if (error.statusCode && error.statusCode !== 429 && error.statusCode < 500) break;
      retryAfter = Number(headers?.['retry-after']);
    } catch (err) {
      failure = err.message;
    }
    const wait = retryAfter || attempt;
    if (attempt === ATTEMPTS || wait > LONGEST_WAIT_SECONDS) break;
    await sleep(wait * 1000);
  }
  logger.warn({ error: failure }, 'Email delivery failed');
  return { status: 'FAILED', error: (failure || 'Email delivery request failed').slice(0, 200) };
}
