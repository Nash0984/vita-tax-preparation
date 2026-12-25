import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createServer } from 'vite';

const artifactRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const webPort = Number(process.env.PORT ?? 18702);
const apiPort = 3004;
let shuttingDown = false;

if (!Number.isInteger(webPort) || webPort < 1 || webPort > 65_535) {
  throw new Error('VITA preview requires a valid PORT');
}

const vite = await createServer({
  configFile: path.join(artifactRoot, 'vite.config.ts'),
  server: {
    host: '0.0.0.0',
    port: webPort,
    strictPort: true,
  },
});

const api: ChildProcess = spawn(
  process.execPath,
  ['--import', 'tsx/esm', 'server/index.ts'],
  {
    cwd: artifactRoot,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(apiPort),
      jawn_vita_efile_diy_port: String(apiPort),
      jawn_vita_efile_diy_serve_client: '0',
    },
    stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
  },
);

api.on('error', (error: Error) => {
    void failPreview(`[VITA dev] API process could not start: ${error.message}`);
});

api.on('exit', (code, signal) => {
  if (!shuttingDown) {
    void failPreview(
      `[VITA dev] API exited unexpectedly (${code === null ? `signal ${signal}` : `exit ${code}`}).`,
    );
  }
});

const startupDeadline = setTimeout(() => {
  void failPreview('[VITA dev] API did not confirm startup within 45 seconds.');
}, 45_000);
api.once('message', async message => {
  if (message !== 'api-ready' || shuttingDown) return;
  clearTimeout(startupDeadline);
  try {
    await vite.listen();
    vite.printUrls();
  } catch {
    await failPreview('[VITA dev] Web server could not start.');
  }
});

async function shutdown(signal?: NodeJS.Signals): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearTimeout(startupDeadline);
  if (signal && api.pid && api.exitCode === null && api.signalCode === null) {
    api.kill(signal);
  }
  await vite.close();
}

async function failPreview(message: string): Promise<void> {
  console.error(message);
  process.exitCode = 1;
  await shutdown('SIGTERM').catch(() => {});
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
