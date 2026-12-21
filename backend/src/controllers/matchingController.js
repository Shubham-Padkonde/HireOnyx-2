const pool = require('../db/pool');
const { parseResume, ResumeError } = require('../services/resumeParserService');
const { matchCandidateToJobs, matchCandidateToJob, aiEnabled } = require('../services/aiMatchingService');
const { isUuid, isText, onlyFields, failure } = require('./review.validation');

function validProfile(profile) {
  return onlyFields(profile, ['skills'])
    && Array.isArray(profile.skills) && profile.skills.length <= 128
    && profile.skills.every(skill => isText(skill, 80));
}

async function parseResumeHandler(req, res) {
  if (!req.file) {
    return failure(res, 400, 'Upload one PDF or paste the text.');
  }
  if (res.destroyed) return;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once('close', cancel);
  try {
    const profile = await parseResume(req.file.buffer, controller.signal);
    if (!isText(profile.rawText, 30_000, { multiline: true })) {
      return failure(res, 422, 'PDF contains unsupported control characters. Paste plain text instead.');
    }
    return res.json({ success: true, profile });
  } catch (error) {
    if (controller.signal.aborted) return;
    if (!(error instanceof ResumeError)) throw error;
    return failure(res, 422, error.message);
  } finally {
    res.off('close', cancel);
  }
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
