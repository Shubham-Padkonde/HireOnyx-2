module.exports = (err, req, res, next) => {
  if (res.headersSent) return next(err);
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
  console.error('Unhandled API error', req.method, req.route?.path || 'unknown route');
  return res.status(500).json({ success: false, error: 'Unable to complete the request.' });
};
