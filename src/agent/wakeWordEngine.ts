import { isFullyKioskUserAgent } from '@shared/wallDisplay';
import { createOpenWakeWordFactory, DEFAULT_THRESHOLD } from './openWakeWordAdapter';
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

/** Fully's JavaScript interface; there even when the user agent does not name Fully. Grants nothing but listening. */
function hasFullyApi(): boolean {
  const fully = typeof window === 'undefined' ? undefined : (window as { fully?: unknown }).fully;
  return typeof fully === 'object' && fully !== null;
}

/** Only the wall display listens for the word; iPad, iPhone and a desktop browser keep the tap. */
export function isWakeWordDevice(input: { kiosk: boolean; userAgent?: string }): boolean {
  return (
    input.kiosk ||
    hasFullyApi() ||
    isFullyKioskUserAgent(input.userAgent ?? (typeof navigator === 'undefined' ? '' : navigator.userAgent))
  );
}

/**
 * The engine of this build: openWakeWord (ONNX models run by onnxruntime-web in the browser, completely local, no key).
 * Without the model files on the server the detector says so (`WakeWordNoModelError`) and the controller reports
 * `no_model` instead of listening. `getThreshold` is read for every chunk (admin setting `wakeWordThreshold`).
 */
export function resolveWakeWordFactory(options: { getThreshold?: () => number; debug?: boolean } = {}): WakeWordDetectorFactory {
  const override = typeof window === 'undefined' ? undefined : window.__ONEHOME_WAKE_WORD__;
  if (typeof override === 'function') return override;
  return createOpenWakeWordFactory({ getThreshold: options.getThreshold ?? (() => DEFAULT_THRESHOLD), debug: options.debug });
}
