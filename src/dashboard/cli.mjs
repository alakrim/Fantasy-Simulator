// Entry point for `npm run dashboard` and the double-click launchers.
// Starts the local tuning dashboard on http://127.0.0.1:<port>, prints the address,
// and opens the user's browser automatically unless --no-open or NO_OPEN=1 is set.

import { spawn } from 'node:child_process';
import { createDashboardServer } from './server.mjs';

export function parseCliArgs(argv) {
  let port = 4173;
  let explicit = false;
  let shouldOpen = process.env.NO_OPEN !== '1' && !process.env.CI && !process.env.NODE_TEST_CONTEXT;

  if (argv.includes('--no-open')) shouldOpen = false;
  if (argv.includes('--open')) shouldOpen = true;

  const idx = argv.indexOf('--port');
  if (idx >= 0 && argv[idx + 1] !== undefined) {
    const n = Number(argv[idx + 1]);
    if (!Number.isInteger(n) || n < 0 || n > 65535) {
      throw new Error(`Invalid --port value "${argv[idx + 1]}" (must be 0..65535).`);
    }
    port = n;
    explicit = true;
  } else if (process.env.PORT !== undefined && process.env.PORT !== '') {
    const n = Number(process.env.PORT);
    if (!Number.isInteger(n) || n < 0 || n > 65535) {
      throw new Error(`Invalid PORT environment variable "${process.env.PORT}".`);
    }
    port = n;
    explicit = true;
  }

  return { port, explicit, shouldOpen };
}

function openBrowser(url) {
  try {
    let cmd;
    let args;
    if (process.platform === 'win32') {
      cmd = 'cmd';
      args = ['/c', 'start', '', url];
    } else if (process.platform === 'darwin') {
      cmd = 'open';
      args = [url];
    } else {
      cmd = 'xdg-open';
      args = [url];
    }
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

async function listenWithFallback(app, requestedPort, explicit) {
  if (explicit || requestedPort === 0) {
    return app.start(requestedPort);
  }
  for (let offset = 0; offset <= 20; offset++) {
    const candidate = requestedPort + offset;
    try {
      return await app.start(candidate);
    } catch (err) {
      if (err.code !== 'EADDRINUSE') throw err;
    }
  }
  return app.start(0);
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  const { port, explicit, shouldOpen } = parseCliArgs(process.argv.slice(2));
  const app = createDashboardServer({ port });

  try {
    const info = await listenWithFallback(app, port, explicit);
    const { maxWorkers } = app.runner.getQueueStats();
    console.log('');
    console.log('============================================================');
    console.log('  Fantasy Simulator — Tuning Dashboard');
    console.log('------------------------------------------------------------');
    console.log(`  Address:           ${info.url}`);
    console.log(`  Parallel workers:  ${maxWorkers} (cores - 1)`);
    if (shouldOpen) {
      openBrowser(info.url);
      console.log('  Opening your browser automatically...');
      console.log('  (If it does not open, copy the Address above into your browser.)');
    } else {
      console.log('  Open the Address above in your browser.');
    }
    console.log('  Keep this window open while tuning. Close it or press Ctrl+C to stop.');
    console.log('============================================================');
    console.log('');
  } catch (err) {
    console.error(`Failed to start dashboard: ${err.message}`);
    process.exit(1);
  }

  let shuttingDown = false;
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\nStopping tuning dashboard...');
    await app.close();
    process.exit(0);
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
