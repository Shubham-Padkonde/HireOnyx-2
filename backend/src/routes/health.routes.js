const router = require('express').Router();

router.get('/', async (req, res) => {
  const { quotas, shared, pdfQueue } = req.app.locals;
  try {
    if (quotas) await shared.call(['PING']);
    if (pdfQueue && !(await pdfQueue.ready())) throw new Error();
  } catch {
    return res.status(503).json({ status: 'unavailable' });
  }
  const commit = process.env.RENDER_GIT_COMMIT;
  // Keep the invited preview's short build label. Public operators can match the full SHA to GitHub.
  const width = process.env.STAGING_TEST_USERS ? 12 : 40;
  const release = /^[0-9a-f]{40}$/.test(commit) ? commit.slice(0, width) : undefined;
  res.json({ status: 'ok', timestamp: new Date().toISOString(), release });
});

module.exports = router;
