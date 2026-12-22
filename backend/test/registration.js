// Exercise the same API login and exact SQL grants used by the hosted service.
// The local cluster is isolated and every outbound email goes to a fake inbox.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { json } = require('node:stream/consumers');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { disposableDatabase, host } = require('./disposable-pg');

test('restricted API login completes both email-first signups and cleanup', async () => {
  await disposableDatabase({
    seed: async () => {},
    async verify() {
      const pool = require('../src/db/pool');
      const app = require('../server').createApp();
      const messages = [];
      app.locals.verificationMailer = {
        async sendMail(message) {
          messages.push(message);
          return { accepted: [message.to] };
        },
      };
      const server = app.listen(0, host);
      try {
        await once(server, 'listening');
        assert.equal((await pool.query('SELECT current_user')).rows[0].current_user, 'hireonyx_api');
        await require('../src/db/check-hosting').checkRuntime(pool);
        const post = async (path, body) => {
          const client = http.request({
            host, port: server.address().port, path: '/api/auth/signup' + path, method: 'POST', agent: false,
            headers: { 'Content-Type': 'application/json' },
          });
          client.end(JSON.stringify(body));
          const [response] = await once(client, 'response');
          return { status: response.statusCode, body: await json(response) };
        };
        for (const role of ['seeker', 'recruiter']) {
          const address = { email: randomUUID() + '@example.test', role };
          const sent = await post('/request', address);
          assert.equal(sent.status, 202);
          const { challengeId } = sent.body;
          const message = messages.shift();
          assert.equal(message.to, address.email);
          const code = message.text.match(/\b\d{8}\b/)[0];
          const created = await post('', { ...address, challengeId, code, fullName: 'Fictional User', password: randomUUID() });
          assert.equal(created.status, 200);
          const { profile } = created.body;
          assert.equal(profile.role, role);
          assert.equal(profile.email_verified, true);
          assert.equal(profile.is_reviewer, false);
        }
        await require('../src/services/signupCodes').expireSignupCodes(pool);
        const { rows: [usage] } = await pool.query('SELECT sum(sends)::int AS total FROM signup_email_usage');
        assert.equal(usage.total, 2);
      } finally {
        server.close();
        server.closeAllConnections();
        await pool.end();
      }
    },
  });
});
