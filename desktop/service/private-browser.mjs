import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isMacOS, isWindows, resolveCommand } from './platform.mjs';

// Opens a page in a browser window that knows no cookies: an installed browser with a new,
// empty profile, and private on top. The usual browser would sign the person in to the
// account it still remembers. The profile is deleted when that window is closed.
const PREFIX = 'bruny-sign-in-';
const BROWSERS = [
  { name: 'Chrome', windows: 'Google/Chrome/Application/chrome.exe', mac: 'Google Chrome', linux: ['google-chrome', 'google-chrome-stable'], flag: '--incognito' },
  { name: 'Edge', windows: 'Microsoft/Edge/Application/msedge.exe', mac: 'Microsoft Edge', linux: ['microsoft-edge', 'microsoft-edge-stable'], flag: '--inprivate' },
  { name: 'Brave', windows: 'BraveSoftware/Brave-Browser/Application/brave.exe', mac: 'Brave Browser', linux: ['brave-browser', 'brave'], flag: '--incognito' },
  { name: 'Chromium', mac: 'Chromium', linux: ['chromium', 'chromium-browser'], flag: '--incognito' },
  { name: 'Firefox', windows: 'Mozilla Firefox/firefox.exe', mac: 'Firefox', macProgram: 'firefox', linux: ['firefox'], firefox: true },
];

// Windows ignores the case of a variable's name, a copied environment does not: Git Bash, for
// example, hands on PROGRAMFILES.
export function windowsRoots(env) {
  const read = name => Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
  return [...new Set([read('ProgramFiles'), read('ProgramW6432'), read('ProgramFiles(x86)'), read('LOCALAPPDATA'), 'C:\\Program Files', 'C:\\Program Files (x86)'].filter(Boolean))];
}
export function findBrowser(env = process.env, home = os.homedir()) {
  for (const browser of BROWSERS) {
    const places = isWindows ? browser.windows ? windowsRoots(env).map(root => path.join(root, browser.windows)) : []
      : isMacOS ? ['/Applications', path.join(home, 'Applications')].map(root => path.join(root, `${browser.mac}.app`, 'Contents', 'MacOS', browser.macProgram || browser.mac))
        : browser.linux.map(name => resolveCommand(name, env, home)).filter(Boolean);
    const file = places.find(place => existsSync(place));
    if (file) return { ...browser, file };
  }
  return null;
}
export function browserArguments(browser, profile, url) {
  // Only a web address may follow the options.
  if (!/^https:\/\/[^\s"'<>\\]+$/.test(url)) throw new Error('The sign-in page has no valid address.');
  return browser.firefox ? ['-profile', profile, '-no-remote', '-private-window', url]
    : [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--new-window', browser.flag, url];
}

/** Opens `url` in a clean window. Resolves to the browser's name, or null when none is installed or it does not start. */
export async function openPrivately(url, { env = process.env, find = findBrowser, start = spawn, folder = os.tmpdir() } = {}) {
  const browser = find(env); if (!browser) return null;
  const profile = await mkdtemp(path.join(folder, PREFIX));
  const clean = () => rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => {});
  try {
    const child = start(browser.file, browserArguments(browser, profile, url), { env, stdio: 'ignore', detached: !isWindows });
    const early = await new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), 700);
      child.once('error', () => { clearTimeout(timer); resolve(true); });
      child.once('exit', code => { clearTimeout(timer); resolve(!!code); void clean(); });
    });
    if (early) { await clean(); return null; }
    child.unref?.();
    return browser.name;
  } catch { await clean(); return null; }
}
/** Profiles that stayed behind because the computer or Bruny ended first. */
export async function clearProfiles(folder = os.tmpdir()) {
  const names = (await readdir(folder).catch(() => [])).filter(name => name.startsWith(PREFIX));
  await Promise.all(names.map(name => rm(path.join(folder, name), { recursive: true, force: true }).catch(() => {})));
}
