import { isFullyKioskUserAgent } from '@shared/wallDisplay';
import type { WakeWordDetectorFactory } from './wakeWord';

/** The spoken word the detector listens for (the model is trained for exactly this phrase). */
export const WAKE_WORD_PHRASE = 'Hey OneHome';

declare global {
  interface Window {
    /**
     * Replaces the engine. Used by the E2E tests (a scripted stand-in instead of a real microphone); a page script can
     * only do what a tap does (start a turn, interrupt a spoken answer), nothing more.
     */
    __ONEHOME_WAKE_WORD__?: WakeWordDetectorFactory;
  }
}

/** Only the wall display listens for the word; iPad, iPhone and a desktop browser keep the tap. */
export function isWakeWordDevice(input: { kiosk: boolean; userAgent?: string }): boolean {
  return input.kiosk || isFullyKioskUserAgent(input.userAgent ?? (typeof navigator === 'undefined' ? '' : navigator.userAgent));
}

/**
 * The engine of this build. The Porcupine adapter (trained "Hey OneHome" model, access key) plugs in here; until it
 * exists the factory has no detector, and the controller reports `no_model` instead of listening.
 */
export function resolveWakeWordFactory(): WakeWordDetectorFactory {
  const override = typeof window === 'undefined' ? undefined : window.__ONEHOME_WAKE_WORD__;
  if (typeof override === 'function') return override;
  return () => null;
}
