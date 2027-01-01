import { Check, Copy } from 'lucide-react';
import React, { useState } from 'react';
import dance from '../../companion/poses/tomato-dance.gif';

/** Kopi's speech bubble; the tail points at Kopi. */
export function Bubble({
  children,
  tail = 'left',
  className,
  style,
}: {
  children: React.ReactNode;
  tail?: 'left' | 'right' | 'side';
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <p
      className={`taste-ob-bubble${className ? ` ${className}` : ''}`}
      data-tail={tail}
      style={style}
      role="status"
    >
      {children}
    </p>
  );
}

/** One word of a heading: plain, or the sticker word (`*word*`). */
type HeadingWord = { text: string; sticker: boolean; after: string };

/** "Where are we *heading*?" → words, the starred one a sticker. */
function headingWords(title: string): HeadingWord[] {
  return title.split(' ').map((word) => {
    const starred = /^\*(.+)\*([^*]*)$/.exec(word);
    return starred
      ? { text: starred[1], sticker: true, after: starred[2] }
      : { text: word, sticker: false, after: '' };
  });
}

/**
 * A step's question, written in word by word like the intro's. One word
 * can be a sticker, as "job hunting" is there: mark it `*like this*`.
 */
export function Heading({
  title,
  tone = 'blue',
}: {
  title: string;
  tone?: 'blue' | 'pink';
}) {
  const words = headingWords(title);

  return (
    <header className="taste-ob-heading">
      <h1>
        {words.map((word, index) => (
          <React.Fragment key={index}>
            {index > 0 && ' '}
            <span
              className="taste-ob-word"
              style={{ '--i': index } as React.CSSProperties}
            >
              {word.sticker ? (
                <span className={`taste-intro-sticker-${tone}`}>
                  {word.text}
                </span>
              ) : (
                word.text
              )}
              {word.after && (
                <span className="taste-ob-word-after">{word.after}</span>
              )}
            </span>
          </React.Fragment>
        ))}
      </h1>
    </header>
  );
}

/**
 * Kopi dancing beside the step, saying her line. She hops each time
 * `cheer` changes (an answer picked, a step ticked off).
 */
export function SetupKopi({
  line,
  cheer,
  className,
  tail = 'right',
}: {
  line: React.ReactNode;
  cheer?: string | number;
  className?: string;
  tail?: 'left' | 'right' | 'side';
}) {
  return (
    <div className={`taste-ob-kopi${className ? ` ${className}` : ''}`}>
      <span key={String(cheer ?? '')} className="taste-ob-kopi-hop">
        <img src={dance} alt="" />
      </span>
      <Bubble key={String(line)} tail={tail} className="taste-ob-kopi-line">
        {line}
      </Bubble>
    </div>
  );
}

/**
 * The bottom of every step: the main button always sits in the same spot,
 * and only shows once the step has what it needs. A quieter way out sits
 * just under it.
 */
export function Actions({
  primary,
  secondary,
}: {
  primary?: React.ReactNode;
  secondary?: React.ReactNode;
}) {
  return (
    <div className="taste-ob-actions">
      <div className="taste-ob-primary">{primary}</div>
      <div className="taste-ob-secondary">{secondary}</div>
    </div>
  );
}

const COPIED_FOR_MS = 1600;

export function CopyLine({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="taste-ob-command">
      <code>{command}</code>
      <button
        type="button"
        aria-label={copied ? 'Copied' : `Copy ${command}`}
        onClick={() => {
          void navigator.clipboard?.writeText(command).then(
            () => setCopied(true),
            () => undefined,
          );
          window.setTimeout(() => setCopied(false), COPIED_FOR_MS);
        }}
      >
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </button>
    </div>
  );
}

/**
 * The soft backdrop setup plays on, carried on from the intro's ending:
 * the frosted veil with slow-drifting colour behind it.
 */
export function SetupBackdrop() {
  return (
    <div className="taste-ob-backdrop" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}
