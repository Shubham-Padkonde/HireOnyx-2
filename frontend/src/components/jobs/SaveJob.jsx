import { useEffect, useState } from 'react';
import { Bookmark } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';

export default function SaveJob({ job, onChange, compact = false }) {
  const [saved, setSaved] = useState(job.saved);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [revision, retry] = useState(0);

  useEffect(() => {
    if (typeof job.saved === 'boolean' && !revision) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await api.jobs.saved(job.id, controller.signal);
        if (!controller.signal.aborted) setSaved(response.saved);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    load();
    return () => controller.abort();
  }, [job.id, job.saved, revision]);

  async function toggle() {
    if (failed) {
      setFailed(false);
      retry(n => n + 1);
      return;
    }
    if (busy || saved === undefined) return;
    setBusy(true);
    try {
      const result = await api.jobs.save(job.id, !saved);
      setSaved(result.saved);
      onChange?.(job.id, result.saved);
      toast.success(result.saved ? 'Job saved' : 'Removed from saved jobs');
    } catch (error) {
      toast.error(error.message || 'Unable to update saved jobs.');
      setSaved(undefined);
      retry(n => n + 1);
    } finally { setBusy(false); }
  }

  const label = failed ? 'Retry saved status' : saved ? 'Remove from saved jobs' : 'Save job';
  return <button type="button" className={'summit-save' + (compact ? ' compact' : '')}
    disabled={busy || (!failed && saved === undefined)} aria-pressed={saved}
    aria-label={label + ' · ' + job.title} title={label} onClick={toggle}>
    <Bookmark size={18} fill={saved ? 'currentColor' : 'none'} aria-hidden="true"/>
    {!compact && (failed ? 'Try again' : saved ? 'Saved' : 'Save job')}
  </button>;
}
