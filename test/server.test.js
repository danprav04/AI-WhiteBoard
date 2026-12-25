import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { createWhiteboardServer } from '../src/server.js';
import { BoardStore } from '../src/board-store.js';

/** 1x1 transparent PNG. */
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function makeTempDir(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'aiwb-test-'));
  t.after(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {
      /* best-effort cleanup on Windows */
    }
  });
  return dir;
}

async function startServer(t, { dataDir, ...options } = {}) {
  const dir = dataDir || (await makeTempDir(t));
  const server = createWhiteboardServer({ dataDir: dir, ...options });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
  };
  t.after(close);
  return { server, dataDir: dir, base, port: server.address().port, close };
}

async function postJson(base, pathname, payload, headers = {}) {
  return fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });
}

async function postRaw(base, pathname, contentType, body, headers = {}) {
  const merged = { ...headers };
  if (contentType) merged['Content-Type'] = contentType;
  const init = { method: 'POST', headers: merged };
  if (body !== undefined) init.body = body;
  return fetch(`${base}${pathname}`, init);
}

async function getState(base) {
  const res = await fetch(`${base}/api/lessons`);
  assert.equal(res.status, 200);
  return res.json();
}

/** Send a request without fetch's URL normalization (for traversal tests). */
function rawRequest(base, { method = 'GET', path: requestPath = '/', headers = {}, body = undefined, chunks = undefined }) {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: url.hostname, port: url.port, method, path: requestPath, headers },
      (res) => {
        const parts = [];
        res.on('data', (chunk) => parts.push(chunk));
        res.on('end', () => {
          const buffer = Buffer.concat(parts);
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: buffer,
            text: () => buffer.toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (chunks) {
      for (const chunk of chunks) req.write(chunk);
      req.end();
    } else {
      req.end(body);
    }
  });
}

function openSse(url) {
  const events = [];
  let resRef = null;
  let buffer = '';
  const req = http.get(url, (res) => {
    resRef = res;
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      buffer += chunk;
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        let event = 'message';
        const data = [];
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
        }
        if (data.length > 0) events.push({ event, data: JSON.parse(data.join('\n')) });
      }
    });
  });
  req.on('error', () => {});
  return { events, response: () => resRef, close: () => req.destroy() };
}

async function waitForEvent(events, predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = events.find(predicate);
    if (found) return found;
    if (Date.now() > deadline) throw new Error('Timed out waiting for SSE event.');
    await sleep(20);
  }
}

/* ----------------------------------------------------------------------- */
/* Static app shell & routing                                               */
/* ----------------------------------------------------------------------- */

test('serves the app shell, static assets, fonts and API index', async (t) => {
  const { base } = await startServer(t);

  const index = await fetch(`${base}/`);
  assert.equal(index.status, 200);
  assert.equal(index.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(index.headers.get('cache-control'), 'no-cache');
  assert.equal(index.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(index.headers.get('referrer-policy'), 'no-referrer');
  const html = await index.text();
  assert.match(html, /id="viewer"/);
  assert.match(html, /id="minimalBtn"/);
  assert.match(html, /id="themeBtn"/);
  assert.match(html, /id="copyAiBtn"/);
  assert.match(html, /ai-whiteboard-theme/);
  assert.match(html, /name="theme-color"/);

  const head = await fetch(`${base}/`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.ok(Number(head.headers.get('content-length')) > 1000);

  for (const [pathname, type] of [
    ['/index.html', 'text/html; charset=utf-8'],
    ['/styles.css', 'text/css; charset=utf-8'],
    ['/app.js', 'text/javascript; charset=utf-8'],
    ['/markdown.js', 'text/javascript; charset=utf-8'],
    ['/favicon.svg', 'image/svg+xml; charset=utf-8'],
  ]) {
    const res = await fetch(`${base}${pathname}`);
    assert.equal(res.status, 200, pathname);
    assert.equal(res.headers.get('content-type'), type, pathname);
    assert.ok((await res.text()).length > 0, pathname);
  }

  const font = await fetch(`${base}/fonts/manrope-latin.woff2`);
  assert.equal(font.status, 200);
  assert.equal(font.headers.get('content-type'), 'font/woff2');
  assert.equal(font.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  const fontBytes = Buffer.from(await font.arrayBuffer());
  assert.equal(fontBytes.length, Number(font.headers.get('content-length')));
  assert.ok(fontBytes.length > 1000);

  const faviconIco = await fetch(`${base}/favicon.ico`);
  assert.equal(faviconIco.status, 204);

  const api = await fetch(`${base}/api`);
  assert.equal(api.status, 200);
  assert.equal(api.headers.get('access-control-allow-origin'), '*');
  assert.equal(api.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await api.json(), {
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

  const trailing = await fetch(`${base}/api/`);
  assert.equal(trailing.status, 200);

  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  const healthBody = await health.json();
  assert.equal(healthBody.ok, true);
  assert.equal(typeof healthBody.uptime, 'number');
});

test('method not allowed and not found responses', async (t) => {
  const { base } = await startServer(t);

  const cases = [
    ['POST', '/', 'GET, HEAD', false],
    ['PUT', '/api/display', 'POST, OPTIONS', true],
    ['POST', '/api/events', 'GET, OPTIONS', true],
    ['DELETE', '/api/lessons', 'GET, POST, OPTIONS', true],
    ['POST', '/api/health', 'GET, OPTIONS', true],
    ['POST', '/api', 'GET, OPTIONS', true],
    ['POST', '/ai-summary.md', 'GET, HEAD', false],
    ['POST', '/ai-summary.txt', 'GET, HEAD', false],
    ['POST', '/ai-rules.md', 'GET, HEAD', false],
    ['POST', '/ai-rules.txt', 'GET, HEAD', false],
  ];

  for (const [method, pathname, allow, isApi] of cases) {
    const res = await fetch(`${base}${pathname}`, { method });
    assert.equal(res.status, 405, `${method} ${pathname}`);
    assert.equal(res.headers.get('allow'), allow, `${method} ${pathname}`);
    if (isApi) {
      assert.equal(res.headers.get('access-control-allow-origin'), '*');
      const body = await res.json();
      assert.equal(body.ok, false);
      assert.match(body.error, /Method not allowed/);
    } else {
      assert.match(await res.text(), /Method not allowed/);
    }
  }

  const missing = await fetch(`${base}/does-not-exist`);
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), 'Not found.\n');

  const missingApi = await fetch(`${base}/api/nope`);
  assert.equal(missingApi.status, 404);
  assert.deepEqual(await missingApi.json(), { ok: false, error: 'API route not found.' });
});

test('CORS preflight is open on /api/*', async (t) => {
  const { base } = await startServer(t);

  for (const pathname of ['/api/display', '/api/lessons', '/api', '/api/events']) {
    const res = await fetch(`${base}${pathname}`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://agent.example',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type, x-api-key, authorization',
      },
    });
    assert.equal(res.status, 204, pathname);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.match(res.headers.get('access-control-allow-methods'), /POST/);
    const allowedHeaders = res.headers.get('access-control-allow-headers').toLowerCase();
    for (const header of ['content-type', 'authorization', 'x-api-key']) {
      assert.ok(allowedHeaders.includes(header), `${pathname} allows ${header}`);
    }
  }

  const notApi = await fetch(`${base}/`, { method: 'OPTIONS' });
  assert.equal(notApi.status, 405);
});

/* ----------------------------------------------------------------------- */
/* Lessons & whiteboards                                                    */
/* ----------------------------------------------------------------------- */

test('fresh store is empty and the first display creates Lesson 1', async (t) => {
  const { base } = await startServer(t);

  assert.deepEqual(await getState(base), {
    ok: true,
    version: 0,
    currentLessonId: null,
    lessonCount: 0,
    boardCount: 0,
    lessons: [],
  });

  const res = await postRaw(base, '/api/display', 'text/plain', 'Hello whiteboard');
  assert.equal(res.status, 201);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.version, 1);
  assert.equal(body.view, '/');
  assert.equal(body.lesson.title, 'Lesson 1');
  assert.equal(body.lesson.boardCount, 1);
  assert.equal(body.board.type, 'text');
  assert.equal(body.board.content, 'Hello whiteboard');
  assert.equal(body.board.lessonId, body.lesson.id);
  assert.match(body.board.id, /^[0-9a-f-]{36}$/);
  assert.ok(!Number.isNaN(Date.parse(body.board.createdAt)));

  const state = await getState(base);
  assert.equal(state.version, 1);
  assert.equal(state.currentLessonId, body.lesson.id);
  assert.equal(state.lessonCount, 1);
  assert.equal(state.boardCount, 1);
  assert.equal(state.lessons[0].id, body.lesson.id);
  assert.equal(state.lessons[0].boards.length, 1);
  assert.equal(state.lessons[0].boards[0].id, body.board.id);
});

test('starting lessons groups later whiteboards into the new current lesson', async (t) => {
  const { base } = await startServer(t);

  await postRaw(base, '/api/display', 'text/plain', 'Intro board');

  const empty = await fetch(`${base}/api/lessons`, { method: 'POST' });
  assert.equal(empty.status, 201);
  const lesson2 = await empty.json();
  assert.equal(lesson2.ok, true);
  assert.equal(lesson2.lesson.title, 'Lesson 2');
  assert.equal(lesson2.lesson.boardCount, 0);
  assert.equal(lesson2.currentLessonId, lesson2.lesson.id);
  assert.equal(lesson2.version, 2);
  assert.equal(lesson2.view, '/');

  const titled = await postJson(base, '/api/lessons', { title: '  Fractions   intro  ' });
  assert.equal(titled.status, 201);
  const lesson3 = await titled.json();
  assert.equal(lesson3.lesson.title, 'Fractions intro');
  assert.equal(lesson3.version, 3);

  const board = await postRaw(base, '/api/display?title=Warm-up', 'text/plain', 'Half of a whole');
  assert.equal(board.status, 201);
  const boardBody = await board.json();
  assert.equal(boardBody.lesson.id, lesson3.lesson.id);
  assert.equal(boardBody.lesson.title, 'Fractions intro');
  assert.equal(boardBody.lesson.boardCount, 1);

  const whitespaceTitle = await postJson(base, '/api/lessons', { title: '   ' });
  const whitespaceBody = await whitespaceTitle.json();
  assert.equal(whitespaceBody.lesson.title, 'Lesson 4');

  const objectBody = await postJson(base, '/api/lessons', {});
  assert.equal((await objectBody.json()).lesson.title, 'Lesson 5');

  const longTitle = await postJson(base, '/api/lessons', { title: 'x'.repeat(200) });
  assert.equal((await longTitle.json()).lesson.title.length, 120);

  const state = await getState(base);
  assert.equal(state.version, 7);
  assert.equal(state.lessonCount, 6);
  assert.equal(state.currentLessonId, state.lessons.at(-1).id);
  assert.deepEqual(
    state.lessons.map((lesson) => [lesson.title, lesson.boards.length]),
    [
      ['Lesson 1', 1],
      ['Lesson 2', 0],
      ['Fractions intro', 1],
      ['Lesson 4', 0],
      ['Lesson 5', 0],
      ['x'.repeat(120), 0],
    ],
  );
  assert.equal(new Set(state.lessons.map((lesson) => lesson.id)).size, 6);

  // Boards posted now land in the newest lesson; earlier history is untouched.
  await postRaw(base, '/api/display', 'text/plain', 'Latest lesson board');
  const after = await getState(base);
  assert.equal(after.lessons[0].boards[0].content, 'Intro board');
  assert.equal(after.lessons[2].boards[0].content, 'Half of a whole');
  assert.equal(after.lessons.at(-1).boards[0].content, 'Latest lesson board');
  assert.equal(after.boardCount, 3);
});

test('JSON boards support explicit types, aliases and type inference', async (t) => {
  const { base } = await startServer(t);

  const post = async (payload) => {
    const res = await postJson(base, '/api/display', payload);
    assert.equal(res.status, 201, JSON.stringify(payload));
    return (await res.json()).board;
  };

  let board = await post({ type: 'markdown', title: ' Big idea ', caption: ' Subtitle ', content: '# Hello\n\nSome **markdown**.' });
  assert.equal(board.type, 'markdown');
  assert.equal(board.title, 'Big idea');
  assert.equal(board.caption, 'Subtitle');
  assert.equal(board.content, '# Hello\n\nSome **markdown**.');

  board = await post({ type: 'text', content: 'A plain note.' });
  assert.equal(board.type, 'text');
  assert.equal(board.content, 'A plain note.');
  assert.equal(board.title, undefined);

  board = await post({ type: 'code', language: 'JavaScript', content: 'console.log(1);' });
  assert.equal(board.type, 'code');
  assert.equal(board.language, 'javascript');

  board = await post({ type: 'code', content: 'no language given' });
  assert.equal(board.language, 'text');

  board = await post({ type: 'html', content: '<h1>Interactive</h1>' });
  assert.equal(board.type, 'html');
  assert.equal(board.content, '<h1>Interactive</h1>');

  // Inferred types (no explicit "type").
  board = await post({ content: 'just content' });
  assert.equal(board.type, 'text');

  board = await post({ content: 'print("hi")', language: 'python' });
  assert.equal(board.type, 'code');
  assert.equal(board.language, 'python');
  assert.equal(board.content, 'print("hi")');

  board = await post({ markdown: '**inferred**' });
  assert.equal(board.type, 'markdown');
  assert.equal(board.content, '**inferred**');

  board = await post({ html: '<p>inferred</p>' });
  assert.equal(board.type, 'html');
  assert.equal(board.content, '<p>inferred</p>');

  board = await post({ code: 'const x = 1;', lang: 'TS' });
  assert.equal(board.type, 'code');
  assert.equal(board.language, 'ts');
  assert.equal(board.content, 'const x = 1;');

  board = await post({ text: 'inferred note' });
  assert.equal(board.type, 'text');
  assert.equal(board.content, 'inferred note');

  board = await post({ type: 'md', content: '# alias' });
  assert.equal(board.type, 'markdown');

  board = await post({ type: 'img', image: 'https://example.com/alias.png', alt: 'Alias image' });
  assert.equal(board.type, 'image');
  assert.equal(board.src, 'https://example.com/alias.png');
  assert.equal(board.alt, 'Alias image');

  board = await post({ type: 'image', url: 'https://example.com/pic.png?size=2', title: 'Remote', caption: 'Hotlinked' });
  assert.equal(board.type, 'image');
  assert.equal(board.src, 'https://example.com/pic.png?size=2');
  assert.equal(board.title, 'Remote');
  assert.equal(board.caption, 'Hotlinked');

  board = await post({ url: 'http://example.com/inferred.png' });
  assert.equal(board.type, 'image');
  assert.equal(board.src, 'http://example.com/inferred.png');

  board = await post({ type: 'text', content: 'C\u0000lean', title: 't'.repeat(300), caption: 'c'.repeat(2500) });
  assert.equal(board.content, 'Clean');
  assert.equal(board.title.length, 160);
  assert.equal(board.caption.length, 2000);

  const state = await getState(base);
  assert.equal(state.boardCount, 16);
  assert.ok(state.lessons[0].boards.every((item) => item.lessonId === state.lessons[0].id));
});

test('uploads: base64 + mimeType, data URL and SVG are persisted and served safely', async (t) => {
  const { base, dataDir } = await startServer(t);

  const uploaded = await postJson(base, '/api/display', {
    type: 'image',
    mimeType: 'image/png',
    data: PNG_BYTES.toString('base64'),
    title: 'Pixel',
    alt: 'One transparent pixel',
    caption: 'Base64 upload',
  });
  assert.equal(uploaded.status, 201);
  const uploadBoard = (await uploaded.json()).board;
  assert.equal(uploadBoard.type, 'image');
  assert.match(uploadBoard.src, /^\/media\/[0-9a-f-]{36}\.png$/);
  assert.equal(uploadBoard.title, 'Pixel');
  assert.equal(uploadBoard.alt, 'One transparent pixel');
  assert.equal(uploadBoard.caption, 'Base64 upload');
  assert.ok(!uploadBoard.src.includes(dataDir));

  const media = await fetch(`${base}${uploadBoard.src}`);
  assert.equal(media.status, 200);
  assert.equal(media.headers.get('content-type'), 'image/png');
  assert.equal(media.headers.get('content-length'), String(PNG_BYTES.length));
  assert.equal(media.headers.get('access-control-allow-origin'), '*');
  assert.equal(media.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(media.headers.get('content-security-policy'), "sandbox; default-src 'none'; style-src 'unsafe-inline'");
  assert.match(media.headers.get('content-disposition'), /^inline; filename="[0-9a-f-]{36}\.png"$/);
  assert.equal(media.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), PNG_BYTES);

  const mediaHead = await fetch(`${base}${uploadBoard.src}`, { method: 'HEAD' });
  assert.equal(mediaHead.status, 200);
  assert.equal(mediaHead.headers.get('content-type'), 'image/png');
  assert.equal((await mediaHead.arrayBuffer()).byteLength, 0);

  const dataUrl = await postJson(base, '/api/display', {
    type: 'image',
    url: `data:image/png;base64,${PNG_BYTES.toString('base64')}`,
  });
  assert.equal(dataUrl.status, 201);
  const dataUrlBoard = (await dataUrl.json()).board;
  assert.match(dataUrlBoard.src, /^\/media\/[0-9a-f-]{36}\.png$/);
  assert.notEqual(dataUrlBoard.src, uploadBoard.src);
  const dataUrlMedia = await fetch(`${base}${dataUrlBoard.src}`);
  assert.deepEqual(Buffer.from(await dataUrlMedia.arrayBuffer()), PNG_BYTES);

  const svgMarkup = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="tomato"/></svg>';
  const svg = await postJson(base, '/api/display', {
    type: 'image',
    image: `data:image/svg+xml,${encodeURIComponent(svgMarkup)}`,
  });
  assert.equal(svg.status, 201);
  const svgBoard = (await svg.json()).board;
  assert.match(svgBoard.src, /^\/media\/[0-9a-f-]{36}\.svg$/);
  const svgMedia = await fetch(`${base}${svgBoard.src}`);
  assert.equal(svgMedia.status, 200);
  assert.equal(svgMedia.headers.get('content-type'), 'image/svg+xml');
  assert.equal(svgMedia.headers.get('content-security-policy'), "sandbox; default-src 'none'; style-src 'unsafe-inline'");
  assert.equal(await svgMedia.text(), svgMarkup);

  const uploads = fs.readdirSync(path.join(dataDir, 'uploads')).sort();
  assert.equal(uploads.length, 3);
  for (const filename of uploads) {
    assert.match(filename, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|svg)$/);
  }

  const state = await getState(base);
  assert.equal(state.boardCount, 3);
  assert.ok(state.lessons[0].boards.every((item) => item.type === 'image'));
});

test('raw bodies: images, text, markdown, code and html with query overrides', async (t) => {
  const { base } = await startServer(t);

  const png = await postRaw(base, '/api/display?title=Photo&caption=Nice%20shot&alt=A%20dot', 'image/png', PNG_BYTES);
  assert.equal(png.status, 201);
  const pngBoard = (await png.json()).board;
  assert.equal(pngBoard.type, 'image');
  assert.match(pngBoard.src, /^\/media\/[0-9a-f-]{36}\.png$/);
  assert.equal(pngBoard.title, 'Photo');
  assert.equal(pngBoard.caption, 'Nice shot');
  assert.equal(pngBoard.alt, 'A dot');
  const pngMedia = await fetch(`${base}${pngBoard.src}`);
  assert.deepEqual(Buffer.from(await pngMedia.arrayBuffer()), PNG_BYTES);

  const jpg = await postRaw(base, '/api/display', 'image/jpg', PNG_BYTES);
  assert.equal(jpg.status, 201);
  const jpgBoard = (await jpg.json()).board;
  assert.match(jpgBoard.src, /^\/media\/[0-9a-f-]{36}\.jpg$/);
  const jpgMedia = await fetch(`${base}${jpgBoard.src}`);
  assert.equal(jpgMedia.status, 200);
  assert.equal(jpgMedia.headers.get('content-type'), 'image/jpeg');

  const jpeg = await postRaw(base, '/api/display', 'image/jpeg; charset=binary', PNG_BYTES);
  assert.match((await jpeg.json()).board.src, /\.jpg$/);

  const text = await postRaw(base, '/api/display?title=Notes&caption=Sub', 'text/plain; charset=utf-8', 'Line one\nLine two');
  assert.equal(text.status, 201);
  const textBoard = (await text.json()).board;
  assert.equal(textBoard.type, 'text');
  assert.equal(textBoard.content, 'Line one\nLine two');
  assert.equal(textBoard.title, 'Notes');
  assert.equal(textBoard.caption, 'Sub');

  const markdown = await postRaw(base, '/api/display', 'text/markdown', '# Heading\n\n- item');
  const markdownBoard = (await markdown.json()).board;
  assert.equal(markdownBoard.type, 'markdown');
  assert.equal(markdownBoard.content, '# Heading\n\n- item');

  const mdOverride = await postRaw(base, '/api/display?type=markdown', 'text/plain', '# From plain');
  assert.equal((await mdOverride.json()).board.type, 'markdown');

  const code = await postRaw(base, '/api/display?type=code&language=Python&title=Snippet', 'text/plain', 'print("hi")');
  const codeBoard = (await code.json()).board;
  assert.equal(codeBoard.type, 'code');
  assert.equal(codeBoard.language, 'python');
  assert.equal(codeBoard.title, 'Snippet');
  assert.equal(codeBoard.content, 'print("hi")');

  const textFromMd = await postRaw(base, '/api/display?type=text', 'text/markdown', 'not rendered');
  assert.equal((await textFromMd.json()).board.type, 'text');

  const html = await postRaw(base, '/api/display?title=Demo', 'text/html; charset=utf-8', '<h1>Hi</h1>');
  const htmlBoard = (await html.json()).board;
  assert.equal(htmlBoard.type, 'html');
  assert.equal(htmlBoard.content, '<h1>Hi</h1>');
  assert.equal(htmlBoard.title, 'Demo');

  const htmlOverride = await postRaw(base, '/api/display?type=html&title=Try%20it', 'text/plain', '<button>Tap</button>');
  assert.equal((await htmlOverride.json()).board.type, 'html');

  const bom = await postRaw(base, '/api/display?type=markdown', 'text/plain', `\uFEFF# BOM title`);
  assert.equal((await bom.json()).board.content, '# BOM title');

  const jsonCharset = await postRaw(base, '/api/display', 'application/json; charset=utf-8', JSON.stringify({ type: 'text', content: 'json via raw' }));
  assert.equal(jsonCharset.status, 201);
  assert.equal((await jsonCharset.json()).board.content, 'json via raw');

  // Empty or non-text-like overrides are rejected without adding boards.
  const imageOverride = await postRaw(base, '/api/display?type=image', 'text/plain', 'not an image');
  assert.equal(imageOverride.status, 400);
  assert.match((await imageOverride.json()).error, /may be text, markdown, code, or html/);

  const badOverride = await postRaw(base, '/api/display?type=video', 'text/plain', 'x');
  assert.equal(badOverride.status, 400);
  assert.match((await badOverride.json()).error, /Unsupported type/);

  const state = await getState(base);
  assert.equal(state.boardCount, 12);
});

/* ----------------------------------------------------------------------- */
/* Validation & error handling                                              */
/* ----------------------------------------------------------------------- */

test('invalid JSON payloads return 400 and never add boards', async (t) => {
  const { base } = await startServer(t);

  const cases = [
    ['unsupported type', { type: 'video', content: 'x' }, /Unsupported type/],
    ['missing content', { type: 'text' }, /need a string "content"/],
    ['non-string content', { type: 'text', content: 42 }, /need a string "content"/],
    ['blank content', { type: 'text', content: '   \n\t ' }, /cannot be empty/],
    ['blank html', { type: 'html', content: '   ' }, /cannot be empty/],
    ['image without source', { type: 'image' }, /need a "url", "data", or "image"/],
    ['image ftp url', { type: 'image', url: 'ftp://example.com/a.png' }, /need an http\(s\)/],
    ['image relative url', { type: 'image', url: '/media/a.png' }, /need an http\(s\)/],
    ['image malformed url', { type: 'image', url: 'http://' }, /not valid/],
    ['unsupported data url mime', { type: 'image', url: 'data:image/tiff;base64,AAAA' }, /Unsupported image MIME type/],
    ['invalid base64 data url', { type: 'image', url: 'data:image/png;base64,***' }, /not valid base64/],
    ['unsupported mimeType', { type: 'image', data: 'AAAA', mimeType: 'image/tiff' }, /Unsupported image mimeType/],
    ['data without mimeType', { type: 'image', data: 'AAAA' }, /need an http\(s\)/],
    ['invalid base64 data', { type: 'image', data: 'not base64!!', mimeType: 'image/png' }, /not valid base64/],
    ['empty data url', { type: 'image', url: 'data:image/png;base64,' }, /empty/i],
    ['unknown shape', {}, /Could not tell what to display/],
    ['array body', [], /JSON body must be an object/],
    ['string body', 'hello', /JSON body must be an object/],
    ['number body', 7, /JSON body must be an object/],
  ];

  for (const [name, payload, pattern] of cases) {
    const res = await postJson(base, '/api/display', payload);
    assert.equal(res.status, 400, name);
    assert.equal(res.headers.get('access-control-allow-origin'), '*', name);
    const body = await res.json();
    assert.equal(body.ok, false, name);
    assert.match(body.error, pattern, name);
  }

  const state = await getState(base);
  assert.equal(state.version, 0);
  assert.equal(state.boardCount, 0);

  // Malformed JSON text.
  const malformed = await postRaw(base, '/api/display', 'application/json', '{"type":"text",');
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { ok: false, error: 'Request body must be valid JSON.' });

  // Empty bodies.
  const emptyRaw = await postRaw(base, '/api/display', 'text/plain', '');
  assert.equal(emptyRaw.status, 400);
  assert.match((await emptyRaw.json()).error, /empty/i);

  const emptyJson = await postRaw(base, '/api/display', 'application/json', '   ');
  assert.equal(emptyJson.status, 400);
  assert.match((await emptyJson.json()).error, /empty/i);

  const noBody = await fetch(`${base}/api/display`, { method: 'POST' });
  assert.equal(noBody.status, 400);
  assert.match((await noBody.json()).error, /empty/i);

  const stillEmpty = await getState(base);
  assert.equal(stillEmpty.version, 0);
  assert.equal(stillEmpty.boardCount, 0);
});

test('unsupported Content-Types for raw bodies return 415', async (t) => {
  const { base } = await startServer(t);

  const cases = [
    ['application/xml', '<x/>'],
    ['application/x-www-form-urlencoded', 'type=text&content=hi'],
    ['multipart/form-data; boundary=x', '--x--'],
    ['image/tiff', Buffer.from([1, 2, 3])],
    ['application/octet-stream', Buffer.from([1, 2, 3])],
  ];

  for (const [contentType, body] of cases) {
    const res = await postRaw(base, '/api/display', contentType, body);
    assert.equal(res.status, 415, contentType);
    const parsed = await res.json();
    assert.equal(parsed.ok, false, contentType);
    assert.match(parsed.error, /Unsupported/, contentType);
  }

  const imageError = await postRaw(base, '/api/display', 'image/tiff', Buffer.from([1, 2, 3]));
  assert.match((await imageError.json()).error, /PNG, JPEG, GIF, WebP, AVIF, SVG, BMP, or ICO/);

  const state = await getState(base);
  assert.equal(state.version, 0);
});

test('oversized bodies are rejected with 413 (both declared and chunked)', async (t) => {
  const { base, dataDir } = await startServer(t, { maxBodyBytes: 1024 });

  const declared = await postRaw(base, '/api/display', 'text/plain', 'a'.repeat(5000));
  assert.equal(declared.status, 413);
  const declaredBody = await declared.json();
  assert.equal(declaredBody.ok, false);
  assert.match(declaredBody.error, /too large/i);
  assert.match(declaredBody.error, /1 KB/);

  const chunked = await rawRequest(base, {
    method: 'POST',
    path: '/api/display',
    headers: { 'Content-Type': 'text/plain' },
    chunks: ['a'.repeat(600), 'b'.repeat(600)],
  });
  assert.equal(chunked.status, 413);
  assert.match(chunked.headers['content-type'], /application\/json/);
  assert.equal(JSON.parse(chunked.text()).ok, false);

  const bigJson = await postJson(base, '/api/display', { type: 'text', content: 'z'.repeat(4000) });
  assert.equal(bigJson.status, 413);

  const state = await getState(base);
  assert.equal(state.version, 0);
  assert.equal(state.boardCount, 0);
  assert.deepEqual(fs.readdirSync(path.join(dataDir, 'uploads')), []);

  // A body within the limit still succeeds.
  const ok = await postRaw(base, '/api/display', 'text/plain', 'small enough');
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).version, 1);
});

test('invalid /api/lessons requests are rejected cleanly', async (t) => {
  const { base } = await startServer(t);

  const wrongType = await postRaw(base, '/api/lessons', 'text/plain', 'Fractions');
  assert.equal(wrongType.status, 400);
  assert.match((await wrongType.json()).error, /Start a lesson with an empty body or JSON/);

  const malformed = await postRaw(base, '/api/lessons', 'application/json', '{"title":');
  assert.equal(malformed.status, 400);
  assert.match((await malformed.json()).error, /valid JSON/);

  const badBody = await postJson(base, '/api/lessons', null);
  assert.equal(badBody.status, 400);
  assert.match((await badBody.json()).error, /must be an object/);

  const arrayBody = await postJson(base, '/api/lessons', ['Fractions']);
  assert.equal(arrayBody.status, 400);
  assert.match((await arrayBody.json()).error, /must be an object/);

  const numberTitle = await postJson(base, '/api/lessons', { title: 42 });
  assert.equal(numberTitle.status, 400);
  assert.match((await numberTitle.json()).error, /"title" must be a string/);

  const big = await postRaw(base, '/api/lessons', 'application/json', JSON.stringify({ title: 'x'.repeat(30000) }));
  assert.equal(big.status, 201); // under the 25 MB default; title is clamped
  assert.equal((await big.json()).lesson.title.length, 120);

  const state = await getState(base);
  assert.equal(state.lessonCount, 1);
  assert.equal(state.version, 1);
});

test('malformed JSON bodies sent without a Content-Type are still parsed as JSON', async (t) => {
  const { base } = await startServer(t);

  const res = await rawRequest(base, {
    method: 'POST',
    path: '/api/display',
    headers: {},
    body: JSON.stringify({ type: 'text', content: 'no content type header' }),
  });
  assert.equal(res.status, 201);
  assert.equal(JSON.parse(res.text()).board.type, 'text');
});

/* ----------------------------------------------------------------------- */
/* Persistence, recovery & durability                                       */
/* ----------------------------------------------------------------------- */

test('history, lessons and uploads persist across restarts (append-only)', async (t) => {
  const dir = await makeTempDir(t);

  const first = await startServer(t, { dataDir: dir });
  const imgRes = await postRaw(first.base, '/api/display?title=Leaf&alt=Green%20leaf', 'image/png', PNG_BYTES);
  assert.equal(imgRes.status, 201);
  const image = (await imgRes.json()).board;

  const mdRes = await postRaw(first.base, '/api/display?title=Notes', 'text/markdown', '# Notes\n\n- one');
  assert.equal(mdRes.status, 201);

  const lessonRes = await postJson(first.base, '/api/lessons', { title: 'Fractions' });
  assert.equal(lessonRes.status, 201);
  const fractions = (await lessonRes.json()).lesson;

  const textRes = await postRaw(first.base, '/api/display?title=Fractions%20intro', 'text/plain', 'Half of a whole');
  assert.equal(textRes.status, 201);

  const before = await getState(first.base);
  assert.equal(before.version, 4);
  assert.equal(before.lessonCount, 2);
  assert.equal(before.boardCount, 3);
  await first.close();

  // On-disk layout.
  const storeFile = path.join(dir, 'store.json');
  const backupFile = path.join(dir, 'store.json.bak');
  const stored = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
  assert.equal(stored.schemaVersion, 1);
  assert.equal(stored.version, 4);
  assert.equal(stored.currentLessonId, fractions.id);
  assert.deepEqual(
    stored.lessons.map((lesson) => [lesson.title, lesson.boards.length]),
    [
      ['Lesson 1', 2],
      ['Fractions', 1],
    ],
  );
  const backup = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
  assert.equal(backup.version, 3);
  assert.equal(backup.lessons[0].boards.length, 2);
  assert.equal(backup.lessons[1].boards.length, 0);

  const uploads = fs.readdirSync(path.join(dir, 'uploads'));
  assert.equal(uploads.length, 1);
  assert.match(uploads[0], /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/);
  assert.equal(uploads[0], path.basename(image.src));
  assert.equal(fs.readFileSync(path.join(dir, 'uploads', uploads[0])).compare(PNG_BYTES), 0);

  // No absolute paths leak through the API.
  assert.ok(!JSON.stringify(before).includes(dir));
  assert.ok(!JSON.stringify(stored).includes('uploads'));

  // Restart: exact same history, media still available, posting appends.
  const second = await startServer(t, { dataDir: dir });
  const after = await getState(second.base);
  assert.deepEqual(after, before);

  const media = await fetch(`${second.base}${image.src}`);
  assert.equal(media.status, 200);
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), PNG_BYTES);

  const more = await postRaw(second.base, '/api/display', 'text/plain', 'Added after restart');
  assert.equal(more.status, 201);
  const moreBody = await more.json();
  assert.equal(moreBody.version, 5);
  assert.equal(moreBody.lesson.id, fractions.id);
  assert.equal(moreBody.lesson.boardCount, 2);
  await second.close();

  const third = await startServer(t, { dataDir: dir });
  const finalState = await getState(third.base);
  assert.equal(finalState.version, 5);
  assert.equal(finalState.boardCount, 4);
  assert.equal(finalState.lessonCount, 2);
  assert.equal(finalState.lessons[0].boards[0].id, before.lessons[0].boards[0].id);
  assert.equal(finalState.lessons[0].boards[0].src, image.src);
  assert.equal(finalState.lessons[1].boards[1].content, 'Added after restart');
  assert.equal(finalState.lessons[1].boards[1].title, undefined);
});

test('a corrupt store.json is recovered from store.json.bak and repaired', async (t) => {
  const dir = await makeTempDir(t);

  const first = await startServer(t, { dataDir: dir });
  const one = await (await postRaw(first.base, '/api/display', 'text/plain', 'Board one')).json();
  await postRaw(first.base, '/api/display', 'text/plain', 'Board two');
  await first.close();

  // store.json holds version 2, store.json.bak holds version 1.
  fs.writeFileSync(path.join(dir, 'store.json'), '{ this is not valid json', 'utf8');

  const recovered = await startServer(t, { dataDir: dir });
  const state = await getState(recovered.base);
  assert.equal(state.version, 1);
  assert.equal(state.boardCount, 1);
  assert.equal(state.lessons[0].boards[0].id, one.board.id);
  assert.equal(state.lessons[0].boards[0].content, 'Board one');

  // The primary file is valid again immediately after recovery...
  const repaired = JSON.parse(fs.readFileSync(path.join(dir, 'store.json'), 'utf8'));
  assert.equal(repaired.version, 1);
  assert.equal(repaired.lessons[0].boards.length, 1);

  // ...and the next save never copies corrupt data over the good backup.
  const posted = await (await postRaw(recovered.base, '/api/display', 'text/plain', 'Board three')).json();
  assert.equal(posted.version, 2);
  const primaryAfter = JSON.parse(fs.readFileSync(path.join(dir, 'store.json'), 'utf8'));
  assert.equal(primaryAfter.version, 2);
  assert.equal(primaryAfter.lessons[0].boards.length, 2);
  const backupAfter = JSON.parse(fs.readFileSync(path.join(dir, 'store.json.bak'), 'utf8'));
  assert.equal(backupAfter.version, 1);
  assert.equal(backupAfter.lessons[0].boards[0].content, 'Board one');
  await recovered.close();

  const reopened = await startServer(t, { dataDir: dir });
  const finalState = await getState(reopened.base);
  assert.equal(finalState.version, 2);
  assert.deepEqual(
    finalState.lessons[0].boards.map((board) => board.content),
    ['Board one', 'Board three'],
  );
});

test('a schema-invalid store.json is also recovered from backup, including when missing', async (t) => {
  const dir = await makeTempDir(t);
  const first = await startServer(t, { dataDir: dir });
  await postRaw(first.base, '/api/display', 'text/plain', 'First');
  await postRaw(first.base, '/api/display', 'text/plain', 'Second');
  await first.close();

  // Valid JSON but wrong shape -> treated as corrupt.
  fs.writeFileSync(
    path.join(dir, 'store.json'),
    JSON.stringify({ schemaVersion: 99, version: 50, currentLessonId: null, lessons: 'nope' }),
    'utf8',
  );
  const recovered = await startServer(t, { dataDir: dir });
  const state = await getState(recovered.base);
  assert.equal(state.version, 1);
  assert.equal(state.boardCount, 1);
  assert.equal(state.lessons[0].boards[0].content, 'First');
  await recovered.close();

  // Primary missing, backup still valid -> recovered.
  fs.unlinkSync(path.join(dir, 'store.json'));
  const fromBackupOnly = await startServer(t, { dataDir: dir });
  const secondState = await getState(fromBackupOnly.base);
  assert.equal(secondState.boardCount, 1);
  assert.equal(secondState.lessons[0].boards[0].content, 'First');
  assert.ok(fs.existsSync(path.join(dir, 'store.json')));
});

test('refuses to start when the store and backup are both unusable', async (t) => {
  // Corrupt primary + corrupt backup.
  const dir = await makeTempDir(t);
  fs.writeFileSync(path.join(dir, 'store.json'), '{broken', 'utf8');
  fs.writeFileSync(path.join(dir, 'store.json.bak'), 'also {broken', 'utf8');
  assert.throws(
    () => createWhiteboardServer({ dataDir: dir }),
    /Refusing to start with a corrupt store/,
  );
  // Corrupt files are left untouched for inspection.
  assert.equal(fs.readFileSync(path.join(dir, 'store.json'), 'utf8'), '{broken');
  assert.equal(fs.readFileSync(path.join(dir, 'store.json.bak'), 'utf8'), 'also {broken');

  // Corrupt primary without any backup.
  const noBackup = await makeTempDir(t);
  fs.writeFileSync(path.join(noBackup, 'store.json'), 'not json at all', 'utf8');
  assert.throws(() => new BoardStore({ dataDir: noBackup }), /Refusing to start with a corrupt store/);
  assert.equal(fs.readFileSync(path.join(noBackup, 'store.json'), 'utf8'), 'not json at all');

  // Missing primary with a corrupt backup.
  const badBackup = await makeTempDir(t);
  fs.writeFileSync(path.join(badBackup, 'store.json.bak'), '[]', 'utf8');
  assert.throws(() => new BoardStore({ dataDir: badBackup }), /Refusing to start with a corrupt store/);

  // A fresh directory (neither file exists) starts empty instead.
  const fresh = await makeTempDir(t);
  const store = new BoardStore({ dataDir: fresh });
  assert.equal(store.version, 0);
  assert.equal(store.currentLessonId, null);
  assert.deepEqual(store.snapshot().lessons, []);
});

/* ----------------------------------------------------------------------- */
/* Media serving security                                                   */
/* ----------------------------------------------------------------------- */

test('media route rejects traversal, bad names and wrong methods', async (t) => {
  const { base } = await startServer(t);

  // Create a valid image so real media exists alongside store.json.
  const board = (await (await postRaw(base, '/api/display', 'image/png', PNG_BYTES)).json()).board;
  const goodPath = board.src;
  assert.equal((await fetch(`${base}${goodPath}`)).status, 200);

  const hostilePaths = [
    '/media/../store.json',
    '/media/..%2fstore.json',
    '/media/%2e%2e%2fstore.json',
    '/media/..%2f..%2fpackage.json',
    '/media/..%5cstore.json',
    '/media/%2e%2e%5cstore.json',
    '/media/../../package.json',
    '/media/' + encodeURIComponent('../store.json'),
    '/media/sub/dir.png',
    '/media/',
    '/media/%E0%A4%A',
    '/media/00000000-0000-4000-8000-000000000000.png',
    '/media/not-a-uuid.png',
    goodPath.replace(/\.png$/, '.exe'),
    goodPath.replace(/\.png$/, '.txt'),
    goodPath + '.bak',
    goodPath.toUpperCase(),
  ];

  for (const hostile of hostilePaths) {
    const res = await rawRequest(base, { path: hostile });
    assert.equal(res.status, 404, hostile);
    const text = res.text();
    assert.ok(!text.includes('schemaVersion'), `${hostile} leaks store data`);
    assert.ok(!text.includes('ai-whiteboard'), `${hostile} leaks package data`);
    assert.equal(res.headers['access-control-allow-origin'], undefined, hostile);
  }

  const postMedia = await rawRequest(base, { method: 'POST', path: goodPath });
  assert.equal(postMedia.status, 405);
  assert.equal(postMedia.headers.allow, 'GET, HEAD');

  const deleteMedia = await rawRequest(base, { method: 'DELETE', path: goodPath });
  assert.equal(deleteMedia.status, 405);

  // Static files are not reachable through /media and vice versa.
  assert.equal((await fetch(`${base}/media/styles.css`)).status, 404);
  assert.equal((await fetch(`${base}/../package.json`)).status, 404);
  assert.equal((await fetch(`${base}/store.json`)).status, 404);
  assert.equal((await fetch(`${base}/data/store.json`)).status, 404);
  assert.equal((await fetch(`${base}/src/server.js`)).status, 404);
});

test('font route only serves bundled woff2 files', async (t) => {
  const { base } = await startServer(t);

  assert.equal((await fetch(`${base}/fonts/manrope-latin.woff2`)).status, 200);
  assert.equal((await fetch(`${base}/fonts/jetbrains-mono-latin.woff2`, { method: 'HEAD' })).status, 200);

  const hostile = [
    '/fonts/..%2fpackage.json',
    '/fonts/%2e%2e%2fpackage.json',
    '/fonts/..%5cpackage.json',
    '/fonts/manrope-latin.woff2.bak',
    '/fonts/not-there.woff2',
    '/fonts/OFL-Manrope.txt',
    '/fonts/',
  ];
  for (const requestPath of hostile) {
    const res = await rawRequest(base, { path: requestPath });
    assert.equal(res.status, 404, requestPath);
    assert.ok(!res.text().includes('ai-whiteboard'), requestPath);
  }
});

/* ----------------------------------------------------------------------- */
/* Optional write token                                                     */
/* ----------------------------------------------------------------------- */

test('WHITEBOARD_TOKEN protects writes but not reads', async (t) => {
  const token = 'super-secret-token';
  const { base } = await startServer(t, { writeToken: token });

  const noAuth = await postRaw(base, '/api/display', 'text/plain', 'blocked');
  assert.equal(noAuth.status, 401);
  assert.equal(noAuth.headers.get('www-authenticate'), 'Bearer');
  assert.equal(noAuth.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await noAuth.json(), {
    ok: false,
    error: 'Unauthorized. Send "Authorization: Bearer <token>" or "X-API-Key: <token>".',
  });

  const wrong = await postJson(base, '/api/display', { type: 'text', content: 'blocked' }, { Authorization: 'Bearer wrong-token-here' });
  assert.equal(wrong.status, 401);

  const wrongCase = await postRaw(base, '/api/display', 'text/plain', 'blocked', { Authorization: `Bearer ${token.toUpperCase()}` });
  assert.equal(wrongCase.status, 401);

  const badScheme = await postRaw(base, '/api/display', 'text/plain', 'blocked', { Authorization: `Basic ${token}` });
  assert.equal(badScheme.status, 401);

  const emptyBearer = await postRaw(base, '/api/display', 'text/plain', 'blocked', { Authorization: 'Bearer ' });
  assert.equal(emptyBearer.status, 401);

  const lessonNoAuth = await postJson(base, '/api/lessons', { title: 'Blocked lesson' });
  assert.equal(lessonNoAuth.status, 401);
  assert.equal(lessonNoAuth.headers.get('www-authenticate'), 'Bearer');

  const lessonWrong = await postJson(base, '/api/lessons', { title: 'Blocked lesson' }, { 'X-API-Key': 'nope' });
  assert.equal(lessonWrong.status, 401);

  // Nothing was stored by the rejected requests.
  let state = await getState(base);
  assert.equal(state.version, 0);
  assert.equal(state.lessonCount, 0);

  // Reads stay open.
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await fetch(`${base}/api/health`)).status, 200);

  // Accepted credentials: Bearer (case-insensitive scheme) and X-API-Key.
  const bearer = await postRaw(base, '/api/display', 'text/plain', 'via bearer', { Authorization: `Bearer ${token}` });
  assert.equal(bearer.status, 201);
  const lower = await postRaw(base, '/api/display', 'text/plain', 'via lowercase bearer', { Authorization: `bearer ${token}` });
  assert.equal(lower.status, 201);
  const apiKey = await postRaw(base, '/api/display', 'text/plain', 'via api key', { 'X-API-Key': token });
  assert.equal(apiKey.status, 201);
  const lesson = await postJson(base, '/api/lessons', { title: 'Allowed lesson' }, { Authorization: `Bearer ${token}` });
  assert.equal(lesson.status, 201);
  const lessonViaKey = await postJson(base, '/api/lessons', { title: 'Also allowed' }, { 'X-API-Key': token });
  assert.equal(lessonViaKey.status, 201);

  state = await getState(base);
  assert.equal(state.version, 5);
  assert.equal(state.lessonCount, 3);
  assert.equal(state.boardCount, 3);
  assert.deepEqual(state.lessons[0].boards.map((board) => board.content), ['via bearer', 'via lowercase bearer', 'via api key']);

  // Wrong token still cannot read the write-protected errors' details beyond 401.
  const wrongLesson = await postJson(base, '/api/lessons', { title: 'x' }, { 'X-API-Key': 'still-wrong' });
  assert.equal(wrongLesson.status, 401);
});

/* ----------------------------------------------------------------------- */
/* Server-Sent Events                                                       */
/* ----------------------------------------------------------------------- */

test('GET /api/events streams the initial state and every change', async (t) => {
  const { base } = await startServer(t);
  const stream = openSse(`${base}/api/events`);
  t.after(() => stream.close());

  const initial = await waitForEvent(stream.events, (event) => event.event === 'state' && event.data.version === 0);
  assert.deepEqual(initial.data, {
    ok: true,
    version: 0,
    currentLessonId: null,
    lessonCount: 0,
    boardCount: 0,
    lessons: [],
  });
  assert.equal(stream.events.length, 1);

  const headers = stream.response().headers;
  assert.equal(headers['content-type'], 'text/event-stream; charset=utf-8');
  assert.equal(headers['cache-control'], 'no-cache, no-transform');
  assert.equal(headers['x-accel-buffering'], 'no');

  const first = await (await postRaw(base, '/api/display?title=One', 'text/plain', 'First board')).json();
  const event1 = await waitForEvent(stream.events, (event) => event.data.version === 1);
  assert.equal(event1.event, 'state');
  assert.equal(event1.data.boardCount, 1);
  assert.equal(event1.data.currentLessonId, first.lesson.id);
  assert.equal(event1.data.lessons[0].boards[0].content, 'First board');

  const lesson = await (await postJson(base, '/api/lessons', { title: 'Fractions' })).json();
  const event2 = await waitForEvent(stream.events, (event) => event.data.version === 2);
  assert.equal(event2.data.lessonCount, 2);
  assert.equal(event2.data.currentLessonId, lesson.lesson.id);
  assert.deepEqual(event2.data.lessons.map((entry) => entry.title), ['Lesson 1', 'Fractions']);

  await postRaw(base, '/api/display', 'text/plain', 'Board in Fractions');
  const event3 = await waitForEvent(stream.events, (event) => event.data.version === 3);
  assert.equal(event3.data.boardCount, 2);
  assert.equal(event3.data.lessons[1].boards[0].content, 'Board in Fractions');
  assert.equal(event3.data.lessons[0].boards.length, 1);

  // Rejected posts do not broadcast anything.
  const bad = await postRaw(base, '/api/display', 'text/plain', '   ');
  assert.equal(bad.status, 400);
  await sleep(150);
  assert.deepEqual(
    stream.events.map((event) => event.data.version),
    [0, 1, 2, 3],
  );
});

test('event streams can be closed without affecting other clients or the server', async (t) => {
  const { base } = await startServer(t);
  const a = openSse(`${base}/api/events`);
  const b = openSse(`${base}/api/events`);
  t.after(() => {
    a.close();
    b.close();
  });

  await waitForEvent(a.events, (event) => event.data.version === 0);
  await waitForEvent(b.events, (event) => event.data.version === 0);

  a.close();
  await sleep(100);

  await postRaw(base, '/api/display', 'text/plain', 'still delivered');
  const received = await waitForEvent(b.events, (event) => event.data.version === 1);
  assert.equal(received.data.lessons[0].boards[0].content, 'still delivered');
  assert.equal((await getState(base)).version, 1);
});

/* ----------------------------------------------------------------------- */
/* AI summary                                                               */
/* ----------------------------------------------------------------------- */

test('AI summary is served as markdown and text with the request origin filled in', async (t) => {
  const { base } = await startServer(t);
  const template = fs.readFileSync(new URL('../AI-SUMMARY.md', import.meta.url), 'utf8');

  const md = await fetch(`${base}/ai-summary.md`);
  assert.equal(md.status, 200);
  assert.equal(md.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(md.headers.get('cache-control'), 'no-store');
  assert.equal(md.headers.get('access-control-allow-origin'), '*');
  assert.equal(md.headers.get('x-content-type-options'), 'nosniff');
  const mdText = await md.text();
  assert.equal(Buffer.byteLength(mdText), Number(md.headers.get('content-length')));
  assert.equal(mdText, template.replaceAll('{{BASE_URL}}', base));
  assert.ok(!mdText.includes('{{BASE_URL}}'));
  assert.ok(mdText.includes(`Base URL:** \`${base}\``));
  assert.ok(mdText.includes(`${base}/?minimal=1`));
  for (const needle of ['/api/display', '/api/lessons', '/api/events', '/api/health', '/ai-summary.md', '/ai-summary.txt', 'WHITEBOARD_TOKEN', 'image/png', 'text/markdown']) {
    assert.ok(mdText.includes(needle), `summary mentions ${needle}`);
  }

  const txt = await fetch(`${base}/ai-summary.txt`);
  assert.equal(txt.status, 200);
  assert.equal(txt.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(txt.headers.get('cache-control'), 'no-store');
  assert.equal(txt.headers.get('access-control-allow-origin'), '*');
  assert.equal(await txt.text(), mdText);

  const head = await fetch(`${base}/ai-summary.md`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(head.headers.get('content-length'), String(Buffer.byteLength(mdText)));
  assert.equal(await head.text(), '');

  const headTxt = await fetch(`${base}/ai-summary.txt`, { method: 'HEAD' });
  assert.equal(headTxt.status, 200);
  assert.equal(headTxt.headers.get('content-type'), 'text/plain; charset=utf-8');
});

test('AI summary honours proxy headers and ignores hostile host values', async (t) => {
  const { base } = await startServer(t);

  const forwarded = await fetch(`${base}/ai-summary.md`, {
    headers: {
      'X-Forwarded-Proto': 'https, http',
      'X-Forwarded-Host': 'board.example.com, internal.local',
    },
  });
  assert.equal(forwarded.status, 200);
  const forwardedText = await forwarded.text();
  assert.ok(forwardedText.includes('Base URL:** `https://board.example.com`'));
  assert.ok(forwardedText.includes('https://board.example.com/?minimal=1'));
  assert.ok(!forwardedText.includes('{{BASE_URL}}'));
  assert.ok(!forwardedText.includes('internal.local'));

  const hostile = await fetch(`${base}/ai-summary.md`, {
    headers: {
      'X-Forwarded-Proto': 'javascript',
      'X-Forwarded-Host': 'evil.example/<script>alert(1)</script>',
    },
  });
  assert.equal(hostile.status, 200);
  const hostileText = await hostile.text();
  assert.ok(!hostileText.includes('evil.example'));
  assert.ok(!hostileText.includes('<script>'));
  assert.ok(hostileText.includes('Base URL:** `http://localhost:3000`'));

  // No substitution happens for ordinary routes.
  const root = await (await fetch(`${base}/`)).text();
  assert.ok(!root.includes('{{BASE_URL}}'));
});

test('AI rulebook is served as markdown and text with the request origin filled in', async (t) => {
  const { base } = await startServer(t);
  const template = fs.readFileSync(new URL('../AI-RULES.md', import.meta.url), 'utf8');

  const md = await fetch(`${base}/ai-rules.md`);
  assert.equal(md.status, 200);
  assert.equal(md.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(md.headers.get('cache-control'), 'no-store');
  assert.equal(md.headers.get('access-control-allow-origin'), '*');
  assert.equal(md.headers.get('x-content-type-options'), 'nosniff');
  const mdText = await md.text();
  assert.equal(Buffer.byteLength(mdText), Number(md.headers.get('content-length')));
  assert.equal(mdText, template.replaceAll('http://localhost:8000', base));
  assert.ok(!mdText.includes('http://localhost:8000'));
  assert.ok(mdText.includes(`Base URL** | \`${base}\``));
  assert.ok(mdText.includes(`${base}/?minimal=1`));
  assert.ok(mdText.includes(`${base}/ai-rules.md`));
  for (const needle of [
    'POST /api/display',
    'POST /api/lessons',
    'GET /api/lessons',
    'GET /api/events',
    'GET /api/health',
    'WHITEBOARD_TOKEN',
    'Authorization: Bearer',
    'X-API-Key',
    'image/svg+xml',
    'image/avif',
    'text/markdown',
    'application/json',
    'multipart/form-data',
    'allow-scripts allow-forms allow-modals',
    'localStorage',
    '413',
    '415',
    '401',
    'Base64',
  ]) {
    assert.ok(mdText.includes(needle), `rulebook mentions ${needle}`);
  }

  const txt = await fetch(`${base}/ai-rules.txt`);
  assert.equal(txt.status, 200);
  assert.equal(txt.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(txt.headers.get('cache-control'), 'no-store');
  assert.equal(txt.headers.get('access-control-allow-origin'), '*');
  assert.equal(await txt.text(), mdText);

  const head = await fetch(`${base}/ai-rules.md`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(head.headers.get('content-length'), String(Buffer.byteLength(mdText)));
  assert.equal(await head.text(), '');

  const headTxt = await fetch(`${base}/ai-rules.txt`, { method: 'HEAD' });
  assert.equal(headTxt.status, 200);
  assert.equal(headTxt.headers.get('content-type'), 'text/plain; charset=utf-8');
});

test('AI rulebook honours proxy headers and ignores hostile host values', async (t) => {
  const { base } = await startServer(t);

  const forwarded = await fetch(`${base}/ai-rules.md`, {
    headers: {
      'X-Forwarded-Proto': 'https',
      'X-Forwarded-Host': 'board.example.com',
    },
  });
  assert.equal(forwarded.status, 200);
  const forwardedText = await forwarded.text();
  assert.ok(forwardedText.includes('Base URL** | `https://board.example.com`'));
  assert.ok(forwardedText.includes('https://board.example.com/?minimal=1'));
  assert.ok(forwardedText.includes('https://board.example.com/api/display'));
  assert.ok(!forwardedText.includes('http://localhost:8000'));

  const hostile = await fetch(`${base}/ai-rules.txt`, {
    headers: {
      'X-Forwarded-Proto': 'javascript',
      'X-Forwarded-Host': 'evil.example/<script>alert(1)</script>',
    },
  });
  assert.equal(hostile.status, 200);
  const hostileText = await hostile.text();
  assert.ok(!hostileText.includes('evil.example'));
  assert.ok(!hostileText.includes('alert(1)'));
  assert.ok(hostileText.includes('http://localhost:3000/api/display'));

  // The rulebook template does not leak into the viewer shell.
  const root = await (await fetch(`${base}/`)).text();
  assert.ok(!root.includes('AI Rulebook'));
});
