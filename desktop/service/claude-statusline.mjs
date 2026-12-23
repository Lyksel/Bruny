// Claude Code runs this as a chat's status line command and writes its live session
// state to stdin as JSON (https://code.claude.com/docs/en/statusline). It saves the
// model and effort for Bruny's chat footer and how much of the account's limits is
// used (known after the first answer), and prints nothing, so the terminal
// keeps its own layout.
//
// Usage: node claude-statusline.mjs <file.json>.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const file = process.argv[2];
const window = item => item && Number.isFinite(item.used_percentage) ? { used_percentage: item.used_percentage, resets_at: Number.isFinite(item.resets_at) ? item.resets_at : null } : null;
setTimeout(() => process.exit(0), 3000).unref();
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; if (input.length > 2_000_000) process.exit(0); });
process.stdin.on('end', () => {
  if (!file) return;
  try {
    const data = JSON.parse(input);
    // Only what the footer shows; no paths, names or transcript locations.
    const state = {
      at: Date.now(),
      sessionId: typeof data.session_id === 'string' ? data.session_id : null,
      version: typeof data.version === 'string' ? data.version : null,
      model: { id: typeof data.model?.id === 'string' ? data.model.id : null, displayName: typeof data.model?.display_name === 'string' ? data.model.display_name : null },
      effort: typeof data.effort?.level === 'string' ? data.effort.level : null,
    };
    const limits = { five_hour: window(data.rate_limits?.five_hour), seven_day: window(data.rate_limits?.seven_day) };
    if (limits.five_hour || limits.seven_day) Object.assign(state, { limits, limitsAt: state.at });
    // A resumed chat has no limits until its next answer: keep the last ones with their time.
    else try { const { limits, limitsAt } = JSON.parse(readFileSync(file, 'utf8')); if (limits) Object.assign(state, { limits, limitsAt }); } catch { /* The first report. */ }
    writeFileSync(`${file}.tmp`, JSON.stringify(state));
    renameSync(`${file}.tmp`, file);
  } catch { /* A partial or unexpected payload leaves the last saved state. */ }
});
