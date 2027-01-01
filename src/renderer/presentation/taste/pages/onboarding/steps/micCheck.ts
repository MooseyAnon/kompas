/** How the mic check ended. */
export type MicResult = 'heard' | 'quiet' | 'denied' | 'no-mic';

/** How loud (RMS, 0–1) counts as speech, above room hum. */
const SPEAKING_LEVEL = 0.05;

/** Frames (about 1/60 s each) of speech before it counts as hearing them,
 * so a click or a bump doesn't. */
const HEARD_FRAMES = 12;

/** How long to listen before saying it heard nothing. */
const LISTEN_MS = 6000;

/**
 * Asks for the microphone and listens for a moment, so macOS asks its
 * permission question during setup instead of mid-answer later. Nothing
 * is recorded or kept: only the input level is read, to show it on screen
 * and to tell when they've said something.
 */
export async function checkMic(
  onLevel: (level: number) => void,
): Promise<MicResult> {
  if (!navigator.mediaDevices?.getUserMedia) return 'no-mic';

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: false,
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    return name === 'NotFoundError' ? 'no-mic' : 'denied';
  }

  const context = new AudioContext();
  try {
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);

    return await new Promise<MicResult>((resolve) => {
      const started = performance.now();
      let loudFrames = 0;
      const listen = () => {
        analyser.getFloatTimeDomainData(samples);
        const level = Math.sqrt(
          samples.reduce((sum, sample) => sum + sample * sample, 0) /
            samples.length,
        );
        onLevel(level);
        if (level >= SPEAKING_LEVEL) loudFrames += 1;

        if (loudFrames >= HEARD_FRAMES) resolve('heard');
        else if (performance.now() - started > LISTEN_MS) resolve('quiet');
        else requestAnimationFrame(listen);
      };
      listen();
    });
  } finally {
    stream.getTracks().forEach((track) => track.stop());
    void context.close();
  }
}
