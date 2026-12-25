export const BOARD_TYPES = Object.freeze(['image', 'text', 'markdown', 'code', 'html']);

const TEXT_LIKE_TYPES = new Set(['text', 'markdown', 'code', 'html']);

export const IMAGE_MIME_TO_EXT = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
});

export const EXT_TO_IMAGE_MIME = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
});

const IMAGE_MIME_ALIASES = Object.freeze({
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/x-png': 'image/png',
  'image/vnd.microsoft.icon': 'image/x-icon',
  'image/icon': 'image/x-icon',
});

const TYPE_ALIASES = Object.freeze({
  image: 'image',
  img: 'image',
  picture: 'image',
  photo: 'image',
  text: 'text',
  plain: 'text',
  plaintext: 'text',
  markdown: 'markdown',
  md: 'markdown',
  code: 'code',
  snippet: 'code',
  source: 'code',
  html: 'html',
  web: 'html',
  website: 'html',
});

const MAX_TITLE = 160;
const MAX_CAPTION = 2000;
const MAX_ALT = 500;
const MAX_LANGUAGE = 40;
const MAX_LESSON_TITLE = 120;

export class ContentError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ContentError';
    this.status = status;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstDefined(payload, keys) {
  for (const key of keys) {
    if (payload[key] !== undefined && payload[key] !== null) return payload[key];
  }
  return undefined;
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return undefined;
  const clean = value.replace(/\u0000/g, '').trim();
  if (!clean) return undefined;
  return clean.length > maxLength ? clean.slice(0, maxLength) : clean;
}

function cleanContent(value) {
  return String(value).replace(/\u0000/g, '');
}

function cleanLanguage(value) {
  if (typeof value !== 'string') return 'text';
  const clean = value.trim().toLowerCase().replace(/\s+/g, '-').slice(0, MAX_LANGUAGE);
  return clean || 'text';
}

export function normalizeMime(value) {
  if (typeof value !== 'string') return '';
  return value.split(';')[0].trim().toLowerCase();
}

function canonicalImageMime(value) {
  const mime = normalizeMime(value);
  const canonical = IMAGE_MIME_ALIASES[mime] || mime;
  return Object.hasOwn(IMAGE_MIME_TO_EXT, canonical) ? canonical : '';
}

function imageFormatList() {
  return 'PNG, JPEG, GIF, WebP, AVIF, SVG, BMP, or ICO';
}

function decodeBase64(input) {
  const cleaned = String(input).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!cleaned) throw new ContentError('Image data is empty.');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned) || cleaned.length % 4 === 1) {
    throw new ContentError('Image data is not valid base64.');
  }
  const buffer = Buffer.from(cleaned, 'base64');
  if (!buffer.length) throw new ContentError('Image data is empty.');
  return buffer;
}

function parseDataUrl(source) {
  const comma = source.indexOf(',');
  if (comma === -1) throw new ContentError('Image data URL is malformed (missing comma).');

  const header = source.slice('data:'.length, comma);
  const data = source.slice(comma + 1);
  const parts = header.split(';');
  const rawMime = (parts.shift() || '').trim();
  const mime = canonicalImageMime(rawMime);

  if (!mime) {
    throw new ContentError(
      `Unsupported image MIME type "${rawMime || 'unknown'}" in data URL. Supported: ${imageFormatList()}.`,
    );
  }

  const isBase64 = parts.some((part) => part.trim().toLowerCase() === 'base64');
  if (isBase64) {
    return { mime, buffer: decodeBase64(data) };
  }
  if (mime === 'image/svg+xml') {
    let svg;
    try {
      svg = decodeURIComponent(data);
    } catch {
      throw new ContentError('SVG data URL has invalid URL encoding.');
    }
    const buffer = Buffer.from(svg, 'utf8');
    if (!buffer.length) throw new ContentError('Image data is empty.');
    return { mime, buffer };
  }
  throw new ContentError('Image data URLs must be base64-encoded (or URL-encoded SVG).');
}

function resolveImageSource(source, mimeHint, saveImage) {
  if (typeof source !== 'string') {
    throw new ContentError('Image source must be a string (URL, data URL, or base64).');
  }
  const value = source.trim();
  if (!value) throw new ContentError('Image source cannot be empty.');

  if (/^data:/i.test(value)) {
    const { mime, buffer } = parseDataUrl(value);
    return saveImage(buffer, mime);
  }

  if (/^https?:\/\//i.test(value)) {
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      throw new ContentError('Image URL is not valid.');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new ContentError('Image URL must use http or https.');
    }
    return parsed.href;
  }

  if (mimeHint !== undefined && mimeHint !== null && mimeHint !== '') {
    if (typeof mimeHint !== 'string') throw new ContentError('"mimeType" must be a string.');
    const mime = canonicalImageMime(mimeHint);
    if (!mime) {
      throw new ContentError(`Unsupported image mimeType "${mimeHint}". Supported: ${imageFormatList()}.`);
    }
    return saveImage(decodeBase64(value), mime);
  }

  throw new ContentError(
    'Image boards need an http(s) "url", a base64 data URL, or base64 "data" with a "mimeType".',
  );
}

function resolveTypeName(rawType) {
  if (typeof rawType !== 'string') throw new ContentError('"type" must be a string.');
  const key = rawType.trim().toLowerCase();
  const resolved = TYPE_ALIASES[key];
  if (!resolved) {
    throw new ContentError(`Unsupported type "${rawType}". Use one of: image, text, markdown, code, html.`);
  }
  return resolved;
}

function inferType(payload) {
  const explicit = firstDefined(payload, ['type']);
  if (explicit !== undefined) return resolveTypeName(explicit);

  if (payload.image !== undefined || payload.src !== undefined) return 'image';
  if (payload.html !== undefined) return 'html';
  if (payload.markdown !== undefined) return 'markdown';
  if (payload.code !== undefined) return 'code';
  if (payload.url !== undefined || payload.data !== undefined) return 'image';
  if (payload.text !== undefined) return 'text';
  if (payload.content !== undefined) {
    return payload.language !== undefined || payload.lang !== undefined ? 'code' : 'text';
  }
  throw new ContentError('Could not tell what to display. Add a "type" field (image, text, markdown, code, or html).');
}

function addMeta(board, payload) {
  const title = cleanText(payload.title, MAX_TITLE);
  if (title) board.title = title;
  const caption = cleanText(payload.caption, MAX_CAPTION);
  if (caption) board.caption = caption;
}

export function normalizeLessonTitle(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new ContentError('"title" must be a string.');
  const clean = cleanText(value.replace(/\s+/g, ' '), MAX_LESSON_TITLE);
  return clean || null;
}

/**
 * Normalize an application/json payload into the fields of a board.
 * `saveImage(buffer, mime)` must persist the image and return a public URL path.
 */
export function buildBoardFromJson(payload, { saveImage }) {
  if (!isPlainObject(payload)) {
    throw new ContentError('JSON body must be an object like {"type":"text","content":"Hello"}.');
  }

  const type = inferType(payload);

  if (type === 'image') {
    const source = firstDefined(payload, ['image', 'url', 'src', 'data', 'content']);
    if (source === undefined) {
      throw new ContentError('Image boards need a "url", "data", or "image" field.');
    }
    const mimeHint = firstDefined(payload, ['mimeType', 'mediaType', 'mime', 'contentType']);
    const board = { type: 'image', src: resolveImageSource(source, mimeHint, saveImage) };
    addMeta(board, payload);
    const alt = cleanText(firstDefined(payload, ['alt', 'description']), MAX_ALT);
    if (alt) board.alt = alt;
    return board;
  }

  const rawContent = firstDefined(payload, ['content', type, 'body', 'text']);
  if (typeof rawContent !== 'string') {
    throw new ContentError(`"${type}" boards need a string "content" field.`);
  }
  const content = cleanContent(rawContent);
  if (!content.trim()) throw new ContentError('Board content cannot be empty.');

  const board = { type, content };
  if (type === 'code') {
    board.language = cleanLanguage(firstDefined(payload, ['language', 'lang', 'codeLanguage']));
  }
  addMeta(board, payload);
  return board;
}

function metaFromQuery(query) {
  return {
    title: query.get('title') ?? undefined,
    caption: query.get('caption') ?? undefined,
    alt: query.get('alt') ?? undefined,
  };
}

/**
 * Normalize a raw-body POST (image/*, text/plain, text/markdown, text/html).
 */
export function buildBoardFromRaw({ contentType, buffer, query, saveImage }) {
  const mime = normalizeMime(contentType);
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new ContentError('Request body is empty.');

  if (mime.startsWith('image/')) {
    const canonical = canonicalImageMime(mime);
    if (!canonical) {
      throw new ContentError(
        `Unsupported image Content-Type "${mime}". Supported: ${imageFormatList()}.`,
        415,
      );
    }
    const board = { type: 'image', src: saveImage(buffer, canonical) };
    const meta = metaFromQuery(query);
    addMeta(board, meta);
    const alt = cleanText(meta.alt, MAX_ALT);
    if (alt) board.alt = alt;
    return board;
  }

  if (mime === 'text/plain' || mime === 'text/markdown' || mime === 'text/x-markdown' || mime === 'text/html') {
    let type = mime === 'text/html' ? 'html' : mime.includes('markdown') ? 'markdown' : 'text';

    const overrideRaw = query.get('type');
    if (overrideRaw !== null && overrideRaw.trim() !== '') {
      const override = resolveTypeName(overrideRaw);
      if (!TEXT_LIKE_TYPES.has(override)) {
        throw new ContentError('For text bodies, the "type" query parameter may be text, markdown, code, or html.');
      }
      type = override;
    }

    const content = cleanContent(buffer.toString('utf8').replace(/^\uFEFF/, ''));
    if (!content.trim()) throw new ContentError('Board content cannot be empty.');

    const board = { type, content };
    if (type === 'code') {
      board.language = cleanLanguage(query.get('language') ?? query.get('lang') ?? undefined);
    }
    addMeta(board, metaFromQuery(query));
    return board;
  }

  throw new ContentError(
    `Unsupported Content-Type "${mime || 'none'}". Send application/json, text/plain, text/markdown, text/html, or an image/* body.`,
    415,
  );
}
