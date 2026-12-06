// Keep the production entry point portable across Windows and Unix shells.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

process.env.NODE_ENV = 'production';
if (process.env.VOICEAI_REQUIRE_MONGODB === 'true' && !process.env.MONGODB_URI?.trim()) {
  throw new Error('MONGODB_URI is required on hosts with temporary local storage.');
}

// Start the main Express + React Studio web server
require('../dist/server/src/app.js');

// Co-host the LiveKit SIP Phone Bridge Worker inside the same free container when configured.
// Failures in the worker are isolated and auto-restarted without affecting the web server.
const workerEntry = path.resolve(__dirname, '../livekit-worker/dist/worker.js');
const shouldRunWorker =
  process.env.LIVEKIT_WORKER_ENABLED !== 'false' &&
  Boolean(process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET) &&
  fs.existsSync(workerEntry);

if (shouldRunWorker) {
  let child = null;
  let restarts = 0;
  let shuttingDown = false;

  const launchWorker = () => {
    if (shuttingDown) return;
    const port = process.env.PORT || '8000';
    child = spawn(process.execPath, [workerEntry, 'start'], {
      cwd: path.resolve(__dirname, '../livekit-worker'),
      stdio: 'inherit',
      env: {
        ...process.env,
        VOICEAI_API_URL: process.env.VOICEAI_API_URL || `http://127.0.0.1:${port}`,
      },
    });
    child.on('exit', (code) => {
      child = null;
      if (shuttingDown) return;
      if (restarts < 20) {
        restarts += 1;
        console.warn(`[start-production] LiveKit worker exited (code ${code}); restarting in 10s (${restarts}/20)...`);
        setTimeout(launchWorker, 10000);
      } else {
        console.error('[start-production] LiveKit worker reached max restart attempts; web server remains active.');
      }
    });
  };

  setTimeout(launchWorker, 3000);

  const stopWorker = () => {
    shuttingDown = true;
    if (child) {
      try { child.kill('SIGTERM'); } catch {}
    }
  };
  process.on('SIGTERM', stopWorker);
  process.on('SIGINT', stopWorker);
}
