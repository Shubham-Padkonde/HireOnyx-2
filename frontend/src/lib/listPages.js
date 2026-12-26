// Keep candidate names, email addresses and review filters out of server URLs.
export function pagePath(path, page) {
  return page > 1 ? path + (path.includes('?') ? '&' : '?') + 'page=' + page : path;
}

// Company selectors and reporting totals must not silently drop the tail of
// a collection. All interactive queues request subsequent pages on demand.
export async function collectPages(load, key, signal) {
  let batch = await load(1, signal);
  if (!batch.pagination?.has_more) return batch;
  // Inserts between requests can push a row onto the next page. Keep the
  // newest snapshot of each row and preserve older API summaries without IDs.
  const rows = new Map();
  function merge(records) {
    for (const row of records) {
      const id = key === 'memberships' ? row.membership_id : row.id;
      rows.set(id ?? Symbol(), row);
    }
  }
  merge(batch[key]);
  for (let page = 2; batch.pagination.has_more; page++) {
    signal?.throwIfAborted();
    batch = await load(page, signal);
    if (batch.pagination?.page !== page) throw new Error('Please refresh this list.');
    merge(batch[key]);
  }
  return { ...batch, [key]: [...rows.values()] };
}
