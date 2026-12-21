import { afterEach, expect, test, vi } from 'vitest';
import { request } from './api';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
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
