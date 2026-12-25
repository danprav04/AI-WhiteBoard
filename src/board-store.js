import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

import { BOARD_TYPES } from './content.js';

const SCHEMA_VERSION = 1;

/** Generated media filenames only: <uuid>.<allowed image extension>. */
const MEDIA_FILE_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|gif|webp|avif|svg|bmp|ico)$/i;

export function isSafeMediaFilename(filename) {
  return typeof filename === 'string' && MEDIA_FILE_PATTERN.test(filename);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateBoard(board, lessonId, seenBoardIds) {
  if (!isPlainObject(board)) throw new Error('Board entry is not an object.');
  if (typeof board.id !== 'string' || !board.id) throw new Error('Board is missing an id.');
  if (seenBoardIds.has(board.id)) throw new Error(`Duplicate board id "${board.id}".`);
  seenBoardIds.add(board.id);
  if (board.lessonId !== lessonId) throw new Error(`Board "${board.id}" has a mismatched lessonId.`);
  if (!BOARD_TYPES.includes(board.type)) throw new Error(`Board "${board.id}" has an invalid type.`);
  if (typeof board.createdAt !== 'string') throw new Error(`Board "${board.id}" is missing createdAt.`);
  if (board.type === 'image') {
    if (typeof board.src !== 'string' || !board.src) throw new Error(`Image board "${board.id}" is missing src.`);
  } else if (typeof board.content !== 'string') {
    throw new Error(`Board "${board.id}" is missing content.`);
  }
  for (const key of ['title', 'caption', 'alt']) {
    if (board[key] !== undefined && typeof board[key] !== 'string') {
      throw new Error(`Board "${board.id}" has an invalid ${key}.`);
    }
  }
  if (board.type === 'code' && typeof board.language !== 'string') {
    throw new Error(`Code board "${board.id}" is missing language.`);
  }
}

function validateState(state) {
  if (!isPlainObject(state)) throw new Error('Root value is not an object.');
  if (state.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`Unsupported schemaVersion "${state.schemaVersion}".`);
  }
  if (!Number.isInteger(state.version) || state.version < 0) {
    throw new Error('Invalid store version.');
  }
  if (!Array.isArray(state.lessons)) throw new Error('"lessons" is not an array.');

  const lessonIds = new Set();
  const boardIds = new Set();
  for (const lesson of state.lessons) {
    if (!isPlainObject(lesson)) throw new Error('Lesson entry is not an object.');
    if (typeof lesson.id !== 'string' || !lesson.id) throw new Error('Lesson is missing an id.');
    if (lessonIds.has(lesson.id)) throw new Error(`Duplicate lesson id "${lesson.id}".`);
    lessonIds.add(lesson.id);
    if (typeof lesson.title !== 'string') throw new Error(`Lesson "${lesson.id}" is missing a title.`);
    if (typeof lesson.createdAt !== 'string') throw new Error(`Lesson "${lesson.id}" is missing createdAt.`);
    if (!Array.isArray(lesson.boards)) throw new Error(`Lesson "${lesson.id}" is missing boards.`);
    for (const board of lesson.boards) validateBoard(board, lesson.id, boardIds);
  }

  if (state.lessons.length === 0) {
    if (state.currentLessonId !== null) throw new Error('currentLessonId must be null when there are no lessons.');
  } else if (!lessonIds.has(state.currentLessonId)) {
    throw new Error('currentLessonId does not reference an existing lesson.');
  }
}

/**
 * Durable file-backed store.
 *
 *   data/store.json      all lessons and whiteboards
 *   data/store.json.bak  previous good snapshot
 *   data/uploads/        image binaries (UUID filenames)
 *
 * Writes are atomic (temp file + fsync + rename) and history is never trimmed.
 */
export class BoardStore extends EventEmitter {
  #backupIsStale = false;

  constructor({ dataDir }) {
    super();
    this.dataDir = path.resolve(dataDir);
    this.uploadsDir = path.join(this.dataDir, 'uploads');
    this.stateFile = path.join(this.dataDir, 'store.json');
    this.backupFile = path.join(this.dataDir, 'store.json.bak');

    fs.mkdirSync(this.uploadsDir, { recursive: true });

    this.version = 0;
    this.currentLessonId = null;
    this.lessons = [];
    this.#load();
  }

  #load() {
    const read = (file) => {
      if (!fs.existsSync(file)) return { status: 'missing' };
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        validateState(parsed);
        return { status: 'ok', state: parsed };
      } catch (err) {
        return { status: 'invalid', error: err };
      }
    };

    const primary = read(this.stateFile);
    let state = null;
    let recovered = false;

    if (primary.status === 'ok') {
      state = primary.state;
    } else {
      const backup = read(this.backupFile);
      if (backup.status === 'ok') {
        console.warn(
          `[ai-whiteboard] store.json could not be read (${primary.status === 'invalid' ? primary.error.message : 'missing'}); recovered from store.json.bak.`,
        );
        state = backup.state;
        recovered = true;
      } else if (primary.status === 'missing' && backup.status === 'missing') {
        return; // Fresh data directory.
      } else {
        const reason = primary.status === 'invalid' ? primary.error.message : backup.error?.message || 'no backup available';
        throw new Error(
          `Could not load the whiteboard data store at ${this.dataDir}: ${reason}. Refusing to start with a corrupt store so history is not overwritten.`,
        );
      }
    }

    this.version = state.version;
    this.currentLessonId = state.currentLessonId;
    this.lessons = state.lessons;

    if (recovered) {
      // Rewrite store.json from the recovered data right away, leaving the good
      // backup untouched. Until a valid primary exists, #persist must not copy
      // the corrupt file over store.json.bak.
      this.#backupIsStale = true;
      try {
        this.#writeAtomic(this.#serialize());
      } catch (err) {
        console.warn(
          `[ai-whiteboard] Could not rewrite store.json yet (${err.message}); it will be written again on the next change.`,
        );
      }
    }
  }

  #serialize() {
    return JSON.stringify(
      {
        schemaVersion: SCHEMA_VERSION,
        version: this.version,
        currentLessonId: this.currentLessonId,
        lessons: this.lessons,
      },
      null,
      2,
    );
  }

  #writeAtomic(payload) {
    const tmpFile = `${this.stateFile}.${process.pid}.${Date.now()}.tmp`;
    const fd = fs.openSync(tmpFile, 'w');
    try {
      fs.writeFileSync(fd, payload, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.renameSync(tmpFile, this.stateFile);
    } catch (err) {
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        /* ignore cleanup failure */
      }
      throw err;
    }
  }

  #persist() {
    // Snapshot the last good state. Skipped while the primary is known corrupt
    // (just recovered from backup) so the good backup is never overwritten.
    if (!this.#backupIsStale && fs.existsSync(this.stateFile)) {
      fs.copyFileSync(this.stateFile, this.backupFile);
    }
    this.#writeAtomic(this.#serialize());
    this.#backupIsStale = false;
  }

  #createLessonRecord(title) {
    const ordinal = this.lessons.length + 1;
    const cleanTitle = typeof title === 'string' ? title.trim().replace(/\s+/g, ' ') : '';
    return {
      id: randomUUID(),
      title: cleanTitle || `Lesson ${ordinal}`,
      createdAt: new Date().toISOString(),
      boards: [],
    };
  }

  #lessonMeta(lesson) {
    return {
      id: lesson.id,
      title: lesson.title,
      createdAt: lesson.createdAt,
      boardCount: lesson.boards.length,
    };
  }

  #snapshot() {
    return {
      version: this.version,
      currentLessonId: this.currentLessonId,
      lessonCount: this.lessons.length,
      boardCount: this.lessons.reduce((total, lesson) => total + lesson.boards.length, 0),
      lessons: structuredClone(this.lessons),
    };
  }

  #emitChange() {
    this.emit('change', this.#snapshot());
  }

  /** Public read model, safe to serialize or hand to callers. */
  snapshot() {
    return this.#snapshot();
  }

  /**
   * Append a whiteboard to the current lesson. If no lesson exists yet,
   * "Lesson 1" is created in the same atomic save.
   */
  addBoard(fields) {
    const { type, ...rest } = fields;
    let lesson = this.lessons.find((entry) => entry.id === this.currentLessonId);
    const createdLesson = !lesson;
    if (!lesson) lesson = this.#createLessonRecord();
    if (createdLesson) this.lessons.push(lesson);

    const previousVersion = this.version;
    const previousCurrentLessonId = this.currentLessonId;

    const board = {
      id: randomUUID(),
      lessonId: lesson.id,
      type,
      createdAt: new Date().toISOString(),
      ...rest,
    };

    lesson.boards.push(board);
    this.currentLessonId = lesson.id;
    this.version += 1;

    try {
      this.#persist();
    } catch (err) {
      lesson.boards.pop();
      if (createdLesson) this.lessons.pop();
      this.currentLessonId = previousCurrentLessonId;
      this.version = previousVersion;
      throw err;
    }

    this.#emitChange();
    return {
      board: structuredClone(board),
      lesson: this.#lessonMeta(lesson),
      version: this.version,
    };
  }

  /** Create a new lesson and make it the destination for future boards. */
  startLesson(title = null) {
    const lesson = this.#createLessonRecord(title);
    const previousVersion = this.version;
    const previousCurrentLessonId = this.currentLessonId;

    this.lessons.push(lesson);
    this.currentLessonId = lesson.id;
    this.version += 1;

    try {
      this.#persist();
    } catch (err) {
      this.lessons.pop();
      this.currentLessonId = previousCurrentLessonId;
      this.version = previousVersion;
      throw err;
    }

    this.#emitChange();
    return {
      lesson: this.#lessonMeta(lesson),
      version: this.version,
    };
  }

  /** Persist a binary image and return its generated filename. */
  saveMedia(buffer, ext) {
    const filename = `${randomUUID()}.${ext}`;
    fs.writeFileSync(path.join(this.uploadsDir, filename), buffer, { flag: 'wx' });
    return filename;
  }

  discardMedia(filename) {
    if (!isSafeMediaFilename(filename)) return;
    try {
      fs.unlinkSync(path.join(this.uploadsDir, filename));
    } catch {
      /* best-effort cleanup */
    }
  }

  mediaPath(filename) {
    if (!isSafeMediaFilename(filename)) return null;
    return path.join(this.uploadsDir, filename);
  }
}
