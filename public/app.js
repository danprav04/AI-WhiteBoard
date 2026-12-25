/**
 * AI Whiteboard client.
 *
 * - Loads the initial snapshot from GET /api/lessons.
 * - Subscribes to GET /api/events (SSE) for live updates from any AI.
 * - Follows the live edge by default. Browsing back through history stops
 *   auto-following and shows a "Jump to latest" pill when new work arrives.
 * - ← / → (keyboard and on-screen) walk every whiteboard in chronological
 *   order across all lessons.
 */
import { escapeHtml, renderMarkdown } from '/markdown.js';

const $ = (id) => document.getElementById(id);

const app = $('app');
const endpointUrl = $('endpointUrl');
const endpointUrl2 = $('endpointUrl2');
const copyEndpointBtn = $('copyEndpointBtn');
const copyEndpointBtn2 = $('copyEndpointBtn2');
const endpointCopyIcon = $('endpointCopyIcon');
const livePill = $('livePill');
const liveText = $('liveText');
const lessonsToggleBtn = $('lessonsToggleBtn');
const sidebar = $('sidebar');
const sidebarBackdrop = $('sidebarBackdrop');
const openApiBtn = $('openApiBtn');
const themeBtn = $('themeBtn');
const minimalBtn = $('minimalBtn');
const minimalExitBtn = $('minimalExitBtn');
const copyAiBtn = $('copyAiBtn');
const newLessonBtn = $('newLessonBtn');
const fullscreenBtn = $('fullscreenBtn');
const lessonCount = $('lessonCount');
const sidebarBody = $('sidebarBody');
const lessonList = $('lessonList');
const sidebarEmpty = $('sidebarEmpty');
const stage = $('stage');
const prevBtn = $('prevBtn');
const nextBtn = $('nextBtn');
const emptyState = $('emptyState');
const emptyKickerText = $('emptyKickerText');
const emptyTitle = $('emptyTitle');
const emptySub = $('emptySub');
const snippetBox = $('snippetBox');
const snippetTabs = Array.from(document.querySelectorAll('.snippet-tab'));
const snippetCopyBtn = $('snippetCopyBtn');
const snippetCode = $('snippetCode');
const capabilityRow = $('capabilityRow');
const emptyReturn = $('emptyReturn');
const emptyJumpBtn = $('emptyJumpBtn');
const emptyJumpLabel = $('emptyJumpLabel');
const viewer = $('viewer');
const viewerHeading = viewer.querySelector('.viewer-heading');
const typePill = $('typePill');
const lessonCrumb = $('lessonCrumb');
const boardCrumb = $('boardCrumb');
const viewerTitle = $('viewerTitle');
const viewerCaption = $('viewerCaption');
const viewerTools = $('viewerTools');
const contentFrame = $('contentFrame');
const postedAt = $('postedAt');
const jumpLiveBtn = $('jumpLiveBtn');
const jumpLiveText = $('jumpLiveText');
const dockLabel = $('dockLabel');
const lightbox = $('lightbox');
const lightboxImg = $('lightboxImg');
const lightboxClose = $('lightboxClose');
const lightboxCaption = $('lightboxCaption');
const apiDialog = $('apiDialog');
const apiDialogBody = $('apiDialogBody');
const apiDialogClose = $('apiDialogClose');
const toastEl = $('toast');

const TYPE_LABEL = { image: 'Image', text: 'Note', markdown: 'Markdown', code: 'Code', html: 'HTML' };

const ICONS = {
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="10" r="1.6"/><path d="m21 15-5-5-9 9"/>',
  text: '<path d="M4 6h16M4 12h12M4 18h8"/>',
  markdown: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M6.5 15V9l3 3 3-3v6M17 9v6m0 0-2-2m2 2 2-2"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
  html: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18"/>',
  check: '<path d="m5 12 4.5 4.5L19 7"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15H4.5A2.5 2.5 0 0 1 2 12.5v-8A2.5 2.5 0 0 1 4.5 2h8A2.5 2.5 0 0 1 15 4.5V5"/>',
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
};

function icon(name, size = 16) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.text}</svg>`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

const COPY_CHIP_ICON = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15H4.5A2.5 2.5 0 0 1 2 12.5v-8A2.5 2.5 0 0 1 4.5 2h8A2.5 2.5 0 0 1 15 4.5V5"/></svg>`;

const HERO_DEFAULTS = {
  kicker: 'Live board',
  title: 'Your AI\u2019s canvas is ready.',
  sub: 'Point any AI at the endpoint below. Whatever it posts \u2014 an image, a note, code, or an interactive page \u2014 appears here instantly and is saved for later.',
};

/* ----------------------------------------------------------------------- */
/* State                                                                    */
/* ----------------------------------------------------------------------- */

let state = null; // latest snapshot: { version, currentLessonId, lessons, ... }
let model = null; // cached flat index for the current state
let view = null; // { kind: 'board', boardId } | { kind: 'empty-lesson', lessonId } | { kind: 'none' }
let followLive = true;
let unseen = false;
let unseenKind = 'board';
let followOnNextState = false;
let renderedKey = null;
let activeSnippet = 'text';
let toastTimer = 0;
let chipTimer = 0;

const endpointHref = () => `${location.origin}/api/display`;

function liveTarget(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.lessons) || snapshot.lessons.length === 0) {
    return { kind: 'none' };
  }
  const lesson =
    snapshot.lessons.find((entry) => entry.id === snapshot.currentLessonId) ||
    snapshot.lessons[snapshot.lessons.length - 1];
  if (lesson.boards.length > 0) return { kind: 'board', boardId: lesson.boards[lesson.boards.length - 1].id };
  return { kind: 'empty-lesson', lessonId: lesson.id };
}

function viewKey(target) {
  if (!target || target.kind === 'none') return 'none';
  if (target.kind === 'board') return `board:${target.boardId}`;
  return `empty:${target.lessonId}`;
}

function countBoards(snapshot) {
  return snapshot.lessons.reduce((total, lesson) => total + lesson.boards.length, 0);
}

function getModel() {
  if (model && model.version === state.version) return model;
  const entries = [];
  const boardMeta = new Map();
  const lessonsById = new Map();
  const ordinalById = new Map();
  state.lessons.forEach((lesson, li) => {
    ordinalById.set(lesson.id, li + 1);
    lessonsById.set(lesson.id, lesson);
    lesson.boards.forEach((board, bi) => {
      const meta = { board, lesson, ordinal: li + 1, indexInLesson: bi, flatIndex: entries.length };
      entries.push(meta);
      boardMeta.set(board.id, meta);
    });
  });
  model = { version: state.version, entries, boardMeta, lessonsById, ordinalById };
  return model;
}

function currentView() {
  if (!state) return { kind: 'none' };
  const m = getModel();
  if (view && view.kind === 'board' && m.boardMeta.has(view.boardId)) return view;
  if (view && view.kind === 'empty-lesson' && m.lessonsById.has(view.lessonId)) return view;
  view = liveTarget(state);
  return view;
}

function neighbors() {
  if (!state) return { prev: null, next: null };
  const m = getModel();
  const v = currentView();
  if (v.kind === 'board') {
    const meta = m.boardMeta.get(v.boardId);
    if (!meta) return { prev: null, next: null };
    return { prev: m.entries[meta.flatIndex - 1] || null, next: m.entries[meta.flatIndex + 1] || null };
  }
  if (v.kind === 'empty-lesson') {
    const index = state.lessons.findIndex((lesson) => lesson.id === v.lessonId);
    if (index === -1) return { prev: null, next: null };
    let insertion = 0;
    for (let i = 0; i < index; i += 1) insertion += state.lessons[i].boards.length;
    insertion += state.lessons[index].boards.length; // 0 for an empty lesson
    return { prev: m.entries[insertion - 1] || null, next: m.entries[insertion] || null };
  }
  return { prev: null, next: null };
}

/* ----------------------------------------------------------------------- */
/* Receiving updates                                                        */
/* ----------------------------------------------------------------------- */

function applyState(incoming, { follow = false } = {}) {
  if (!incoming || !Array.isArray(incoming.lessons)) return;

  if (state && incoming.version <= state.version) {
    if (followOnNextState && incoming.version === state.version) {
      followOnNextState = false;
      followLive = true;
      unseen = false;
      view = liveTarget(state);
      updateUI();
    }
    return;
  }

  const prevState = state;
  const prevLiveKey = prevState ? viewKey(liveTarget(prevState)) : null;
  const prevBoards = prevState ? countBoards(prevState) : 0;
  const prevLessons = prevState ? prevState.lessons.length : 0;

  state = incoming;
  model = null;

  const newLive = liveTarget(state);
  const newLiveKey = viewKey(newLive);
  const shouldFollow = !prevState || followLive || follow || followOnNextState;

  if (shouldFollow) {
    followOnNextState = false;
    followLive = true;
    unseen = false;
    view = newLive;
  } else {
    view = currentView();
    if (newLiveKey !== prevLiveKey) {
      unseen = true;
      unseenKind = state.lessons.length > prevLessons ? 'lesson' : 'board';
    }
    if (viewKey(view) === newLiveKey) {
      followLive = true;
      unseen = false;
    }
  }

  updateUI({ forceStage: !prevState });
}

function applyIncoming(data, options) {
  if (!data || data.ok !== true || !Array.isArray(data.lessons)) return false;
  applyState(data, options);
  return true;
}

function setView(target) {
  if (!state) return;
  view = target;
  const liveKey = viewKey(liveTarget(state));
  if (viewKey(view) === liveKey) {
    followLive = true;
    unseen = false;
  } else {
    followLive = false;
  }
  updateUI();
}

function jumpToLive() {
  if (!state) return;
  followOnNextState = false;
  followLive = true;
  unseen = false;
  view = liveTarget(state);
  updateUI();
}

function updateUI({ forceStage = false } = {}) {
  updateSidebar();
  renderStage(forceStage);
  updateNav();
  updateDock();
  updateJumpPill();
}

/* ----------------------------------------------------------------------- */
/* Sidebar                                                                  */
/* ----------------------------------------------------------------------- */

function boardLabel(board) {
  if (board.title) return board.title;
  const content = typeof board.content === 'string' ? board.content : '';
  if (board.type === 'image') return board.alt || 'Image';
  if (board.type === 'text') {
    const line = content.split(/\r?\n/).map((part) => part.trim()).find(Boolean);
    return line ? line.slice(0, 68) : 'Text note';
  }
  if (board.type === 'markdown') {
    const line = content
      .replace(/```[\s\S]*?```/g, ' ')
      .split(/\r?\n/)
      .map((part) => part.replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/, '').replace(/[*_`~[\]()]/g, '').trim())
      .find(Boolean);
    return line ? line.slice(0, 68) : 'Markdown note';
  }
  if (board.type === 'code') return board.language && board.language !== 'text' ? `${board.language} code` : 'Code snippet';
  if (board.type === 'html') return 'Interactive HTML';
  return 'Whiteboard';
}

function makeThumb(board) {
  const thumb = el('div', `board-thumb type-${board.type}`);
  if (board.type === 'image') {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => thumb.innerHTML = icon('image', 18), { once: true });
    img.src = board.src;
    thumb.append(img);
  } else {
    thumb.innerHTML = icon(board.type, 18);
  }
  return thumb;
}

function updateSidebar() {
  const lessons = state ? state.lessons : [];
  lessonCount.textContent = String(lessons.length);
  sidebarEmpty.hidden = lessons.length > 0;
  lessonList.replaceChildren();
  if (lessons.length === 0) return;

  const m = getModel();
  const v = currentView();
  let selectedLessonId = null;
  let activeBoardId = null;
  if (v.kind === 'board') {
    activeBoardId = v.boardId;
    selectedLessonId = m.boardMeta.get(v.boardId)?.lesson.id ?? null;
  } else if (v.kind === 'empty-lesson') {
    selectedLessonId = v.lessonId;
  }

  for (let li = lessons.length - 1; li >= 0; li -= 1) {
    const lesson = lessons[li];
    const ordinal = li + 1;
    const selected = lesson.id === selectedLessonId;
    const card = el('div', `lesson-card${selected ? ' is-selected' : ''}`);

    const head = el('button', 'lesson-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(selected));
    head.append(el('span', 'lesson-index', pad2(ordinal)));

    const copy = el('span', 'lesson-copy');
    const titleRow = el('span', 'lesson-title-row');
    titleRow.append(el('span', 'lesson-title', lesson.title));
    if (lesson.id === state.currentLessonId) titleRow.append(el('span', 'live-badge', 'Live'));
    const boardWord = lesson.boards.length === 1 ? 'whiteboard' : 'whiteboards';
    const meta = el('span', 'lesson-meta', `${lesson.boards.length} ${boardWord} \u00b7 ${relTime(lesson.createdAt)}`);
    copy.append(titleRow, meta);

    const chevron = el('span', 'lesson-chevron');
    chevron.innerHTML = icon('chevron', 16);
    head.append(copy, chevron);
    head.addEventListener('click', () => {
      if (lesson.boards.length > 0) {
        setView({ kind: 'board', boardId: lesson.boards[lesson.boards.length - 1].id });
      } else {
        setView({ kind: 'empty-lesson', lessonId: lesson.id });
      }
      closeSidebar();
    });
    card.append(head);

    if (selected) {
      const boardsWrap = el('div', 'lesson-boards');
      if (lesson.boards.length === 0) {
        boardsWrap.append(el('div', 'lesson-empty-row', 'No whiteboards yet \u2014 the next post starts it.'));
      } else {
        lesson.boards.forEach((board, bi) => {
          const active = board.id === activeBoardId;
          const item = el('button', `board-item${active ? ' is-active' : ''}`);
          item.type = 'button';
          if (active) item.setAttribute('aria-current', 'true');

          const boardCopy = el('span', 'board-copy');
          boardCopy.append(el('span', 'board-primary', boardLabel(board)));
          const secondary = el('span', 'board-secondary');
          const rel = el('span');
          rel.dataset.rel = board.createdAt;
          rel.textContent = relTime(board.createdAt);
          secondary.append(`${TYPE_LABEL[board.type] || 'Board'} \u00b7 `, rel);
          boardCopy.append(secondary);

          item.append(makeThumb(board), boardCopy, el('span', 'board-num', pad2(bi + 1)));
          item.addEventListener('click', () => {
            setView({ kind: 'board', boardId: board.id });
            closeSidebar();
          });
          boardsWrap.append(item);
        });
      }
      card.append(boardsWrap);
    }

    lessonList.append(card);
  }
}

/* ----------------------------------------------------------------------- */
/* Stage: viewer & empty state                                              */
/* ----------------------------------------------------------------------- */

function restartAnim(node) {
  node.classList.remove('is-entering');
  void node.offsetWidth;
  node.classList.add('is-entering');
  node.addEventListener('animationend', () => node.classList.remove('is-entering'), { once: true });
}

function renderStage(force = false) {
  const v = currentView();
  const key = viewKey(v);
  if (!force && key === renderedKey) return;
  const changed = key !== renderedKey;
  renderedKey = key;
  const m = state ? getModel() : null;

  if (v.kind === 'board' && m && m.boardMeta.has(v.boardId)) {
    emptyState.hidden = true;
    viewer.hidden = false;
    renderViewer(m.boardMeta.get(v.boardId));
    restartAnim(viewer);
  } else {
    viewer.hidden = true;
    viewerTools.replaceChildren();
    contentFrame.replaceChildren();
    emptyState.hidden = false;
    if (v.kind === 'empty-lesson' && m && m.lessonsById.has(v.lessonId)) {
      renderEmptyLesson(m.lessonsById.get(v.lessonId), m.ordinalById.get(v.lessonId));
    } else {
      renderGlobalEmpty();
    }
    restartAnim(emptyState);
  }
  if (changed) stage.scrollTop = 0;
}

function renderGlobalEmpty() {
  emptyKickerText.textContent = HERO_DEFAULTS.kicker;
  emptyTitle.textContent = HERO_DEFAULTS.title;
  emptySub.textContent = HERO_DEFAULTS.sub;
  snippetBox.hidden = false;
  capabilityRow.hidden = false;
  emptyReturn.hidden = true;
}

function renderEmptyLesson(lesson, ordinal) {
  emptyKickerText.textContent = `Lesson ${pad2(ordinal)} \u00b7 ready when you are`;
  const title = lesson.title.trim();
  emptyTitle.textContent = `Ready for ${title}${/[.!?]$/.test(title) ? '' : '.'}`;
  emptySub.textContent =
    'Point any AI at the endpoint below. The first whiteboard it posts opens this lesson and is saved to disk.';
  snippetBox.hidden = false;
  capabilityRow.hidden = false;
  emptyReturn.hidden = getModel().entries.length === 0;
  emptyJumpLabel.textContent = 'Go to the latest whiteboard';
}

function copyValueFor(board) {
  if (board.type === 'image') return new URL(board.src, location.href).href;
  return board.content;
}

function flashToolButton(btn, ok) {
  if (!ok) {
    showToast('Couldn\u2019t copy \u2014 select the text and copy it manually.', { error: true });
    return;
  }
  const span = btn.querySelector('span');
  btn.classList.add('is-copied');
  if (span) {
    const original = span.dataset.label || span.textContent;
    span.dataset.label = original;
    span.textContent = 'Copied';
  }
  clearTimeout(btn._timer);
  btn._timer = setTimeout(() => {
    btn.classList.remove('is-copied');
    if (span) span.textContent = span.dataset.label || 'Copy';
  }, 1600);
}

function renderViewer(meta) {
  const { board, lesson, ordinal, indexInLesson } = meta;
  viewer.dataset.type = board.type;

  typePill.dataset.type = board.type;
  typePill.innerHTML = `${icon(board.type, 13)}<span>${TYPE_LABEL[board.type] || 'Board'}</span>`;
  lessonCrumb.textContent = `Lesson ${pad2(ordinal)} \u00b7 ${lesson.title}`;
  boardCrumb.textContent = `Board ${indexInLesson + 1} of ${lesson.boards.length}`;

  viewerHeading.classList.toggle('has-extra', Boolean(board.title || board.caption));
  viewerTitle.hidden = !board.title;
  viewerTitle.textContent = board.title || '';
  viewerCaption.hidden = !board.caption;
  viewerCaption.textContent = board.caption || '';

  viewerTools.replaceChildren();
  const copyBtn = el('button', 'tool-btn');
  copyBtn.type = 'button';
  copyBtn.title = board.type === 'image' ? 'Copy image URL' : 'Copy content';
  copyBtn.innerHTML = `${icon('copy', 14)}<span>Copy</span>`;
  copyBtn.addEventListener('click', async () => {
    flashToolButton(copyBtn, await copyText(copyValueFor(board)));
  });
  viewerTools.append(copyBtn);

  if (board.type === 'image') {
    const open = el('a', 'tool-btn');
    open.href = board.src;
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.title = 'Open image in a new tab';
    open.innerHTML = `${icon('open', 14)}<span>Open</span>`;
    viewerTools.append(open);
  }

  postedAt.dataset.createdAt = board.createdAt || '';
  updatePostedAt();

  let content;
  try {
    content = buildContent(board);
  } catch (err) {
    console.error('[ai-whiteboard] Could not render board:', err);
    content = el('div', 'markdown-card', 'This whiteboard could not be displayed.');
  }
  contentFrame.replaceChildren(content);
}

function updatePostedAt() {
  const iso = postedAt.dataset.createdAt;
  if (!iso) {
    postedAt.textContent = '';
    return;
  }
  postedAt.textContent = `Posted ${formatDateTime(iso)} \u00b7 ${relTime(iso)}`;
}

function buildImageContent(board) {
  const figure = el('figure', 'image-card');
  const stageEl = el('div', 'image-stage is-loading');
  const img = document.createElement('img');
  img.alt = board.alt || board.title || 'Whiteboard image';
  img.decoding = 'async';
  img.tabIndex = 0;
  img.setAttribute('role', 'button');
  img.setAttribute('aria-label', 'Enlarge image');

  img.addEventListener('load', () => {
    stageEl.classList.remove('is-loading');
    stageEl.classList.add('is-loaded');
  });
  img.addEventListener('error', () => {
    stageEl.classList.remove('is-loading', 'is-loaded');
    const box = el('div', 'image-error');
    const iconWrap = el('div', 'image-error-icon');
    iconWrap.innerHTML = icon('image', 22);
    box.append(
      iconWrap,
      el('div', 'image-error-title', 'This image couldn\u2019t be loaded'),
      el('div', 'image-error-text', board.src),
    );
    stageEl.replaceChildren(box);
  });
  img.addEventListener('click', () => openLightbox(board));
  img.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openLightbox(board);
    }
  });
  img.src = board.src;
  stageEl.append(img);

  const metaRow = el('figcaption', 'image-meta');
  const source = board.src.startsWith('/media/')
    ? `Saved on disk \u00b7 uploads/${board.src.split('/').pop()}`
    : board.src;
  const urlText = el('span', 'image-meta-url', source);
  urlText.title = board.src;
  const hint = el('span', 'image-meta-hint');
  hint.innerHTML = `${icon('image', 13)}<span>Click to enlarge</span>`;
  metaRow.append(urlText, hint);

  figure.append(stageEl, metaRow);
  return figure;
}

function buildTextContent(board) {
  const article = el('article', 'text-card');
  article.append(el('p', 'text-body', board.content));
  return article;
}

function buildMarkdownContent(board) {
  const article = el('article', 'markdown-card');
  const body = el('div', 'md-body');
  body.innerHTML = renderMarkdown(board.content);
  article.append(body);
  return article;
}

function buildCodeContent(board) {
  const card = el('div', 'code-card');
  const head = el('div', 'code-head');
  const lang = el('span', 'code-lang');
  lang.append(el('span', 'code-lang-dot'), document.createTextNode(String(board.language || 'text').toUpperCase()));
  const lines = String(board.content).replace(/\r\n?/g, '\n').split('\n');
  const meta = el(
    'span',
    'code-meta',
    `${lines.length} line${lines.length === 1 ? '' : 's'} \u00b7 ${board.content.length} chars`,
  );
  head.append(lang, meta);

  const scroll = el('div', 'code-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('aria-label', `${board.language || 'code'} code`);
  const pre = el('pre', 'code-pre');
  const code = document.createElement('code');
  lines.forEach((line, index) => {
    const row = el('span', 'code-line');
    const ln = el('span', 'ln');
    ln.textContent = String(index + 1);
    const lc = el('span', 'lc');
    lc.textContent = line === '' ? ' ' : line;
    row.append(ln, lc);
    code.append(row);
  });
  pre.append(code);
  scroll.append(pre);
  card.append(head, scroll);
  return card;
}

function buildHtmlContent(board) {
  const card = el('div', 'html-card');
  const bar = el('div', 'html-bar');
  const dots = el('span', 'html-bar-dots');
  dots.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
  bar.append(dots, el('span', 'html-bar-label', 'Interactive HTML \u00b7 sandboxed preview'));
  const frame = document.createElement('iframe');
  frame.className = 'html-frame';
  frame.title = board.title || 'Interactive HTML whiteboard';
  frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('srcdoc', board.content);
  card.append(bar, frame);
  return card;
}

function buildContent(board) {
  switch (board.type) {
    case 'image':
      return buildImageContent(board);
    case 'text':
      return buildTextContent(board);
    case 'markdown':
      return buildMarkdownContent(board);
    case 'code':
      return buildCodeContent(board);
    case 'html':
      return buildHtmlContent(board);
    default:
      return el('div', 'markdown-card', 'Unsupported whiteboard type.');
  }
}

/* ----------------------------------------------------------------------- */
/* Navigation chrome                                                        */
/* ----------------------------------------------------------------------- */

function updateNav() {
  const { prev, next } = neighbors();
  prevBtn.disabled = !prev;
  nextBtn.disabled = !next;
  prevBtn.title = prev ? 'Previous whiteboard (\u2190)' : 'No previous whiteboard';
  nextBtn.title = next ? 'Next whiteboard (\u2192)' : 'No next whiteboard';
  prevBtn.setAttribute('aria-label', prev ? `Previous whiteboard: ${boardLabel(prev.board)}` : 'No previous whiteboard');
  nextBtn.setAttribute('aria-label', next ? `Next whiteboard: ${boardLabel(next.board)}` : 'No next whiteboard');
}

function updateDock() {
  if (!state || state.lessons.length === 0) {
    dockLabel.textContent = 'No whiteboards yet';
    return;
  }
  const m = getModel();
  const v = currentView();
  if (v.kind === 'board') {
    const meta = m.boardMeta.get(v.boardId);
    if (!meta) return;
    dockLabel.textContent = `Whiteboard ${meta.flatIndex + 1} of ${m.entries.length} \u00b7 Lesson ${pad2(meta.ordinal)}`;
  } else if (v.kind === 'empty-lesson') {
    dockLabel.textContent = `Lesson ${pad2(m.ordinalById.get(v.lessonId) || 1)} \u00b7 No whiteboards yet`;
  } else {
    dockLabel.textContent = 'No whiteboards yet';
  }
}

function updateJumpPill() {
  const show = Boolean(state) && unseen && !followLive;
  jumpLiveBtn.hidden = !show;
  if (show) {
    jumpLiveText.textContent = unseenKind === 'lesson' ? 'New lesson started' : 'New whiteboard added';
  }
}

function goPrev() {
  const { prev } = neighbors();
  if (prev) setView({ kind: 'board', boardId: prev.board.id });
}

function goNext() {
  const { next } = neighbors();
  if (next) setView({ kind: 'board', boardId: next.board.id });
}

/* ----------------------------------------------------------------------- */
/* Populated empty-state snippets & API reference                           */
/* ----------------------------------------------------------------------- */

function snippetValues() {
  const origin = location.origin;
  return {
    text: `curl -X POST ${origin}/api/display \\\n  -H "Content-Type: text/plain" \\\n  --data "Hello from my AI!"`,
    image: `curl -X POST ${origin}/api/display \\\n  -H "Content-Type: image/png" \\\n  --data-binary @whiteboard.png`,
    code: `curl -X POST "${origin}/api/display?type=code&language=python&title=Hello" \\\n  -H "Content-Type: text/plain" \\\n  --data-binary @hello.py`,
  };
}

function renderSnippet() {
  snippetCode.textContent = snippetValues()[activeSnippet] || '';
  snippetTabs.forEach((tab) => {
    const active = tab.dataset.snippet === activeSnippet;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  });
}

function bindSnippetTabs() {
  snippetTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      activeSnippet = tab.dataset.snippet;
      renderSnippet();
    });
  });
  snippetCopyBtn.addEventListener('click', async () => {
    flashToolButton(snippetCopyBtn, await copyText(snippetCode.textContent));
  });
}

function buildApiDialog() {
  const origin = location.origin;
  const url = `${origin}/api/display`;
  const examples = [
    {
      label: 'Image file (raw body)',
      endpoint: 'POST /api/display',
      code: `curl -X POST ${url} \\\n  -H "Content-Type: image/png" \\\n  --data-binary @whiteboard.png`,
    },
    {
      label: 'Image from URL (JSON)',
      endpoint: 'POST /api/display',
      code: `curl -X POST ${url} \\\n  -H "Content-Type: application/json" \\\n  -d '{"type":"image","url":"https://example.com/diagram.png","title":"Diagram"}'`,
    },
    {
      label: 'Text note (raw body)',
      endpoint: 'POST /api/display',
      code: `curl -X POST ${url} \\\n  -H "Content-Type: text/plain" \\\n  --data "Warm-up: what is 3/4 of 20?"`,
    },
    {
      label: 'Markdown (raw body)',
      endpoint: 'POST /api/display',
      code: `curl -X POST ${url} \\\n  -H "Content-Type: text/markdown" \\\n  --data-binary @notes.md`,
    },
    {
      label: 'Code (raw body + query)',
      endpoint: 'POST /api/display',
      code: `curl -X POST "${url}?type=code&language=python&title=Sorting" \\\n  -H "Content-Type: text/plain" \\\n  --data-binary @sort.py`,
    },
    {
      label: 'Interactive HTML (raw body)',
      endpoint: 'POST /api/display',
      code: `curl -X POST "${url}?type=html&title=Fractions%20demo" \\\n  -H "Content-Type: text/plain" \\\n  --data-binary @demo.html`,
    },
    {
      label: 'Markdown or HTML (JSON)',
      endpoint: 'POST /api/display',
      code: `curl -X POST ${url} \\\n  -H "Content-Type: application/json" \\\n  -d '{"type":"markdown","title":"Big idea","content":"# Photosynthesis\\n\\nPlants make **sugar**."}'`,
    },
    {
      label: 'Base64 image (JSON)',
      endpoint: 'POST /api/display',
      code: `curl -X POST ${url} \\\n  -H "Content-Type: application/json" \\\n  -d '{"type":"image","mimeType":"image/png","data":"iVBORw0KGgo..."}'`,
    },
  ];
  const lessonExamples = [
    {
      label: 'Start a lesson (auto title)',
      endpoint: 'POST /api/lessons',
      code: `curl -X POST ${origin}/api/lessons`,
    },
    {
      label: 'Start a named lesson',
      endpoint: 'POST /api/lessons',
      code: `curl -X POST ${origin}/api/lessons \\\n  -H "Content-Type: application/json" \\\n  -d '{"title":"Fractions"}'`,
    },
  ];

  const exampleHtml = (list) =>
    list
      .map(
        (item) => `
          <div class="api-example">
            <div class="api-example-head">
              <span>${escapeHtml(item.label)}</span>
              <code>${escapeHtml(item.endpoint)}</code>
              <button class="api-copy" type="button">Copy</button>
            </div>
            <pre><code>${escapeHtml(item.code)}</code></pre>
          </div>`,
      )
      .join('');

  apiDialogBody.innerHTML = `
    <section class="api-section">
      <h3>Hand these instructions to your AI</h3>
      <p>One copy-ready summary of every endpoint, with this server\u2019s address already filled in. Paste it into any AI chat or agent and it can post whiteboards and start lessons on its own. For a longer rulebook to hand an AI as its operating rules, use <code>GET /ai-rules.md</code>.</p>
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px">
        <button class="dark-btn copy-ai-btn" type="button">${icon('copy', 15)}<span>Copy AI instructions</span></button>
        <span class="api-endpoint" style="margin:0">also at GET /ai-summary.md \u00b7 full rulebook at GET /ai-rules.md</span>
      </div>
    </section>
    <section class="api-section">
      <h3>Display a whiteboard <span class="api-method post">POST</span><span class="api-endpoint">/api/display</span></h3>
      <p>Send raw bytes with their own <code>Content-Type</code>, or send JSON. The type is detected automatically:
      images are saved to <code>data/uploads/</code>, and the board is appended to the current lesson.</p>
      <div class="api-examples">${exampleHtml(examples)}</div>
      <p style="margin-top:9px">JSON accepts <code>type</code>, optional <code>title</code> / <code>caption</code>, plus <code>content</code> (text, markdown, code, html), <code>url</code> / <code>data</code> + <code>mimeType</code> (image), and <code>language</code> (code). Raw bodies accept the same <code>title</code>, <code>caption</code>, <code>language</code>, and <code>type</code> as query parameters (e.g. <code>?type=code&amp;language=python</code>).</p>
    </section>
    <section class="api-section">
      <h3>Start a new lesson <span class="api-method post">POST</span><span class="api-endpoint">/api/lessons</span></h3>
      <p>Every lesson is permanent. New boards land in the latest lesson; creating a lesson makes it the current one.</p>
      <div class="api-examples">${exampleHtml(lessonExamples)}</div>
    </section>
    <section class="api-section">
      <h3>Read &amp; subscribe <span class="api-method get">GET</span></h3>
      <div class="api-key-row">
        <span><code>GET /api/lessons</code> full history snapshot</span>
        <span><code>GET /api/events</code> live updates (SSE)</span>
        <span><code>GET /api/health</code> health check</span>
        <span><code>GET /ai-summary.md</code> copy-ready AI instructions</span>
        <span><code>GET /ai-rules.md</code> detailed AI rulebook &amp; capabilities</span>
        <span><code>GET /?minimal=1</code> whiteboard-only view</span>
        <span><code>GET /</code> this whiteboard view</span>
      </div>
      <div class="api-note" style="margin-top:11px">
        <div><strong>Saved forever.</strong> History is never overwritten or deleted. Each post is written atomically to
        <code>data/store.json</code> with a rolling backup at <code>data/store.json.bak</code>. Image uploads are accepted as
        PNG, JPEG, GIF, WebP, AVIF, SVG, BMP, or ICO up to 25&nbsp;MB by default. HTML boards render inside a sandboxed iframe.
        Set <code>WHITEBOARD_TOKEN</code> to require <code>Authorization: Bearer &lt;token&gt;</code> or <code>X-API-Key</code> on writes.</div>
      </div>
    </section>
    <section class="api-section">
      <h3>Viewer shortcuts</h3>
      <p>Active while the whiteboard is open and you are not typing in a field:</p>
      <div class="api-key-row" style="margin-top:0">
        <span><kbd>←</kbd> <kbd>→</kbd> previous / next whiteboard</span>
        <span><kbd>M</kbd> minimal view (whiteboard only)</span>
        <span><kbd>D</kbd> dark / light mode</span>
        <span><kbd>Esc</kbd> exit minimal view</span>
      </div>
    </section>`;

  apiDialogBody.querySelectorAll('.api-example').forEach((example) => {
    const button = example.querySelector('.api-copy');
    const codeEl = example.querySelector('pre code');
    button.addEventListener('click', async () => {
      const ok = await copyText(codeEl.textContent);
      if (!ok) {
        showToast('Couldn\u2019t copy \u2014 select the text and copy it manually.', { error: true });
        return;
      }
      button.classList.add('is-copied');
      button.textContent = 'Copied';
      clearTimeout(button._timer);
      button._timer = setTimeout(() => {
        button.classList.remove('is-copied');
        button.textContent = 'Copy';
      }, 1500);
    });
  });

  apiDialogBody.querySelectorAll('.copy-ai-btn').forEach((button) => {
    button.addEventListener('click', () => copyAiInstructions(button));
  });
}

async function copyAiInstructions(btn) {
  let text;
  try {
    const res = await fetch('/ai-summary.md', { cache: 'no-store' });
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    text = await res.text();
  } catch {
    showToast('Couldn\u2019t load the AI instructions.', { error: true });
    return;
  }
  const ok = await copyText(text);
  if (!ok) {
    showToast('Couldn\u2019t copy the AI instructions.', { error: true });
    return;
  }
  showToast('AI instructions copied \u2014 paste them into any AI');
  if (btn) {
    const span = btn.querySelector('span');
    if (span) {
      flashToolButton(btn, true);
    } else {
      btn.classList.add('is-copied');
      setTimeout(() => btn.classList.remove('is-copied'), 1500);
    }
  }
}

function openApiDialog() {
  if (!apiDialogBody.dataset.built) {
    buildApiDialog();
    apiDialogBody.dataset.built = '1';
  }
  if (!apiDialog.open) apiDialog.showModal();
}

/* ----------------------------------------------------------------------- */
/* Lightbox                                                                 */
/* ----------------------------------------------------------------------- */

function openLightbox(board) {
  lightboxImg.src = board.src;
  lightboxImg.alt = board.alt || board.title || 'Whiteboard image';
  lightboxCaption.textContent = board.caption || board.title || '';
  if (typeof lightbox.showModal === 'function') {
    if (!lightbox.open) lightbox.showModal();
  } else {
    window.open(board.src, '_blank', 'noopener');
  }
}

function closeLightbox() {
  if (lightbox.open) lightbox.close();
}

/* ----------------------------------------------------------------------- */
/* Toast, clipboard, time                                                   */
/* ----------------------------------------------------------------------- */

function showToast(message, { error = false } = {}) {
  toastEl.textContent = message;
  toastEl.classList.toggle('is-error', Boolean(error));
  toastEl.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 2800);
}

async function copyText(text) {
  const value = String(text ?? '');
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    area.setSelectionRange(0, area.value.length);
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function relTime(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const diff = Date.now() - t;
  if (diff < 45000) return 'just now';
  const mins = Math.round(diff / 60000);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(diff / 3600000);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(diff / 86400000);
  if (days < 7) return days === 1 ? 'yesterday' : `${days} days ago`;
  const date = new Date(t);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString([], sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatDateTime(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function refreshTimes() {
  document.querySelectorAll('[data-rel]').forEach((node) => {
    node.textContent = relTime(node.dataset.rel);
  });
  updatePostedAt();
}

/* ----------------------------------------------------------------------- */
/* Live connection                                                          */
/* ----------------------------------------------------------------------- */

function setLive(stateName, text) {
  livePill.dataset.state = stateName;
  liveText.textContent = text;
}

async function refreshState() {
  try {
    const res = await fetch('/api/lessons', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!res.ok) throw new Error(`Server responded with ${res.status}`);
    const data = await res.json();
    if (!applyIncoming(data)) throw new Error('Unexpected response from server.');
  } catch (err) {
    if (!state) {
      setLive('connecting', 'Offline');
      showToast('Couldn\u2019t reach the whiteboard server.', { error: true });
    }
  }
}

function connectLive() {
  if (!('EventSource' in window)) {
    refreshState().then(() => setLive('live', 'Live'));
    setInterval(refreshState, 4000);
    return;
  }
  let opened = false;
  const source = new EventSource('/api/events');
  source.onopen = () => {
    opened = true;
    setLive('live', 'Live');
  };
  source.onerror = () => {
    setLive('connecting', opened ? 'Reconnecting' : 'Connecting');
  };
  source.addEventListener('state', (event) => {
    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!applyIncoming(data)) return;
    opened = true;
    setLive('live', 'Live');
  });
}

/* ----------------------------------------------------------------------- */
/* Sidebar drawer (small screens)                                           */
/* ----------------------------------------------------------------------- */

let narrowQuery = null;

function openSidebar() {
  if (!narrowQuery || !narrowQuery.matches) return;
  app.classList.add('sidebar-open');
  sidebarBackdrop.hidden = false;
  lessonsToggleBtn.setAttribute('aria-expanded', 'true');
}

function closeSidebar() {
  if (!app.classList.contains('sidebar-open')) return;
  app.classList.remove('sidebar-open');
  sidebarBackdrop.hidden = true;
  lessonsToggleBtn.setAttribute('aria-expanded', 'false');
}

function toggleSidebar() {
  if (app.classList.contains('sidebar-open')) closeSidebar();
  else openSidebar();
}

/* ----------------------------------------------------------------------- */
/* Minimal view (?minimal=1) — only the whiteboard, no chrome              */
/* ----------------------------------------------------------------------- */

function isMinimal() {
  return document.documentElement.classList.contains('is-minimal');
}

function setMinimal(on, { updateUrl = true } = {}) {
  document.documentElement.classList.toggle('is-minimal', Boolean(on));
  minimalBtn.setAttribute('aria-pressed', String(Boolean(on)));
  minimalBtn.title = on ? 'Exit minimal view (Esc)' : 'Minimal view (M)';
  minimalBtn.setAttribute('aria-label', on ? 'Exit minimal view (Esc)' : 'Minimal view (M)');
  if (on) closeSidebar();
  if (!updateUrl) return;
  try {
    const url = new URL(location.href);
    if (on) url.searchParams.set('minimal', '1');
    else url.searchParams.delete('minimal');
    history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    /* URL updates are a convenience only */
  }
}

/* ----------------------------------------------------------------------- */
/* Theme (light / dark) — stored per browser, defaults to system preference */
/* ----------------------------------------------------------------------- */

const THEME_KEY = 'ai-whiteboard-theme';
const THEME_COLORS = { light: '#f3f1eb', dark: '#0e1015' };
const darkSchemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
const themeMeta = document.querySelector('meta[name="theme-color"]');

function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function readSavedTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'dark' || saved === 'light' ? saved : null;
  } catch {
    return null;
  }
}

function syncThemeButton() {
  const dark = currentTheme() === 'dark';
  const label = dark ? 'Switch to light mode (D)' : 'Switch to dark mode (D)';
  themeBtn.setAttribute('aria-pressed', String(dark));
  themeBtn.title = label;
  themeBtn.setAttribute('aria-label', label);
  if (themeMeta) themeMeta.setAttribute('content', dark ? THEME_COLORS.dark : THEME_COLORS.light);
}

function applyTheme(theme, { persist = true } = {}) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* Storage can be unavailable (private mode); the theme still applies for this page. */
    }
  }
  syncThemeButton();
}

function toggleTheme() {
  applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
}

/* ----------------------------------------------------------------------- */
/* Endpoint copy buttons & fullscreen                                       */
/* ----------------------------------------------------------------------- */

async function handleEndpointCopy() {
  const ok = await copyText(endpointHref());
  if (!ok) {
    showToast('Couldn\u2019t copy the endpoint \u2014 select it manually.', { error: true });
    return false;
  }
  showToast(`Copied ${endpointHref()}`);
  return true;
}

function syncFullscreenButton() {
  const active = Boolean(document.fullscreenElement);
  fullscreenBtn.setAttribute('aria-pressed', String(active));
  fullscreenBtn.title = active ? 'Exit fullscreen' : 'Fullscreen';
  fullscreenBtn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Enter fullscreen');
}

/* ----------------------------------------------------------------------- */
/* Wiring                                                                   */
/* ----------------------------------------------------------------------- */

function init() {
  narrowQuery = window.matchMedia('(max-width: 960px)');

  endpointUrl.textContent = endpointHref();
  endpointUrl2.textContent = endpointHref();
  copyEndpointBtn.title = `Copy ${endpointHref()}`;
  copyEndpointBtn2.title = `Copy ${endpointHref()}`;

  copyEndpointBtn.addEventListener('click', async () => {
    if (!(await handleEndpointCopy())) return;
    endpointCopyIcon.innerHTML = icon('check', 15);
    clearTimeout(chipTimer);
    chipTimer = setTimeout(() => {
      chipTimer = 0;
      endpointCopyIcon.innerHTML = COPY_CHIP_ICON;
    }, 1700);
  });

  copyEndpointBtn2.addEventListener('click', async () => {
    if (!(await handleEndpointCopy())) return;
    copyEndpointBtn2.classList.add('is-copied');
    clearTimeout(copyEndpointBtn2._timer);
    copyEndpointBtn2._timer = setTimeout(() => copyEndpointBtn2.classList.remove('is-copied'), 1600);
  });

  prevBtn.addEventListener('click', goPrev);
  nextBtn.addEventListener('click', goNext);
  jumpLiveBtn.addEventListener('click', jumpToLive);
  emptyJumpBtn.addEventListener('click', () => {
    if (!state) return;
    const entries = getModel().entries;
    const latest = entries[entries.length - 1];
    if (latest) setView({ kind: 'board', boardId: latest.board.id });
    else jumpToLive();
  });

  lessonsToggleBtn.addEventListener('click', toggleSidebar);
  sidebarBackdrop.addEventListener('click', closeSidebar);
  narrowQuery.addEventListener('change', () => closeSidebar());

  syncThemeButton();
  themeBtn.addEventListener('click', toggleTheme);
  darkSchemeQuery.addEventListener('change', (event) => {
    if (readSavedTheme()) return; // the user picked a theme explicitly
    applyTheme(event.matches ? 'dark' : 'light', { persist: false });
  });

  const minimalParam = new URLSearchParams(location.search).get('minimal');
  setMinimal(minimalParam !== null && !/^(0|false|off)$/i.test(minimalParam), { updateUrl: false });
  minimalBtn.addEventListener('click', () => setMinimal(!isMinimal()));
  minimalExitBtn.addEventListener('click', () => setMinimal(false));
  copyAiBtn.addEventListener('click', () => copyAiInstructions(copyAiBtn));

  openApiBtn.addEventListener('click', openApiDialog);
  apiDialogClose.addEventListener('click', () => apiDialog.close());
  apiDialog.addEventListener('click', (event) => {
    if (event.target === apiDialog) apiDialog.close();
  });
  document.addEventListener('click', (event) => {
    const trigger = event.target.closest?.('[data-open-api]');
    if (trigger) {
      event.preventDefault();
      openApiDialog();
    }
  });

  newLessonBtn.addEventListener('click', async () => {
    if (newLessonBtn.disabled) return;
    newLessonBtn.disabled = true;
    newLessonBtn.classList.add('is-loading');
    try {
      const res = await fetch('/api/lessons', {
        method: 'POST',
        headers: { Accept: 'application/json' },
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || `Request failed (${res.status})`);
      followOnNextState = true;
      showToast(`Started ${data.lesson?.title || 'a new lesson'}`);
      await refreshState();
    } catch (err) {
      followOnNextState = false;
      showToast(err?.message || 'Couldn\u2019t start a new lesson.', { error: true });
    } finally {
      newLessonBtn.disabled = false;
      newLessonBtn.classList.remove('is-loading');
    }
  });

  fullscreenBtn.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      showToast('Fullscreen isn\u2019t available here.', { error: true });
    }
  });
  document.addEventListener('fullscreenchange', syncFullscreenButton);
  syncFullscreenButton();

  lightboxClose.addEventListener('click', closeLightbox);
  lightbox.addEventListener('click', (event) => {
    if (event.target === lightbox) closeLightbox();
  });
  lightbox.addEventListener('close', () => {
    lightboxImg.removeAttribute('src');
    lightboxImg.alt = '';
    lightboxCaption.textContent = '';
  });

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }
    if (lightbox.open || apiDialog.open) return;
    if (event.key === 'Escape') {
      if (isMinimal()) setMinimal(false);
      else closeSidebar();
      return;
    }
    if (event.key === 'm' || event.key === 'M') {
      event.preventDefault();
      setMinimal(!isMinimal());
      return;
    }
    if (event.key === 'd' || event.key === 'D') {
      event.preventDefault();
      toggleTheme();
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (event.key === 'ArrowLeft') goPrev();
      else goNext();
    }
  });

  bindSnippetTabs();
  renderSnippet();

  updateSidebar();
  updateNav();
  updateDock();
  updateJumpPill();
  renderStage(true);
  refreshState();
  connectLive();
  setInterval(refreshTimes, 30000);
}

init();
