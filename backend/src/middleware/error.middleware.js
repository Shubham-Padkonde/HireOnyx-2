module.exports = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.code === 'QUOTA_UNAVAILABLE') {
    return res.status(503).set('Retry-After', '5').json({ success: false, error: 'Request limits temporarily unavailable.' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, error: 'Request body too large.' });
  }
  if (err.status === 415) {
    return res.status(415).json({ success: false, error: 'Unsupported encoding.' });
  }
  if (err.status === 400 || err.code === '22P02' || err.code === '22021') {
    return res.status(400).json({ success: false, error: 'Invalid request.' });
  }
  // Database error messages, path segments and request bodies can contain personal data.
  console.error(JSON.stringify({ event: 'api.error', request_id: res.get('X-Request-Id') }));
  return res.status(500).json({ success: false, error: 'Unable to complete the request.' });
};
