import { WebError } from '../../web.error';
import {
  launchBrowserState,
  type BrowserState,
  type BrowserStateDeps,
} from './browser-state';
import type { BrowserStateMode } from './types';

export const BROWSER_IDLE_MS = 120_000;

interface RunningBrowser {
  state: BrowserState;
  channel: string;
}

/** One reusable browser lifecycle, independent of the other state mode. */
export class BrowserSession {
  private running: RunningBrowser | undefined;
  private launching: Promise<RunningBrowser> | undefined;
  private closing: Promise<void> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private active = 0;

  constructor(
    private readonly mode: BrowserStateMode,
    private readonly deps: BrowserStateDeps,
  ) {}

  retain(): void {
    this.throwIfStopped();
    this.active += 1;
    this.clearIdleTimer();
  }

  release(): void {
    this.active -= 1;
    this.startIdleTimer();
  }

  async acquire(channel: string, forOperation = false): Promise<BrowserState> {
    this.clearIdleTimer();
    this.throwIfStopped();
    if (this.closing) await this.closing;
    this.throwIfStopped();

    const reusable =
      this.running?.channel === channel && this.running.state.isConnected();

    if (reusable) return this.running!.state;

    if (this.running) {
      // Do not replace a browser still used by another operation of this mode.
      const ownReservation = forOperation ? 1 : 0;

      if (this.active > ownReservation) {
        throw new WebError('BROWSER_UNAVAILABLE');
      }

      await this.closeBrowser();
    }

    this.throwIfStopped();
    this.launching ??= this.startLaunch(channel);

    const instance = await this.launching;

    if (instance.channel !== channel) throw new WebError('BROWSER_UNAVAILABLE');

    return instance.state;
  }

  async verifyLaunch(channel: string): Promise<boolean> {
    try {
      await this.acquire(channel);
      this.startIdleTimer();

      return true;
    } catch {
      return false;
    }
  }

  async shutdown(): Promise<void> {
    this.stopped = true;
    this.clearIdleTimer();

    if (this.launching) await this.launching.catch(() => {});

    await this.closeBrowser();
  }

  private throwIfStopped(): void {
    if (this.stopped) throw new WebError('CANCELLED');
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);

    this.idleTimer = undefined;
  }

  private startIdleTimer(): void {
    if (this.stopped || this.active !== 0 || !this.running) return;

    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;

      if (this.active === 0) void this.closeBrowser();
    }, BROWSER_IDLE_MS);
  }

  private closeBrowser(): Promise<void> {
    this.clearIdleTimer();

    if (!this.running) return this.closing ?? Promise.resolve();

    const instance = this.running;
    this.running = undefined;
    this.closing = instance.state
      .close()
      .catch(() => {})
      .then(() => {
        this.closing = undefined;
      });

    return this.closing;
  }

  private startLaunch(channel: string): Promise<RunningBrowser> {
    const pending = this.launch(channel)
      .catch((error: unknown) => {
        if (error instanceof WebError) throw error;

        throw new WebError('BROWSER_LAUNCH_FAILED');
      })
      .finally(() => {
        if (this.launching === pending) this.launching = undefined;
      });

    return pending;
  }

  private async launch(channel: string): Promise<RunningBrowser> {
    const state = await launchBrowserState(this.mode, channel, this.deps);

    if (this.stopped) {
      await state.close().catch(() => {});
      throw new WebError('CANCELLED');
    }

    const instance = { state, channel };

    state.onClose(() => {
      if (this.running === instance) {
        this.running = undefined;
        this.clearIdleTimer();
      }
    });

    this.running = instance;

    return instance;
  }
}
