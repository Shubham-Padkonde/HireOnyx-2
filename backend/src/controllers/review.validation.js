// Shared checks for the job, review and application routes.
function isUuid(value) {
  return typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
}

function validateId(req, res, next, value) {
  if (!isUuid(value)) return failure(res, 400, 'Invalid identifier.');
  next();
}

function onlyFields(body, allowed) {
  return body !== null && typeof body === 'object' && !Array.isArray(body)
    && Object.keys(body).every(key => allowed.includes(key));
}

function isText(value, limit, { multiline = false, optional = false } = {}) {
  if (typeof value !== 'string' || value.length > limit) return false;
  if (!optional && !value.trim()) return false;
  if (!multiline && /[\r\n\t\u2028\u2029]/u.test(value)) return false;
  // PostgreSQL cannot store NUL, and invisible direction changes can
  // misrepresent company names or contact information during review.
  // Cc covers C0, DEL and C1. Only tabs and line breaks are valid in
  // multiline text. Cs catches lone surrogate code points without rejecting emoji.
  return !/(?![\r\n\t])[\p{Cc}\p{Cs}\u202A-\u202E\u2066-\u2069]/u.test(value);
}

function failure(res, status, error) {
  return res.status(status).json({ success: false, error });
}

module.exports = { isUuid, validateId, onlyFields, isText, failure };
