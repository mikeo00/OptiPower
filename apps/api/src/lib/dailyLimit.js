import { rateLimit } from 'express-rate-limit';
import { errorBody } from './http.js';

// Limits one visitor address and one email address separately, so changing only one of them does not help.
// Every accepted request counts, also a failed or cancelled one: a refund could be abused to send more.
// shortcut: counts live in memory and restart with the API, use a shared store when there are several API containers.
export function dailyLimit(limit, message) {
  const options = {
    windowMs: 24 * 60 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json(errorBody(429, 'DAILY_LIMIT_REACHED', message)),
  };
  return [rateLimit(options), rateLimit({ ...options, keyGenerator: (req) => req.body.email })];
}
