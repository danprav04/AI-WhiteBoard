import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BoardStore, isSafeMediaFilename } from './board-store.js';
import {
  ContentError,
  EXT_TO_IMAGE_MIME,
  IMAGE_MIME_TO_EXT,
  buildBoardFromJson,
  buildBoardFromRaw,
  normalizeLessonTitle,
  normalizeMime,
} from './content.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, '..');
const DEFAULT_PUBLIC_DIR = path.join(PROJECT_ROOT, 'public');
const DEFAULT_DATA_DIR = path.join(PROJECT_ROOT, 'data');
const DEFAULT_MAX_BODY_BYTES = 25 * 1024 * 1024;
const SSE_HEARTBEAT_MS = 20_000;

const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8', 'no-cache']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8', 'no-cache']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8', 'no-cache']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8', 'no-cache']],
  ['/markdown.js', ['markdown.js', 'text/javascript; charset=utf-8', 'no-cache']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml; charset=utf-8', 'public, max-age=86400']],
]);

const KNOWN_METHODS = new Map([
  ['/', 'GET, HEAD'],
  ['/index.html', 'GET, HEAD'],
  ['/styles.css', 'GET, HEAD'],
  ['/app.js', 'GET, HEAD'],
  ['/markdown.js', 'GET, HEAD'],
  ['/favicon.svg', 'GET, HEAD'],
  ['/api', 'GET, OPTIONS'],
  ['/api/', 'GET, OPTIONS'],
  ['/api/display', 'POST, OPTIONS'],
  ['/api/lessons', 'GET, POST, OPTIONS'],
  ['/api/events', 'GET, OPTIONS'],
  ['/api/health', 'GET, OPTIONS'],
  ['/ai-summary.md', 'GET, HEAD'],
  ['/ai-summary.txt', 'GET, HEAD'],
  ['/ai-rules.md', 'GET, HEAD'],
  ['/ai-rules.txt', 'GET, HEAD'],
]);

/**
 * Copy-ready documents for AI agents. Each entry is served as both `.md` and
 * `.txt` at `/ai-<key>.md|.txt`. `{{BASE_URL}}` (or, for the rulebook, every
 * occurrence of `http://localhost:8000`) is replaced with the request origin.
 */
const AI_DOCS = Object.freeze({
  summary: Object.freeze({
    file: 'AI-SUMMARY.md',
    placeholder: '{{BASE_URL}}',
  }),
  rules: Object.freeze({
    file: 'AI-RULES.md',
    placeholder: 'http://localhost:8000',
  }),
});

class HttpError extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.headers = headers;
  }
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function writeSse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function formatLimit(limitBytes) {
  if (limitBytes >= 1024 * 1024) {
    const mb = limitBytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  if (limitBytes >= 1024) return `${Math.round(limitBytes / 1024)} KB`;
  return `${limitBytes} bytes`;
}

function readBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const tooLarge = () =>
      new HttpError(413, `Request body is too large. The limit is ${formatLimit(limitBytes)}.`);

    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limitBytes) {
      req.resume();
      reject(tooLarge());
      return;
    }

    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > limitBytes) {
        chunks.length = 0;
        fail(tooLarge());
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total));
    });
    req.on('error', (err) => fail(err));
    req.on('aborted', () => fail(new HttpError(400, 'Request was aborted.')));
  });
}

function requestBaseUrl(req) {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const proto =
    forwardedProto === 'https' || forwardedProto === 'http'
      ? forwardedProto
      : req.socket.encrypted
        ? 'https'
        : 'http';
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000')
    .split(',')[0]
    .trim();
  const host = /^[A-Za-z0-9.\-:[\]]+$/.test(rawHost) ? rawHost : 'localhost:3000';
  return `${proto}://${host}`;
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ''), 'utf8');
  const right = Buffer.from(String(b ?? ''), 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function parseJsonBody(buffer, emptyMessage) {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  if (!text.trim()) {
    if (emptyMessage) return undefined;
    throw new ContentError('Request body is empty.');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ContentError('Request body must be valid JSON.');
  }
}

/**
 * Create the whiteboard HTTP server. Exported separately from the CLI entry
 * point so tests (and embedders) can start it on an ephemeral port.
 */
export function createWhiteboardServer({
  dataDir = DEFAULT_DATA_DIR,
  publicDir = DEFAULT_PUBLIC_DIR,
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
  writeToken = '',
} = {}) {
  const store = new BoardStore({ dataDir });
  const sseClients = new Set();

  const cleanupClient = (client) => {
    if (!sseClients.has(client)) return;
    sseClients.delete(client);
    clearInterval(client.heartbeat);
  };

  const broadcast = (event, payload) => {
    const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of [...sseClients]) {
      try {
        client.res.write(frame);
      } catch {
        cleanupClient(client);
      }
    }
  };

  store.on('change', (snapshot) => broadcast('state', { ok: true, ...snapshot }));

  const statePayload = () => ({ ok: true, ...store.snapshot() });

  const requireWriteAuth = (req) => {
    if (!writeToken) return;
    const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const match = /^Bearer\s+(.+)$/i.exec(auth);
    const bearer = match ? match[1].trim() : '';
    const apiKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
    const authorized = (bearer && safeEqual(bearer, writeToken)) || (apiKey && safeEqual(apiKey, writeToken));
    if (!authorized) {
      throw new HttpError(
        401,
        'Unauthorized. Send "Authorization: Bearer <token>" or "X-API-Key: <token>".',
        { 'WWW-Authenticate': 'Bearer' },
      );
    }
  };

  const handleDisplay = async (req, res, url) => {
    requireWriteAuth(req);
    const contentType = normalizeMime(req.headers['content-type'] || '');
    const body = await readBody(req, maxBodyBytes);
    if (body.length === 0) throw new ContentError('Request body is empty.');

    let pendingMedia = null;
    const saveImage = (buffer, mime) => {
      const ext = IMAGE_MIME_TO_EXT[mime];
      if (!ext) throw new ContentError(`Unsupported image type "${mime}".`);
      const filename = store.saveMedia(buffer, ext);
      pendingMedia = filename;
      return `/media/${filename}`;
    };

    try {
      let fields;
      if (contentType === '' || contentType === 'application/json' || contentType.endsWith('+json')) {
        const payload = parseJsonBody(body);
        fields = buildBoardFromJson(payload, { saveImage });
      } else {
        fields = buildBoardFromRaw({
          contentType,
          buffer: body,
          query: url.searchParams,
          saveImage,
        });
      }

      const result = store.addBoard(fields);
      pendingMedia = null; // The board is committed; keep its image file.
      sendJson(res, 201, {
        ok: true,
        board: result.board,
        lesson: result.lesson,
        version: result.version,
        view: '/',
      });
    } finally {
      if (pendingMedia) store.discardMedia(pendingMedia);
    }
  };

  const handleStartLesson = async (req, res) => {
    requireWriteAuth(req);
    const body = await readBody(req, maxBodyBytes);
    let title = null;

    if (body.length > 0) {
      const contentType = normalizeMime(req.headers['content-type'] || '');
      if (contentType && contentType !== 'application/json' && !contentType.endsWith('+json')) {
        throw new ContentError(
          'Start a lesson with an empty body or JSON like {"title":"Fractions"}.',
        );
      }
      const payload = parseJsonBody(body, true);
      if (payload !== undefined) {
        if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new ContentError('JSON body must be an object like {"title":"Fractions"}.');
        }
        if (payload.title !== undefined) title = normalizeLessonTitle(payload.title);
      }
    }

    const result = store.startLesson(title);
    sendJson(res, 201, {
      ok: true,
      lesson: result.lesson,
      currentLessonId: result.lesson.id,
      version: result.version,
      view: '/',
    });
  };

  const handleEvents = (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');

    const heartbeat = setInterval(() => {
      try {
        res.write(': keep-alive\n\n');
      } catch {
        cleanupClient(client);
      }
    }, SSE_HEARTBEAT_MS);
    heartbeat.unref?.();

    const client = { res, heartbeat };
    sseClients.add(client);
    req.on('close', () => cleanupClient(client));
    res.on('error', () => cleanupClient(client));

    try {
      writeSse(res, 'state', statePayload());
    } catch {
      cleanupClient(client);
    }
  };

  const serveStatic = async (req, res, { filename, contentType, cacheControl }) => {
    let data;
    try {
      data = await fsp.readFile(path.join(publicDir, filename));
    } catch (err) {
      if (err.code === 'ENOENT') throw new HttpError(404, 'Not found.');
      throw err;
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': data.length,
      'Cache-Control': cacheControl,
    });
    if (req.method === 'HEAD') res.end();
    else res.end(data);
  };

  const serveAiDoc = async (req, res, pathname, doc) => {
    let template;
    try {
      template = await fsp.readFile(path.join(PROJECT_ROOT, doc.file), 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') throw new HttpError(404, 'Not found.');
      throw err;
    }
    const body = template.replaceAll(doc.placeholder, requestBaseUrl(req));
    res.writeHead(200, {
      'Content-Type': pathname.endsWith('.txt') ? 'text/plain; charset=utf-8' : 'text/markdown; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    if (req.method === 'HEAD') res.end();
    else res.end(body);
  };

  const serveFont = async (req, res, filename) => {
    if (!/^[a-z0-9][a-z0-9-]*\.woff2$/i.test(filename)) throw new HttpError(404, 'Not found.');
    await serveStatic(req, res, {
      filename: path.join('fonts', filename),
      contentType: 'font/woff2',
      cacheControl: 'public, max-age=31536000, immutable',
    });
  };

  const serveMedia = async (req, res, pathname) => {
    let filename;
    try {
      filename = decodeURIComponent(pathname.slice('/media/'.length));
    } catch {
      throw new HttpError(404, 'Media not found.');
    }
    if (!filename || filename !== path.basename(filename) || !isSafeMediaFilename(filename)) {
      throw new HttpError(404, 'Media not found.');
    }

    const ext = filename.split('.').pop().toLowerCase();
    const contentType = EXT_TO_IMAGE_MIME[ext];
    const filePath = store.mediaPath(filename);
    if (!contentType || !filePath) throw new HttpError(404, 'Media not found.');

    let stat;
    try {
      stat = await fsp.stat(filePath);
    } catch (err) {
      if (err.code === 'ENOENT') throw new HttpError(404, 'Media not found.');
      throw err;
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Disposition': `inline; filename="${filename}"`,
      // Uploads are treated purely as images. Sandboxing stops scripts if an
      // SVG is opened directly in a tab.
      'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      'Access-Control-Allow-Origin': '*',
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  };

  const server = http.createServer(async (req, res) => {
    let pathname = '';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    try {
      const url = new URL(req.url || '/', 'http://localhost');
      pathname = url.pathname;
      const method = req.method || 'GET';

      if (pathname === '/api' || pathname.startsWith('/api/')) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key');
        res.setHeader('Access-Control-Max-Age', '86400');
        if (method === 'OPTIONS') {
          res.writeHead(204);
          res.end();
          return;
        }
      }

      if (pathname === '/api/display' && method === 'POST') {
        await handleDisplay(req, res, url);
        return;
      }
      if (pathname === '/api/lessons' && method === 'POST') {
        await handleStartLesson(req, res);
        return;
      }
      if (pathname === '/api/lessons' && method === 'GET') {
        sendJson(res, 200, statePayload());
        return;
      }
      if (pathname === '/api/events' && method === 'GET') {
        handleEvents(req, res);
        return;
      }
      if (pathname === '/api/health' && method === 'GET') {
        sendJson(res, 200, { ok: true, uptime: process.uptime() });
        return;
      }
      if ((pathname === '/ai-summary.md' || pathname === '/ai-summary.txt') && (method === 'GET' || method === 'HEAD')) {
        await serveAiDoc(req, res, pathname, AI_DOCS.summary);
        return;
      }
      if ((pathname === '/ai-rules.md' || pathname === '/ai-rules.txt') && (method === 'GET' || method === 'HEAD')) {
        await serveAiDoc(req, res, pathname, AI_DOCS.rules);
        return;
      }
      if ((pathname === '/api' || pathname === '/api/') && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          name: 'AI Whiteboard API',
          endpoints: {
            view: 'GET /',
            displayWhiteboard: 'POST /api/display',
            startLesson: 'POST /api/lessons',
            readState: 'GET /api/lessons',
            liveUpdates: 'GET /api/events',
            health: 'GET /api/health',
            aiSummary: 'GET /ai-summary.md',
            aiRules: 'GET /ai-rules.md',
          },
        });
        return;
      }

      if (pathname.startsWith('/media/') && (method === 'GET' || method === 'HEAD')) {
        await serveMedia(req, res, pathname);
        return;
      }

      if (pathname.startsWith('/fonts/') && (method === 'GET' || method === 'HEAD')) {
        await serveFont(req, res, pathname.slice('/fonts/'.length));
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        if (pathname === '/favicon.ico') {
          res.writeHead(204);
          res.end();
          return;
        }
        const entry = STATIC_FILES.get(pathname);
        if (entry) {
          await serveStatic(req, res, {
            filename: entry[0],
            contentType: entry[1],
            cacheControl: entry[2],
          });
          return;
        }
      }

      if (KNOWN_METHODS.has(pathname) || pathname.startsWith('/media/') || pathname.startsWith('/fonts/')) {
        const allow = KNOWN_METHODS.get(pathname) || 'GET, HEAD';
        throw new HttpError(405, 'Method not allowed.', { Allow: allow });
      }
      if (pathname === '/api' || pathname.startsWith('/api/')) {
        throw new HttpError(404, 'API route not found.');
      }
      throw new HttpError(404, 'Not found.');
    } catch (err) {
      const isKnown = err instanceof HttpError || err instanceof ContentError;
      const status = isKnown ? err.status : 500;
      if (!isKnown) console.error('[ai-whiteboard] Request failed:', err);

      if (res.writableEnded || res.destroyed) return;
      const message = isKnown ? err.message : 'Internal server error.';

      if (!res.headersSent) {
        if (err instanceof HttpError && err.headers) {
          for (const [key, value] of Object.entries(err.headers)) res.setHeader(key, value);
        }
        if (pathname === '/api' || pathname.startsWith('/api/')) {
          sendJson(res, status, { ok: false, error: message });
        } else {
          const body = `${message}\n`;
          res.writeHead(status, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Length': Buffer.byteLength(body),
          });
          res.end(body);
        }
      } else {
        res.end();
      }
    }
  });

  server.store = store;
  return server;
}
