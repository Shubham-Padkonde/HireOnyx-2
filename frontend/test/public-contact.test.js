import test from 'node:test';
import assert from 'node:assert/strict';
import { supportMailbox } from '../src/lib/supportMailbox.js';

test('accepts a single monitored public contact without query strings or headers', () => {
  for (const address of ['help@company.org', 'support+inbox@jobs.my-domain.in']) {
    assert.equal(supportMailbox(address), address);
  }
  for (const invalid of [undefined, '', 'a@b.org\n', 'a@b.org?bcc=f@b.org', 'a@b.org,a@c.org',
    'noreply@example.com', 'one@d.test', 'a..b@c.org', 'mailto:hi@b.org', 'name@foo.invalid']) {
    assert.equal(supportMailbox(invalid), null);
  }
});
