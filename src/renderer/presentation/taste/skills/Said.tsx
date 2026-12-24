import React, { useEffect, useState } from 'react';

/** How long she "thinks" (the bouncing dots) before a new line. */
const THINK_MS = 650;
/** How long each character takes to type. */
const CHAR_MS = 20;

const stillMotion = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * One of Kopi's lines, said like a chat message: three bouncing dots while
 * she thinks, then the words type in, then what follows (the quote, the
 * answers) fades in. Screen readers get the whole line straight away; with
 * reduced motion it all simply appears.
 */
export function Said({
  text,
  label,
  className,
  pause = 0,
  children,
}: {
  text: string;
  /** A small note above the line, shown straight away ("For your … CV"). */
  label?: string;
  className?: string;
  /** Extra wait before she starts thinking (while she's still arriving). */
  pause?: number;
  /** Shown once the line is typed: what it's about, the answers. */
  children?: React.ReactNode;
}) {
  // Characters typed so far; -1 while she's thinking.
  const [typed, setTyped] = useState(() => (stillMotion() ? Infinity : -1));
  const letters = Array.from(text);

  useEffect(() => {
    if (stillMotion()) {
      setTyped(Infinity);
      return;
    }

    setTyped(-1);
    let count = -1;
    let timer = window.setTimeout(function typeNext() {
      count += 1;
      setTyped(count);
      if (count < letters.length) timer = window.setTimeout(typeNext, CHAR_MS);
    }, pause + THINK_MS);
    return () => window.clearTimeout(timer);
    // The letters only change with the text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const thinking = typed < 0;
  const done = typed >= letters.length;

  return (
    <>
      {label && <p className="taste-chat-label">{label}</p>}
      {thinking ? (
        <p className="taste-chat-dots taste-chat-said-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </p>
      ) : (
        <p className={className} aria-hidden="true">
          {letters.slice(0, typed).join('')}
        </p>
      )}
      <span className="taste-chat-sr-only">{text}</span>
      {children && (
        <div className="taste-chat-after" data-ready={done || undefined}>
          {children}
        </div>
      )}
    </>
  );
}
