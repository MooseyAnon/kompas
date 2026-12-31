import React from 'react';
import { JellyButton } from './JellyButton';
import { saveTheme } from './theme';
import './Placeholder.css';

/**
 * Stands in for a Taste page that hasn't been built yet, with a way back
 * to the classic look, where that page already works.
 */
export function Placeholder({ title }: { title: string }) {
  return (
    <section className="taste-placeholder" aria-labelledby="taste-placeholder">
      <h1 id="taste-placeholder">{title}</h1>
      <p>This page is still being made in the Taste look.</p>
      <JellyButton onClick={() => saveTheme('meadow')}>
        Use the classic look
      </JellyButton>
    </section>
  );
}
