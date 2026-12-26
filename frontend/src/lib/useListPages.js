import { useEffect, useRef, useState } from 'react';

// Anchor each continuation to its original response. A refresh, navigation
// or loss of access cancels pending reads and drops the old private records.
export default function useListPages(first, key, load) {
  const [extra, setExtra] = useState(null);
  const pending = useRef(null);
  const current = first && extra?.first === first ? extra : null;
  const page = current?.page ?? first;
  const records = page?.[key] ?? [];
  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, [first]);

  async function next() {
    if (!page?.pagination?.has_more || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setExtra({ first, page, loading: true });
    try {
      const number = page.pagination.page + 1;
      const batch = await load(number, controller.signal);
      if (controller.signal.aborted) return;
      if (batch.pagination?.page !== number) throw new Error('The list changed. Please refresh.');
      // Concurrent inserts can shift page boundaries. Never show a duplicate
      // action for a row that was already present in an earlier batch.
      const id = row => key === 'events' ? row.action + ':' + row.id : row.id;
      const seen = new Set(records.map(id));
      const joined = records.concat(batch[key].filter(row => !seen.has(id(row))));
      setExtra({ first, page: { ...batch, [key]: joined } });
    } catch (err) {
      if (!controller.signal.aborted) {
        setExtra({ first, page, error: err.message || 'Could not load more records.' });
      }
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  const more = page?.pagination?.has_more
    ? { next, count: records.length, error: current?.error, loading: current?.loading }
    : null;
  return { records, more };
}
