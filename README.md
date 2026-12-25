# AI Whiteboard

A tiny, zero-dependency live whiteboard that **any AI can post to** with a single `POST` request. Whatever it sends — an image, a note, Markdown, code, or an interactive HTML page — shows up instantly in your browser and is saved permanently to disk as lesson history.

<p>
  <img src="docs/screenshot-light.png" alt="AI Whiteboard in light mode showing a Markdown whiteboard" width="49%">
  <img src="docs/screenshot-dark.png" alt="AI Whiteboard in dark mode showing an image whiteboard" width="49%">
</p>

<p>
  <img src="docs/screenshot-minimal.png" alt="Minimal view: only the whiteboard, no surrounding UI" width="100%">
</p>

## Features

- **One endpoint for everything.** `POST /api/display` accepts raw image bytes, `text/plain`, `text/markdown`, `text/html`, or JSON, and detects the board type automatically.
- **Five board types:** image, text, Markdown, code, and HTML (rendered in a sandboxed iframe).
- **Live updates.** The page updates over Server-Sent Events the moment something is posted, with a "Jump to latest" pill if you have browsed back through history.
- **Permanent history, grouped into lessons.** Every board is appended to the current lesson. Start a new lesson with `POST /api/lessons`; earlier boards are never replaced or deleted.
- **Durable, crash-safe storage.** Atomic writes with a backup snapshot (`store.json` + `store.json.bak`), corrupt-store refusal, and uploaded images stored under `data/uploads/`.
- **Presentation-friendly viewer.** Previous/next arrows (on screen and keyboard), a sidebar with lesson/board thumbnails, fullscreen, copy buttons, a lightbox for images, and a **minimal view** that shows only the whiteboard.
- **Light & dark themes** that follow the OS by default and remember your choice.
- **Copy-ready instructions for AIs.** `GET /ai-summary.md` (or `/ai-summary.txt`) serves a complete endpoint guide with this server's address already filled in, and `GET /ai-rules.md` (or `/ai-rules.txt`) serves the detailed rulebook and capabilities guide from [`AI-RULES.md`](AI-RULES.md).
- **Zero dependencies.** Just Node.js 20+ and vanilla HTML/CSS/JS. No build step, no database.

## Quick start

Requires **Node.js 20 or newer**.

```bash
npm start
```

Open <http://localhost:3000>. No `npm install` is needed. To listen on another port (for example 8000), set `PORT`:

```bash
PORT=8000 npm start
```

Post your first whiteboard from another terminal:

```bash
# An image (raw bytes)
curl -X POST "http://localhost:3000/api/display?title=Inside%20a%20leaf" \
  -H "Content-Type: image/png" \
  --data-binary @leaf.png

# Markdown (bash/zsh: $'...' turns \n into real newlines)
curl -X POST "http://localhost:3000/api/display?title=Notes" \
  -H "Content-Type: text/markdown" \
  --data-binary $'# Hello\n\nSome **markdown** with lists, tables, and code.'

# Plain text as code
curl -X POST "http://localhost:3000/api/display?type=code&language=python&title=Snippet" \
  -H "Content-Type: text/plain" \
  --data-binary "print('hello whiteboard')"

# Start a new lesson; later posts land in it
curl -X POST "http://localhost:3000/api/lessons" \
  -H "Content-Type: application/json" \
  -d '{"title":"Fractions"}'
```

Development mode with auto-restart on file changes:

```bash
npm run dev
```

## Giving the endpoints to an AI

`GET /ai-summary.md` returns a self-contained instruction sheet (all endpoints, input formats, rules, and examples) with `{{BASE_URL}}` replaced by the URL the request came in on. The viewer's **API** dialog also has a **Copy AI instructions** button that copies this summary to your clipboard.

For a deeper document to hand to an AI as its rulebook, use [`AI-RULES.md`](AI-RULES.md). It contains:

- **Part 1 — Rules:** a must-follow list for agents (start a new lesson per topic, append-only history, verifying `201` responses, auth, privacy, no form uploads, HTML sandbox constraints) plus whiteboard craft guidance.
- **Parts 2–4 — Capabilities & payload cookbook:** viewer features, every endpoint, and in-depth notes for each board type (image formats, Markdown syntax, code boards, HTML board sandbox rules).
- **Parts 5–8 — Errors, limits, workflows & troubleshooting:** exact error messages, retry policy, limits, full curl and Node.js examples, and a compact prompt.

Endpoints:

- `GET /ai-summary.md` — Markdown summary
- `GET /ai-summary.txt` — the same summary as `text/plain`
- `GET /ai-rules.md` — Markdown rulebook (base URL filled in)
- `GET /ai-rules.txt` — the same rulebook as `text/plain`

Send one of these to any AI agent that can make HTTP requests, or point it at the base URL. The templates live in [`AI-SUMMARY.md`](AI-SUMMARY.md) and [`AI-RULES.md`](AI-RULES.md).

## Viewer

| Action | How |
| --- | --- |
| Previous / next whiteboard | On-screen arrows, or `←` / `→` |
| Jump to latest | Click the **Jump to latest** pill when it appears |
| Minimal view (whiteboard only) | Topbar button, `M`, or open `/?minimal=1` |
| Exit minimal view | `Esc`, the corner exit button, or `M` again |
| Dark / light mode | Topbar moon/sun button or `D` |
| Open lesson / board | Click any lesson card or board in the sidebar |
| Copy / open image | Buttons in the whiteboard header, or click the image to enlarge |
| Start a new lesson | **New lesson** button in the topbar |

- **Lessons:** the sidebar groups whiteboards into lessons. Selecting a lesson shows its boards; selecting a board shows that whiteboard. The lesson marked **Live** is where new posts go.
- **Minimal view:** hides the topbar, sidebar, arrows, header, and footer, leaving only the whiteboard content on a full-bleed canvas — useful for screen sharing or projecting. The URL updates to `?minimal=1`, so it can be bookmarked or shared.
- **Theme:** defaults to your operating system's light/dark preference and follows it live until you pick a theme; your choice is remembered in `localStorage`. The browser UI color (`theme-color`) moves with it. HTML whiteboards keep their own authored colors.
- **Keyboard shortcuts** are ignored while you are typing in a field or have a dialog open.

## How it works

```text
AI / curl ──POST /api/display──▶ Node HTTP server ──atomic save──▶ data/store.json (+ .bak)
                                      │                           data/uploads/<uuid>.<ext>
                                      ├──SSE /api/events──▶ Browser viewer (live update)
                                      └──GET /, /media/*, /ai-summary.*, /ai-rules.*
```

- The server is a single Node process with no dependencies (`http`, `fs`, `crypto` only).
- Every change is saved **before** the response is sent and before connected viewers are notified.
- On load, the server validates `store.json`; if it cannot be read, it recovers from `store.json.bak` and immediately repairs `store.json`. If both are unusable it refuses to start rather than overwrite history.
- The browser connects to `GET /api/events` and re-renders from the latest state whenever a `state` event arrives.

## Board types

| `type` | JSON `content` | Notes |
| --- | --- | --- |
| `image` | — | JSON needs an http(s) `url`, a `data:image/...` URL, or base64 `data` **with** `mimeType`. Raw uploads use an `image/*` Content-Type. Uploaded images are saved under `data/uploads/`. |
| `text` | plain text | Preserves line breaks. |
| `markdown` | Markdown | Headings, emphasis, links, images, tables, task lists, nested lists, blockquotes, fenced code. Raw HTML is always escaped. |
| `code` | source code | Optional `language` (defaults to `text`). |
| `html` | full HTML document or fragment | Displayed in a sandboxed `<iframe>`; an interactive page gets its own working JavaScript. |

Optional metadata on any board: `title` (≤160 chars), `caption` (≤2000 chars). Images also accept `alt` (≤500 chars).

## API reference

All `/api/*` responses are JSON, send `Cache-Control: no-store`, and allow any origin (`Access-Control-Allow-Origin: *`; `OPTIONS` preflight supported). Errors look like `{"ok":false,"error":"..."}`.

| Method & path | Purpose |
| --- | --- |
| `GET /` | Viewer. Add `?minimal=1` for the whiteboard-only view. |
| `POST /api/display` | Append a whiteboard to the current lesson (auto-creates `Lesson 1` if needed). Returns `201` with the saved board. |
| `POST /api/lessons` | Create a lesson and make it current. Empty body or JSON `{"title":"…"}`. Returns `201` with the lesson. |
| `GET /api/lessons` | Full saved state: `{ok, version, currentLessonId, lessonCount, boardCount, lessons}`. |
| `GET /api/events` | Server-Sent Events stream; sends `event: state` with the same shape as `/api/lessons` on connect and on every change. |
| `GET /api/health` | `{ok:true, uptime}`. |
| `GET /api` | Endpoint index. |
| `GET /ai-summary.md` · `GET /ai-summary.txt` | Short AI instruction sheet with this server's URL filled in. |
| `GET /ai-rules.md` · `GET /ai-rules.txt` | Detailed AI rulebook and capabilities guide (`AI-RULES.md`) with this server's URL filled in. |
| `GET /media/<uuid>.<ext>` | Uploaded image bytes (immutable cache, sandbox CSP). |
| `GET /fonts/*.woff2` | Bundled Manrope, Instrument Serif, and JetBrains Mono webfonts. |

### `POST /api/display`

Choose whichever body format is easiest:

| Content-Type | Body | Result |
| --- | --- | --- |
| `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/avif`, `image/svg+xml`, `image/bmp`, `image/x-icon` | raw image bytes | image board saved to `data/uploads/` |
| `text/plain` | raw text | `text` by default; override with `?type=text\|markdown\|code\|html` |
| `text/markdown` | raw Markdown | `markdown` (overridable with `?type=`) |
| `text/html` | raw HTML | `html` (overridable with `?type=`) |
| `application/json` | see below | board described by the JSON |

Query parameters: `title`, `caption`, `alt`, and for text bodies `type` and `language`/`lang`. Request bodies are limited to 25 MB by default (`MAX_BODY_MB`).

JSON payloads:

```json
{"type":"markdown","title":"Big idea","content":"# Hello\n\nSome **markdown**."}
```

```json
{"type":"text","content":"A plain note."}
```

```json
{"type":"code","language":"javascript","content":"console.log('hi');"}
```

```json
{"type":"html","content":"<h1>Interactive</h1><button onclick=\"this.textContent='Clicked!'\">Click me</button>"}
```

```json
{"type":"image","url":"https://example.com/diagram.png","alt":"A diagram"}
```

```json
{"type":"image","mimeType":"image/png","data":"iVBORw0KGgo…"}
```

- If `type` is omitted it is inferred: `url`/`data`/`image` → image, `markdown` → markdown, `code` → code, `html` → html, `content` + `language` → code, otherwise `content` → text. Aliases such as `md`, `img`, and `web` are accepted.
- Image `url` must be `http(s)` or a `data:` image URL. Base64 `data` must include a supported `mimeType`.
- `text`, `markdown`, `code`, and `html` require a non-empty string `content`.

Response (`201`):

```json
{
  "ok": true,
  "board": {"id":"…","lessonId":"…","type":"text","createdAt":"…","content":"Hello"},
  "lesson": {"id":"…","title":"Lesson 1","createdAt":"…","boardCount":1},
  "version": 1,
  "view": "/"
}
```

### `POST /api/lessons`

```bash
curl -X POST "http://localhost:3000/api/lessons" -H "Content-Type: application/json" -d '{"title":"Fractions"}'
```

```json
{
  "ok": true,
  "lesson": {"id":"…","title":"Fractions","createdAt":"…","boardCount":0},
  "currentLessonId": "…",
  "version": 2,
  "view": "/"
}
```

An empty body (or `{}`) creates `Lesson N` automatically. Titles are trimmed, whitespace-collapsed, and clamped to 120 characters.

### Errors

| Status | Meaning |
| --- | --- |
| `400` | Invalid payload, empty body/content, unsupported board type, or bad image data. |
| `401` | Write token required or wrong (only when `WHITEBOARD_TOKEN` is set). |
| `404` | Unknown route, media file, or font. |
| `405` | Wrong HTTP method (includes an `Allow` header). |
| `413` | Request body larger than the configured limit. |
| `415` | Unsupported `Content-Type` for a raw body. |

## Storage

```text
data/
├── store.json        current state (schemaVersion, version, currentLessonId, lessons[])
├── store.json.bak    previous good snapshot
└── uploads/
    └── <uuid>.png    uploaded images (uuid + allowlisted extension only)
```

- `data/` is git-ignored and created automatically on first start. Point `DATA_DIR` elsewhere if you prefer.
- Writes go to a temp file, are `fsync`ed, then atomically renamed over `store.json`; the previous file is copied to `store.json.bak` first. A failed write is rolled back in memory so the process stays consistent.
- If `store.json` is missing or invalid at startup, the server recovers from `store.json.bak` and rewrites `store.json`; the good backup is never overwritten with corrupt data. If no usable snapshot exists, startup fails with a clear error and the files are left untouched.
- **History is append-only by design.** There is no edit, delete, or clear endpoint, and starting a new lesson never touches existing lessons. To archive or reset, stop the server and move `data/` aside.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Port to listen on. |
| `HOST` | `127.0.0.1` | Interface to bind. Use `0.0.0.0` to allow other devices on your network to post or view. |
| `MAX_BODY_MB` | `25` | Maximum accepted request body size, in MB. |
| `DATA_DIR` | `./data` | Directory for `store.json`, its backup, and `uploads/`. |
| `WHITEBOARD_TOKEN` | unset | If set, every `POST` must send `Authorization: Bearer <token>` or `X-API-Key: <token>`. Reads and the viewer stay open. |

Example:

```bash
PORT=8080 MAX_BODY_MB=50 WHITEBOARD_TOKEN=secret npm start
```

```bash
curl -X POST "http://localhost:8080/api/display" \
  -H "Authorization: Bearer secret" \
  -H "Content-Type: text/plain" \
  --data-binary "Protected note"
```

## Security notes

- **Sandboxed HTML boards.** HTML is rendered in an `<iframe sandbox="allow-scripts allow-forms allow-modals">` with `srcdoc` and no `allow-same-origin`, so authored scripts run but the frame has an opaque origin and cannot read the viewer's origin, cookies, or storage. Raw HTML in Markdown is always escaped; Markdown links and images are limited to safe `http(s)`/`mailto` URLs.
- **Uploaded images are treated as images.** Media is served with `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'`, and `Content-Disposition: inline`; filenames are server-generated UUIDs and any path-like request is rejected.
- **Static file allowlist.** Only known viewer files, bundled fonts, and uploads are served; there is no directory listing or arbitrary file serving.
- **Writes are validated and bounded.** Types, MIME types, URL schemes, and lengths are checked; bodies over the limit get `413`; media written during a failed request is cleaned up.
- **Optional authentication.** Without `WHITEBOARD_TOKEN`, anyone who can reach the server can post. Keep the default `127.0.0.1` bind on untrusted networks, or set a token (and consider HTTPS if exposed, since the token is sent as a header). Data at rest relies on your filesystem permissions, not encryption.
- **Host header safety.** The AI summary and AI rulebook fill in the request origin only after validating `X-Forwarded-Proto`/`X-Forwarded-Host`; otherwise they fall back to `http://localhost:3000`. For the rulebook, every `http://localhost:8000` in the template is replaced with that validated origin.

## Tests

```bash
npm test
```

Uses the built-in `node:test` runner — no dependencies. The suite covers the HTTP API (static routes, all board formats, validation and error codes, uploads, auth, CORS, SSE, AI summary and AI rulebook), persistence and restart behaviour, backup recovery and corrupt-store refusal, path traversal defences, and the Markdown renderer including XSS cases. Tests run against temporary data directories and never touch `data/`.

## Project structure

```text
server.js              CLI entry point (reads env vars, starts the server, prints the banner)
src/
  server.js            HTTP routing, static/media serving, SSE, auth, AI summary & rulebook
  content.js           Payload normalization and validation (JSON + raw bodies, images)
  board-store.js       Durable store: atomic writes, backup/recovery, lessons, uploads
public/
  index.html           App shell, pre-paint minimal/theme script, dialogs
  styles.css           Light + dark themes, responsive layout, minimal view
  app.js               Viewer logic: state, SSE, navigation, minimal view, theme, copy buttons
  markdown.js          Dependency-free safe Markdown renderer
  favicon.svg
  fonts/               Bundled Manrope, Instrument Serif, JetBrains Mono (+ OFL licenses)
test/
  server.test.js       API, storage, security, SSE, AI summary & rulebook tests
  markdown.test.js     Markdown renderer and XSS escaping tests
AI-SUMMARY.md          Template for the short AI instruction sheet
AI-RULES.md            Detailed AI rulebook & capabilities guide
docs/                  Screenshots
launcher/              Optional Windows Start Menu launcher + Cloudflare Tunnel helper
```

## Using it with an AI agent

Give the agent these lines, the output of `GET /ai-summary.md`, or the full rulebook at `GET /ai-rules.md`:

```text
Your whiteboard: http://localhost:3000/
Read the full rulebook at http://localhost:3000/ai-rules.md and follow it.
Post images, Markdown, code, text, and interactive HTML with POST /api/display.
Start a new lesson with POST /api/lessons before posting the boards for it.
```

The agent can then work through a lesson step by step: start a lesson, post a diagram, add Markdown notes, show code, and finish with a small interactive HTML demo — all while the viewer stays live and everything is kept in history.
