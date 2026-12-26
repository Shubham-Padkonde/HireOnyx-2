import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bookmark } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../lib/api';

export default function SaveJob({ job, onChange, compact = false }) {
  const writes = useAuth()?.savedWrites;
  const [saved, setSaved] = useState(job.saved);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [revision, retry] = useState(0);
  const active = useRef(false);
  const writing = useRef(false);
  const id = job.id;

  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (typeof job.saved === 'boolean') return;
    const controller = new AbortController();
    async function load() {
      try {
        if (writes) await writes.beforeRead(controller.signal, id);
        controller.signal.throwIfAborted();
        const response = await api.jobs.saved(id, controller.signal);
        if (!controller.signal.aborted) setSaved(response.saved);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    load();
    return () => controller.abort();
  }, [id, job.saved, revision, writes]);

  function display(value, phase) {
    if (!active.current) return;
    setSaved(value);
    onChange?.(id, value, phase);
  }

  async function persist(previous) {
    try {
      const result = await api.jobs.save(id, !previous);
      if (typeof result.saved !== 'boolean') throw Object.assign(new Error(), { outcomeUnknown: true });
      display(result.saved, 'confirmed');
      if (active.current) toast.success(result.saved ? 'Job saved' : 'Removed from saved jobs');
    } catch (error) {
      if (!active.current) return;
      display(previous, 'rollback');
      if (error.outcomeUnknown) {
        // A lost response can hide a committed write. Reconcile by reading
        // the current state once, without ever replaying the write.
        try {
          const result = await api.jobs.saved(id);
          display(result.saved, 'confirmed');
          if (active.current) toast(result.saved ? 'Job is saved' : 'Job is not saved');
          return;
        } catch {
          if (active.current) setFailed(true);
        }
      }
      if (active.current) toast.error(error.message || 'Unable to update saved jobs.');
    }
  }

  async function toggle() {
    if (busy || writing.current) return;
    if (failed && saved === undefined) {
      setFailed(false);
      retry(n => n + 1);
      return;
    }
    if (saved === undefined) return;
    writing.current = true;
    setBusy(true);
    try {
      if (failed) {
        const result = await api.jobs.saved(id);
        display(result.saved, 'confirmed');
        if (active.current) setFailed(false);
      } else {
        display(!saved, 'pending');
        const task = persist(saved);
        await (writes ? writes.track(id, task) : task);
      }
    } catch {
      if (active.current) toast.error('Unable to check saved jobs. Try again.');
    } finally {
      writing.current = false;
      if (active.current) setBusy(false);
    }
  }

  const label = failed ? 'Retry saved status' : saved ? 'Remove from saved jobs' : 'Save job';
  return <button type="button" className={'summit-save' + (compact ? ' compact' : '')}
    disabled={!failed && saved === undefined} aria-pressed={saved} aria-busy={busy} aria-disabled={busy}
    aria-label={label + ' · ' + job.title} title={label} onClick={toggle}>
    <Bookmark size={18} fill={saved ? 'currentColor' : 'none'} aria-hidden="true"/>
    {!compact && (failed ? 'Try again' : saved ? 'Saved' : 'Save job')}
  </button>;
}
