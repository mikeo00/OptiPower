export function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

export function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

export function success(res, data, status = 200) {
  return res.status(status).json({ success: true, data });
}
