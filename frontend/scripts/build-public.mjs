// Optional single-service build. Run from frontend/ with a canonical HTTPS
// FRONTEND_URL, or use the service origin provided by Render. No .env files.
import { writeFile } from 'node:fs/promises';
import { build } from 'vite';
import { buildConfig } from '../vite.config.js';
import { productionPolicy } from './deployment-policy.mjs';
import { supportMailbox } from '../src/lib/supportMailbox.js';

if (Object.keys(process.env).some(key => key.startsWith('STAGING_') || key === 'VITE_STAGING_ACCESS')) {
  throw new Error('The public service cannot use staging settings.');
}
const origin = process.env.FRONTEND_URL ?? process.env.RENDER_EXTERNAL_URL;
const policy = productionPolicy(origin);
if (process.env.VITE_BACKEND_URL !== undefined && process.env.VITE_BACKEND_URL !== origin) {
  throw new Error('The single-service API must use the website origin.');
}
if (!supportMailbox(process.env.VITE_SUPPORT_EMAIL)) {
  throw new Error('Set VITE_SUPPORT_EMAIL to a monitored public contact address.');
}
process.env.VITE_BACKEND_URL = origin;
// Only a boolean reaches Vite. Eligibility is checked on the server.
const initialSetup = Boolean(process.env.REGISTRATION_REVIEWER_EMAIL?.trim() && process.env.INITIAL_REVIEWER_ID?.trim());
await build({ ...buildConfig(null, policy, initialSetup), configFile: false, envDir: false });
// The launcher checks this before exposing the website. Never serve dotfiles.
await writeFile('dist/.hireonyx-origin', origin, { encoding: 'utf8' });
