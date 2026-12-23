import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DOCUMENT_MAX_BYTES } from '../../../shared/contracts/documents';
import {
  cvSnapshotSchema,
  type CvSnapshot,
} from '../../../shared/contracts/cv';
import type { FileStore } from '../../core/files/file-store';
import { AppError } from '../../ipc/errors';
import type {
  DocumentRecord,
  DocumentsRepository,
} from './documents.repository';

export const GENERATED_CV_DIRECTORY = 'generated';
const UUID =
  '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const MANAGED_NAME = new RegExp(`^(${UUID})\\.(pdf|json)(\\.part)?$`);

export function generatedPdfPath(id: string): string {
  return `${GENERATED_CV_DIRECTORY}/${id}.pdf`;
}

function sourcePath(id: string): string {
  return `${GENERATED_CV_DIRECTORY}/${id}.json`;
}

export function isGenerated(record: DocumentRecord): boolean {
  return record.relativePath.startsWith(`${GENERATED_CV_DIRECTORY}/`);
}

function generatedPath(record: DocumentRecord): string {
  if (
    record.category !== 'cv' ||
    record.mediaType !== 'application/pdf' ||
    record.relativePath !== generatedPdfPath(record.id) ||
    !MANAGED_NAME.test(`${record.id}.pdf`)
  ) {
    throw new AppError('IO_ERROR', 'The generated CV could not be located.');
  }

  return record.relativePath;
}

/** PDF and editable sidecar, published under one Documents record. */
export class GeneratedCvFiles {
  constructor(
    private readonly store: FileStore,
    private readonly repository: DocumentsRepository,
  ) {}

  resolvePdf(record: DocumentRecord): string {
    const file = this.resolveArtifact(generatedPath(record));
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && !stat.isFile())
      throw new AppError(
        'IO_ERROR',
        'The stored CV PDF is not a managed file.',
      );

    return file;
  }

  load(record: DocumentRecord): CvSnapshot {
    generatedPath(record);
    let bytes: Buffer;
    try {
      const file = this.resolveArtifact(sourcePath(record.id));
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > DOCUMENT_MAX_BYTES) {
        throw new AppError('IO_ERROR');
      }
      bytes = fs.readFileSync(file);
    } catch {
      throw new AppError(
        'IO_ERROR',
        'The saved CV source is missing or unreadable.',
      );
    }

    try {
      return cvSnapshotSchema.parse(JSON.parse(bytes.toString('utf8')));
    } catch {
      throw new AppError(
        'IO_ERROR',
        'The saved CV source is damaged or unsupported.',
      );
    }
  }

  save(record: DocumentRecord, pdf: Buffer, source: Buffer): void {
    const owned: string[] = [];

    try {
      this.repository.withWriteLock((): void => {
        const directory = this.directory();
        fs.mkdirSync(directory, { recursive: true, mode: 0o700 });

        const pdfPath = generatedPath(record);
        const jsonPath = sourcePath(record.id);
        this.stage(pdfPath, pdf, owned);
        this.stage(jsonPath, source, owned);
        this.publish(pdfPath, owned);
        this.publish(jsonPath, owned);
        syncDirectory(directory);
        syncDirectory(this.store.resolve('.'));

        this.repository.insert(record);
      });
    } catch {
      this.removePaths(owned);
      throw new AppError('IO_ERROR', 'The generated CV could not be saved.');
    }

    this.removePaths([
      `${record.relativePath}.part`,
      `${sourcePath(record.id)}.part`,
    ]);
  }

  remove(record: DocumentRecord): void {
    this.removePaths([generatedPath(record), sourcePath(record.id)]);
  }

  /** Startup-only: drop interrupted stages and UUID artifacts without a record. */
  reconcile(): void {
    this.repository.withWriteLock((): void => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(this.directory(), { withFileTypes: true });
      } catch {
        // No directory yet, or it cannot safely be accessed.
        return;
      }

      for (const entry of entries) {
        const match = MANAGED_NAME.exec(entry.name);
        if (!entry.isFile() || !match) continue;

        const [, id, , staged] = match;
        if (
          staged ||
          this.repository.get(id)?.relativePath !== generatedPdfPath(id)
        ) {
          this.removePaths([`${GENERATED_CV_DIRECTORY}/${entry.name}`]);
        }
      }
    });
  }

  async export(record: DocumentRecord, destination: string): Promise<void> {
    try {
      const pdf = this.resolvePdf(record);
      if (!path.isAbsolute(destination))
        throw new AppError('INVALID_INPUT', 'Choose a valid export location.');

      const target = path.join(
        fs.realpathSync(path.dirname(destination)),
        path.basename(destination),
      );
      const relative = path.relative(
        fs.realpathSync(this.store.resolve('.')),
        target,
      );
      if (
        !relative ||
        (!relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
      ) {
        throw new AppError(
          'INVALID_INPUT',
          'Choose a location outside the managed documents folder.',
        );
      }

      if (fs.statSync(pdf).size !== record.sizeBytes) {
        throw new AppError(
          'IO_ERROR',
          'The stored CV PDF has changed and cannot be exported.',
        );
      }
      const bytes = await fs.promises.readFile(pdf);
      if (createHash('sha256').update(bytes).digest('hex') !== record.sha256) {
        throw new AppError(
          'IO_ERROR',
          'The stored CV PDF has changed and cannot be exported.',
        );
      }

      await writeExport(target, bytes);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new AppError(
          'IO_ERROR',
          'Choose a new filename to export this CV.',
        );
      }
      throw new AppError(
        'IO_ERROR',
        'The stored CV PDF could not be exported.',
      );
    }
  }

  private directory(): string {
    const directory = this.store.resolve(GENERATED_CV_DIRECTORY);
    const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory())
      throw new AppError('IO_ERROR', 'Generated CV storage is unavailable.');

    return directory;
  }

  private resolveArtifact(relative: string): string {
    this.directory();
    return this.store.resolve(relative);
  }

  private stage(relative: string, bytes: Buffer, owned: string[]): void {
    const staged = `${relative}.part`;
    const fd = fs.openSync(this.resolveArtifact(staged), 'wx', 0o400);
    owned.push(staged);

    try {
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }

  private publish(relative: string, owned: string[]): void {
    // Exclusive publication: never replace an existing artifact.
    fs.linkSync(
      this.resolveArtifact(`${relative}.part`),
      this.resolveArtifact(relative),
    );
    owned.push(relative);
  }

  private removePaths(paths: string[]): void {
    for (const relative of paths) {
      try {
        this.directory();
        this.store.remove(relative);
      } catch {
        // A failed unlink does not mask the operation; retry at startup.
      }
    }
  }
}

function syncDirectory(directory: string): void {
  const fd = fs.openSync(directory, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

async function writeExport(target: string, bytes: Buffer): Promise<void> {
  const file = await fs.promises.open(target, 'wx', 0o600);
  try {
    try {
      await file.writeFile(bytes);
    } finally {
      await file.close();
    }
  } catch (error) {
    await fs.promises.rm(target, { force: true }).catch((): void => {
      // Preserve the error from the write if the volume is no longer writable.
    });
    throw error;
  }
}
