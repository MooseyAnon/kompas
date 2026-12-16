import React from 'react';
import cloudscapeSky from './assets/sky-cloudscape.jpg';
import discoverySky from './assets/sky-discovery.jpg';
import pastelSky from './assets/sky-pastel.jpg';

/** Each area of the app has its own sky. */
export type SkyArea = 'onboarding' | 'discovery' | 'profile';

const SKIES: Record<SkyArea, string> = {
  onboarding: pastelSky,
  discovery: discoverySky,
  profile: cloudscapeSky,
};

/**
 * A full-window sky that drifts very slowly behind the content. It fills
 * the whole window (not just the stage), so wide or tall windows never
 * show an edge. Motion stops when the system asks for reduced motion.
 */
export function Sky({ area }: { area: SkyArea }) {
  return (
    <div className="taste-sky" aria-hidden="true">
      <img className="taste-sky-image" src={SKIES[area]} alt="" />
    </div>
  );
}
