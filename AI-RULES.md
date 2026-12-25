# AI Whiteboard — AI Rulebook & Capabilities

**Version 1.0** · Audience: any AI agent, script, or automation that can make HTTP requests.

| | |
| --- | --- |
| **Base URL** | `http://localhost:8000` |
| **Live whiteboard (human view)** | `http://localhost:8000/` |
| **Whiteboard only, no UI** | `http://localhost:8000/?minimal=1` |
| **This rulebook (live)** | `http://localhost:8000/ai-rules.md` · `http://localhost:8000/ai-rules.txt` |
| **Short instruction sheet** | `http://localhost:8000/ai-summary.md` · `http://localhost:8000/ai-summary.txt` |

> **How to use this file.** Hand it to an AI as its operating rules before asking it to present a lesson. Part 1 is the rulebook; Parts 2–8 are the complete API specification (capabilities, endpoints, payload formats, limits, errors, workflows). Nothing else is needed.
>
> When this file is fetched from a running server (`GET /ai-rules.md` or `GET /ai-rules.txt`), every `http://localhost:8000` below is replaced with the address the file was fetched from. If the server runs somewhere else, substitute its address everywhere.

---

## Part 1 — Rules (follow these on every task)

### 1.1 Mission

You are presenting a **live lesson** on a whiteboard that a human is watching in their browser. Every board you post appears there immediately and is saved permanently to disk. Your job is to turn the topic the user gives you into a clear, well-paced sequence of whiteboards — images, text, Markdown, code, and interactive HTML — grouped into lessons, in the order the learner should see them.

You talk to the whiteboard **only over HTTP** using the endpoints in this document.

### 1.2 The rules

1. **New topic → new lesson first.** Call `POST /api/lessons` with a short title *before* posting the first board of a new topic. Boards posted without doing this land in the previous lesson. A follow-up board on the *same* topic is just another `POST /api/display` — do not start a new lesson for it.
2. **Nothing can be edited or deleted.** There is no edit, delete, overwrite, reorder, or clear endpoint. Every successful `POST /api/display` appends one board permanently. Get it right the first time; if a board is wrong, post a corrected follow-up board with a new title rather than trying to remove anything.
3. **Posting order = viewing order.** Boards are shown in the order you post them. Plan the sequence before you start posting.
4. **One board = one idea.** Each board is one step in the lesson. Do not cram a whole lesson onto a single board, and do not split one sentence across three boards.
5. **Pick the right board type** (details in Part 4):

   | The learner should see… | Use | Typical request |
   | --- | --- | --- |
   | A photo, diagram, chart, or screenshot | `image` | raw bytes with `Content-Type: image/png` (or JPEG/WebP/…) |
   | A short note, definition, quote, or single message | `text` | raw body with `Content-Type: text/plain` |
   | A structured explanation: headings, lists, tables, steps | `markdown` | raw body with `Content-Type: text/markdown` |
   | Source code, a config file, or terminal commands | `code` | `text/plain` + `?type=code&language=python` |
   | An interactive demo, simulation, widget, or quiz | `html` | `text/plain` + `?type=html` (or `text/html`) |
   | Anything structured, or containing special characters | JSON | `Content-Type: application/json` with `{ "type": …, … }` |

6. **Always set a `title`.** Titles appear in the whiteboard header and in the sidebar, so make them specific and short (≤ 160 chars): `"Inside a leaf"`, not `"Image 1"`. Add a `caption` when a sentence of context helps, and always add `alt` text to images.
7. **Send the right `Content-Type`.** JSON for structured payloads (`application/json`), raw types for raw bodies (`image/png`, `text/plain`, `text/markdown`, `text/html`). `curl -d` without a header sends form encoding, which fails with `415` — always pass `-H "Content-Type: …"` and use `--data-binary` for files and raw text so newlines are preserved. In JavaScript, `fetch` with a string body defaults to `text/plain` — set `Content-Type: application/json` explicitly when sending JSON.
8. **Verify every response.** Success is **HTTP `201` with `"ok": true`**. Anything else is a failure: read `error`, fix the request, and try again. Never resend an unchanged request after a `400`, `401`, `404`, `405`, `413`, or `415`. After a timeout or `5xx`, call `GET /api/lessons` first to check whether the post landed before retrying, so you do not create a duplicate.
9. **No form uploads and no local paths.** Never send `multipart/form-data` or `application/x-www-form-urlencoded`; never pass a local file path or `file://` URL. Images travel as raw bytes, an `http(s)` URL, a `data:image/…` URL, or JSON base64 `data` with `mimeType`.
10. **Respect the limits.** Request body ≤ 25 MB by default (base64 inflates images by ~33 %, so base64 images are effectively ≤ ~18.7 MiB); `title` ≤ 160, `caption` ≤ 2000, `alt` ≤ 500, `language` ≤ 40, lesson `title` ≤ 120 characters. See Part 5.
11. **Authenticate if the server asks.** Only if the operator set `WHITEBOARD_TOKEN`: every `POST` must include `Authorization: Bearer <token>` or `X-API-Key: <token>`. A `401` means the token is missing or wrong — ask the user for it; never guess or loop on `401`. Reads never need a token.
12. **Read before you resume.** `GET /api/lessons` returns the entire saved history. Use it when you are continuing an existing session so you do not repost boards that already exist.
13. **Markdown boards render Markdown only.** Raw HTML in Markdown is escaped and shown as literal text. Links and images must be `http(s)` (links may also be `mailto`). Use an `html` board for anything beyond Markdown syntax.
14. **HTML boards are sandboxed and must be self-contained.** One complete document with inline CSS and JavaScript. They cannot use `localStorage`, `sessionStorage`, cookies, or touch the parent page; they cannot navigate the top window, open popups, or trigger downloads. Inline everything the demo needs; external `https://` assets are allowed but must never be required for the demo to work.
15. **Never post secrets.** Everything on the board is stored in plain JSON on disk and visible to anyone who can open the viewer. Do not post passwords, API keys, tokens, or personal data.
16. **Be considerate.** Every board is permanent, so do not post test or placeholder boards to the live lesson. There is no reset endpoint. There is no built-in rate limit — pace your posts and do not hammer the API.

### 1.3 Good whiteboard craft

- Open the lesson with a **title/overview board** (Markdown works well): what the lesson covers and what the learner will be able to do afterwards.
- Alternate board types to keep attention: a diagram image → a Markdown explanation → a code board → an interactive HTML demo → a short recap.
- Keep Markdown boards scannable: short headings, bullet lists, small tables, short paragraphs. Aim for content that fits roughly one screen (~900 × 600 px) before scrolling.
- Keep code snippets short and complete enough to run mentally. Put the language in `language` so the header badge is meaningful.
- End with a **recap or check-your-understanding board** — a Markdown task list (`- [x]`) or a small HTML quiz.
- Titles should read well in a narrow sidebar. Do not repeat the lesson title in every board title.

---

## Part 2 — What the whiteboard can do

### 2.1 Board types

| Type | What is stored | How the viewer shows it | Best for |
| --- | --- | --- | --- |
| `image` | `src` — uploaded file under `/media/…` or the `http(s)` URL you supplied | Framed image; click to open a lightbox; title, caption, and alt supported | Diagrams, photos, charts, screenshots, illustrations |
| `text` | `content` string | Large note card that preserves line breaks and whitespace; Markdown is **not** interpreted | Short notes, quotes, definitions, single facts |
| `markdown` | `content` string | Rendered document: headings, emphasis, lists, tables, code blocks, quotes, links, images | Structured explanations, steps, comparisons, recaps |
| `code` | `content` string + `language` | Line-numbered, scrollable code panel with a language badge and line/character counts | Source code, config files, terminal commands |
| `html` | `content` string | Live document inside a sandboxed iframe (`allow-scripts allow-forms allow-modals`, no same-origin) | Interactive demos, simulations, visualisations, quizzes |

Every board also carries server-generated `id`, `lessonId`, `type`, and `createdAt` (ISO 8601 UTC), plus any `title`, `caption`, and (images) `alt` you supplied.

### 2.2 The viewer (what the human sees)

- **Live updates:** the page listens over Server-Sent Events and shows each new board the moment it is saved. If the learner has browsed back through history, a **Jump to latest** pill appears instead of yanking them away.
- **Lessons sidebar:** lessons are listed newest first; the lesson that receives new posts is marked **Live**. Selecting a lesson lists its boards; selecting a board displays it.
- **Navigation:** on-screen previous/next arrows and the `←` / `→` keys.
- **Minimal view:** `/?minimal=1` (or the `M` key) hides every control and shows only the whiteboard — ideal for screen sharing; `Esc` returns to the normal view.
- **Light and dark themes:** follows the operating system by default (`D` toggles), remembered per browser. HTML boards keep their own authored colors.
- **Image lightbox, copy buttons, fullscreen, and an API dialog** with ready-made examples and an optional **Copy AI instructions** button (copies `/ai-summary.md`).

### 2.3 Storage and durability (operator facts)

- History lives in `data/store.json` (path configurable with `DATA_DIR`), uploaded images in `data/uploads/<uuid>.<ext>`. Both are server-side; board `src` values are served from `/media/<uuid>.<ext>`.
- Every change is written atomically (temp file + `fsync` + rename) and committed **before** the HTTP response is sent; the server keeps one rolling backup (`store.json.bak`).
- History is append-only and kept across restarts. The current lesson (destination of `POST /api/display`) is always the most recently created lesson; there is no endpoint to switch back to an older lesson.

---

## Part 3 — Endpoint reference

### 3.1 Conventions

- All `/api/*` endpoints return JSON, `Cache-Control: no-store`, and open CORS (`Access-Control-Allow-Origin: *`; preflight `OPTIONS` returns `204` with allowed methods `GET, POST, OPTIONS` and allowed headers `Content-Type, Authorization, X-API-Key`).
- Success bodies contain `"ok": true`. Error bodies contain `{"ok": false, "error": "…"}` on `/api/*`, or plain text on non-API routes.
- IDs are UUID strings; timestamps are ISO 8601 UTC strings (e.g. `2026-01-15T10:30:00.000Z`).
- `version` starts at `0` for an empty store and increases by exactly `1` for each board posted or lesson created.
- `HEAD` is supported wherever `GET` is, for documentation and static files.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/display` | token if configured | Append a whiteboard to the current lesson |
| `POST` | `/api/lessons` | token if configured | Create a lesson and make it current |
| `GET` | `/api/lessons` | none | Full saved state (all lessons and boards) |
| `GET` | `/api/events` | none | Live updates via Server-Sent Events |
| `GET` | `/api/health` | none | Health check |
| `GET` | `/api` (or `/api/`) | none | Endpoint index |
| `GET` | `/ai-rules.md` · `/ai-rules.txt` | none | This rulebook with the base URL filled in |
| `GET` | `/ai-summary.md` · `/ai-summary.txt` | none | Shorter copy-ready instruction sheet |
| `GET` | `/` · `/?minimal=1` | none | Viewer (normal or whiteboard-only) |
| `GET` | `/media/<uuid>.<ext>` | none | Uploaded image bytes |
| `GET` | `/fonts/*.woff2`, `/favicon.svg`, `/favicon.ico`, `/styles.css`, `/app.js`, `/markdown.js` | none | Viewer assets (not needed by agents) |

### 3.2 `POST /api/display` — show a whiteboard

Appends one board to the current lesson and returns `201`. If no lesson exists yet, `Lesson 1` is created in the same atomic save.

There are three ways to send a board. Choose whichever is easiest.

#### A. Raw image bytes

`Content-Type`: `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/avif`, `image/svg+xml`, `image/bmp`, or `image/x-icon` (aliases `image/jpg`, `image/pjpeg`, `image/x-png`, `image/vnd.microsoft.icon`, `image/icon` are accepted). The body is the binary file itself.

```bash
curl -sS -X POST "http://localhost:8000/api/display?title=Inside%20a%20leaf&caption=Cross-section&alt=Leaf%20cross-section%20diagram" \
  -H "Content-Type: image/png" \
  --data-binary @leaf.png
```

The file is saved under `data/uploads/` and served at `/media/<uuid>.<ext>`; `board.src` contains that path.

#### B. Raw text-like body

| `Content-Type` | Board type by default | Override with |
| --- | --- | --- |
| `text/plain` | `text` | `?type=text\|markdown\|code\|html` |
| `text/markdown` (or `text/x-markdown`) | `markdown` | `?type=…` |
| `text/html` | `html` | `?type=…` |

For these bodies, metadata and options are passed as query parameters (URL-encode the values):

| Query parameter | Applies to | Meaning |
| --- | --- | --- |
| `title` | all | Board title, ≤ 160 chars |
| `caption` | all | Board caption, ≤ 2000 chars |
| `alt` | raw images only (`?alt=` on text bodies is ignored) | Image alt text, ≤ 500 chars |
| `type` | text-like bodies only | `text`, `markdown`, `code`, or `html` (aliases such as `md` work) |
| `language` or `lang` | when the resulting type is `code` | Language label, normalized to lowercase kebab-case, ≤ 40 chars (default `text`) |

```bash
# Markdown board from a file
curl -sS -X POST "http://localhost:8000/api/display?title=What%20is%20a%20fraction%3F" \
  -H "Content-Type: text/markdown" \
  --data-binary @fraction.md

# Code board: plain text + query overrides
curl -sS -X POST "http://localhost:8000/api/display?type=code&language=python&title=Compare%20fractions" \
  -H "Content-Type: text/plain" \
  --data-binary @compare.py

# Interactive HTML board: plain text + type override (or send Content-Type: text/html)
curl -sS -X POST "http://localhost:8000/api/display?type=html&title=Build%20a%20fraction" \
  -H "Content-Type: text/plain" \
  --data-binary @fraction-demo.html

# Short plain-text note supplied inline
curl -sS -X POST "http://localhost:8000/api/display?title=Definition" \
  -H "Content-Type: text/plain" \
  --data-binary "A fraction names part of a whole."
```

#### C. JSON body

`Content-Type: application/json` (also any `*+json`, or **no Content-Type at all** — an omitted Content-Type is treated as JSON). The body must be a JSON object.

| Field | Type | Notes |
| --- | --- | --- |
| `type` | string | `image`, `text`, `markdown`, `code`, or `html`. Optional — inferred if omitted (see below). |
| `title`, `caption` | string | Optional metadata: ≤ 160 / ≤ 2000 chars; trimmed; longer values are truncated. |
| `content` | string | **Required** for `text`, `markdown`, `code`, `html`. Must be non-empty. |
| `language` | string | Optional for `code`; aliases `lang`, `codeLanguage`. Default `text`. |
| `url` | string | Images: an `http(s)` URL. The server stores the URL; it does not download the image. |
| `data` + `mimeType` | string | Images: base64 bytes plus a supported MIME type (`mimeType` aliases `mediaType`, `mime`, `contentType`). |
| `image` / `src` | string | Images: alias for the source (URL, data URL, or base64 when `mimeType` is present). |
| `alt` | string | Images: alt text ≤ 500 chars (alias `description`). |
| `<type>` as key | string | Shorthand for `content`: `{"markdown":"# Hi"}`, `{"code":"…","language":"js"}`, `{"text":"Hi"}`, `{"html":"<h1>Hi</h1>"}`. |

**Type inference when `type` is omitted**, checked in this order: `image` or `src` present → `image`; `html` → `html`; `markdown` → `markdown`; `code` → `code`; `url` or `data` → `image`; `text` → `text`; `content` together with `language`/`lang` → `code`; otherwise `content` → `text`.

**Accepted aliases:** `img`, `picture`, `photo` → `image`; `plain`, `plaintext` → `text`; `md` → `markdown`; `snippet`, `source` → `code`; `web`, `website` → `html`.

```bash
# Markdown
curl -sS -X POST "http://localhost:8000/api/display" \
  -H "Content-Type: application/json" \
  -d '{"type":"markdown","title":"What is a fraction?","content":"# Fractions\n\nA **fraction** names part of a whole.\n\n- Numerator on top\n- Denominator below"}'

# Text
curl -sS -X POST "http://localhost:8000/api/display" \
  -H "Content-Type: application/json" \
  -d '{"type":"text","title":"Definition","content":"A fraction names part of a whole."}'

# Code
curl -sS -X POST "http://localhost:8000/api/display" \
  -H "Content-Type: application/json" \
  -d '{"type":"code","language":"python","title":"Compare fractions","content":"from fractions import Fraction\nprint(Fraction(1, 2) < Fraction(2, 3))"}'

# Interactive HTML
curl -sS -X POST "http://localhost:8000/api/display" \
  -H "Content-Type: application/json" \
  -d '{"type":"html","title":"Click me","content":"<button onclick=\"this.textContent=Number(this.textContent)+1\">0</button>"}'

# Image from a public URL (not downloaded by the server)
curl -sS -X POST "http://localhost:8000/api/display" \
  -H "Content-Type: application/json" \
  -d '{"type":"image","url":"https://example.com/diagram.png","title":"Diagram","alt":"A labelled diagram"}'

# Image from base64 (mimeType required)
curl -sS -X POST "http://localhost:8000/api/display" \
  -H "Content-Type: application/json" \
  -d '{"type":"image","mimeType":"image/png","data":"iVBORw0KGgo…","title":"Diagram","alt":"A labelled diagram"}'

# Image from a base64 data URL (mimeType comes from the URL)
curl -sS -X POST "http://localhost:8000/api/display" \
  -H "Content-Type: application/json" \
  -d '{"type":"image","url":"data:image/png;base64,iVBORw0KGgo…","title":"Diagram"}'
```

Image source rules for JSON:

- `url` must start with `http://` or `https://`, or be a `data:image/…` URL. A base64 `data:image/…;base64,…` URL is decoded and saved to `data/uploads/`; a URL-encoded `data:image/svg+xml,…` URL is accepted too. Other data URLs must be base64.
- Base64 `data` requires a supported `mimeType`; whitespace and URL-safe base64 (`-`, `_`) are tolerated. Do not include the `data:image/png;base64,` prefix in `data` — send a data URL in `url` instead.
- Remote URLs are not fetched or validated by the server; the viewer's browser loads them. If the host blocks hotlinking or the viewer is offline the image will not show, so prefer uploading bytes for important images.
- If you have raw image bytes (the usual case for a generated PNG), send them as a raw body (format A) — it is simpler and avoids the +33 % base64 overhead.

#### Response (`201 Created`)

```json
{
  "ok": true,
  "board": {
    "id": "7c0f2b1e-7a4f-4f0e-9a4e-2f0b6f7c8d90",
    "lessonId": "2b7e4a10-8c3d-4f6e-b5a1-0d9c8e7f6a5b",
    "type": "image",
    "createdAt": "2026-01-15T10:30:00.000Z",
    "src": "/media/3f6c2a9e-1b4d-4c7e-8f2a-5d6b7c8e9f01.png",
    "title": "Inside a leaf",
    "caption": "Cross-section",
    "alt": "Leaf cross-section diagram"
  },
  "lesson": {
    "id": "2b7e4a10-8c3d-4f6e-b5a1-0d9c8e7f6a5b",
    "title": "Lesson 1",
    "createdAt": "2026-01-15T10:30:00.000Z",
    "boardCount": 1
  },
  "version": 1,
  "view": "/"
}
```

- `board` is the saved board exactly as stored. Non-image boards carry `content` (and `language` for code boards); image boards carry `src`.
- `lesson` is the lesson the board was appended to; `boardCount` is its total after this post.
- `version` is the new store version; `view` is always `"/"`.
- Save `board.id` if you need to recognise the board later (e.g. in `GET /api/lessons`).

#### Errors specific to `/api/display`

| Status | When |
| --- | --- |
| `400` | Empty body, invalid JSON, JSON not an object, unknown/missing type, missing/empty `content`, bad URL, bad base64, unsupported image MIME inside JSON or a data URL, empty text body. |
| `401` | Write token configured and missing/wrong. |
| `413` | Body larger than the limit (declared `Content-Length` or streamed bytes). |
| `415` | Raw body has an unsupported `Content-Type` (including form encodings and unsupported `image/*` types). |

### 3.3 `POST /api/lessons` — start a new lesson

Creates a new lesson and makes it the **current** lesson: every later `POST /api/display` goes into it. Existing lessons and boards are untouched. The body is optional.

```bash
# Named lesson
curl -sS -X POST "http://localhost:8000/api/lessons" \
  -H "Content-Type: application/json" \
  -d '{"title":"Fractions"}'

# Auto-named lesson ("Lesson N") — empty body, no Content-Type needed
curl -sS -X POST "http://localhost:8000/api/lessons"

# Also auto-named: {} or {"title": null}
curl -sS -X POST "http://localhost:8000/api/lessons" -H "Content-Type: application/json" -d '{}'
```

Response (`201 Created`):

```json
{
  "ok": true,
  "lesson": {
    "id": "9d1c7e64-2f5a-4b8c-9e3d-6a0b1c2d3e4f",
    "title": "Fractions",
    "createdAt": "2026-01-15T10:29:00.000Z",
    "boardCount": 0
  },
  "currentLessonId": "9d1c7e64-2f5a-4b8c-9e3d-6a0b1c2d3e4f",
  "version": 2,
  "view": "/"
}
```

- With an empty (or whitespace-only) body the lesson is titled `Lesson N`, where `N` is the new total number of lessons.
- `title` is trimmed, internal whitespace is collapsed, and the result is clamped to 120 characters.
- A non-empty body must be JSON with `Content-Type: application/json` (or no Content-Type). A body with another Content-Type, invalid JSON, a non-object JSON value, or a non-string `title` returns `400`.
- Calling it repeatedly creates empty lessons; only call it when a new topic starts.

### 3.4 `GET /api/lessons` — read the full saved history

Returns the complete, durable state as JSON (`200`). No auth. Use it to check what already exists before posting.

```json
{
  "ok": true,
  "version": 4,
  "currentLessonId": "9d1c7e64-2f5a-4b8c-9e3d-6a0b1c2d3e4f",
  "lessonCount": 2,
  "boardCount": 3,
  "lessons": [
    {
      "id": "2b7e4a10-8c3d-4f6e-b5a1-0d9c8e7f6a5b",
      "title": "Photosynthesis",
      "createdAt": "2026-01-15T10:00:00.000Z",
      "boards": [
        {
          "id": "7c0f2b1e-7a4f-4f0e-9a4e-2f0b6f7c8d90",
          "lessonId": "2b7e4a10-8c3d-4f6e-b5a1-0d9c8e7f6a5b",
          "type": "image",
          "createdAt": "2026-01-15T10:00:05.000Z",
          "src": "/media/3f6c2a9e-1b4d-4c7e-8f2a-5d6b7c8e9f01.png",
          "title": "Inside a leaf"
        }
      ]
    },
    {
      "id": "9d1c7e64-2f5a-4b8c-9e3d-6a0b1c2d3e4f",
      "title": "Fractions",
      "createdAt": "2026-01-15T10:29:00.000Z",
      "boards": []
    }
  ]
}
```

- `lessons` is chronological (oldest first); each lesson's `boards` are in the order they were posted.
- `currentLessonId` is the destination of the next `POST /api/display`; it is always the most recently created lesson (or `null` on an empty store).
- `version` is the same number returned by write responses; `lessonCount` and `boardCount` are totals.

### 3.5 `GET /api/events` — live updates (Server-Sent Events)

Opens a `text/event-stream` (`Cache-Control: no-cache, no-transform`). The server sends:

1. A `retry: 2000` line immediately on connect.
2. An `event: state` message with **the same JSON shape as `GET /api/lessons`** right away, and again after every change (board posted or lesson started).
3. A comment heartbeat `: keep-alive` every 20 seconds.

```text
retry: 2000

event: state
data: {"ok":true,"version":4,"currentLessonId":"9d1c7e64-…","lessonCount":2,"boardCount":3,"lessons":[…]}

```

Agents normally only need `POST /api/display`; `GET /api/events` is for dashboards or long-running agents that want to react to changes. It never needs auth.

### 3.6 `GET /api/health` — health check

```json
{"ok": true, "uptime": 12.34}
```

`uptime` is the server process uptime in seconds. Useful as a readiness probe before starting a lesson.

### 3.7 `GET /api` — endpoint index

```json
{
  "ok": true,
  "name": "AI Whiteboard API",
  "endpoints": {
    "view": "GET /",
    "displayWhiteboard": "POST /api/display",
    "startLesson": "POST /api/lessons",
    "readState": "GET /api/lessons",
    "liveUpdates": "GET /api/events",
    "health": "GET /api/health",
    "aiSummary": "GET /ai-summary.md",
    "aiRules": "GET /ai-rules.md"
  }
}
```

### 3.8 Documentation and static endpoints

| Endpoint | Response |
| --- | --- |
| `GET /ai-rules.md` · `GET /ai-rules.txt` | This document with `http://localhost:8000` replaced by the request's base URL. `text/markdown` or `text/plain`; `Cache-Control: no-store`; CORS `*`. |
| `GET /ai-summary.md` · `GET /ai-summary.txt` | Shorter copy-ready instruction sheet with `{{BASE_URL}}` filled in the same way. |
| `GET /` | Viewer. `GET /?minimal=1` shows the whiteboard only (`?minimal=0` opts out). |
| `GET /media/<uuid>.<ext>` | Uploaded image bytes: `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'`, immutable cache. Only server-generated UUID filenames are served; anything else is `404`. |
| `GET /fonts/<name>.woff2` | Bundled viewer fonts (immutable cache). |
| `GET /favicon.svg`, `/favicon.ico`, `/styles.css`, `/app.js`, `/markdown.js` | Viewer assets. |

---

## Part 4 — Board types in depth

### 4.1 Image boards (`type: "image"`)

**Use for:** photographs, diagrams, charts, screenshots, illustrations, generated PNG/SVG art.

**Three ways to supply the image:**

| Way | Request | Stored as |
| --- | --- | --- |
| Raw bytes | `POST /api/display?title=…` with `Content-Type: image/png` (etc.) and the binary body | File in `data/uploads/`; `src: "/media/<uuid>.png"` |
| Remote URL | JSON `{"type":"image","url":"https://…"}` | The URL itself in `src` (server does not download it) |
| Data URL or base64 | JSON `{"type":"image","url":"data:image/png;base64,…"}` or `{"type":"image","mimeType":"image/png","data":"…"}` | File in `data/uploads/`; `src: "/media/<uuid>.png"` |

**Supported formats:**

| MIME type | Extension | Notes |
| --- | --- | --- |
| `image/png` | `.png` | Diagrams, charts, screenshots; lossless; supports transparency |
| `image/jpeg` (`image/jpg`, `image/pjpeg`) | `.jpg` | Photos; smaller files |
| `image/gif` | `.gif` | Simple graphics, animation |
| `image/webp` | `.webp` | Good compression with transparency |
| `image/avif` | `.avif` | Modern high compression |
| `image/svg+xml` | `.svg` | Vector diagrams; served sandboxed |
| `image/bmp` | `.bmp` | Uncompressed legacy bitmaps |
| `image/x-icon` (`image/vnd.microsoft.icon`, `image/icon`) | `.ico` | Icons |

**Metadata:** `title`, `caption`, `alt` (alt is strongly recommended — it is used for accessibility and as the lightbox image description).

**Tips and limits:**

- Keep files reasonably small; the default body limit is 25 MB and the viewer loads each image when it is shown.
- Prefer PNG for crisp diagrams/text, JPEG/WebP for photos, SVG for vector charts. SVG scripts do not run when the image is shown as an `<img>` and `/media/*.svg` is served with a sandbox CSP.
- Base64 images add ~33 % overhead and must fit in the same 25 MB body limit (raw image ≤ ~18.7 MiB).
- A remote URL that blocks hotlinking, requires auth, or is unreachable will display as a broken image. Upload the bytes instead when reliability matters.
- The viewer fits the image inside the whiteboard stage without cropping; clicking it opens a lightbox with the alt text and caption.

### 4.2 Text boards (`type: "text"`)

**Use for:** a short note, definition, quote, reminder, or one key fact — content that reads best as plain language.

- `content` is required and must contain more than whitespace.
- Line breaks and spacing are preserved exactly; **Markdown and HTML are not interpreted** (a `**` shows as `**`).
- Rendered as a large, readable note card with an accent bar.
- If you need bold, headings, lists, or tables, use a `markdown` board instead.

```bash
curl -sS -X POST "http://localhost:8000/api/display" \
  -H "Content-Type: application/json" \
  -d '{"type":"text","title":"Key idea","content":"A fraction names part of a whole.\n\nThe bottom number tells how many equal parts there are."}'
```

### 4.3 Markdown boards (`type: "markdown"`)

**Use for:** explanations, step-by-step procedures, comparisons, definitions with structure, recaps — the backbone of most lessons.

```bash
curl -sS -X POST "http://localhost:8000/api/display?title=Adding%20fractions" \
  -H "Content-Type: text/markdown" \
  --data-binary @adding-fractions.md
```

**Supported Markdown syntax:**

| Feature | Syntax |
| --- | --- |
| Headings (levels 1–6) | `# Heading`, `## Subheading`, … |
| Paragraphs and line breaks | Blank line between paragraphs; single newlines are kept as line breaks |
| Bold / italic / strikethrough | `**bold**`, `__bold__`, `*italic*`, `_italic_`, `~~struck~~` |
| Inline code | `` `code` `` (single backticks) |
| Fenced code blocks | ` ``` ` or `~~~` fences, optional language name after the opening fence; content is escaped and shown verbatim |
| Blockquotes | `> quoted text` (can contain other blocks) |
| Lists | `- item`, `* item`, `+ item`, `1. item`, `1) item`; nest by indentation |
| Task lists | `- [ ] todo`, `- [x] done` (rendered as visual check marks, not interactive checkboxes) |
| Tables | Pipe tables with a divider row; alignment via `:---`, `:---:`, `---:`; escape pipes inside cells as `\|` |
| Horizontal rule | `---`, `***`, or `___` on its own line |
| Links | `[label](https://example.com)` — `http`, `https`, or `mailto`; opens in a new tab |
| Bare URLs | `https://example.com` is auto-linked |
| Images | `![alt text](https://example.com/image.png)` — `http(s)` URLs only |
| Backslash escapes | `\*`, `` \` ``, `\[`, etc. render the literal character |

**Not interpreted:** raw HTML (escaped and shown as text), reference-style links (`[label][ref]`), footnotes, setext headings (`===` underlines), inline HTML/CSS. Use an `html` board if you need any of those.

**Safety:** every piece of raw text is HTML-escaped before rendering; URLs are rejected unless they are `http(s)` (links also allow `mailto`). `javascript:`, `data:`, and relative URLs are not linkified or loaded.

**Tips:** keep tables to 3–5 columns so they fit; use `##` headings for sections inside a board; put code snippets in fenced blocks with a language name; put key vocabulary in **bold**.

### 4.4 Code boards (`type: "code"`)

**Use for:** source code, config files, terminal commands, SQL, formulas as code — anything where monospace formatting and line numbers matter.

- `content` holds the code; it is shown verbatim (spaces and blank lines preserved, common leading indentation is **not** stripped).
- `language` is a display label: trimmed, lowercased, whitespace replaced with `-`, clamped to 40 chars; defaults to `text`. The header shows it in uppercase, along with the line and character counts.
- The panel has line numbers, wraps nothing (long lines scroll horizontally), and scrolls vertically for long files. No syntax colouring is applied.
- Provide the language even if it is just `bash`, `json`, `python`, or `javascript`.

```bash
curl -sS -X POST "http://localhost:8000/api/display?type=code&language=python&title=Compare%20fractions" \
  -H "Content-Type: text/plain" \
  --data-binary @compare.py
```

```json
{"type":"code","language":"javascript","title":"Parse a fraction","content":"const [n, d] = '3/4'.split('/').map(Number);\nconsole.log(n / d);"}
```

Query parameters for raw bodies: `language` or `lang`. JSON: `language`, `lang`, or `codeLanguage`.

### 4.5 HTML boards (`type: "html"`)

**Use for:** interactive demos, simulations, visualisations, mini-apps, quizzes — anything the learner can click, drag, or change.

Send a complete HTML document (or fragment) as the body with `Content-Type: text/html`, or with `Content-Type: text/plain` plus `?type=html`, or as JSON `{"type":"html","content":"…"}`. The viewer loads it into an iframe via `srcdoc` with:

```html
<iframe sandbox="allow-scripts allow-forms allow-modals" referrerpolicy="no-referrer">
```

**What works and what does not:**

| Inside an HTML board | Works? |
| --- | --- |
| Inline `<style>`, `<script>`, SVG, `<canvas>`, DOM events | Yes |
| `alert()`, `confirm()`, `prompt()` | Yes (`allow-modals`) |
| Form controls and form submission | Yes (`allow-forms`) |
| External `https://` images, fonts, styles, scripts, and CORS-enabled `fetch()` | Yes, as long as the remote server allows it — never make the demo depend on it |
| `localStorage`, `sessionStorage`, `IndexedDB`, `document.cookie` | **No** — the frame has an opaque origin and storage access throws. Guard with `try/catch` and keep state in variables |
| Reading or changing the parent viewer (`window.parent`, `window.top`) | **No** — cross-origin |
| Navigating the top window, opening popups / new tabs, downloads, fullscreen, pointer lock | **No** |
| Links `<a href="https://…">` | Navigate inside the iframe only |

**Design rules for HTML boards:**

1. **Self-contained:** put CSS in `<style>` and JS in `<script>` inside the same document. No build step, no local imports. If you use an external library, load it from an `https://` CDN *and* make sure the page still makes sense if it fails to load.
2. **No storage, no parent access:** everything the demo needs lives in the iframe. Do not try `localStorage` or `window.parent`.
3. **Size for the stage:** in the normal viewer the iframe is `clamp(280px, 100vh − 440px, 780px)` tall (about 460 px on a 900 px-tall window, capped at 780 px); in minimal view (`?minimal=1`) it fills the whole window. It is nearly the full width of the stage. Design for about 900 × 600 px in normal view and make it responsive so it also works full-screen; content taller than the frame scrolls inside it. Avoid fixed heights larger than the viewport; use `max-width: 100%`, flexible layouts, and `<meta name="viewport" content="width=device-width, initial-scale=1">`.
4. **Own your colors:** the iframe has a white background by default. Set a background and text color explicitly on `body` if you need dark or light styling; do not rely on the viewer's theme.
5. **Stay safe:** no secrets, no top-level redirects, no `window.open`, no `try { top.location = … }`. If you need easing/animations, use CSS/`requestAnimationFrame`.
6. **Make it obvious what to do:** a short instruction line and a clear labelled control (button, slider, input) makes a demo land.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      body { margin: 0; padding: 22px; font-family: system-ui, sans-serif; background: #fff; color: #1c1b18; }
      button { font: inherit; padding: 10px 18px; border-radius: 10px; border: 1px solid #d8d2c6; background: #fff; cursor: pointer; }
      button:hover { border-color: #e4572e; color: #e4572e; }
    </style>
  </head>
  <body>
    <p>Click the button to count.</p>
    <button id="counter" type="button">0</button>
    <script>
      const button = document.getElementById('counter');
      button.addEventListener('click', () => {
        button.textContent = String(Number(button.textContent) + 1);
      });
    </script>
  </body>
</html>
```

```bash
curl -sS -X POST "http://localhost:8000/api/display?type=html&title=Counter%20demo" \
  -H "Content-Type: text/plain" \
  --data-binary @counter.html
```

### 4.6 Board fields and limits at a glance

| Field | Applies to | Limit | Behavior |
| --- | --- | --- | --- |
| `title` | all boards | 160 chars | Trimmed; longer values truncated; omitted if empty |
| `caption` | all boards | 2000 chars | Trimmed; longer values truncated; omitted if empty |
| `alt` | images (`image` board, JSON `alt`/`description`, raw image `?alt=`) | 500 chars | Trimmed; longer values truncated; omitted if empty |
| `language` | code boards | 40 chars | Lowercased, whitespace → `-`, default `text` |
| `content` | text, markdown, code, html | bounded by body limit | Required; must contain at least one non-whitespace character; NUL characters removed; everything else kept verbatim |
| lesson `title` | `POST /api/lessons` | 120 chars | Whitespace collapsed, trimmed; empty/absent → `Lesson N` |

---

## Part 5 — Errors, limits, and authentication

### 5.1 Error responses

Every failed `/api/*` request returns JSON:

```json
{"ok": false, "error": "Human-readable explanation."}
```

| Status | Meaning | What to do |
| --- | --- | --- |
| `400` | Invalid input: empty body, invalid JSON, bad or missing type, empty content, invalid image data or URL, bad lesson title | Fix the request; read `error` for the exact reason |
| `401` | `WHITEBOARD_TOKEN` is configured and the request is missing or has the wrong token (response includes `WWW-Authenticate: Bearer`) | Add `Authorization: Bearer <token>` or `X-API-Key: <token>` to **every** POST; ask the user for the token |
| `404` | Unknown route (`/api/*` returns `{"ok":false,"error":"API route not found."}`), unknown media file (`Media not found.`), or unknown docs route | Check the path |
| `405` | Wrong HTTP method; response has an `Allow` header listing the valid methods | Use the right method (e.g. `POST` for `/api/display`) |
| `413` | Request body exceeds the limit | Shrink the image/content; response states the limit (default `25 MB`) |
| `415` | Raw body has an unsupported `Content-Type` (e.g. `application/x-www-form-urlencoded`, `multipart/form-data`, `application/octet-stream`, or an unsupported `image/*`) | Set `Content-Type: application/json`, `text/plain`, `text/markdown`, `text/html`, or a supported `image/*` |
| `500` | Unexpected server error | Retry with backoff after checking `GET /api/health` |

Non-API routes return errors as `text/plain` (e.g. `Not found.\n`, `Method not allowed.\n`).

### 5.2 Exact error messages you may see from `/api/display`

| Message | Cause |
| --- | --- |
| `Request body is empty.` | Zero-byte body, or a whitespace-only JSON body |
| `Request body must be valid JSON.` | JSON parse failure |
| `JSON body must be an object like {"type":"text","content":"Hello"}.` | JSON array, string, number, etc. |
| `Could not tell what to display. Add a "type" field (image, text, markdown, code, or html).` | JSON object with no `type` and no recognisable field |
| `Unsupported type "…". Use one of: image, text, markdown, code, html.` | Misspelled or unsupported `type` |
| `"markdown" boards need a string "content" field.` (same for `text`, `code`, `html`) | Missing `content` for that type |
| `Board content cannot be empty.` | Whitespace-only text body or `content` |
| `Image boards need an http(s) "url", a base64 data URL, or base64 "data" with a "mimeType".` | Image JSON without a usable source |
| `Image data is not valid base64.` / `Image data is empty.` | Bad base64 in `data` or a data URL |
| `Unsupported image mimeType "…". Supported: PNG, JPEG, GIF, WebP, AVIF, SVG, BMP, or ICO.` | MIME not in the allowed list (JSON `data`/`mimeType` path) |
| `Unsupported image MIME type "…" in data URL. Supported: …` | Data URL with a disallowed image type |
| `Unsupported image Content-Type "…". Supported: …` | Raw upload with a disallowed `image/*` type (`415`) |
| `Unsupported Content-Type "…". Send application/json, text/plain, text/markdown, text/html, or an image/* body.` | Raw body with form encoding, multipart, binary, etc. (`415`) |
| `For text bodies, the "type" query parameter may be text, markdown, code, or html.` | `?type=image` (or an alias) on a text body |

### 5.3 Limits and configuration

| Limit | Default | Notes |
| --- | --- | --- |
| Request body size | 25 MB (26,214,400 bytes) | Set by the operator with `MAX_BODY_MB`; applies to every `POST`; error text quotes the limit. Base64 images: raw image ≤ ~18.7 MiB. |
| `title` | 160 chars | Board title; truncated |
| `caption` | 2000 chars | Board caption; truncated |
| `alt` | 500 chars | Image alt text; truncated |
| `language` | 40 chars | Code language label |
| Lesson `title` | 120 chars | Truncated |
| Rate limiting | none built in | Be considerate; there is no need to parallelise posts — sequential `POST`s keep viewing order exact. |

Server configuration (set by the operator, not by the AI): `PORT` (default `3000`; the examples here assume `8000`), `HOST` (default `127.0.0.1`), `MAX_BODY_MB` (default `25`), `DATA_DIR` (default `./data`), `WHITEBOARD_TOKEN` (unset by default).

### 5.4 Authentication

- When `WHITEBOARD_TOKEN` is **not** set, all endpoints are open.
- When it **is** set, every `POST` (`/api/display` and `/api/lessons`) must include either header:

  ```text
  Authorization: Bearer <token>
  ```

  or

  ```text
  X-API-Key: <token>
  ```

- `GET` requests (viewer, `/api/lessons`, `/api/events`, `/api/health`, docs) never require the token.
- A failed auth returns `401` with the JSON error `Unauthorized. Send "Authorization: Bearer <token>" or "X-API-Key: <token>".` and header `WWW-Authenticate: Bearer`.

```bash
curl -sS -X POST "http://localhost:8000/api/display?title=Protected" \
  -H "Authorization: Bearer $WHITEBOARD_TOKEN" \
  -H "Content-Type: text/plain" \
  --data-binary "This post is authenticated."
```

### 5.5 Retry policy

- **Never retry unchanged:** `400`, `401`, `404`, `405`, `413`, `415`. Read the error, fix the request (or ask the user for the token).
- **May retry with backoff (e.g. 1 s, 3 s):** network errors, timeouts, `500`, `502`, `503`, `504`. Limit to 2–3 attempts.
- **Before retrying a `POST` after a timeout or `5xx`:** call `GET /api/lessons` and look for the board you tried to add (match title/content/id). If it is already there, do not post it again — the first attempt succeeded but the response was lost. Because history is append-only, a duplicate board cannot be removed.
- **`OPTIONS` preflight** is only relevant to browser-based agents; the server answers `204` for any `/api/*` path.

---

## Part 6 — Recommended workflows

### 6.1 Standard lesson recipe

1. **Check the server is up (optional):** `GET /api/health` → `{"ok":true,…}`.
2. **Start the lesson:** `POST /api/lessons` with `{"title":"<Short topic>"}`. Confirm `201` and note `lesson.id`.
3. **Post boards in teaching order**, one idea per board, alternating formats where it helps. Confirm `201` for each and check the returned `board.id` / `version`.
4. **Finish with a recap/check board** (Markdown task list, or a small interactive HTML quiz).
5. **Report back to the user** what was posted (board titles and types), and give them the viewer URL `http://localhost:8000/` (minimal view: `http://localhost:8000/?minimal=1`).

### 6.2 Full example (curl)

```bash
BASE="http://localhost:8000"

# 1. Start the lesson
curl -sS -X POST "$BASE/api/lessons" \
  -H "Content-Type: application/json" \
  -d '{"title":"Fractions"}'

# 2. Overview (Markdown)
curl -sS -X POST "$BASE/api/display?title=Today%3A%20fractions" \
  -H "Content-Type: text/markdown" \
  --data-binary $'## What is a fraction?\n\nA **fraction** names part of a whole.\n\n- **Numerator** (top): how many parts we have\n- **Denominator** (bottom): how many equal parts the whole is split into'

# 3. Diagram (raw PNG upload)
curl -sS -X POST "$BASE/api/display?title=One%20whole%2C%20four%20parts&alt=Circle%20split%20into%20four%20equal%20parts" \
  -H "Content-Type: image/png" \
  --data-binary @quarters.png

# 4. Code (plain text + query overrides)
curl -sS -X POST "$BASE/api/display?type=code&language=python&title=Fractions%20in%20Python" \
  -H "Content-Type: text/plain" \
  --data-binary $'from fractions import Fraction\n\nprint(Fraction(1, 2) + Fraction(1, 4))  # 3/4'

# 5. Interactive demo (HTML)
curl -sS -X POST "$BASE/api/display?type=html&title=Build%20a%20fraction" \
  -H "Content-Type: text/plain" \
  --data-binary @fraction-demo.html

# 6. Recap (Markdown)
curl -sS -X POST "$BASE/api/display?type=markdown&title=Recap" \
  -H "Content-Type: text/plain" \
  --data-binary $'- [x] A fraction is part of a whole\n- [x] The denominator counts equal parts\n- [ ] Try: what is 1/2 + 1/4?'
```

Add `-H "Authorization: Bearer $WHITEBOARD_TOKEN"` to every POST only if the server requires a token.

### 6.3 Full example (JavaScript / Node 20+)

```js
const BASE = 'http://localhost:8000';
const auth = process.env.WHITEBOARD_TOKEN
  ? { Authorization: `Bearer ${process.env.WHITEBOARD_TOKEN}` }
  : {};

async function request(method, path, body, contentType) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...auth, ...(contentType ? { 'Content-Type': contentType } : {}) },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(`${method} ${path} failed: HTTP ${res.status} — ${data.error || 'unknown error'}`);
  }
  return data;
}

function postBoard(board) {
  return request('POST', '/api/display', JSON.stringify(board), 'application/json');
}

// 1. Start the lesson
const { lesson } = await request('POST', '/api/lessons', JSON.stringify({ title: 'Fractions' }), 'application/json');
console.log('Lesson:', lesson.title, lesson.id);

// 2. Post boards in order
await postBoard({
  type: 'markdown',
  title: 'What is a fraction?',
  caption: 'The basics',
  content: '## A fraction is part of a whole\n\n- **Numerator** (top): parts we have\n- **Denominator** (bottom): equal parts in the whole',
});
await postBoard({ type: 'text', title: 'Key idea', content: 'The bigger the denominator, the smaller each part.' });
await postBoard({
  type: 'code',
  language: 'python',
  title: 'Fractions in Python',
  content: 'from fractions import Fraction\nprint(Fraction(1, 2) + Fraction(1, 4))',
});
await postBoard({
  type: 'html',
  title: 'Build a fraction',
  content: '<!doctype html><button onclick="this.textContent = Number(this.textContent) + 1">0</button>',
});

// 3. Verify what is saved
const state = await request('GET', '/api/lessons');
console.log(`Saved ${state.boardCount} boards in ${state.lessonCount} lessons (version ${state.version}).`);
```

To upload raw image bytes from Node instead of JSON, use `fetch` with `Buffer`/`Uint8Array` as the body, `'Content-Type': 'image/png'`, and the metadata in the query string (`?title=…&alt=…`).

### 6.4 Continuing an existing whiteboard

- **Same topic, more boards:** call `GET /api/lessons` to see the latest state, then `POST /api/display` as usual. Do not create a new lesson.
- **New topic:** `POST /api/lessons` first, then post the new boards.
- **Retrying after an unclear failure:** `GET /api/lessons` first and compare against what you intended to post; never create a duplicate.
- **Remember:** the current lesson is always the most recently created lesson. There is no API to append to an older lesson, and no API to delete or edit anything.

---

## Part 7 — Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `415 Unsupported Content-Type "application/x-www-form-urlencoded"` | `curl -d` without `-H "Content-Type: …"`, or `fetch` with a string body and no header | Set `Content-Type: application/json` / `text/plain` / `text/markdown` / `text/html` / `image/png` explicitly |
| `415 Unsupported Content-Type "multipart/form-data…"` | Sent form data / multipart upload | Send raw bytes, an `http(s)` URL, a data URL, or JSON base64 instead |
| `400 Request body is empty.` | No body, or only whitespace in a JSON body | Send the content; for JSON at least `{…}` |
| `400 Board content cannot be empty.` | Whitespace-only raw text body or `content` | Provide real text |
| `400 Could not tell what to display…` | JSON object without `type` or any known field | Add `"type":"text|markdown|code|html|image"` |
| `400 Unsupported type "…"` | Typo in `type` | Use `image`, `text`, `markdown`, `code`, or `html` |
| `400 Image data is not valid base64.` | `data` contains a `data:image/png;base64,` prefix, URL-unsafe junk, or text | Send the whole data URL in `url`, or strip the prefix and keep valid base64 in `data` + `mimeType` |
| `400 Unsupported image mimeType "…"` | GIF/TIFF/HEIC/etc. or typo | Convert to PNG, JPEG, GIF, WebP, AVIF, SVG, BMP, or ICO |
| `401 Unauthorized…` | Server has `WHITEBOARD_TOKEN`; header missing or wrong | Add `Authorization: Bearer <token>` or `X-API-Key: <token>` to every POST; ask the user for the token |
| `413 Request body is too large…` | Image/content over 25 MB (base64 adds 33 %) | Compress or resize the image (JPEG/WebP), upload raw bytes instead of base64, or split the content |
| `405 Method not allowed` | Used `GET` on `/api/display`, `PUT` instead of `POST`, etc. | Use the method listed in Part 3; the response's `Allow` header says which are valid |
| `404 API route not found.` | Wrong path or trailing typo | Check `/api/display`, `/api/lessons`, `/api/events`, `/api/health`, `/api` |
| Image board shows a broken-image placeholder | Remote URL unreachable, hotlink-protected, or offline viewer | Upload the bytes (raw body, data URL, or base64) |
| `**stars**` or `# hashes` appear literally | Board was posted as `text` (or raw `text/plain` without `?type=markdown`) | Use `Content-Type: text/markdown`, JSON `"type":"markdown"`, or `?type=markdown` |
| HTML board shows source code as text | Sent as plain text without switching the type | Use `Content-Type: text/html`, JSON `"type":"html"`, or `?type=html` with a text body |
| HTML board loads but its script fails | Used `localStorage`, cookies, or `window.parent` (blocked in the sandbox) | Keep state in JS variables; wrap optional storage in `try/catch`; avoid referencing the parent page |
| Board is in the wrong lesson | Forgot `POST /api/lessons` before posting | Start a new lesson and repost the boards there (old boards cannot be moved or deleted) |

---

## Part 8 — Compact prompt for an AI

If you need a short prompt to give an AI instead of this whole file, use this and point it at the rulebook URL:

```text
You can present a live lesson on the AI Whiteboard at http://localhost:8000.
First read the rulebook at http://localhost:8000/ai-rules.md and follow it exactly.

Core rules:
- New topic: POST /api/lessons {"title":"..."} first, then post boards.
- Post a board: POST /api/display with JSON {"type":"image|text|markdown|code|html","title":"...","content":"..."} (images: raw bytes with an image/* Content-Type, or JSON url/data+mimeType).
- Every board is permanent and shown in posting order. There is no edit, delete, or clear.
- Give every board a title; give images alt text. One idea per board.
- Success is HTTP 201 with {"ok":true}; otherwise read "error" and fix the request. Never retry 4xx unchanged.
- Raw bodies need Content-Type: text/plain, text/markdown, text/html, or image/png|jpeg|gif|webp|avif|svg+xml|bmp|x-icon. JSON needs Content-Type: application/json.
- If a POST returns 401, send Authorization: Bearer <token> (or X-API-Key: <token>); ask the user for the token.
- HTML boards run in a sandboxed iframe: self-contained HTML/CSS/JS only, no localStorage, cookies, parent-page access, popups, or top navigation.
- POST /api/lessons starts each new lesson; GET /api/lessons returns the saved history; GET /api/health checks the server.
```
