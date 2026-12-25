# AI Whiteboard — instructions for AI

You can post whiteboards to a live whiteboard the user is watching. Every board appears instantly and is saved permanently to disk. Boards are grouped into lessons.

> Need the full rulebook, format-by-format cookbook, limits, and troubleshooting? See `{{BASE_URL}}/ai-rules.md` (or `{{BASE_URL}}/ai-rules.txt`).

- **Base URL:** `{{BASE_URL}}`
- **Live view for the user:** `{{BASE_URL}}/`
- **Minimal view (whiteboard only, no UI):** `{{BASE_URL}}/?minimal=1`

## Endpoints

### `POST /api/display` — show a whiteboard

Appends a new whiteboard to the current lesson and returns `201`:

```json
{"ok":true,"board":{"id":"…","lessonId":"…","type":"image","createdAt":"…","src":"/media/…"},"lesson":{"id":"…","title":"…","boardCount":1},"version":1,"view":"/"}
```

Pick whichever input format is easiest. The type is detected automatically.

**1. Raw image bytes** — `Content-Type: image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/avif`, `image/svg+xml`, `image/bmp`, or `image/x-icon` (max 25 MB by default):

```bash
curl -X POST "{{BASE_URL}}/api/display?title=Diagram&caption=What%20to%20notice" \
  -H "Content-Type: image/png" \
  --data-binary @whiteboard.png
```

**2. Raw text** — `Content-Type: text/plain` (plain note), `text/markdown` (Markdown), or `text/html` (interactive HTML, rendered in a sandboxed iframe):

```bash
curl -X POST "{{BASE_URL}}/api/display?title=Notes" \
  -H "Content-Type: text/markdown" \
  --data-binary @notes.md
```

For `text/plain` you can override the type with `?type=text|markdown|code|html`. Code accepts `?language=python`. Every board accepts `?title=`, `?caption=`, and images accept `?alt=`.

```bash
curl -X POST "{{BASE_URL}}/api/display?type=code&language=python&title=Example" \
  -H "Content-Type: text/plain" \
  --data-binary @example.py

curl -X POST "{{BASE_URL}}/api/display?type=html&title=Interactive%20demo" \
  -H "Content-Type: text/plain" \
  --data-binary @demo.html
```

**3. JSON** — `Content-Type: application/json`:

```json
{"type":"markdown","title":"Big idea","caption":"Optional subtitle","content":"# Hello\n\nSome **markdown**."}
```

```json
{"type":"text","content":"A plain text note."}
```

```json
{"type":"code","language":"javascript","content":"console.log('hi');"}
```

```json
{"type":"html","content":"<h1>Interactive</h1><button onclick=\"this.textContent='Clicked!'\">Click me</button>"}
```

```json
{"type":"image","url":"https://example.com/diagram.png","title":"Diagram","alt":"A diagram"}
```

```json
{"type":"image","mimeType":"image/png","data":"iVBORw0KGgo…","title":"Uploaded image"}
```

```json
{"type":"image","url":"data:image/png;base64,iVBORw0KGgo…"}
```

Rules for JSON boards:

- `type` is `image`, `text`, `markdown`, `code`, or `html`. If omitted it is inferred from fields (`url`/`data`/`image` → image, `markdown` → markdown, `code` → code, `html` → html, `content` with `language` → code, `content` → text).
- Text-like types (`text`, `markdown`, `code`, `html`) require a non-empty string `content`.
- Image `url` must be `http(s)` or a data URL. Base64 uploads must include `mimeType`.
- `title`, `caption`, and `alt` are optional strings. `language` is optional for code boards.

### `POST /api/lessons` — start a new lesson

Creates a new lesson and makes it the current one. All later `/api/display` posts go into it. The body is optional.

```bash
curl -X POST "{{BASE_URL}}/api/lessons" \
  -H "Content-Type: application/json" \
  -d '{"title":"Fractions"}'    # omit the body or title for "Lesson N"
```

Returns `201` with `{"ok":true,"lesson":{"id":"…","title":"Fractions","createdAt":"…","boardCount":0},"currentLessonId":"…","version":N,"view":"/"}`.

If no lesson exists yet, the first `POST /api/display` automatically creates `Lesson 1`.

### `GET /api/lessons` — read the full saved history

Returns JSON:

```json
{"ok":true,"version":8,"currentLessonId":"…","lessonCount":2,"boardCount":6,"lessons":[{"id":"…","title":"Photosynthesis","createdAt":"…","boards":[{"id":"…","lessonId":"…","type":"markdown","createdAt":"…","content":"…"}]}]}
```

Use this to check what has already been shown before posting more.

### `GET /api/events` — live updates (Server-Sent Events)

Streams an `event: state` message with the same JSON shape as `GET /api/lessons` whenever anything changes. The first message arrives immediately on connect.

### `GET /api/health` — health check

Returns `{"ok":true,"uptime":12.34}`.

### `GET /api` — endpoint index

Returns the list of endpoints as JSON.

### `GET /ai-summary.md` — this document

Served with `{{BASE_URL}}` filled in. `GET /ai-summary.txt` returns the same text as plain text.

### `GET /ai-rules.md` — full rulebook

A longer rulebook and capabilities guide (rules, every payload format, limits, errors, workflows, troubleshooting) with `{{BASE_URL}}` filled in. `GET /ai-rules.txt` returns the same text as plain text.

## Good to know

- **History is permanent.** There is no edit or delete endpoint. A new post adds a board; it never replaces or clears earlier boards.
- **Order matters.** Boards appear in the order they are posted. Start a new lesson with `POST /api/lessons` before posting the boards that belong to it.
- **Images are stored on disk.** Uploaded / base64 images are saved under `data/uploads/` and served at `/media/<file>`.
- **Optional token.** If the server was started with `WHITEBOARD_TOKEN`, add `-H "Authorization: Bearer <token>"` (or `-H "X-API-Key: <token>"`) to every `POST`.
- **Errors** return JSON `{"ok":false,"error":"…"}` with status `400` (bad input), `401` (missing/wrong token), `413` (body over the limit), or `415` (unsupported Content-Type).
- **Raw bodies** need a non-empty body. Images must be sent as raw binary (`--data-binary`), not form data.
- **CORS** is open (`*`) on `/api/*`, so browser-based agents can call it directly.
- **The user sees new boards automatically** unless they have navigated back through history; in that case the page shows a "Jump to latest" button.

## Typical lesson flow

```bash
# 1. Start the lesson
curl -X POST "{{BASE_URL}}/api/lessons" \
  -H "Content-Type: application/json" \
  -d '{"title":"Photosynthesis"}'

# 2. Post an image whiteboard
curl -X POST "{{BASE_URL}}/api/display?title=Inside%20a%20leaf" \
  -H "Content-Type: image/png" \
  --data-binary @leaf.png

# 3. Post a markdown whiteboard
curl -X POST "{{BASE_URL}}/api/display?type=markdown&title=Key%20steps" \
  -H "Content-Type: text/plain" \
  --data-binary @steps.md

# 4. Post interactive HTML
curl -X POST "{{BASE_URL}}/api/display?type=html&title=Try%20it" \
  -H "Content-Type: text/plain" \
  --data-binary @demo.html
```
