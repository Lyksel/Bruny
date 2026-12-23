// Claude Code opens its sign-in page with the program named in BROWSER. Bruny names its
// own Node there and loads this file into it, so the address is written to a file instead
// of opening the usual browser, which may still be signed in to another account.
// Every other Node process that inherits these variables goes on unchanged.
const { writeFileSync, renameSync } = require('node:fs');

const target = process.env.BRUNY_SIGN_IN_LINK, given = process.argv[1] || '';
// Node takes the address for a script name and makes a path of it: /folder/https:/host/…
const found = /https:[\\/]+(.+)$/.exec(given);
if (target && found) {
  try { writeFileSync(`${target}.new`, `https://${found[1].replaceAll('\\', '/').replace(/"+$/, '')}`, { mode: 0o600 }); renameSync(`${target}.new`, target); } catch { /* The printed address is used instead. */ }
  process.exit(0);
}
