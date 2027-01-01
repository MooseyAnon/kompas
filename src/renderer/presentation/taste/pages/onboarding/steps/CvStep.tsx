import { FileText } from 'lucide-react';
import React, { useState } from 'react';
import type { DocumentsImportOutput } from '../../../../../../shared/contracts/documents';
import { importDocument, startCvImport } from '../../../../../api';
import { JellyButton } from '../../../JellyButton';
import { Actions, Heading, SetupKopi } from '../pieces';

/**
 * Pass the CV: pick it, and it's read in the background while setup
 * carries on.
 */
export function CvStep({
  brainReady,
  onNext,
}: {
  /** Without a brain the CV is kept, and read once she has one. */
  brainReady: boolean;
  onNext: () => void;
}) {
  const [file, setFile] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const take = async (pick: () => Promise<DocumentsImportOutput | null>) => {
    setBusy(true);
    setNote(null);
    try {
      const result = await pick();
      if (!result) {
        setNote('Hmm, that’s not a file I can read 😵‍💫 Try a PDF or Word doc?');
        return;
      }
      if (result.cancelled) return;

      setFile(result.item.originalName);
      try {
        await startCvImport(result.item.id);
        setNote(
          brainReady
            ? 'Ooh, juicy. I’ll read this while we keep going 📖'
            : 'Got it! I’ll read it once my brain’s downloaded 🧠',
        );
      } catch {
        setNote(
          'Saved it! I can’t read it just yet, so you can kick it off from Profile 🫡',
        );
      }
    } catch (error) {
      setNote(
        error instanceof Error && error.message
          ? error.message
          : 'That one didn’t come through 😬 Try another?',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="taste-ob-step taste-ob-cv">
      <Heading title="Pass me your *CV*." tone="pink" />
      <SetupKopi
        className="taste-ob-cv-kopi"
        tail="left"
        cheer={file ?? ''}
        line={note ?? 'Give us an idea of what you’ve been up to'}
      />

      <section
        className="taste-ob-drop"
        data-filled={file ? 'true' : undefined}
      >
        <span className="taste-ob-drop-handle" aria-hidden="true" />
        <span className="taste-ob-drop-paper" aria-hidden="true">
          {file ? <FileText /> : 'CV'}
        </span>
        <h2>{file ?? 'Your CV goes here'}</h2>
        <p className="taste-ob-eyebrow">
          {file
            ? brainReady
              ? 'READING IN THE BACKGROUND'
              : 'READ ONCE KOMPAS’S BRAIN IS READY'
            : 'PDF OR WORD'}
        </p>
        {file ? (
          <button
            type="button"
            className="taste-ob-link taste-ob-replace"
            disabled={busy}
            onClick={() => void take(() => importDocument('cv'))}
          >
            Replace
          </button>
        ) : (
          <JellyButton
            size="sm"
            onClick={() => !busy && void take(() => importDocument('cv'))}
          >
            Add your CV
          </JellyButton>
        )}
      </section>

      <Actions
        primary={
          file && (
            <JellyButton size="lg" onClick={onNext}>
              Continue
            </JellyButton>
          )
        }
        secondary={
          !file && (
            <button type="button" className="taste-ob-link" onClick={onNext}>
              No CV yet? We can start from scratch.
            </button>
          )
        }
      />
    </div>
  );
}
