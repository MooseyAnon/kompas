import fs from 'node:fs';
import path from 'node:path';
import { DOCUMENT_MAX_BYTES } from '../../shared/contracts';

/** How long a dropped file waits to be imported. */
export const DROP_TTL_MS = 60_000;
/** At most this many drops wait at once; the oldest go first. */
export const MAX_PENDING_DROPS = 5;
/** The only kinds of file a drop may be: what the document picker allows. */
const DROPPABLE = new Set(['.pdf', '.docx']);

type Drop = { path: string; at: number; size: number; mtimeMs: number };

/**
 * Files dropped on the window, each behind a single-use token.
 *
 * Documents may only be imported from a path the main process trusts: the
 * native picker's. A drop is the other way people choose a file, so it is
 * held to the same standard:
 *
 * - The path comes from the preload, which reads it from a real File with
 *   Electron's `webUtils.getPathForFile`. Files the page builds itself have
 *   no path, so the renderer can't name an arbitrary one, and it never sees
 *   the path either: it only gets back a token.
 * - The IPC channel checks the sender like the request channel does.
 * - Only an absolute path to a regular, non-symlinked PDF or DOCX within
 *   the size limit is accepted, the picker's own filter.
 * - A token works once, within a minute, and only if the file hasn't
 *   changed since it was dropped (size and modified time), so a file can't
 *   be swapped between the drop and the import.
 * - Few drops wait at once, so tokens can't pile up.
 *
 * The documents service then validates and copies the file exactly as it
 * does a picked one (magic bytes, size), never touching it in place.
 */
export class DroppedFiles {
  private readonly drops = new Map<string, Drop>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly newToken: () => string = () => crypto.randomUUID(),
  ) {}

  /** Accepts a dropped path; returns its token, or null if not allowed. */
  offer(candidate: unknown): string | null {
    this.prune();
    if (typeof candidate !== 'string' || !path.isAbsolute(candidate))
      return null;
    if (!DROPPABLE.has(path.extname(candidate).toLowerCase())) return null;

    const stat = this.stat(candidate);
    if (!stat || stat.size > DOCUMENT_MAX_BYTES) return null;

    while (this.drops.size >= MAX_PENDING_DROPS) {
      const oldest = this.drops.keys().next().value;
      if (oldest === undefined) break;
      this.drops.delete(oldest);
    }

    const token = this.newToken();
    this.drops.set(token, {
      path: candidate,
      at: this.now(),
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    });
    return token;
  }

  /** Redeems a token once; null if unknown, expired or the file changed. */
  take(token: string): string | null {
    const drop = this.drops.get(token);
    this.drops.delete(token);
    if (!drop || this.now() - drop.at > DROP_TTL_MS) return null;

    const stat = this.stat(drop.path);
    if (!stat || stat.size !== drop.size || stat.mtimeMs !== drop.mtimeMs)
      return null;

    return drop.path;
  }

  /** A regular file, not reached through a symlink; null otherwise. */
  private stat(candidate: string): fs.Stats | null {
    try {
      const stat = fs.lstatSync(candidate);
      return stat.isFile() ? stat : null;
    } catch {
      return null;
    }
  }

  private prune() {
    for (const [token, drop] of this.drops)
      if (this.now() - drop.at > DROP_TTL_MS) this.drops.delete(token);
  }
}
