import React, { useState } from 'react';
import { JellyButton } from '../JellyButton';
import closeup from './assets/kopi-closeup.png';
import pointing from './assets/kopi-pointing.png';
import megaphone from './assets/megaphone.png';
import wordmark from './assets/kopi-wordmark.png';

const HEADLINE = ['Oh,', 'hey.', 'You', 'made', 'it.'];

/**
 * Kopi pops up right in your face, backs off to a polite distance, the
 * welcome writes itself in word by word, and Kopi points at the button.
 * Clicking anywhere skips to the end.
 */
export function Intro({ onBegin }: { onBegin: () => void }) {
  const [skipped, setSkipped] = useState(false);

  return (
    <div
      className="taste-ob-intro"
      data-skipped={skipped || undefined}
      onClick={() => setSkipped(true)}
    >
      <img className="taste-ob-intro-wordmark" src={wordmark} alt="Kopi" />
      <img className="taste-ob-intro-closeup" src={closeup} alt="" />
      <img className="taste-ob-intro-pointing" src={pointing} alt="" />

      <h1 className="taste-ob-intro-title">
        {HEADLINE.map((word, index) => (
          <span key={index} style={{ '--word': index } as React.CSSProperties}>
            {word}
          </span>
        ))}
      </h1>
      <p className="taste-ob-intro-sub">Let’s figure out your next move.</p>

      <JellyButton
        size="lg"
        className="taste-ob-intro-go"
        onClick={(event) => {
          event.stopPropagation();
          onBegin();
        }}
      >
        <img src={megaphone} alt="" />
        LETGOOO
      </JellyButton>
    </div>
  );
}
