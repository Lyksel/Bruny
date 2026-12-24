import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { AGENTS, childEnvironment, commandPath, wrapCommand } from './agents.mjs';
import { terminateProcessTree } from './platform.mjs';
import { body, equalSecret, secret } from './util.mjs';

// King, the coordinator, through Claude Code or Antigravity instead of Codex. Each runs as one
// lasting process that reads requests and writes answers as JSON lines:
//   https://code.claude.com/docs/en/headless, https://antigravity.google/docs/cli/headless/
// Its only tools are Bruny's own, offered by a server that listens on this computer alone.
export const coordinatorAgents = ['codex', 'claude', 'antigravity'];
export const agentLabel = agent => AGENTS.find(item => item.id === agent)?.label || agent;
/** The chosen agent; without a choice the first one that is installed. */
export function coordinatorAgent(chosen, find = commandPath) {
  if (coordinatorAgents.includes(chosen)) return chosen;
  return coordinatorAgents.find(agent => find(AGENTS.find(item => item.id === agent).command)) || 'codex';
}

// Loaded when King starts, not at every start of Bruny.
const protocol = () => Promise.all([import('@modelcontextprotocol/sdk/server/index.js'), import('@modelcontextprotocol/sdk/server/streamableHttp.js'), import('@modelcontextprotocol/sdk/types.js')]);
export class ToolServer {
  /** `call(name, args)` resolves to { success, text }. */
  constructor(tools, call) { Object.assign(this, { tools, call }); this.token = secret(); }
  start() { this.starting ||= this.listen().catch(error => { this.starting = null; throw error; }); return this.starting; }
  async listen() {
    void protocol().catch(() => {});
    this.http = createServer((request, response) => void this.answer(request, response).catch(() => { if (!response.headersSent) response.writeHead(400); response.end(); }));
    await new Promise((resolve, reject) => { this.http.once('error', reject); this.http.listen(0, '127.0.0.1', resolve); });
    this.http.unref();
    this.url = `http://127.0.0.1:${this.http.address().port}/mcp`;
  }
  async answer(request, response) {
    const refuse = status => { response.writeHead(status); response.end(); };
    // A web page always names its origin; the agents never do.
    if (request.headers.origin || request.headers.host !== new URL(this.url).host || !equalSecret((request.headers.authorization || '').replace(/^Bearer /, ''), this.token)) return refuse(401);
    if (request.url !== '/mcp') return refuse(404);
    if (request.method !== 'POST') return refuse(405);
    const data = await body(request, 1024 * 1024);
    const [{ Server }, { StreamableHTTPServerTransport }, { CallToolRequestSchema, ListToolsRequestSchema }] = await protocol();
    const server = new Server({ name: 'bruny', version: '1.0.0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: this.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => { const { success, text } = await this.call(params.name, params.arguments || {}); return { content: [{ type: 'text', text }], isError: !success }; });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    response.once('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport); await transport.handleRequest(request, response, data);
  }
  close() { this.http?.close(); this.http?.closeAllConnections(); this.starting = null; }
}

const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const parsed = line => { try { return JSON.parse(line); } catch { return null; } };
const save = (file, value) => writeFile(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });

// How each CLI starts, takes a request and answers. `done` reads the end of a turn from a line.
const KINDS = {
  claude: {
    async prepare({ folder, instructions, server, effort, model }) {
      const prompt = path.join(folder, 'instructions.md'), tools = path.join(folder, 'claude-tools.json');
      await save(prompt, instructions);
      // The token stays out of the process list: only the file, private to this user, has it.
      await save(tools, { mcpServers: { bruny: { type: 'http', url: server.url, headers: { Authorization: `Bearer ${server.token}` } } } });
      // No built-in tool, no other server, no project or personal settings and hooks.
      return ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--system-prompt-file', prompt, '--strict-mcp-config', '--mcp-config', tools, '--tools=', '--setting-sources=', '--allowedTools=mcp__bruny__*', '--permission-mode', 'dontAsk', '--no-session-persistence', '--effort', effort, ...(model ? ['--model', model] : [])];
    },
    async request(prompt, images) {
      const pictures = await Promise.all(images.filter(file => TYPES[path.extname(file).toLowerCase()]).map(async file => ({ type: 'image', source: { type: 'base64', media_type: TYPES[path.extname(file).toLowerCase()], data: (await readFile(file)).toString('base64') } })));
      return { type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }, ...pictures] } };
    },
    done: line => line.type !== 'result' ? null : line.is_error || line.subtype !== 'success' ? { error: String(line.result || line.errors?.[0] || line.subtype) } : { text: line.result },
  },
  antigravity: {
    async prepare({ folder, images, server, effort, model, tools }) {
      const settings = path.join(folder, 'antigravity-settings.json');
      await mkdir(path.join(folder, '.agents'), { recursive: true });
      await save(path.join(folder, '.agents', 'mcp_config.json'), { mcpServers: { bruny: { serverUrl: server.url, headers: { Authorization: `Bearer ${server.token}` }, tools: Object.fromEntries(tools.map(item => [item.name, { eager: true }])) } } });
      // Session settings only; the person's own settings stay as they are. What is not
      // allowed here would ask, and nobody can answer in this mode, so it is refused.
      await save(settings, { agentMode: '', trustedWorkspaces: [folder], permissions: { allow: ['mcp(bruny/*)', `read_file(${images})`], ask: [], deny: ['command(*)', 'unsandboxed(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)'] } });
      // Its models carry their effort in the name (gemini-3.1-pro-high), so a chosen one decides it.
      return ['--input-format', 'stream-json', '--output-format', 'stream-json', '--disable-slash-commands', '--settings', settings, ...(model ? ['--model', model] : ['--effort', effort])];
    },
    // It has no option for instructions, so they lead the first request of a process.
    request: async (prompt, _images, first) => ({ event: 'user', message: { content: first ? `${first}\n\n${prompt}` : prompt } }),
    done: line => line.event !== 'result' ? null : line.result?.status === 'SUCCESS' ? { text: line.result.response } : { error: String(line.result?.error || line.result?.status || 'The request failed.') },
  },
};

export class StreamAgent {
  constructor({ agent, repo, folder, images, instructions, effort, model = null, server, tools, env = childEnvironment(repo), find = commandPath, exited = () => {} }) {
    Object.assign(this, { agent, repo, folder: path.resolve(folder), images, instructions, effort, model, server, tools, env, find, exited });
    this.kind = KINDS[agent]; this.child = null; this.turning = null; this.fresh = true; this.errors = '';
  }
  async start() {
    const file = this.find(AGENTS.find(item => item.id === this.agent).command, this.env);
    if (!file) throw new Error(`${agentLabel(this.agent)} is not installed on this computer. Settings, What is missing shows how, or choose another agent for King.`);
    await mkdir(this.folder, { recursive: true }); await this.server.start();
    const command = wrapCommand(file, await this.kind.prepare(this));
    const child = this.child = spawn(command.file, command.args, { cwd: this.folder, env: this.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.on('error', () => {});
    child.stderr.on('data', data => { this.errors = (this.errors + data).slice(-2000); });
    createInterface({ input: child.stdout }).on('line', line => { const result = this.child === child && this.kind.done(parsed(line) || {}); if (result) this.settle(result); });
    const ended = () => { if (this.child !== child) return; this.child = null; this.settle({ error: this.errors.trim().split('\n').at(-1)?.slice(0, 400) || 'It ended unexpectedly. Your chats are still running.' }); this.exited(); };
    child.once('error', ended); child.once('close', ended);
  }
  settle({ text, error }) {
    const turn = this.turning; if (!turn) return;
    this.turning = null;
    if (error) turn.reject(new Error(`${agentLabel(this.agent)}: ${error}`)); else turn.resolve(String(text || '').trim() || 'Done.');
  }
  async turn(prompt, images = []) {
    if (!this.child) throw new Error(`${agentLabel(this.agent)} is not running.`);
    const message = await this.kind.request(prompt, images, this.fresh && this.agent === 'antigravity' ? this.instructions : null);
    this.fresh = false;
    return new Promise((resolve, reject) => { this.turning = { resolve, reject }; if (this.child) this.child.stdin.write(JSON.stringify(message) + '\n'); else this.settle({ error: 'It ended unexpectedly.' }); });
  }
  close() {
    const child = this.child; this.child = null;
    this.settle({ error: 'Stopped.' });
    if (child) { child.stdin.end(); void terminateProcessTree(child.pid, { force: true }); }
  }
}
