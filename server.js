#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createWhiteboardServer } from './src/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function readPositiveNumber(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    console.error(`Invalid ${name}: expected a positive number, got "${raw}".`);
    process.exit(1);
  }
  return value;
}

function readPort(fallback) {
  const raw = process.env.PORT;
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    console.error(`Invalid PORT: expected an integer between 0 and 65535, got "${raw}".`);
    process.exit(1);
  }
  return value;
}

const port = readPort(3000);
const host = process.env.HOST?.trim() || '127.0.0.1';
const maxBodyMb = readPositiveNumber('MAX_BODY_MB', 25);
const dataDir = process.env.DATA_DIR?.trim() ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const writeToken = process.env.WHITEBOARD_TOKEN?.trim() || '';

let server;
try {
  server = createWhiteboardServer({
    dataDir,
    maxBodyBytes: Math.round(maxBodyMb * 1024 * 1024),
    writeToken,
  });
} catch (err) {
  console.error(`\n  Could not start AI Whiteboard: ${err.message}\n`);
  process.exit(1);
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n  Port ${port} is already in use. Try another one, for example: PORT=${port + 1} npm start\n`);
  } else {
    console.error('[ai-whiteboard] Server error:', err);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  const actualPort = server.address().port;
  let displayHost = host;
  if (host === '0.0.0.0' || host === '::') displayHost = 'localhost';
  else if (host === '127.0.0.1') displayHost = 'localhost';
  else if (host.includes(':') && !host.startsWith('[')) displayHost = `[${host}]`;

  const base = `http://${displayHost}:${actualPort}`;
  console.log('');
  console.log('  AI Whiteboard is live');
  console.log(`  -> View:     ${base}`);
  console.log(`  -> Minimal:  ${base}/?minimal=1`);
  console.log(`  -> Post:     POST ${base}/api/display`);
  console.log(`  -> Lesson:   POST ${base}/api/lessons`);
  console.log(`  -> For AI:   ${base}/ai-summary.md`);
  console.log(`  -> Data:     ${dataDir}`);
  if (writeToken) console.log('  -> Writes require WHITEBOARD_TOKEN');
  console.log('');
});

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  server.close(() => process.exit(0));
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
