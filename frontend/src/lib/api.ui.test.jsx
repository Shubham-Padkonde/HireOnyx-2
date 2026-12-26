import { afterEach, expect, test, vi } from 'vitest';
import { api, clearToken, request, setToken } from './api';

afterEach(() => {
  clearToken();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function mockApi() {
  vi.stubEnv('VITE_BACKEND_URL', 'https://api.example.test');
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const invalidFilters = 'Invalid job filters or page size.';
const failure = (status = 400, error = invalidFilters) => Response.json({ success: false, error }, { status });

test.each([false, true])('handles an older API for later pages of jobs (shortlist %s)', async shortlist => {
  const fetchMock = mockApi().mockResolvedValueOnce(failure())
    .mockResolvedValueOnce(Response.json({ success: true, jobs: [{ id: 'job-2' }] }));
  setToken('candidate');
  const params = { search: 'data analyst', location: 'Pune', page: 2, limit: 10, directory: 'pages' };
  if (shortlist) params.view = 'all';
  const result = await api.jobs.list(params);
  expect(result.jobs).toEqual([{ id: 'job-2' }]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const first = new URL(fetchMock.mock.calls[0][0]);
  expect(first.pathname).toBe(shortlist ? '/api/jobs/shortlist' : '/api/jobs');
  expect(first.searchParams.get('directory')).toBe('pages');
  expect(first.searchParams.get('match')).toBe('all');
  first.searchParams.delete('directory');
  expect(fetchMock.mock.calls[1][0]).toBe(first.href);
  for (const [, options] of fetchMock.mock.calls) {
    expect(options.method).toBe('GET');
    expect(options.headers.Authorization).toBe(shortlist ? 'Bearer candidate' : undefined);
  }
});

test.each([
  [{ page: 1 }, 400, invalidFilters],
  [{ page: 2, directory: 'pages' }, 400, 'Unknown location.'],
  [{ page: 2, directory: 'pages' }, 500, invalidFilters],
])('does not downgrade unrelated jobs errors for %o, %s, %s', async (params, status, error) => {
  const fetchMock = mockApi().mockResolvedValueOnce(failure(status, error));
  await expect(api.jobs.list(params)).rejects.toMatchObject({ message: error, status });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('retries a compatibility failure once and never retries a write', async () => {
  const fetchMock = mockApi().mockImplementation(async () => failure());
  setToken('recruiter');
  await expect(api.jobs.list({ page: 2, directory: 'pages' })).rejects.toThrow(invalidFilters);
  await expect(api.jobs.create({ title: 'Analyst' })).rejects.toThrow(invalidFilters);
  expect(fetchMock.mock.calls.map(([, options]) => options.method)).toEqual(['GET', 'GET', 'POST']);
});

test.each(['sign-in', 'navigation'])('does not retry a job search after %s', async change => {
  const pending = Promise.withResolvers();
  const fetchMock = mockApi().mockReturnValueOnce(pending.promise);
  const controller = new AbortController();
  const result = api.jobs.list({ page: 2, directory: 'pages' }, controller.signal);
  if (change === 'sign-in') setToken('candidate');
  else controller.abort();
  pending.resolve(failure());
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('requests deduplication IDs on every page of authorized report summaries', async () => {
  setToken('recruiter');
  const fetchMock = mockApi().mockImplementation(async () => Response.json({ success: true, applications: [] }));
  await api.applications.summary(1);
  await api.applications.summary(2);
  const path = 'https://api.example.test/api/applications/recruiter?summary=true&dedupe=1';
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([path, path + '&page=2']);
});

test.each([
  ['https://staging.onrender.com', undefined, 120_000],
  ['https://API.ONRENDER.COM/backend/', undefined, 120_000],
  ['http://staging.onrender.com', undefined, 40_000],
  ['https://notonrender.com', undefined, 40_000],
  ['https://staging.onrender.com.example.test', undefined, 40_000],
  ['https://api.example.test/staging.onrender.com', undefined, 40_000],
  ['/backend', undefined, 40_000],
  ['https://staging.onrender.com', 5_000, 5_000],
  ['https://staging.onrender.com', 0, 0],
])('request to %s with timeout %s uses a %i ms deadline', async (base, timeout, expected) => {
  vi.stubEnv('VITE_BACKEND_URL', base);
  const signal = new AbortController().signal;
  const deadline = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(signal);
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
  vi.stubGlobal('fetch', fetchMock);

  await request('/api/jobs', { auth: false, timeout });

  expect(deadline).toHaveBeenCalledWith(expected);
  expect(fetchMock).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal }));
});
