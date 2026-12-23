const { createModelScorer } = require('./modelScorer');

const model = createModelScorer();

function uniqueSkills(skills) {
  const labels = new Map();
  for (const skill of skills ?? []) {
    if (typeof skill !== 'string' || !skill.trim()) continue;
    labels.set(skill.trim().toLowerCase(), skill.trim());
  }
  return labels;
}

function compareSkills(skills, required) {
  const candidate = uniqueSkills(skills);
  const expected = uniqueSkills(required);
  const strengths = [];
  const missingSkills = [];
  for (const [key, name] of expected) {
    if (candidate.has(key)) strengths.push(name);
    else missingSkills.push(name);
  }
  const keywordScore = expected.size ? Math.round(100 * strengths.length / expected.size) : null;
  return { strengths, missingSkills, keywordScore };
}

async function matchCandidateToJob(profile, job, options = {}) {
  const { useAI, userId, scorer = model } = options;
  const keywords = compareSkills(profile.skills, job.skills_required);
  const { strengths, missingSkills, keywordScore } = keywords;
  const aiScore = useAI === true && keywordScore !== null
    ? await scorer.score(userId, profile.skills, job.skills_required)
    : null;
  return {
    jobId: job.id,
    ...keywords,
    matchScore: aiScore === null ? keywordScore : Math.round(0.4 * keywordScore + 0.6 * aiScore),
    aiScore,
    aiAvailable: aiScore !== null,
    reason: keywordScore === null
      ? 'No required skills listed.'
      : `${strengths.length} of ${strengths.length + missingSkills.length} listed skills found.`,
  };
}

// The batch endpoint is local only. One opt-in can trigger at most one call.
async function matchCandidateToJobs(profile, jobs) {
  const results = await Promise.all(jobs.map(job => matchCandidateToJob(profile, job)));
  return results.sort((a, b) => (b.matchScore ?? -1) - (a.matchScore ?? -1));
}

module.exports = { matchCandidateToJob, matchCandidateToJobs, aiEnabled: model.enabled };
