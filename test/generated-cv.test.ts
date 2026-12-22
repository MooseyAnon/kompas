import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openStorage, type Storage } from '../src/main/core/storage';
import { DocumentsRepository } from '../src/main/modules/documents/documents.repository';
import { DocumentsService } from '../src/main/modules/documents/documents.service';
import type { CvPdfRenderer } from '../src/main/modules/documents/cv/pdf';
import { buildBaselineCv } from '../src/main/modules/documents/cv/baseline';
import { IdentityRepository } from '../src/main/modules/identity/identity.repository';
import { IdentityService } from '../src/main/modules/identity/identity.service';
import type { CvSnapshot } from '../src/shared/contracts/cv';

let root: string;
let storage: Storage;
let directory: string;
let exportPath: string | null;
let pdf: Buffer;

beforeEach(async (): Promise<void> => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'kompas-cv-'));
  storage = openStorage(path.join(root, 'data'));
  directory = path.join(storage.layout.documentsDir, 'generated');
  exportPath = path.join(root, 'export.pdf');

  const document = await PDFDocument.create();
  document.addPage().drawText('Storage fixture');
  pdf = Buffer.from(await document.save());
});

afterEach((): void => {
  vi.restoreAllMocks();
  storage.close();
  fs.rmSync(root, { recursive: true, force: true });
});

function setUp(renderPdf: CvPdfRenderer = async (): Promise<Buffer> => pdf): {
  documents: DocumentsService;
  identity: IdentityService;
  snapshot: CvSnapshot;
} {
  const repository = new DocumentsRepository(storage.db);
  const documents = new DocumentsService({
    repository,
    fileStore: storage.fileStore,
    generatedFileStore: storage.generatedFileStore,
    pickFile: async (): Promise<string> => path.join(root, 'import.pdf'),
    pickExport: async (): Promise<string | null> => exportPath,
    openPath: async (file): Promise<string> =>
      fs.readFileSync(file).equals(pdf) ? '' : 'wrong PDF',
    renderPdf,
  });
  const identity = new IdentityService(new IdentityRepository(storage.db));
  identity.updateProfile({
    displayName: 'Synthetic Artist',
    summary: 'Restores prints.',
  });
  identity.createExperience({
    roleTitle: 'Printmaker',
    category: 'employment',
    startDate: '2008-02',
  });
  const snapshot = buildBaselineCv({
    profile: identity.getProfile(),
    experiences: identity.listExperiences(),
    skills: identity.listConfirmedSkills(),
  });

  return { documents, identity, snapshot };
}

it('registers one immutable document with reload, managed open and an independent writable export', async (): Promise<void> => {
  const { documents, identity, snapshot } = setUp();
  const original = structuredClone(snapshot);
  const pending = documents.saveGeneratedCv(snapshot);
  snapshot.content.summary = 'New working copy.';
  identity.updateProfile({ displayName: 'Changed profile' });
  const first = await pending;
  const second = await documents.saveGeneratedCv(snapshot);

  expect(first.id).not.toBe(second.id);
  expect(documents.list()).toHaveLength(2);
  expect(first).toMatchObject({
    originalName: 'Synthetic Artist.pdf',
    mediaType: 'application/pdf',
    sha256: createHash('sha256').update(pdf).digest('hex'),
    sizeBytes: pdf.length,
  });
  expect(first).not.toHaveProperty('relativePath');
  expect(documents.loadGeneratedCv(first.id)).toEqual(original);
  expect(documents.loadGeneratedCv(second.id)).toEqual(snapshot);
  await expect(documents.open(first.id)).resolves.toEqual({ opened: true });
  await expect(documents.exportGeneratedCv(first.id)).resolves.toEqual({
    cancelled: false,
  });
  expect(fs.readFileSync(exportPath!)).toEqual(pdf);
  await expect(documents.exportGeneratedCv(first.id)).rejects.toThrow(
    'Choose a new filename',
  );

  fs.writeFileSync(exportPath!, 'Edited export');
  expect(fs.readFileSync(path.join(directory, `${first.id}.pdf`))).toEqual(pdf);
  expect(fs.readFileSync(path.join(directory, `${second.id}.pdf`))).toEqual(
    pdf,
  );
  exportPath = null;
  await expect(documents.exportGeneratedCv(second.id)).resolves.toEqual({
    cancelled: true,
  });
  documents.remove(first.id);
  expect(fs.readdirSync(directory).sort()).toEqual([
    `${second.id}.json`,
    `${second.id}.pdf`,
  ]);
});

it('keeps imported PDFs usable and refuses to load them as generated CVs', async (): Promise<void> => {
  const { documents } = setUp();
  fs.writeFileSync(path.join(root, 'import.pdf'), pdf);
  const imported = await documents.import('cv');
  if (imported.cancelled)
    throw new Error('Fixture import unexpectedly cancelled');

  const { id } = imported.item;
  expect((): CvSnapshot => documents.loadGeneratedCv(id)).toThrow(
    'no generated CV source',
  );
  await expect(documents.open(id)).resolves.toEqual({ opened: true });
  documents.remove(id);
  expect(fs.readdirSync(storage.layout.documentsOriginalsDir)).toEqual([]);
});

it('keeps the source recoverable when the PDF is missing and reports bad source safely', async (): Promise<void> => {
  const { documents, snapshot } = setUp();
  const first = await documents.saveGeneratedCv(snapshot);
  fs.unlinkSync(path.join(directory, `${first.id}.pdf`));
  expect(documents.loadGeneratedCv(first.id)).toEqual(snapshot);
  await expect(documents.open(first.id)).rejects.toThrow(
    'stored file is missing',
  );
  await expect(documents.exportGeneratedCv(first.id)).rejects.toThrow(
    'could not be exported',
  );

  const source = path.join(directory, `${first.id}.json`);
  fs.unlinkSync(source);
  expect((): CvSnapshot => documents.loadGeneratedCv(first.id)).toThrow(
    'missing or unreadable',
  );
  fs.writeFileSync(source, '{');
  expect((): CvSnapshot => documents.loadGeneratedCv(first.id)).toThrow(
    'damaged or unsupported',
  );
  fs.writeFileSync(
    source,
    JSON.stringify({ ...snapshot, content: { version: 2 } }),
  );
  expect((): CvSnapshot => documents.loadGeneratedCv(first.id)).toThrow(
    'damaged or unsupported',
  );
  documents.remove(first.id);
  expect(fs.readdirSync(directory)).toEqual([]);
});

it('rejects invalid snapshots, render failures and cancellation before publishing', async (): Promise<void> => {
  const abort = new AbortController();
  const { documents, snapshot } = setUp(async (): Promise<Buffer> => {
    abort.abort();
    return pdf;
  });

  const invalid = Object.assign(structuredClone(snapshot), {
    templateId: 'unknown',
  });
  await expect(documents.saveGeneratedCv(invalid)).rejects.toThrow(
    'snapshot is invalid',
  );
  await expect(
    documents.saveGeneratedCv(snapshot, abort.signal),
  ).rejects.toThrow('cancelled');
  await expect(
    documents.saveGeneratedCv(snapshot, abort.signal),
  ).rejects.toThrow('cancelled');

  const failure = setUp(async (): Promise<Buffer> => {
    throw new Error('Browser unavailable');
  });
  await expect(
    failure.documents.saveGeneratedCv(failure.snapshot),
  ).rejects.toThrow('Browser unavailable');
  const invalidPdf = setUp(
    async (): Promise<Buffer> => Buffer.from('not a PDF'),
  );
  await expect(
    invalidPdf.documents.saveGeneratedCv(invalidPdf.snapshot),
  ).rejects.toThrow('rendered CV PDF is invalid');
  expect(documents.list()).toEqual([]);
  expect(fs.existsSync(directory)).toBe(false);
});

it('rolls back both files on filesystem publication failure and on DB insert failure', async (): Promise<void> => {
  const { documents, snapshot } = setUp();
  const link = fs.linkSync;
  const spy = vi.spyOn(fs, 'linkSync').mockImplementation((from, to): void => {
    if (String(to).endsWith('.json')) throw new Error('Simulated disk failure');
    link(from, to);
  });

  await expect(documents.saveGeneratedCv(snapshot)).rejects.toThrow(
    'could not be saved',
  );
  expect(fs.readdirSync(directory)).toEqual([]);
  expect(documents.list()).toEqual([]);
  spy.mockRestore();

  storage.db.exec(`CREATE TRIGGER reject_generated BEFORE INSERT ON documents
                    BEGIN SELECT RAISE(ABORT, 'Simulated insert failure'); END;`);
  await expect(documents.saveGeneratedCv(snapshot)).rejects.toThrow(
    'could not be saved',
  );
  expect(fs.readdirSync(directory)).toEqual([]);
  expect(documents.list()).toEqual([]);
});

it('reconciles abandoned generated files on restart without touching registered or unrelated files', async (): Promise<void> => {
  const { documents, snapshot } = setUp();
  const kept = await documents.saveGeneratedCv(snapshot);
  const orphanId = randomUUID();
  fs.writeFileSync(path.join(directory, `${orphanId}.pdf`), pdf);
  fs.writeFileSync(path.join(directory, `${orphanId}.json`), '{}');
  fs.writeFileSync(path.join(directory, `${kept.id}.json.part`), '{}');
  fs.writeFileSync(path.join(directory, 'other.pdf'), pdf);

  // A failed delete leaves a recoverable orphan, just like an interrupted save.
  const deleted = await documents.saveGeneratedCv(snapshot);
  const remove = vi
    .spyOn(storage.generatedFileStore, 'remove')
    .mockImplementation((): never => {
      throw new Error('Simulated busy file');
    });
  expect(documents.remove(deleted.id)).toEqual({ removed: true });
  remove.mockRestore();

  storage.close();
  storage = openStorage(path.join(root, 'data'));
  expect(fs.readdirSync(directory).sort()).toEqual(
    [`${kept.id}.json`, `${kept.id}.pdf`, 'other.pdf'].sort(),
  );
  const restarted = setUp().documents;
  expect(restarted.loadGeneratedCv(kept.id)).toEqual(snapshot);
  expect(restarted.list()).toEqual([kept]);
});

it('will not export into managed storage or load, open or delete files through escaping symlinks', async (): Promise<void> => {
  const { documents, snapshot } = setUp();
  const item = await documents.saveGeneratedCv(snapshot);
  const alias = path.join(root, 'alias');
  fs.symlinkSync(directory, alias);
  exportPath = path.join(alias, 'export.pdf');
  await expect(documents.exportGeneratedCv(item.id)).rejects.toThrow(
    'outside the managed documents folder',
  );

  const outside = path.join(root, 'outside.pdf');
  fs.writeFileSync(outside, pdf);
  for (const extension of ['pdf', 'json']) {
    const artifact = path.join(directory, `${item.id}.${extension}`);
    fs.unlinkSync(artifact);
    fs.symlinkSync(outside, artifact);
  }
  expect((): CvSnapshot => documents.loadGeneratedCv(item.id)).toThrow(
    'missing or unreadable',
  );
  await expect(documents.open(item.id)).rejects.toThrow('could not be located');
  documents.remove(item.id);
  expect(fs.readFileSync(outside)).toEqual(pdf);
});
