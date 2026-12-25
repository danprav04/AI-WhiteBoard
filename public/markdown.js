/**
 * Small, dependency-free Markdown renderer for AI Whiteboard.
 *
 * Security model: all raw HTML in the Markdown source is escaped. Links and
 * images are only emitted for http(s) URLs (plus mailto for links). The output
 * is safe to assign with innerHTML.
 */

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const TOKEN_RE = /\u0000(\d+)\u0000/g;
const CHECK_SMALL = '✓';
const LIST_RE = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const HR_RE = /^\s{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})[ \t]*([\w.+#-]*)[ \t]*$/;
const HEADING_RE = /^\s{0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const BLOCKQUOTE_RE = /^\s{0,3}>/;

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

export function sanitizeUrl(raw, { allowMailto = false } = {}) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
    if (allowMailto && url.protocol === 'mailto:') return url.href;
  } catch {
    /* not a valid absolute URL */
  }
  return null;
}

function emphasizeEscaped(escaped) {
  let out = escaped;

  // ***bold italic*** / ___bold italic___
  out = out.replace(/\*\*\*(?=\S)([^\n]*?\S)\*\*\*/g, '<strong><em>$1</em></strong>');
  out = out.replace(
    /(^|[^\p{L}\p{N}_])___(?=\S)([^\n]*?\S)___(?![\p{L}\p{N}_])/gu,
    '$1<strong><em>$2</em></strong>',
  );
  // **bold** / __bold__
  out = out.replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, '<strong>$1</strong>');
  out = out.replace(
    /(^|[^\p{L}\p{N}_])__(?=\S)([^\n]*?\S)__(?![\p{L}\p{N}_])/gu,
    '$1<strong>$2</strong>',
  );
  // ~~strike~~
  out = out.replace(/~~(?=\S)([^\n]*?\S)~~/g, '<del>$1</del>');
  // *italic* / _italic_
  out = out.replace(/(^|[^*])\*(?=\S)([^*\n]*?\S)\*(?!\*)/g, '$1<em>$2</em>');
  out = out.replace(
    /(^|[^\p{L}\p{N}_])_(?=\S)([^_\n]*?\S)_(?![\p{L}\p{N}_])/gu,
    '$1<em>$2</em>',
  );

  return out;
}

export function renderInline(source) {
  let text = String(source ?? '')
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n');

  const tokens = [];
  const stash = (html) => `\u0000${tokens.push(html) - 1}\u0000`;

  // Inline code spans (single backtick).
  text = text.replace(/`([^`\n]+)`/g, (match, code) => {
    let clean = code;
    if (clean.length > 2 && clean.startsWith(' ') && clean.endsWith(' ') && clean.trim()) {
      clean = clean.slice(1, -1);
    }
    return stash(`<code>${escapeHtml(clean)}</code>`);
  });

  // Backslash escapes for punctuation.
  text = text.replace(/\\([\\`*_{}[\]()#+\-.!~|>])/g, (match, ch) => stash(escapeHtml(ch)));

  // Images: ![alt](url)
  text = text.replace(
    /!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g,
    (match, alt, url) => {
      const safe = sanitizeUrl(url);
      if (!safe) return match;
      return stash(
        `<img class="md-image" src="${escapeHtml(safe)}" alt="${escapeHtml(alt)}" loading="lazy" referrerpolicy="no-referrer">`,
      );
    },
  );

  // Links: [label](url)
  text = text.replace(
    /\[([^\]]+)\]\(\s*([^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g,
    (match, label, url) => {
      const safe = sanitizeUrl(url, { allowMailto: true });
      if (!safe) return match;
      return stash(
        `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${emphasizeEscaped(escapeHtml(label))}</a>`,
      );
    },
  );

  // Bare autolinks: https://example.com
  text = text.replace(/\bhttps?:\/\/[^\s<>"'\u0000]+/gi, (match) => {
    let candidate = match;
    let trailing = '';
    for (;;) {
      const last = candidate.at(-1);
      if (last && '.,;:!?'.includes(last)) {
        trailing = last + trailing;
        candidate = candidate.slice(0, -1);
        continue;
      }
      if (last === ')') {
        const opens = (candidate.match(/\(/g) || []).length;
        const closes = (candidate.match(/\)/g) || []).length;
        if (closes > opens) {
          trailing = ')' + trailing;
          candidate = candidate.slice(0, -1);
          continue;
        }
      }
      break;
    }
    if (!candidate) return match;
    const safe = sanitizeUrl(candidate);
    if (!safe) return match;
    return (
      stash(
        `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(candidate)}</a>`,
      ) + trailing
    );
  });

  // Everything that is still raw text must be escaped.
  text = escapeHtml(text);
  text = emphasizeEscaped(text);

  return text.replace(TOKEN_RE, (match, index) => tokens[Number(index)] ?? '');
}

function withLineBreaks(html) {
  return html.replace(/\n/g, '<br>');
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableDivider(line) {
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const aligns = [];
  for (const cell of cells) {
    if (!/^:?-{1,}:?$/.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    aligns.push(left && right ? 'center' : right ? 'right' : left ? 'left' : '');
  }
  return aligns;
}

function tableHeaderAt(lines, index) {
  const line = lines[index];
  const next = lines[index + 1];
  if (!line || next === undefined) return null;
  if (!line.includes('|') || !next.includes('|')) return null;
  const header = splitTableRow(line);
  const aligns = parseTableDivider(next);
  if (!aligns || header.length !== aligns.length) return null;
  return { header, aligns };
}

function isBlockStart(lines, index) {
  const line = lines[index];
  if (line === undefined || !line.trim()) return true;
  if (FENCE_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (LIST_RE.test(line)) return true;
  if (tableHeaderAt(lines, index)) return true;
  return false;
}

function alignAttr(align) {
  return align ? ` style="text-align:${align}"` : '';
}

function countIndent(line) {
  const match = /^[ \t]*/.exec(line);
  return match ? match[0].length : 0;
}

function matchListItem(line) {
  const match = LIST_RE.exec(line);
  if (!match) return null;
  return {
    indent: match[1].length,
    ordered: /\d/.test(match[2]),
    startNumber: /\d/.test(match[2]) ? Number.parseInt(match[2], 10) : 1,
    content: match[3],
  };
}

function renderListItem(itemLines) {
  const lines = itemLines.slice();
  let prefix = '';

  const task = /^\[([ xX])\][ \t]+([\s\S]*)$/.exec(lines[0]);
  if (task) {
    const checked = task[1].toLowerCase() === 'x';
    prefix = `<span class="md-task${checked ? ' is-checked' : ''}" aria-hidden="true">${checked ? CHECK_SMALL : ''}</span>`;
    lines[0] = task[2];
  }

  // Split the item's own text from nested blocks (sub-lists, code, quotes…).
  let split = lines.length;
  for (let k = 1; k < lines.length; k += 1) {
    if (!lines[k].trim()) continue;
    if (isBlockStart(lines, k)) {
      split = k;
      break;
    }
  }

  const ownLines = lines.slice(0, split);
  while (ownLines.length > 0 && !ownLines[ownLines.length - 1].trim()) ownLines.pop();
  const nestedLines = lines.slice(split);
  while (nestedLines.length > 0 && !nestedLines[nestedLines.length - 1].trim()) nestedLines.pop();

  const own = ownLines.join('\n').replace(/\n{2,}/g, '\n');
  let html = prefix;
  if (own.trim()) html += withLineBreaks(renderInline(own));
  if (nestedLines.length > 0) html += parseBlocks(nestedLines);
  return html;
}

function parseList(lines, startIndex) {
  const first = matchListItem(lines[startIndex]);
  const base = first.indent;
  const ordered = first.ordered;
  const startNumber = first.startNumber;
  const items = [];
  let loose = false;
  let i = startIndex;

  while (i < lines.length) {
    const itemStart = matchListItem(lines[i]);
    if (!itemStart || itemStart.indent !== base || itemStart.ordered !== ordered) break;

    const itemLines = [itemStart.content];
    i += 1;

    // Collect continuation and nested content for this item.
    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) {
        let j = i;
        while (j < lines.length && !lines[j].trim()) j += 1;
        if (j >= lines.length) {
          i = j;
          break;
        }
        const nextLine = lines[j];
        const nextList = matchListItem(nextLine);
        const nextIndent = countIndent(nextLine);
        if (nextIndent > base) {
          if (itemLines[itemLines.length - 1] !== '') itemLines.push('');
          i = j;
          continue;
        }
        break;
      }

      const asList = matchListItem(line);
      if (asList && asList.indent <= base) break;

      const indent = countIndent(line);
      if (indent > base) {
        itemLines.push(line.slice(Math.min(indent, base + 2)));
        i += 1;
        continue;
      }

      if (isBlockStart(lines, i)) break;
      itemLines.push(line.trim());
      i += 1;
    }

    items.push(itemLines);

    // Skip blank lines between sibling items when the list continues.
    if (i < lines.length && !lines[i].trim()) {
      let j = i;
      while (j < lines.length && !lines[j].trim()) j += 1;
      const nextList = j < lines.length ? matchListItem(lines[j]) : null;
      if (nextList && nextList.indent === base && nextList.ordered === ordered) {
        loose = true;
        i = j;
        continue;
      }
      break;
    }
  }

  const tag = ordered ? 'ol' : 'ul';
  let html = `<${tag}${ordered && startNumber !== 1 ? ` start="${startNumber}"` : ''}>`;
  for (const itemLines of items) {
    html += `<li>${renderListItem(itemLines)}</li>`;
  }
  html += `</${tag}>`;

  return { html, nextIndex: i, loose };
}

function parseBlocks(lines) {
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1];
      const markerChar = marker[0] === '`' ? '`' : '~';
      const closeRe = new RegExp(`^\\s{0,3}${markerChar === '`' ? '`' : '~'}{${marker.length},}\\s*$`);
      const codeLines = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing fence
      out.push(`<pre class="md-code"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Heading
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = heading[1].length;
      const label = heading[2].trim();
      if (label) out.push(`<h${level}>${renderInline(label)}</h${level}>`);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      out.push('<hr>');
      i += 1;
      continue;
    }

    // Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const inner = [];
      while (i < lines.length && BLOCKQUOTE_RE.test(lines[i])) {
        inner.push(lines[i].replace(/^\s{0,3}>[ \t]?/, ''));
        i += 1;
      }
      out.push(`<blockquote>${parseBlocks(inner)}</blockquote>`);
      continue;
    }

    // List
    if (LIST_RE.test(line)) {
      const { html, nextIndex, loose } = parseList(lines, i);
      out.push(loose ? html.replace(/^<(ul|ol)/, '<$1 class="md-loose"') : html);
      i = Math.max(nextIndex, i + 1);
      continue;
    }

    // Table
    const table = tableHeaderAt(lines, i);
    if (table) {
      const { header, aligns } = table;
      let html = '<div class="md-table-wrap"><table><thead><tr>';
      header.forEach((cell, col) => {
        html += `<th${alignAttr(aligns[col])}>${renderInline(cell)}</th>`;
      });
      html += '</tr></thead><tbody>';
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = splitTableRow(lines[i]);
        html += '<tr>';
        for (let col = 0; col < header.length; col += 1) {
          html += `<td${alignAttr(aligns[col])}>${renderInline(cells[col] ?? '')}</td>`;
        }
        html += '</tr>';
        i += 1;
      }
      html += '</tbody></table></div>';
      out.push(html);
      continue;
    }

    // Paragraph
    const paragraph = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) {
      paragraph.push(lines[i].trim());
      i += 1;
    }
    if (paragraph.length > 0) {
      out.push(`<p>${withLineBreaks(renderInline(paragraph.join('\n')))}</p>`);
    } else {
      i += 1; // safety guard: never stall on an unexpected construct
    }
  }

  return out.join('\n');
}

export function renderMarkdown(source) {
  const normalized = String(source ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '');
  if (!normalized.trim()) return '';
  return parseBlocks(normalized.split('\n'));
}
