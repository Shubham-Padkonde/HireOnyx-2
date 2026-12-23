import { request } from './api';
import { fileError } from './matching';

export async function parseResume(file, signal) {
  const error = fileError(file);
  if (error) throw new Error(error);
  const body = new FormData();
  body.append('resume', file, 'resume.pdf');
  const { profile } = await request('/api/ai/parse-resume', { method: 'POST', body, signal });
  if (!Array.isArray(profile?.skills)) throw new Error('Could not detect skills in this PDF.');
  return { skills: profile.skills };
}

// Only recognized skills and listing IDs leave the browser for scoring.
// External matching is opt-in for a single role, never for a whole list.
export async function matchJobs(skills, jobIds, signal) {
  const { matches } = await request('/api/ai/match-jobs', {
    method: 'POST',
    body: { profile: { skills }, jobIds, useAI: false },
    signal,
  });
  return new Map(matches.map(match => [match.jobId, match]));
}

export async function matchSingleJob(skills, jobId, useAI, signal) {
  const { match } = await request('/api/ai/match-single', {
    method: 'POST',
    body: { profile: { skills }, jobId, useAI },
    signal,
  });
  return match;
}

export async function canUseAI(signal) {
  const { aiEnabled } = await request('/api/ai/health', { signal });
  return aiEnabled === true;
}
