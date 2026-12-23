import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { mime, serveFile } from './files.mjs';

// The phone loads the interface over Tailscale, often on mobile data: its text files travel
// compressed. Each one is packed once and kept until it changes.
const TEXT = new Set(['.html', '.js', '.css', '.svg', '.json']), LARGEST = 1_500_000, kept = new Map();
const pack = { br: data => promisify(brotliCompress)(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }), gzip: data => promisify(gzip)(data, { level: 9 }) };

export async function servePacked(request, response, file, info, headers) {
  const accepted = request.headers['accept-encoding'] || '', encoding = /\bbr\b/.test(accepted) ? 'br' : /\bgzip\b/.test(accepted) ? 'gzip' : null;
  if (!encoding || request.method !== 'GET' || request.headers.range || !TEXT.has(path.extname(file).toLowerCase()) || info.size < 1000 || info.size > LARGEST) return serveFile(request, response, file, info, headers);
  const name = `${encoding}:${file}`, version = `${info.size}:${info.mtimeMs}`; let entry = kept.get(name);
  if (entry?.version !== version) {
    entry = { version, data: readFile(file).then(pack[encoding]) }; kept.set(name, entry);
    entry.data.catch(() => { if (kept.get(name) === entry) kept.delete(name); });
    if (kept.size > 60) kept.delete(kept.keys().next().value);
  }
  const data = await entry.data;
  response.writeHead(200, { 'Content-Type': mime[path.extname(file).toLowerCase()], 'X-Content-Type-Options': 'nosniff', ...headers, 'Content-Encoding': encoding, Vary: 'Accept-Encoding', 'Content-Length': data.length });
  response.end(data);
}
