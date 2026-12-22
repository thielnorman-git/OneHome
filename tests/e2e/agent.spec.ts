import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { startMockGoogleCalendar, type MockGoogleCalendar } from '../helpers/mockGoogleCalendar.js';
import { startMockLlm, type MockLlm } from '../helpers/mockLlm.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

/**
 * KI agent, voice first: one trigger, no chat window. A tap listens, the answer is spoken, a short status label and a
 * one-line banner show what happens. Writing actions (calendar) need the confirmation card.
 * The browser's speech recognition and synthesis are replaced by scripted stand-ins (headless Chromium has no microphone).
 */
const PASSWORD = 'AgentUi!2026';
const FAMILY = 'family@group.calendar.google.com';
const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const EVENT_JSON = JSON.stringify({
  type: 'create_calendar_event',
  title: 'Zahnarzt',
  start: `${tomorrow}T15:00`,
  end: `${tomorrow}T16:00`,
  allDay: false,
  calendar: null,
});

function settingsWith(agent: Record<string, unknown> | undefined, llm?: MockLlm) {
  const settings = createTestSettingsFixture({ adminPassword: PASSWORD }) as Record<string, any>;
  settings.timeZone = 'Europe/Berlin';
  settings.calendars = [
    {
      id: 'cal-fam',
      name: 'Familie',
      type: 'google_oauth',
      enabled: true,
      color: '#06b6d4',
      googleCalendarId: FAMILY,
      accessToken: 'test-token',
      tokenExpiry: Date.now() + 3_600_000,
    },
  ];
  if (agent) settings.agent = { enabled: true, ollamaBaseUrl: llm?.baseUrl, ollamaModel: 'test', ollamaTimeoutMs: 5000, ...agent };
  return settings;
}

interface Stubs {
  /** No SpeechRecognition at all (Firefox, some WebViews). */
  noRecognition?: boolean;
}

/** Scripted recognition (`__srText` / `__srError`) and synthesis (`__spoken`, `__ttsDelayMs`, `__ttsCancelled`). */
async function installSpeechStubs(page: Page, stubs: Stubs = {}) {
  await page.addInitScript((opts) => {
    const w = window as any;
    w.__srText = '';
    w.__srError = '';
    w.__srStarts = 0;
    w.__spoken = [];
    w.__ttsDelayMs = 30;
    w.__ttsCancelled = 0;
    if (opts.noRecognition) {
      Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: undefined });
      Object.defineProperty(window, 'webkitSpeechRecognition', { configurable: true, value: undefined });
    } else {
      const Fake = class {
        lang = '';
        interimResults = false;
        maxAlternatives = 1;
        onresult: any = null;
        onerror: any = null;
        onend: any = null;
        onaudiostart: any = null;
        onspeechstart: any = null;
        start() {
          w.__srStarts += 1;
          // __srNoAudioEvent: a WebView that never says it records
          if (!w.__srNoAudioEvent) setTimeout(() => this.onaudiostart?.(), 0);
          // Was the wake-word detector still holding the microphone when the recognizer started?
          w.__wakeAtSr = (w.__wakeAtSr ?? []).concat(Boolean(w.__wake?.running));
          w.__srActive = this;
          // __srHold: stay open while nobody speaks, like a real recognizer, until stop() or abort()
          if (w.__srHold && !w.__srText && !w.__srError) return;
          setTimeout(() => {
            if (w.__srError) this.onerror?.({ error: w.__srError });
            else if (w.__srText) {
              // One utterance per `say`: the follow-up window that opens after an answer hears silence unless told otherwise
              const t = w.__srText;
              w.__srText = '';
              this.onresult?.({ results: [[{ transcript: t }]] });
            }
            if (!w.__srNoEnd) this.onend?.();
          }, w.__srDelayMs ?? 60);
        }
        stop() {
          // __srNoEnd: a WebView that never reports the end
          if (!w.__srNoEnd) this.onend?.();
        }
        abort() {
          if (!w.__srNoEnd) this.onend?.();
        }
      };
      // Current Chromium has both names; the app prefers the unprefixed one
      Object.defineProperty(window, 'SpeechRecognition', { configurable: true, writable: true, value: Fake });
      Object.defineProperty(window, 'webkitSpeechRecognition', { configurable: true, writable: true, value: Fake });
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: class {
        text: string;
        lang = '';
        onend: any = null;
        onerror: any = null;
        constructor(text: string) {
          this.text = text;
        }
      },
    });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak(u: any) {
          // The silent utterance that unlocks the voice on iOS is no answer
          if (u.volume === 0) return;
          w.__spoken.push(u.text);
          w.__ttsTimer = setTimeout(() => u.onend?.(), w.__ttsDelayMs);
        },
        cancel() {
          w.__ttsCancelled += 1;
          clearTimeout(w.__ttsTimer);
        },
      },
    });
  }, stubs);
}

async function signIn(page: Page, srv: IsolatedServer, name: string, pin: string) {
  await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
  await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(name) }).click();
  const pad = page.getByRole('dialog', { name: new RegExp(name) });
  for (const digit of pin) await pad.getByRole('button', { name: digit, exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/**
 * Scripted wake-word engine (`window.__ONEHOME_WAKE_WORD__`): `__wake.fire()` is "the word was heard",
 * `__wake.running` tells whether the detector holds the microphone. `fully` makes this the wall display (user agent).
 */
async function installWakeStandIn(page: Page, opts: { fully?: boolean; startFails?: boolean } = {}) {
  await page.addInitScript((o) => {
    const w = window as any;
    w.__wake = { starts: 0, stops: 0, running: false, fire: () => {} };
    if (o.fully) {
      const ua = navigator.userAgent;
      Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => `${ua} FullyKioskBrowser/1.57` });
    }
    w.__ONEHOME_WAKE_WORD__ = (cb: { onWake: () => void; onReady?: () => void }) => ({
      async start() {
        w.__wake.starts += 1;
        if (o.startFails) throw new Error('microphone busy');
        w.__wake.running = true;
        cb.onReady?.();
        w.__wake.fire = () => {
          if (w.__wake.running) cb.onWake();
        };
      },
      stop() {
        w.__wake.stops += 1;
        w.__wake.running = false;
      },
    });
  }, opts);
}
const wakeRunning = (page: Page) => page.evaluate(() => Boolean((window as any).__wake.running));
const fireWake = (page: Page) => page.evaluate(() => (window as any).__wake.fire());

const say = (page: Page, text: string) => page.evaluate((t) => ((window as any).__srText = t), text);
const spoken = (page: Page) => page.evaluate(() => (window as any).__spoken as string[]);

test.describe('KI agent, voice first (E2E)', () => {
  let google: MockGoogleCalendar;
  let llm: MockLlm;

  test.beforeAll(async () => {
    google = await startMockGoogleCalendar();
    llm = await startMockLlm(() => ({ content: EVENT_JSON }));
  });
  test.afterAll(async () => {
    await google?.stop();
    await llm?.stop();
  });

  const start = async (agent: Record<string, unknown> | undefined) => {
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    return startIsolatedServer({
      serveDist: true,
      fixtures: { settings: settingsWith(agent, llm), profiles },
      env: { ONEHOME_GOOGLE_CALENDAR_API_BASE: google.baseUrl },
    });
  };

  test.use({ viewport: { width: 1920, height: 1080 } });

  test('admin card: "Verbindung testen" reports the backend of the form values', async ({ page }) => {
    const model = await startMockLlm(() => ({ content: '{"type":"weather","dayOffset":1}' }));
    const srv = await start({});
    try {
      await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
      await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
      const gate = page.getByRole('dialog', { name: /Profil auswählen/ });
      await gate.getByRole('button', { name: /Verwaltung/ }).first().click();
      await page.getByLabel(/Administrator-Passwort/).fill(PASSWORD);
      await page.getByRole('button', { name: /Entsperren/ }).click();
      await page.getByTestId('admin-tab-integrations').click();
      await page.getByTestId('system-group-agent').click();
      // Typed, not saved
      await page.getByTestId('agent-ollama-url').fill(model.baseUrl);
      const button = page.getByTestId('agent-test-ollama');
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await button.click();
      await expect(page.getByTestId('agent-test-ollama-result')).toContainText('Verbunden');
      expect(model.requests).toHaveLength(1);
    } finally {
      await srv.stop();
      await model.stop();
    }
  });

  test('flag off: no trigger, no model call', async ({ page }) => {
    const srv = await start(undefined);
    try {
      await installSpeechStubs(page);
      const before = llm.requests.length;
      await signIn(page, srv, 'Paula Eltern', '4321');
      await page.waitForTimeout(800);
      await expect(page.getByTestId('agent-root')).toHaveCount(0);
      expect(llm.requests.length).toBe(before);
    } finally {
      await srv.stop();
    }
  });

  test('a tap listens and speaks the answer: no chat window, a status label, a banner, a proposal needs "Speichern"', async ({ page }) => {
    const srv = await start({});
    try {
      await installSpeechStubs(page);
      await signIn(page, srv, 'Paula Eltern', '4321');
      const trigger = page.getByTestId('agent-trigger');
      await expect(trigger).toBeVisible();
      const box = await trigger.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);

      google.created.length = 0;
      await say(page, 'Trag morgen um 15 Uhr Zahnarzt ein');
      await page.evaluate(() => ((window as any).__srDelayMs = 1_500));
      await trigger.click();
      // Voice first: nothing like a chat opens, not even a text field
      await expect(page.getByTestId('agent-panel')).toHaveCount(0);
      await expect(page.getByTestId('agent-input')).toHaveCount(0);
      await expect(page.getByTestId('agent-status')).toHaveText('Hört zu…');

      const card = page.getByTestId('agent-pending');
      await expect(card).toBeVisible();
      await expect(card).toContainText('Zahnarzt');
      await expect(page.getByTestId('agent-stage')).toHaveText('Ollama');
      // The question is read out, nothing is written yet
      await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0);
      expect((await spoken(page)).join(' ')).toContain('Zahnarzt');
      expect(google.created).toEqual([]);
      const confirmBox = await page.getByTestId('agent-confirm').boundingBox();
      expect(confirmBox!.height).toBeGreaterThanOrEqual(44);

      await page.getByTestId('agent-discard').click();
      await expect(card).toHaveCount(0);
      expect(google.created).toEqual([]);

      await say(page, 'Trag morgen um 15 Uhr Zahnarzt ein');
      await trigger.click();
      await expect(card).toBeVisible();
      await page.getByTestId('agent-confirm').click();
      await expect(card).toHaveCount(0);
      await expect(page.getByTestId('agent-toast-text')).toContainText('Gespeichert');
      expect(google.created).toEqual([FAMILY]);
      // The one-line banner removes itself after the speech
      await expect(page.getByTestId('agent-toast')).toHaveCount(0, { timeout: 12_000 });
      await expect(trigger).toHaveAttribute('data-phase', 'idle');
    } finally {
      await srv.stop();
    }
  });

  test('barge-in: a tap while it speaks cuts the voice at once and opens the microphone with the context; a correction runs in the same pause', async ({ page }) => {
    const srv = await start({});
    try {
      await installSpeechStubs(page);
      await signIn(page, srv, 'Paula Eltern', '4321');
      const bodies: Array<{ text: string; history?: Array<{ role: string; text: string }> }> = [];
      await page.route('**/api/agent/chat', (route) => {
        bodies.push(route.request().postDataJSON());
        return route.continue();
      });
      await page.evaluate(() => {
        (window as any).__ttsDelayMs = 60_000;
        (window as any).__srHold = true;
      });
      await say(page, 'Tagesbriefing');
      const trigger = page.getByTestId('agent-trigger');
      await trigger.click();
      await expect(trigger).toHaveAttribute('data-phase', 'speaking');
      await expect(page.getByTestId('agent-status')).toHaveText('Spricht…');

      // Tap: the voice is gone at once, the microphone opens ("Hört zu…"), nothing resumed
      const cancelled = await page.evaluate(() => (window as any).__ttsCancelled as number);
      const starts = await page.evaluate(() => (window as any).__srStarts as number);
      await trigger.click();
      expect(await page.evaluate(() => (window as any).__ttsCancelled as number)).toBeGreaterThan(cancelled);
      await expect(trigger).toHaveAttribute('data-phase', 'listening');
      await expect(page.getByTestId('agent-status')).toHaveText('Hört zu…');
      expect(await page.evaluate(() => (window as any).__srStarts as number)).toBeGreaterThan(starts);

      // The correction is a new turn in the same conversation: the interrupted question and answer travel along
      await page.evaluate(() => {
        (window as any).__ttsDelayMs = 30;
        const r = (window as any).__srActive;
        r.onresult({ results: [[{ transcript: 'Nein, was kannst du?' }]] });
        r.onend();
      });
      await expect.poll(() => bodies.length, { timeout: 10_000 }).toBe(2);
      expect(bodies[0].history).toBeUndefined();
      expect(bodies[1].text).toBe('Nein, was kannst du?');
      expect(bodies[1].history?.map((h) => h.role)).toEqual(['user', 'assistant']);
      expect(bodies[1].history?.[0].text).toBe('Tagesbriefing');

      // After that answer the window opens again; a tap while listening ends it cleanly
      await expect(trigger).toHaveAttribute('data-phase', 'listening');
      await trigger.click();
      await expect(trigger).toHaveAttribute('data-phase', 'idle');
      await expect(page.getByTestId('agent-status')).toHaveCount(0);
    } finally {
      await srv.stop();
    }
  });

  test('barge-in without a word: silence closes the window after 5 s and ends the turn', async ({ page }) => {
    const srv = await start({});
    try {
      await installSpeechStubs(page);
      await signIn(page, srv, 'Paula Eltern', '4321');
      await page.evaluate(() => {
        (window as any).__ttsDelayMs = 60_000;
        (window as any).__srHold = true;
      });
      await say(page, 'Tagesbriefing');
      const trigger = page.getByTestId('agent-trigger');
      await trigger.click();
      await expect(trigger).toHaveAttribute('data-phase', 'speaking');
      await trigger.click();
      await expect(trigger).toHaveAttribute('data-phase', 'listening');
      // Nobody says anything: the 5 s window runs out and the turn is over
      await expect(trigger).toHaveAttribute('data-phase', 'idle', { timeout: 9_000 });
    } finally {
      await srv.stop();
    }
  });
  test('follow-up window: the microphone opens again after the answer, a question continues, silence ends it after 5 s', async ({ page }) => {
    const srv = await start({});
    try {
      await installSpeechStubs(page);
      await signIn(page, srv, 'Paula Eltern', '4321');
      const trigger = page.getByTestId('agent-trigger');
      // Holds the recognizer open while nobody speaks (like a real one); the first turn still gets its say
      await page.evaluate(() => ((window as any).__srHold = true));
      await say(page, 'Was kannst du?');
      await trigger.click();
      await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0);
      // After the voice the window opens (second start, no tap) and the label reads 'Hört zu…'
      await expect.poll(() => page.evaluate(() => (window as any).__srStarts as number)).toBeGreaterThanOrEqual(2);
      await expect(trigger).toHaveAttribute('data-phase', 'listening');
      await expect(page.getByTestId('agent-status')).toHaveText('Hört zu…');

      // A question inside the window continues the conversation, spoken as the second answer
      await page.evaluate(() => { const r = (window as any).__srActive; r.onresult({ results: [[{ transcript: 'Was kannst du?' }]] }); r.onend(); });
      await expect.poll(async () => (await spoken(page)).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);

      // Nothing said in the next window: after 5 s the turn ends cleanly
      await expect(trigger).toHaveAttribute('data-phase', 'listening');
      await expect(trigger).toHaveAttribute('data-phase', 'idle', { timeout: 9_000 });
    } finally {
      await srv.stop();
    }
  });

  test('wake word on the wall display: the notice shows, the word starts a turn like a tap and the microphone is free for the recognizer', async ({ page }) => {
    const srv = await start({ wakeWordEnabled: true });
    try {
      await installSpeechStubs(page);
      await installWakeStandIn(page, { fully: true });
      await signIn(page, srv, 'Paula Eltern', '4321');
      const trigger = page.getByTestId('agent-trigger');
      await expect(page.getByTestId('agent-wake-hint')).toHaveText(/Ich höre: „Hey OneHome“/);
      expect(await wakeRunning(page)).toBe(true);

      await say(page, 'Was kannst du?');
      await fireWake(page);
      // Same start as a tap: the recognizer ran, and the detector had let go of the microphone before that
      await expect.poll(() => page.evaluate(() => (window as any).__srStarts as number)).toBeGreaterThanOrEqual(1);
      expect((await page.evaluate(() => (window as any).__wakeAtSr as boolean[]))[0]).toBe(false);
      await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0);
      // At the end of the turn the detector comes back by itself once the assistant is idle
      await expect(trigger).toHaveAttribute('data-phase', 'idle', { timeout: 20_000 });
      await expect.poll(() => wakeRunning(page), { timeout: 5_000 }).toBe(true);
      await expect(page.getByTestId('agent-wake-hint')).toBeVisible();
    } finally {
      await srv.stop();
    }
  });

  test('the detector is off while the answer is spoken; a tap interrupts and the detector comes back', async ({ page }) => {
    const srv = await start({ wakeWordEnabled: true });
    try {
      await installSpeechStubs(page);
      await installWakeStandIn(page, { fully: true });
      await signIn(page, srv, 'Paula Eltern', '4321');
      await page.evaluate(() => {
        (window as any).__ttsDelayMs = 60_000;
        (window as any).__srHold = true;
      });
      const trigger = page.getByTestId('agent-trigger');
      await expect.poll(() => wakeRunning(page)).toBe(true);
      await say(page, 'Tagesbriefing');
      await fireWake(page);
      await expect(trigger).toHaveAttribute('data-phase', 'speaking', { timeout: 15_000 });
      await page.waitForTimeout(1_000);
      expect(await wakeRunning(page)).toBe(false);
      await say(page, '');
      await trigger.click();
      await expect(trigger).toHaveAttribute('data-phase', 'listening');
      // Silence closes the window; then the detector listens again
      await expect(trigger).toHaveAttribute('data-phase', 'idle', { timeout: 15_000 });
      await expect.poll(() => wakeRunning(page), { timeout: 5_000 }).toBe(true);
    } finally {
      await srv.stop();
    }
  });

  test('a tap frees the microphone before the recognizer starts; one network error does not lock the voice', async ({ page }) => {
    const srv = await start({ wakeWordEnabled: true });
    try {
      await installSpeechStubs(page);
      await installWakeStandIn(page, { fully: true });
      await signIn(page, srv, 'Paula Eltern', '4321');
      const trigger = page.getByTestId('agent-trigger');
      await expect.poll(() => wakeRunning(page)).toBe(true);
      await page.evaluate(() => ((window as any).__srError = 'network'));
      await trigger.click();
      await expect(page.getByTestId('agent-toast-text')).toContainText('ohne Netz');
      expect((await page.evaluate(() => (window as any).__wakeAtSr as boolean[]))[0]).toBe(false);
      await expect(page.getByTestId('agent-text-form')).toHaveCount(0);
      await expect.poll(() => wakeRunning(page), { timeout: 5_000 }).toBe(true);
      await page.evaluate(() => ((window as any).__srError = ''));
      await say(page, 'Was kannst du?');
      await trigger.click();
      await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0);
    } finally {
      await srv.stop();
    }
  });

  test('a recognizer that delivers a result but never ends does not keep the detector off', async ({ page }) => {
    const srv = await start({ wakeWordEnabled: true });
    try {
      await installSpeechStubs(page);
      await installWakeStandIn(page, { fully: true });
      await signIn(page, srv, 'Paula Eltern', '4321');
      await expect.poll(() => wakeRunning(page)).toBe(true);
      await page.evaluate(() => ((window as any).__srNoEnd = true));
      await say(page, 'Was kannst du?');
      await page.getByTestId('agent-trigger').click();
      await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0);
      await expect.poll(() => wakeRunning(page), { timeout: 20_000 }).toBe(true);
    } finally {
      await srv.stop();
    }
  });

  test('wake word stays silent on other devices and with the switch off', async ({ page }) => {
    const srvOn = await start({ wakeWordEnabled: true });
    try {
      // Setting on, but this is a desktop browser: no detector at all
      await installSpeechStubs(page);
      await installWakeStandIn(page, { fully: false });
      await signIn(page, srvOn, 'Paula Eltern', '4321');
      await expect(page.getByTestId('agent-trigger')).toBeVisible();
      await page.waitForTimeout(1_000);
      expect(await page.evaluate(() => (window as any).__wake.starts as number)).toBe(0);
      await expect(page.getByTestId('agent-wake-hint')).toHaveCount(0);
    } finally {
      await srvOn.stop();
    }
  });

  test('wake word diagnosis: silent on other devices, with ?wakeDebug=1 it names the closed gate', async ({ page }) => {
    const srv = await start({ wakeWordEnabled: true });
    try {
      await installSpeechStubs(page);
      await installWakeStandIn(page, { fully: false });
      await signIn(page, srv, 'Paula Eltern', '4321');
      await expect(page.getByTestId('agent-trigger')).toBeVisible();
      await expect(page.getByTestId('agent-wake-diagnosis')).toHaveCount(0);
      const url = new URL(page.url());
      url.searchParams.set('wakeDebug', '1');
      await page.goto(url.toString());
      await expect(page.getByTestId('agent-wake-diagnosis')).toContainText('not_kiosk');
    } finally {
      await srv.stop();
    }
  });

  test('wake word switched off on the wall display: no detector', async ({ page }) => {
    const srv = await start({});
    try {
      await installSpeechStubs(page);
      await installWakeStandIn(page, { fully: true });
      await signIn(page, srv, 'Paula Eltern', '4321');
      await expect(page.getByTestId('agent-trigger')).toBeVisible();
      await page.waitForTimeout(1_000);
      expect(await page.evaluate(() => (window as any).__wake.starts as number)).toBe(0);
      await expect(page.getByTestId('agent-wake-hint')).toHaveCount(0);
    } finally {
      await srv.stop();
    }
  });

  test('wake word that cannot open the microphone: no notice, no crash, the tap still works', async ({ page }) => {
    const srv = await start({ wakeWordEnabled: true });
    try {
      await installSpeechStubs(page);
      await installWakeStandIn(page, { fully: true, startFails: true });
      await signIn(page, srv, 'Paula Eltern', '4321');
      const trigger = page.getByTestId('agent-trigger');
      await expect(trigger).toBeVisible();
      await expect.poll(() => page.evaluate(() => (window as any).__wake.starts as number)).toBeGreaterThanOrEqual(1);
      await expect(page.getByTestId('agent-wake-hint')).toHaveCount(0);
      // The retries and the reason are visible on the wall display
      await expect(page.getByTestId('agent-wake-diagnosis')).toContainText('microphone busy');
      await expect(page.getByTestId('agent-wake-diagnosis')).toContainText('engine_error', { timeout: 15_000 });
      await say(page, 'Was kannst du?');
      await trigger.click();
      await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0);
    } finally {
      await srv.stop();
    }
  });

  test('real engine without model files: it asks for them once, stays silent (no notice, no runtime download), the tap still works', async ({ page }) => {
    const srv = await start({ wakeWordEnabled: true });
    try {
      const requested: string[] = [];
      page.on('request', (r) => requested.push(new URL(r.url()).pathname));
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      // The build ships the files; this test is about the case that they are missing
      await page.route('**/models/wake-word/*.onnx', (route) => route.fulfill({ status: 404, body: 'not found' }));
      await installSpeechStubs(page);
      // The wall display, but NO stand-in: the engine of the build runs
      await page.addInitScript(() => {
        const ua = navigator.userAgent;
        Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => `${ua} FullyKioskBrowser/1.57` });
      });
      await signIn(page, srv, 'Paula Eltern', '4321');
      const trigger = page.getByTestId('agent-trigger');
      await expect(trigger).toBeVisible();
      await expect.poll(() => requested.some((p) => p.endsWith('/models/wake-word/melspectrogram.onnx'))).toBe(true);
      await page.waitForTimeout(2_500);
      // No model, no retry loop, no 14 MB runtime
      expect(requested.filter((p) => p.endsWith('/models/wake-word/melspectrogram.onnx'))).toHaveLength(1);
      expect(requested.some((p) => p.includes('/models/wake-word/ort/'))).toBe(false);
      await expect(page.getByTestId('agent-wake-hint')).toHaveCount(0);
      await say(page, 'Was kannst du?');
      await trigger.click();
      await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0);
      expect(errors).toEqual([]);
    } finally {
      await srv.stop();
    }
  });

  test('real engine, model files present: loads the three models and the runtime once, shows the listening notice, no error', async ({ page }) => {
    const srv = await start({ wakeWordEnabled: true });
    try {
      const requested: string[] = [];
      page.on('request', (r) => requested.push(new URL(r.url()).pathname));
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await installSpeechStubs(page);
      await page.addInitScript(() => {
        const ua = navigator.userAgent;
        Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => `${ua} FullyKioskBrowser/1.57` });
        // A silent software microphone: no flags, no permission dialog
        navigator.mediaDevices.getUserMedia = async () => {
          const ctx = new AudioContext();
          return ctx.createMediaStreamDestination().stream;
        };
      });
      await signIn(page, srv, 'Paula Eltern', '4321');
      await expect(page.getByTestId('agent-trigger')).toBeVisible();
      await expect(page.getByTestId('agent-wake-hint')).toBeVisible({ timeout: 30_000 });
      for (const f of ['melspectrogram', 'embedding_model', 'hey_onehome']) {
        expect(requested.filter((p) => p.endsWith(`/models/wake-word/${f}.onnx`))).toHaveLength(1);
      }
      expect(requested.some((p) => p.includes('/models/wake-word/ort/') && p.endsWith('.wasm'))).toBe(true);
      // Silence never counts as the word
      await page.waitForTimeout(3_000);
      await expect(page.getByTestId('agent-trigger')).toHaveAttribute('data-phase', 'idle');
      expect(errors).toEqual([]);
      // Measuring lines only with the debug flag
      const lines: string[] = [];
      page.on('console', (m) => {
        if (m.text().startsWith('[wake-word-diag]')) lines.push(m.text());
      });
      await page.waitForTimeout(2_500);
      expect(lines).toEqual([]);
      const url = new URL(page.url());
      url.searchParams.set('wakeDebug', '1');
      await page.goto(url.toString());
      // State changes carry the same prefix; the measuring line is the one with the context
      const measured = () => lines.filter((l) => l.includes(' ctx=running@'));
      await expect.poll(() => measured().length, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
      expect(lines.some((l) => l.includes('detector=listening'))).toBe(true);
      expect(measured().at(-1)).toMatch(/ctx=running@16000 track=live .*rms=\d\.\d{4} .*scoreMax=\d\.\d{4} chunks=[1-9]/);
    } finally {
      await srv.stop();
    }
  });
  test('the assistant overheard by its own microphone is no command: the follow-up window ignores its own words and closes', async ({ page }) => {
    const srv = await start({});
    try {
      await installSpeechStubs(page);
      await signIn(page, srv, 'Paula Eltern', '4321');
      const chats: string[] = [];
      page.on('request', (r) => {
        if (r.url().endsWith('/api/agent/chat')) chats.push(r.url());
      });
      const trigger = page.getByTestId('agent-trigger');
      await page.evaluate(() => ((window as any).__srHold = true));
      await say(page, 'Was kannst du?');
      await trigger.click();
      await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0);
      await expect(trigger).toHaveAttribute('data-phase', 'listening');
      const own = (await spoken(page))[0];
      // The recognizer of the window "hears" the assistant's own answer
      await page.evaluate((t) => {
        const r = (window as any).__srActive;
        r.onresult({ results: [[{ transcript: t }]] });
        r.onend();
      }, own);
      await expect(trigger).toHaveAttribute('data-phase', 'idle', { timeout: 9_000 });
      expect(chats).toHaveLength(1);
      expect((await spoken(page)).length).toBe(1);
    } finally {
      await srv.stop();
    }
  });

  test('follow-up window: a result that arrives after the window ran out is dropped', async ({ page }) => {
    const srv = await start({});
    try {
      await installSpeechStubs(page);
      await signIn(page, srv, 'Paula Eltern', '4321');
      const chats: string[] = [];
      page.on('request', (r) => {
        if (r.url().endsWith('/api/agent/chat')) chats.push(r.url());
      });
      const trigger = page.getByTestId('agent-trigger');
      await page.evaluate(() => ((window as any).__srHold = true));
      await say(page, 'Was kannst du?');
      await trigger.click();
      await expect.poll(() => page.evaluate(() => (window as any).__srStarts as number)).toBeGreaterThanOrEqual(2);
      // From here on the recognizer does not end when told to, so its result can still come in late
      await page.evaluate(() => ((window as any).__srNoEnd = true));
      await expect(trigger).toHaveAttribute('data-phase', 'idle', { timeout: 9_000 });
      await page.evaluate(() => (window as any).__srActive.onresult({ results: [[{ transcript: 'Tagesbriefing' }]] }));
      await page.waitForTimeout(500);
      expect(chats).toHaveLength(1);
      await expect(trigger).toHaveAttribute('data-phase', 'idle');
    } finally {
      await srv.stop();
    }
  });

  test('"Hört zu…" waits for the microphone, and shows anyway where the browser never reports it', async ({ page }) => {
    const srv = await start({});
    try {
      await installSpeechStubs(page);
      await signIn(page, srv, 'Paula Eltern', '4321');
      await page.evaluate(() => {
        (window as any).__srHold = true;
        (window as any).__srNoAudioEvent = true;
      });
      const trigger = page.getByTestId('agent-trigger');
      await trigger.click();
      await expect(trigger).toHaveAttribute('data-phase', 'listening');
      await expect(page.getByTestId('agent-status')).toHaveCount(0);
      await expect(page.getByTestId('agent-status')).toHaveText('Hört zu…', { timeout: 4_000 });
    } finally {
      await srv.stop();
    }
  });

  test('microphone refused: a short hint and a one-line field, the answer still arrives and is spoken', async ({ page }) => {
    const srv = await start({});
    try {
      await installSpeechStubs(page);
      await signIn(page, srv, 'Paula Eltern', '4321');
      await page.evaluate(() => ((window as any).__srError = 'not-allowed'));
      const trigger = page.getByTestId('agent-trigger');
      await trigger.click();
      await expect(page.getByTestId('agent-voice-hint')).toContainText('Mikrofon blockiert');
      await expect(page.getByTestId('agent-input')).toBeVisible();

      await page.getByTestId('agent-input').fill('Tagesbriefing');
      await page.getByTestId('agent-send').click();
      await expect(page.getByTestId('agent-toast-text')).not.toHaveText('', { timeout: 10_000 });
      await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(0);
    } finally {
      await srv.stop();
    }
  });

  test('no speech recognition in this browser: the trigger opens the one-line field', async ({ page }) => {
    const srv = await start({});
    try {
      await installSpeechStubs(page, { noRecognition: true });
      await signIn(page, srv, 'Paula Eltern', '4321');
      await expect(page.getByTestId('agent-input')).toHaveCount(0);
      await page.getByTestId('agent-trigger').click();
      await expect(page.getByTestId('agent-input')).toBeVisible();
      await expect(page.getByTestId('agent-voice-hint')).toContainText('nicht unterstützt');
      // A second tap closes it again
      await page.getByTestId('agent-trigger').click();
      await expect(page.getByTestId('agent-input')).toHaveCount(0);
    } finally {
      await srv.stop();
    }
  });

  test('screensaver: a quiet trigger (>= 48 px) under the profile pill; a tap there does not end the screensaver', async ({ page }) => {
    const srv = await start({});
    try {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await installSpeechStubs(page);
      await signIn(page, srv, 'Paula Eltern', '4321');
      await expect(page.getByTestId('agent-trigger')).toHaveCount(1);
      await expect(async () => {
        if (!(await page.getByTestId('palette-kiosk-action').isVisible())) await page.keyboard.press('Control+k');
        await page.getByTestId('palette-kiosk-action').click({ timeout: 2_000 });
      }).toPass({ timeout: 10_000 });
      const saver = page.getByTestId('screensaver-kiosk');
      await expect(saver).toBeVisible();

      // Still exactly one trigger, and it is the screensaver's own
      const trigger = saver.getByTestId('agent-trigger');
      await expect(trigger).toBeVisible();
      await expect(page.getByTestId('agent-trigger')).toHaveCount(1);
      const box = (await trigger.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(48);
      expect(box.height).toBeGreaterThanOrEqual(48);
      const pill = (await saver.getByTestId('screensaver-active-profile').boundingBox())!;
      expect(box.y, 'under the profile pill').toBeGreaterThanOrEqual(pill.y + pill.height - 1);

      await trigger.click();
      await expect(saver, 'the screensaver stays open').toBeVisible();
      await expect(trigger).toHaveAttribute('data-phase', /listening|idle/);
      expect(await page.evaluate(() => (window as any).__srStarts)).toBe(1);
    } finally {
      await srv.stop();
    }
  });

  test('screensaver without the agent: no trigger', async ({ page }) => {
    const srv = await start(undefined);
    try {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await installSpeechStubs(page);
      await signIn(page, srv, 'Paula Eltern', '4321');
      await expect(async () => {
        if (!(await page.getByTestId('palette-kiosk-action').isVisible())) await page.keyboard.press('Control+k');
        await page.getByTestId('palette-kiosk-action').click({ timeout: 2_000 });
      }).toPass({ timeout: 10_000 });
      await expect(page.getByTestId('screensaver-kiosk')).toBeVisible();
      await expect(page.getByTestId('agent-trigger')).toHaveCount(0);
    } finally {
      await srv.stop();
    }
  });

  for (const [name, viewport] of [
    ['wall display 1920x1080', { width: 1920, height: 1080 }],
    ['desktop 1440x900', { width: 1440, height: 900 }],
    ['iPad landscape 1180x820', { width: 1180, height: 820 }],
    ['iPad portrait 820x1180', { width: 820, height: 1180 }],
    ['iPhone 390x844', { width: 390, height: 844 }],
    ['short desktop 1280x640', { width: 1280, height: 640 }],
  ] as const) {
    test(`the trigger never covers a "+" button or the navigation: ${name}`, async ({ page }) => {
      const srv = await start({});
      try {
        await page.setViewportSize(viewport);
        await installSpeechStubs(page);
        await signIn(page, srv, 'Paula Eltern', '4321');
        const trigger = page.getByTestId('agent-trigger');
        await expect(trigger).toBeVisible();
        const t = (await trigger.boundingBox())!;
        expect(t.width).toBeGreaterThanOrEqual(44);
        expect(t.height).toBeGreaterThanOrEqual(44);

        // Everything it must keep clear of: the rail with its round "+", the shell's floating "+", the navigation
        // Exactly one trigger is on screen: in the header from 768 px up (Card Board), otherwise the floating one
        await expect(page.getByTestId('agent-trigger')).toHaveCount(1);
        const inHeader = await trigger.evaluate((n) => Boolean(n.closest('[data-testid="shell-header"]')));
        if (inHeader) {
          expect(viewport.width, 'header trigger only on wide viewports').toBeGreaterThanOrEqual(768);
          // Left of "Alle" / the avatars, in the right header group, nothing squeezed or clipped
          const first = page.locator('[data-testid="shell-profile-all"], [data-testid^="shell-profile-profile"]').first();
          if (await first.isVisible()) {
            const f = (await first.boundingBox())!;
            expect(t.x + t.width, 'trigger left of the first profile button').toBeLessThanOrEqual(f.x);
          }
          const gear = (await page.getByTestId('shell-toolbar-trigger').boundingBox())!;
          expect(gear.width, 'gear keeps its size').toBeGreaterThanOrEqual(44);
          expect(t.y).toBeGreaterThanOrEqual(0);
        }
        const others = page.locator(
          `.oh-daylight-fab, [data-testid="shell-fab"], [data-testid="classic-rail"], .oh-daylight-rail, [data-testid="shell-rail"], .card-rail${inHeader ? '' : ', [data-testid="shell-header"], [data-testid="shell-topbar"]'}`
        );
        const count = await others.count();
        for (let i = 0; i < count; i += 1) {
          const el = others.nth(i);
          if (!(await el.isVisible())) continue;
          const b = (await el.boundingBox())!;
          const overlap = t.x < b.x + b.width && t.x + t.width > b.x && t.y < b.y + b.height && t.y + t.height > b.y;
          expect(overlap, `trigger overlaps ${await el.evaluate((n) => n.className || n.tagName)}`).toBe(false);
        }
        // Stacked above the shell's floating "+" with air in between (when that button is on this view)
        const fab = page.locator('[data-testid="shell-fab"]').first();
        if (!inHeader && (await fab.isVisible())) {
          const f = (await fab.boundingBox())!;
          expect(t.y + t.height, 'trigger sits above the "+" button').toBeLessThanOrEqual(f.y - 8);
        }
        // The page's own controls under it stay reachable: a click at the centre of the trigger hits the trigger
        const hit = await page.evaluate(
          ([x, y]) => document.elementFromPoint(x, y)?.closest('[data-testid="agent-trigger"]') !== null,
          [t.x + t.width / 2, t.y + t.height / 2]
        );
        expect(hit).toBe(true);
        // Inside the viewport
        expect(t.x).toBeGreaterThanOrEqual(0);
        expect(t.y + t.height).toBeLessThanOrEqual(viewport.height);
      } finally {
        await srv.stop();
      }
    });
  }
});
