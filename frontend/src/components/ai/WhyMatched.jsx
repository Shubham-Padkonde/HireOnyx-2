import { useEffect, useRef, useState } from 'react';
import { canUseAI, matchSingleJob } from '../../lib/aiMatchingApi';
import MatchBadge from './MatchBadge';

export default function WhyMatched({ skills, jobId }) {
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
      .then(setMatch)
      .catch(() => { if (!signal.aborted) setError('Could not compare skills for this role.'); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    canUseAI(signal).then(setAiEnabled).catch(() => {});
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
      setMatch(result);
      if (!result.aiAvailable) setError('AI unavailable. Showing keyword match only.');
    } catch {
      setError('AI unavailable. Showing keyword match only.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="space-y-2 text-body-sm text-text-secondary" aria-live="polite">
      <MatchBadge match={match} loading={loading} />
      {error && <p>{error}</p>}
      {match?.reason && <p>{match.reason}</p>}
      {match?.matchScore != null && (
        <>
          <p>
            {match.aiAvailable
              ? `40% keyword overlap (${match.keywordScore}%) + 60% AI estimate (${match.aiScore}%), rounded.`
              : 'This percentage shows how many required skills were detected in your PDF.'}
            {' '}For your reference only. Recruiters do not see these scores.
          </p>
          {!!match.strengths?.length && <p><strong>Detected</strong> · {match.strengths.join(', ')}</p>}
          {!!match.missingSkills?.length && <p><strong>Not detected</strong> · {match.missingSkills.join(', ')}</p>}
          {aiEnabled && !requested && (
            <div className="border-t border-border-default pt-3">
              <p className="mb-2">
                Optional AI estimate. Allow HireOnyx to send recognized skill names from your profile and this listing
                to OpenRouter and its model provider. AI estimates can be wrong.
              </p>
              <button type="button" disabled={loading} onClick={requestAI}
                className="font-medium text-primary hover:underline">
                Share skills for this job only
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
