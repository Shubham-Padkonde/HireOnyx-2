const router = require('express').Router();

router.get('/', (req, res) => {
  const commit = process.env.RENDER_GIT_COMMIT;
  const release = process.env.STAGING_TEST_USERS && /^[0-9a-f]{40}$/.test(commit) ? commit.slice(0, 12) : undefined;
  res.json({ status: 'ok', timestamp: new Date().toISOString(), release });
});

module.exports = router;
