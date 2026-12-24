// The app shell starts this file. With a shell around it, launcher.mjs picks the newest
// version of Bruny in the project folder and keeps the windows open when it changes; every
// other start (a terminal, a computer that stays on, a test) runs the service directly.
const args = process.argv.slice(2);
if (process.env.MRMAK_PARENT_PID && !args.includes('--managed') && !args.includes('--always-on')) await (await import('./launcher.mjs')).launch(args);
else await import('./service.mjs');
