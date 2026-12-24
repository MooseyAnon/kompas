import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DROP_TTL_MS,
  DroppedFiles,
  MAX_PENDING_DROPS,
} from '../src/main/core/dropped-files';

let dir: string;
let now: number;
let drops: DroppedFiles;

const file = (name: string, body = '%PDF-1.4\n') => {
  const target = path.join(dir, name);
  fs.writeFileSync(target, body);
  return target;
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-drops-'));
  now = 1_000_000;
  drops = new DroppedFiles(() => now);
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('dropped files', () => {
  it('hands out a token for a dropped CV and redeems it once', () => {
    const cv = file('cv.pdf');
    const token = drops.offer(cv)!;

    expect(token).toMatch(/^[0-9a-f-]{36}$/);
    expect(drops.take(token)).toBe(cv);
    expect(drops.take(token)).toBeNull();
  });

  it('only takes absolute paths to PDF or Word files that exist', () => {
    expect(drops.offer('cv.pdf')).toBeNull();
    expect(drops.offer(file('notes.txt', 'hi'))).toBeNull();
    expect(drops.offer(file('run.sh', '#!/bin/sh'))).toBeNull();
    expect(drops.offer(path.join(dir, 'missing.pdf'))).toBeNull();
    expect(drops.offer(dir + '/')).toBeNull();
    expect(drops.offer(42)).toBeNull();
    expect(drops.offer(file('cv.DOCX', 'PK'))).not.toBeNull();
  });

  it('refuses a symlink, even to a PDF', () => {
    const real = file('real.pdf');
    const link = path.join(dir, 'link.pdf');
    fs.symlinkSync(real, link);

    expect(drops.offer(link)).toBeNull();
  });

  it('forgets a drop after a minute', () => {
    const token = drops.offer(file('cv.pdf'))!;
    now += DROP_TTL_MS + 1;

    expect(drops.take(token)).toBeNull();
  });

  it('refuses a file changed after it was dropped', () => {
    const cv = file('cv.pdf');
    const token = drops.offer(cv)!;
    fs.writeFileSync(cv, '%PDF-1.4\nsomething else entirely\n');

    expect(drops.take(token)).toBeNull();
  });

  it('keeps only a few drops waiting', () => {
    const tokens = Array.from({ length: MAX_PENDING_DROPS + 1 }, (_, n) =>
      drops.offer(file(`cv-${n}.pdf`)),
    );

    expect(drops.take(tokens[0]!)).toBeNull();
    expect(drops.take(tokens[MAX_PENDING_DROPS]!)).not.toBeNull();
  });
});
