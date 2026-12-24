import React from 'react';
import './JellyButton.css';

/**
 * The glossy blue Taste button from the Figma file: a chrome rim and
 * pearly tray holding a blue jelly face.
 */
export function JellyButton({
  children,
  className,
  size = 'md',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: 'sm' | 'md' | 'lg';
}) {
  return (
    <button
      type="button"
      {...props}
      className={`taste-jelly taste-jelly-${size}${className ? ` ${className}` : ''}`}
    >
      <span className="taste-jelly-face">{children}</span>
    </button>
  );
}
