import { useEffect, useRef, useState } from 'react';
import { canUseAI, matchSingleJob } from '../../lib/aiMatchingApi';
import MatchBadge from './MatchBadge';
import '../../styles/application.css';

function SkillList({ heading, skills }) {
  if (!skills?.length) return null;
  return (
    <div>
      <h3>{heading}</h3>
      <ul className="ap-skills-list">
        {skills.map(skill => <li key={skill}>{skill}</li>)}
      </ul>
    </div>
  );
}

function Comparison({ skills, jobId }) {
  const [match, setMatch] = useState(null);
  const [loading, setLoading] = useState(true);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState('');
  const aiRequest = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    matchSingleJob(skills, jobId, false, signal)
      .then(result => { if (!signal.aborted) setMatch(result); })
      .catch(() => { if (!signal.aborted) setError('Could not compare skills for this role.'); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    canUseAI(signal).then(enabled => { if (!signal.aborted) setAiEnabled(enabled); }).catch(() => {});
    return () => {
      controller.abort();
      aiRequest.current?.abort();
    };
  }, [skills, jobId]);

  // Only a deliberate click may trigger an external request. Re-renders, retries
  // and Strict Mode effect replays must never carry consent to another job.
  async function requestAI() {
    if (aiRequest.current) return;
    const controller = new AbortController();
    aiRequest.current = controller;
    setRequested(true);
    setLoading(true);
    try {
      const result = await matchSingleJob(skills, jobId, true, controller.signal);
      if (controller.signal.aborted) return;
      setMatch(result);
      if (!result.aiAvailable) setError('AI unavailable. Showing keyword match only.');
    } catch {
      if (!controller.signal.aborted) setError('AI unavailable. Showing keyword match only.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return (
    <section className="ap-comparison" aria-live="polite" aria-label="How your skills compare">
      <MatchBadge match={match} loading={loading} />
      {error && <p>{error}</p>}
      {match?.reason && <p>{match.reason}</p>}
      {match?.matchScore != null && (
        <>
          <p>
            {match.aiAvailable
              ? `40% keyword overlap (${match.keywordScore}%) + 60% AI estimate (${match.aiScore}%), rounded.`
              : 'This score is the percentage of required skills found in your PDF.'}
            {' '}Only you can see your score.
          </p>
          <SkillList heading="Detected" skills={match.strengths} />
          <SkillList heading="Not detected" skills={match.missingSkills} />
          {aiEnabled && !requested && (
            <div className="ap-consent">
              <h3>Optional AI estimate</h3>
              <p>
                This sends recognized skill names from your profile and this listing to OpenRouter
                and its model provider. AI estimates can be wrong.
              </p>
              <button type="button" disabled={loading} onClick={requestAI} className="ap-btn">
                Share skills for this job only
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// Discard responses and consent whenever the listing or the compared skills change.
export default function WhyMatched({ skills, jobId }) {
  return <Comparison key={JSON.stringify([jobId, skills])} skills={skills} jobId={jobId} />;
}
