// One explicit operator action. No implicit environment default or deploy.
import { writeFileSync } from 'node:fs';
import { productionPolicy } from './deployment-policy.mjs';

const args = process.argv.slice(2);
if (args.length !== 1) throw new Error('Provide exactly one verified production HTTPS origin.');
const policy = productionPolicy(args[0]);
writeFileSync(new URL('../vercel.json', import.meta.url), JSON.stringify(policy, null, 2) + '\n');
console.log('Pinned the public API in frontend/vercel.json. Review the diff and match VITE_BACKEND_URL on the production host.');
