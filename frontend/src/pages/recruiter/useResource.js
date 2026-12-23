import { useEffect, useState } from 'react';

// Pass a stable loader, e.g. api.jobs.mine. Never show a different route's
// result while waiting for a new request or after an access error.
export default function useResource(load, id) {
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    load(id).then(
      data => { if (current) setResult({ load, id, revision, data }); },
      error => { if (current) setResult({ load, id, revision, error }); }
    );
    return () => { current = false; };
  }, [load, id, revision]);

  const loading = result?.load !== load || result.id !== id || result.revision !== revision;
  return {
    data: loading ? null : result.data,
    error: loading ? null : result.error,
    loading,
    reload: () => setRevision(value => value + 1),
  };
}
