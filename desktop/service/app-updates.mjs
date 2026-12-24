import { buildApart, hasSource, signature } from './app-build.mjs';
import { inspect, pullUpstream } from './project-git.mjs';

// Notices a newer version of Bruny in its own folder, whether it was changed here, came from
// another computer or was pushed to GitHub, and has it ready to start. It never restarts by
// itself: that would interrupt chats, so the person decides.
const LOOK = 30_000, PULL = 10 * 60_000;

export class AppUpdates {
  /** `app.id` is the running version, null for the one from the installer; `restart` asks the launcher. */
  constructor({ repo, app, settings, busy, restart, changed, build = buildApart, pull = pullUpstream }) {
    Object.assign(this, { repo, app, settings, busy, changed, build, pull }); this.ask = restart;
    this.state = { step: null, running: app.id, ready: null, problem: app.problem, error: null, github: null, checkedAt: null };
    this.seen = this.done = null; this.pulledAt = 0; this.work = Promise.resolve(); this.closed = false;
  }
  show(patch) {
    const next = { ...this.state, ...patch }, news = JSON.stringify(next) !== JSON.stringify(this.state);
    this.state = next; if (news && !this.closed) this.changed(next);
  }
  watch() {
    const look = () => { if (!this.closed) void this.once(() => this.look()); };
    this.first = setTimeout(look, 5000); this.timer = setInterval(look, LOOK); this.first.unref(); this.timer.unref();
  }
  close() { this.closed = true; clearTimeout(this.first); clearInterval(this.timer); }
  // One at a time: a check asked for by hand waits for the one that is running.
  once(job) { return this.work = this.work.then(job).catch(error => this.show({ step: null, error: error.message })); }
  async look() {
    if (!await hasSource(this.repo)) return;
    const pulled = Date.now() - this.pulledAt >= PULL && await this.fetch();
    const now = await signature(this.repo);
    if (now === this.done) return;
    // Files that are still changing are left alone until they were quiet between two looks.
    if (now !== this.seen && !pulled) { this.seen = now; return; }
    await this.prepare(now);
  }
  async fetch() {
    if (this.settings().autoUpdate === false || await this.busy()) return false;
    this.pulledAt = Date.now();
    const project = await inspect(this.repo).catch(() => null);
    if (!project?.branch || !project.head) { this.show({ github: null }); return false; }
    const result = await this.pull(project.top, { timeout: 120_000 }).catch(error => ({ state: 'error', message: error.message }));
    this.show({ github: ['current', 'updated', 'none'].includes(result.state) ? null : result.state === 'offline' ? 'GitHub could not be reached. Bruny tries again later.' : result.message, checkedAt: new Date().toISOString() });
    return result.state === 'updated';
  }
  async prepare(now) {
    this.show({ step: 'Preparing the new version…', error: null });
    const result = await this.build(this.repo, { gentle: true });
    this.seen = this.done = now;
    if (result.error) return this.show({ step: null, ready: null, error: result.error });
    // A version that did not start is offered again only once its source has changed.
    const other = result.id !== this.app.id && result.id !== this.app.problem?.id;
    this.show({ step: null, ready: other ? { id: result.id, version: result.version, builtAt: result.builtAt } : null, error: null, checkedAt: new Date().toISOString() });
  }
  async check() {
    await this.once(async () => {
      if (!await hasSource(this.repo)) throw new Error('This folder has no source of Bruny, so there is nothing to update from.');
      this.show({ step: 'Looking for a new version…', error: null });
      await this.fetch(); await this.prepare(await signature(this.repo));
    });
    return this.state;
  }
  restart() {
    const id = this.state.ready?.id;
    if (!id) throw Object.assign(new Error('There is no new version to start.'), { status: 409 });
    this.ask(id); return { restarting: true };
  }
}
