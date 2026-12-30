import { captureException } from '../lib/errorTracker.js';
import { errorBody } from '../lib/http.js';

export function notFoundHandler(_req, res) {
  res.status(404).json(errorBody(404, 'NOT_FOUND', 'Route not found'));
}

// Database and validation errors get a plain message; their own text exposes table and field details.
function publicError(error) {
  if (error?.type === 'entity.parse.failed') return { status: 400, code: 'INVALID_JSON', message: 'The request body is not valid JSON' };
  if (error?.type === 'entity.too.large') return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'The request is too large' };
  if (Number.isInteger(error?.status)) return { status: error.status, code: error.code || 'REQUEST_FAILED', message: error.message };
  if (error?.name === 'ZodError') {
    const issue = error.issues?.[0];
    const field = issue?.path?.join('.');
    return { status: 400, code: 'VALIDATION_ERROR', message: issue ? `${field ? `${field}: ` : ''}${issue.message}` : 'Check the values you entered' };
  }
  if (error?.code === 'P2002') return { status: 409, code: 'CONFLICT', message: 'This record already exists' };
  if (error?.code === 'P2034') return { status: 409, code: 'CONFLICT', message: 'This record was changed at the same time. Try again.' };
  if (error?.code === 'P2025') return { status: 404, code: 'NOT_FOUND', message: 'This record no longer exists' };
  return { status: 500, code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' };
}

export function errorHandler(error, req, res, _next) {
  const { status, code, message } = publicError(error);
  if (status >= 500) captureException(error, { path: req?.originalUrl?.split('?')[0], method: req?.method, requestId: req?.id });
  res.status(status).json(errorBody(status, code, message));
}
