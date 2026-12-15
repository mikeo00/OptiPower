import { randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { issueAccessToken } from './tokens.js';

export const accessCookieName = 'op_access';
export const refreshCookieName = 'op_refresh';
export const csrfCookieName = 'op_csrf';

const secure = env.NODE_ENV === 'production';
const sameSite = 'lax';
const refreshMaxAge = env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

export function setAuthCookies(res, { userId, sessionId, organizationId, refreshToken }) {
  res.cookie(accessCookieName, issueAccessToken({ userId, sessionId, organizationId }), {
    httpOnly: true, secure, sameSite, path: '/', maxAge: env.ACCESS_TOKEN_TTL_SECONDS * 1000,
  });
  res.cookie(refreshCookieName, refreshToken, {
    httpOnly: true, secure, sameSite, path: '/api/v1/auth', maxAge: refreshMaxAge,
  });
  res.cookie(csrfCookieName, randomBytes(32).toString('base64url'), {
    httpOnly: false, secure, sameSite, path: '/', maxAge: refreshMaxAge,
  });
}

export function setAccessCookie(res, { userId, sessionId, organizationId }) {
  res.cookie(accessCookieName, issueAccessToken({ userId, sessionId, organizationId }), {
    httpOnly: true, secure, sameSite, path: '/', maxAge: env.ACCESS_TOKEN_TTL_SECONDS * 1000,
  });
}

export function clearAuthCookies(res) {
  res.clearCookie(accessCookieName, { httpOnly: true, secure, sameSite, path: '/' });
  res.clearCookie(refreshCookieName, { httpOnly: true, secure, sameSite, path: '/api/v1/auth' });
  res.clearCookie(csrfCookieName, { httpOnly: false, secure, sameSite, path: '/' });
}
