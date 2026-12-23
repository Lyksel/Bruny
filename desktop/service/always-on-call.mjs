// Runs on the computer that stays on, started over SSH by always-on.mjs. Passes one
// request to the Bruny service there: node always-on-call.mjs CONTROL METHOD ROUTE < body
import { readFile } from 'node:fs/promises';

const [control, method, route] = process.argv.slice(2);
let body = ''; for await (const chunk of process.stdin) body += chunk;
let answer;
try {
  const { origin, token } = JSON.parse(await readFile(control, 'utf8'));
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !/^\/api\/[a-z/-]+$/.test(route)) throw new Error('Not allowed');
  const response = await fetch(`${origin}${route}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(method !== 'GET' && { body: body || '{}' }), signal: AbortSignal.timeout(40_000) });
  answer = { status: response.status, value: await response.json() };
} catch (error) { answer = { status: 502, value: { error: error.code === 'ENOENT' || error.cause?.code === 'ECONNREFUSED' ? 'Bruny is not running there. Set it up again.' : error.message } }; }
process.stdout.write(`${JSON.stringify(answer)}\n`);
