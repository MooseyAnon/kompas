import { useState } from 'react';
import gradCap from '../assets/grad-cap.png';
import highlighter from '../assets/highlighter.png';
import kopiCup from '../assets/kopi-cup.png';
import laptop from '../assets/laptop.png';
import pen from '../assets/pen.png';
import starCharm from '../assets/star-charm.png';
import { Companion } from '../companion/Companion';
import { DEFAULT_HOOD } from '../companion/hoods';
import { Hello } from './Hello';

/** She grows up: lecture halls, then interviews, then the first big job. */
const CHAPTERS = [
  'lecture halls 📚',
  'first interviews 😬',
  'your first big role 💼',
];

/**
 * A short film before hello. Inside a little window she walks from uni
 * (grad cap, highlighter) to interviews (laptop) to work (coffee). Each
 * prop grows at the camera as it leaves and the next one zips back in.
 * Then the window swells away, she lands centre stage and everything
 * bursts out around her. Clicking anywhere skips to the end.
 */
export function Intro({ onBegin }: { onBegin: () => void }) {
  const [skipped, setSkipped] = useState(false);

  return (
    <div
      className="taste-ob-intro"
      data-skipped={skipped || undefined}
      onClick={() => setSkipped(true)}
    >
      <div className="taste-ob-film" aria-hidden="true">
        <div className="taste-ob-window" />
        {CHAPTERS.map((chapter, index) => (
          <span
            key={chapter}
            className={`taste-ob-chapter taste-ob-chapter-${index + 1}`}
          >
            {chapter}
          </span>
        ))}
        <div className="taste-ob-film-kopi">
          <Companion hood={DEFAULT_HOOD} segment="walk" />
        </div>
        <img className="taste-ob-film-cap" src={gradCap} alt="" />
        <img className="taste-ob-film-highlighter" src={highlighter} alt="" />
        <img className="taste-ob-film-pen" src={pen} alt="" />
        <img className="taste-ob-film-laptop" src={laptop} alt="" />
        <img className="taste-ob-film-cup" src={kopiCup} alt="" />
        <img className="taste-ob-film-star" src={starCharm} alt="" />
      </div>

      <Hello onBegin={onBegin} />
    </div>
  );
}
