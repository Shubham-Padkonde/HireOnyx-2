// Every private collection has a deterministic, unique tie-breaker in its
// ORDER BY. Fetch one extra row instead of counting the entire table.
const invalidPage = { status: 400, error: 'Invalid page or page size.' };

function listPage(req) {
  const { page = '1', limit = '48' } = req.query || {};
  if (typeof page !== 'string' || typeof limit !== 'string' ||
      !/^[1-9]\d{0,6}$/.test(page) || !/^[1-9]\d?$/.test(limit) || Number(limit) > 50) return null;
  const size = Number(limit);
  return {
    params: [size + 1, size * (Number(page) - 1)],
    result(key, rows) {
      return {
        [key]: rows.slice(0, size),
        pagination: { page: Number(page), limit: size, has_more: rows.length > size },
      };
    },
  };
}

module.exports = { listPage, invalidPage };
