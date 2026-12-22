const { failure } = require('../controllers/review.validation');

// CORS handles OPTIONS before this middleware. Express maps HEAD to GET.
const methods = ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE'];
const uploads = /^\/(?:applications|ai\/parse-resume)\/?$/i;

// Reject unsupported bodies before a parser, queue wake-up or write handler
// handles them. In particular, endpoints with optional JSON must distinguish
// missing bodies from payloads which express.json would silently ignore.
function apiContract(req, res, next) {
  if (!methods.includes(req.method)) return failure(res, 404, 'Route not found.');
  const hasBody = req.get('transfer-encoding') !== undefined || Number(req.get('content-length')) > 0;
  if (!hasBody) return next();
  if (req.method !== 'POST' && req.method !== 'PATCH') {
    return failure(res, 400, 'This request does not accept a body.');
  }
  if ((req.get('content-encoding') ?? 'identity').toLowerCase() !== 'identity') {
    return failure(res, 415, 'Unsupported encoding.');
  }
  if (req.is('application/json')) return next();
  // These handlers still check authorization and quotas before reading one
  // PDF. Their existing field, size, content and PDF-only checks still apply.
  if (req.method === 'POST' && uploads.test(req.path) && req.is('multipart/form-data')) return next();
  return failure(res, 415, 'Unsupported request format.');
}

module.exports = { apiContract, methods };
