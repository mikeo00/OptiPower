const apiBase = '/api/v1';

export class ApiError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function csrfToken() {
  const value = document.cookie.split('; ').find((cookie) => cookie.startsWith('op_csrf='))?.slice('op_csrf='.length);
  return value ? decodeURIComponent(value) : '';
}

async function send(path, options) {
  const method = options.method ?? 'GET';
  const headers = new globalThis.Headers(options.headers ?? {});
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) {
    const token = csrfToken();
    if (token) headers.set('X-CSRF-Token', token);
  }
  return fetch(`${apiBase}${path}`, {
    ...options,
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    credentials: 'include',
  });
}

async function readResponse(response) {
  let body;
  try { body = await response.json(); }
  catch { throw new ApiError('The server returned an unreadable response', { status: response.status }); }
  if (!response.ok || body.success !== true) throw new ApiError(body.error?.message || 'The request could not be completed', { status: response.status, code: body.error?.code });
  return body.data;
}

// A refresh token works once. Without one refresh at a time across tabs, the slower tab would end the session.
let refreshing;
function refreshSession() {
  const run = async () => (await send('/auth/me', {})).ok || (await send('/auth/refresh', { method: 'POST' })).ok;
  if (globalThis.navigator?.locks) return globalThis.navigator.locks.request('optipower-session-refresh', run);
  refreshing ??= run().finally(() => { refreshing = undefined; });
  return refreshing;
}

export async function apiRequest(path, options = {}, mayRefresh = true) {
  let response;
  try { response = await send(path, options); }
  catch { throw new ApiError('Cannot reach the OptiPower service. Check your connection and try again.'); }

  if (response.status === 401 && mayRefresh && !['/auth/login', '/auth/register', '/auth/refresh', '/auth/password-reset/request', '/auth/password-reset/complete'].includes(path)) {
    try {
      if (await refreshSession()) response = await send(path, options);
    } catch { /* Preserve the original unauthorized response below. */ }
  }
  return readResponse(response);
}

export async function apiDownload(path, fallbackFilename) {
  let response;
  try { response = await send(path, {}); }
  catch { throw new ApiError('Cannot reach the OptiPower service. Check your connection and try again.'); }

  if (response.status === 401) {
    try {
      if (await refreshSession()) response = await send(path, {});
    } catch { /* Preserve original 401 */ }
  }
  if (!response.ok) {
    return readResponse(response);
  }
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1] || fallbackFilename;
  const url = globalThis.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  globalThis.URL.revokeObjectURL(url);
  return { filename };
}
