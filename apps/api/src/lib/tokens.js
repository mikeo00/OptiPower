import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

const issuer = 'optipower-api';
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function createOpaqueToken() {
  return randomBytes(32).toString('base64url');
}

export function hashOpaqueToken(token) {
  return createHmac('sha256', env.ACCESS_TOKEN_SECRET).update(`opaque:${token}`).digest('hex');
}

export function issueAccessToken({ userId, sessionId, organizationId }) {
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const payload = encode({ sub: userId, sid: sessionId, oid: organizationId ?? null, iss: issuer, iat: now, exp: now + env.ACCESS_TOKEN_TTL_SECONDS });
  const signed = `${header}.${payload}`;
  const signature = createHmac('sha256', env.ACCESS_TOKEN_SECRET).update(signed).digest('base64url');
  return `${signed}.${signature}`;
}

export function verifyAccessToken(token) {
  try {
    const [encodedHeader, encodedPayload, signature, extra] = token.split('.');
    if (!encodedHeader || !encodedPayload || !signature || extra !== undefined) return null;
    const expected = createHmac('sha256', env.ACCESS_TOKEN_SECRET).update(`${encodedHeader}.${encodedPayload}`).digest();
    const received = Buffer.from(signature, 'base64url');
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
    const header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (header.alg !== 'HS256' || header.typ !== 'JWT' || payload.iss !== issuer || typeof payload.sub !== 'string' || typeof payload.sid !== 'string' || !Number.isInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    if (payload.oid !== null && typeof payload.oid !== 'string') return null;
    return payload;
  } catch {
    return null;
  }
}
