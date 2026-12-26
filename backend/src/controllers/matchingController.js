const pool = require('../db/pool');
const { parseResume, parseResumeText } = require('../services/resumeParserService');
const { matchCandidateToJobs, matchCandidateToJob, aiEnabled } = require('../services/aiMatchingService');
const { isUuid, isText, onlyFields, failure } = require('./review.validation');

function validProfile(profile) {
  return onlyFields(profile, ['skills'])
    && Array.isArray(profile.skills) && profile.skills.length <= 128
    && profile.skills.every(skill => isText(skill, 80));
}

async function parseResumeHandler(req, res, signal) {
  const queue = req.app.locals.pdfQueue;
  const { rawText, skills } = await require('../services/telemetry').traced('pdf.skills', async () =>
    queue ? parseResumeText(await queue.run('skills', req.file.buffer, signal)) : parseResume(req.file.buffer, signal));
  if (!isText(rawText, 30_000, { multiline: true })) {
    return failure(res, 422, 'PDF contains unsupported control characters. Export a new copy.');
  }
  return res.json({ success: true, profile: { skills } });
}

function matchHandler(single) {
  return async (req, res) => {
    const fields = ['profile', 'useAI', single ? 'jobId' : 'jobIds'];
    const { profile, jobId, jobIds, useAI = false } = req.body ?? {};
    const ids = single ? [jobId] : jobIds;
    if (!onlyFields(req.body, fields) || !validProfile(profile) || typeof useAI !== 'boolean' || (!single && useAI)
      || !Array.isArray(ids) || !ids.length || ids.length > 50
      || !ids.every(isUuid)) {
      return failure(res, 400, 'Provide skills and up to 50 job IDs. AI requires one job at a time.');
    }
    if (new Set(ids.map(id => id.toLowerCase())).size !== ids.length) {
      return failure(res, 400, 'Duplicate job IDs.');
    }

    // Never trust job descriptions or skill sets supplied by the seeker.
    const { rows } = await pool.query(
      'SELECT id, skills_required FROM public_jobs WHERE id = ANY($1::uuid[])',
      [ids]
    );
    if (rows.length !== ids.length) {
      return failure(res, 404, 'One or more jobs are unavailable. Refresh the list.');
    }
    if (single) {
      const match = await matchCandidateToJob(profile, rows[0], { userId: req.user.id, useAI });
      return res.json({ success: true, match });
    }
    const matches = await matchCandidateToJobs(profile, rows);
    return res.json({ success: true, matches });
  };
}

function healthHandler(req, res) {
  return res.json({ success: true, aiEnabled });
}

module.exports = {
  parseResumeHandler,
  matchJobsHandler: matchHandler(false),
  matchSingleHandler: matchHandler(true),
  healthHandler,
};
