# CLAUDE.md — OneHome Architekturgedächtnis & Betriebsregeln

## 1. Projektziel, Stack & Design-System (Ist-Stand)
- **Produkt:** **OneHome** (*„… just another Family Hub“*) — selbstgehostetes Smart-Home-, Familien- und Haushalts-Dashboard.
- **Repository:** `https://github.com/thielnorman-git/OneHome` (lokal: `c:\Users\thiel\source\repos\network-pulse`).
- **Zielgeräte:** 15,6"-Touch-Wanddisplay (Kiosk-Browser), **iPad (Hoch- & Querformat)**, **iPhone (Mobile Safari / Homescreen-PWA)** und Desktop-Browser.
- **Zielplattform:** Raspberry Pi 5 (ARM64) unter Docker (`docker-compose.yml` + `docker-compose.linux-host.yml`, `network_mode: host`, Volume `onehome_onehome_data -> /app/data`, `HTTPS=true` als Standard im Update-Skript).
- **Tech-Stack (Ist-Stand):**
  - **Frontend:** React 19, TypeScript, Vite, TailwindCSS v4 (`src/` → `dist/`), `env(safe-area-inset-*)`, Touch-/Pointer-Kachelsortierung (`usePointerReorder.ts`).
  - **Backend:** Node.js, Express, TypeScript (`server/` → `dist-server/`), Port `3100`, REST-API + Live-Updates via SSE (`/api/events`).
  - **Shared:** `shared/types.ts`, `shared/profilePermissions.ts`, `shared/rewardsLogic.ts`.
  - **Persistenz:** Dateibasierte JSON-Speicherung in `DATA_DIR` (`/app/data`, umleitbar über `ONEHOME_DATA_DIR` in `server/dataDir.ts`) via `writeJsonAtomic` (`server/configStore.ts`). Produktiv-Dateien/-Ordner: `settings.json`, `profiles.json`, `hub.json`, `recipes.json`, `inventory.json`, `productCatalog.json`, `rewards.json`, `profile-sessions.json` (nur Token-Hashes), `history.json`, `transit-cache.json`, `webuntis-cache.json`, `certs/`, `motion/`, `recordings/`, `profile-avatars/`, `profile-backgrounds/`.
- **Design-System (verbindlich):** 5 Presets inkl. **Tageslicht Pastell** (`daylight_pastel`), entkoppelt von Hell/Dunkel/Auto (`data-theme`, `data-color-mode`, `.dark`) mit eigener Dark-Pastel-Palette, schiefergrauem aktivem Nav-Pill, kreisrundem Profilfoto + SVG-Fortschrittsring und Touch-Fokus (`>= 44x44px`). Kein Legacy-`.classic.tsx`-Code.

## 2. Arbeitsweisen & Agent-Regeln (verbindlich)
- **Direkt, sachlich, ingenieursmäßig:** Keine Floskeln, kein Überbau, keine Belehrungen. Schlanke, fokussierte Lösungen.
- **Konzept vs. Ist-Stand strikt trennen:** Immer klar unterscheiden, was real im Repo/auf dem Pi existiert und was nur Zielbild/Konzept ist.
- **Erst planen, wenn Bestehendes betroffen ist:** Sobald bestehende Module, Stores, API-Verträge oder UI-Flows berührt werden, erstelle zuerst einen kurzen Plan und benenne offene Fragen oder Risiken, bevor du Code änderst.
- **Stop-/Enthaltungsregel:** Wenn Anforderungen unklar, zu groß, widersprüchlich oder entscheidungsbedürftig sind: keinen Code ändern, nicht committen, stattdessen klar benennen, was fehlt.
- **Keine Fehlmuster fortschreiben:** Kopiere keine schwachen Muster aus bestehendem Code oder frühen Tests, wenn sie den Architekturregeln widersprechen.
- **Rechte & Grenzen technisch erzwingen:** Sicherheits- und Rechtegrenzen immer im Backend (Middleware, Rollen, Store-Guards) durchsetzen — niemals nur in der UI.
- **Architekturgedächtnis pflegen:** Aktualisiere diese `CLAUDE.md`, wenn sich Struktur, Grenzen oder Zielumgebungs-Regeln ändern.
- **Verifikation:** Erfolgsmeldungen immer durch echte Befehlsausführung (`npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`) belegen.
- **Testumgebung vor `main` (Abnahme-Gate bei tiefgreifenden Änderungen):**
  - Tiefgreifende Änderungen (UI-/Layout-Umbauten, neue Features, Auth/Security, Persistenz, Integrationen, Router-Struktur) werden **niemals direkt auf `main` committet**, sondern auf einem separaten Branch (`feat/<thema>` oder `beta`) umgesetzt.
  - Vor einem Merge nach `main` muss die Änderung nach erfolgreichem `npm run test:ci` in einer **isolierten Testinstanz** (separater Port, z. B. `PORT=3101`, und isolierte `ONEHOME_DATA_DIR` — niemals Produktiv-`data/`) zum manuellen Durchklicken bereitgestellt werden.
  - Erst nach expliziter Freigabe durch den Nutzer erfolgt der Merge/Commit auf `main`.

### Ziel-Workflow für autonomen Issue-Betrieb auf `beta` (Konzept / noch nicht aktiv)
- **Voraussetzungen vor Aktivierung:** (1) Aussagekräftige Test-Suite (`npm test` mit echten Logik-/Regressionstests), (2) durchgängige Build-/Deployment-Pipeline bis zur Zielumgebung, (3) Datenschutz-/Rollback-Leitplanken.
- **Zustandsfreier Ablauf:** Kein Agent-Framework, keine Warteschlange, keine eigene Status-DB; Zustand liegt im Issue-Tracker (Issues, Kommentare, Labels).
- **Rechte & Schutz:** `main` ist geschützt; Änderungen landen nur über Merge Request / Pull Request von `beta` nach `main`. Im Headless-Lauf (`claude -p --output-format json`) zwingend auf `subtype` und `is_error` prüfen, nur bei grünen Tests + Build auf `beta` pushen, Label auf `Claude needs review` setzen, Issues niemals schließen.
- **Headless-Sperren & Sprache:** `CLAUDE.md` (und falls vorhanden `CONTRIBUTING.md`) zuerst lesen; keine Änderungen an CI-/Deployment-Dateien (`Dockerfile`, `docker-compose*.yml`, `.gitlab-ci.yml`, `.github/workflows/*`) ohne expliziten Auftrag; `main` nicht anfassen. Issues auf Deutsch; Code, Kommentare und Conventional Commits auf Englisch.

## 3. Unverhandelbare Architektur-, Persistenz- & Sicherheitsgesetze
1. **Keine Destruktivität auf Produktivdaten:** Tests nutzen ausschließlich isolierte temporäre Verzeichnisse (`os.tmpdir()`). Bestehende Dateien in `./data` oder `/app/data` werden niemals gelöscht oder überschrieben.
2. **Atomares Schreiben:** Alle JSON-Schreibvorgänge laufen über `writeJsonAtomic` (`server/configStore.ts`).
3. **Secret-Schutz & Redaction (Zero-Overwrite-Garantie):**
   - `GET /api/settings` liefert niemals rohe Secrets (`hue.apiKey`, `boschSmartHome.clientKeyPem`, `boschSmartHome.systemPassword`, `bring.*`, `fritzBox.password`, verschachtelte `calendars[*]`-Credentials/OAuth-Tokens/WebUntis-Zugangsdaten) oder `adminPasswordHash` aus; Status wird über `configuredSecrets` signalisiert.
   - `PUT /api/settings` (strikt Admin-only) schützt bestehende Secrets inkl. verschachtelter `calendars[]`-Felder über `preserveExistingSecrets` vor dem Überschreiben durch `""`, Whitespace oder Platzhalter (`"***"`, `"••••••••"`, `"__REDACTED__"`).
   - `POST /api/settings/test` greift bei leeren/redigierten Feldern auf gespeicherte Secrets zurück.
4. **Rollenhierarchie & Least Privilege:** `admin` > `parent` > `member`. Serverseitige `403`-Absicherung bei Aufgaben-/Münzbearbeitung (`admin`-only), Profil-Zuweisungen, System-Updates (`isStrictAdminSession`) sowie Profilfoto-/Hintergrund-Uploads (nur `admin` oder eigenes Profil). Angemeldete Profile speichern ihr eigenes Dashboard-Layout über `PUT /api/overview-layout` (403 für Gäste), ohne Zugriff auf `PUT /api/settings`.
   - **Schreibrechte-Matrix (Single Source: `canEditDomain(profile, isAdmin, domain)` in `shared/profilePermissions.ts`, genutzt von Server und UI):** Admin darf alles, Gast ohne Profil nichts.
     - `canEditShopping`: Hub-Felder `shoppingList` und `inventory`, `/api/bring/reconcile` und `/sync`, `POST /api/shopping-list/from-recipe`, `POST /api/inventory/book`.
     - `canEditMeals`: Hub-Felder `mealPlan`, `mealCalendar`, `savedRecipes`, `POST /api/inventory/consume-recipe`.
     - `canEditInventory`: `POST`/`PUT`/`DELETE /api/inventory*`, `import-basics`, `POST`/`PUT`/`DELETE /api/catalog*`. Fehlt der Wert in alten Profilen, gilt `canEditShopping` (keine Rechteausweitung).
     - Hub-Gerätefelder (`knownDevices`, `manualDevices`, `deletedDeviceIds`, `ignoredDeviceIds`) und `familyProfiles`: nur mit Admin-Session.
     - Bring!-Kontoverwaltung (`/api/bring/connect`, `/disconnect`, `/lists`): nur Admin.
   - `PUT /api/hub` prüft jedes Feld **vor** jedem Schreibvorgang. Es zählt nur, was mitgeschickt wird und vom gespeicherten Stand abweicht; bei einem Verstoß kommt `403`, ohne dass irgendetwas geschrieben wird. Lesen bleibt über die Sichtbarkeit (`visibleModules`) geregelt.
   - **Admin-Rechte nur per Admin-Session (`session.isAdmin`):** Sie entstehen ausschließlich durch das Admin-Passwort und gelten nur für das Gerät mit dem `oh_admin_session`-Cookie. Weder ein gewähltes Profil (`canAccessAdmin`, `role: admin`; Header, Query, Cookie) noch die Admin-PIN verleihen sie. Sessions je Gerät (`server/adminSessions.ts`, In-Memory), Passwortwechsel beendet alle anderen. Neue Admin-Routen nutzen `requireAdminProfile`. Tests: `loginAsAdmin(srv, password)`.
    - **Profilrechte nur per Profil-Sitzung:** Der Server liest das Profil ausschließlich aus dem Cookie `oh_profile_session` (`server/profileSessions.ts`, persistiert als `profile-sessions.json`, nur SHA-256-Hashes, 30 Tage ohne Nutzung, wird bei Nutzung verlängert). `X-Active-Profile-Id`, `?profileId` und das alte `oh_active_profile` verleihen nichts; nennt der Header ein anderes Profil als die Sitzung, gilt die Anfrage als Gast. `POST /api/session/profile` verlangt bei Profilen mit PIN die PIN.
    - **PIN-Sperre (`server/pinGuard.ts`):** je Profil nach 5 Fehlversuchen 5, dann 15, dann 60 Minuten (`429`, gilt auch für `verify-pin`). Eine PIN-Änderung hebt die Sperre auf und beendet die Sitzungen des Profils auf anderen Geräten.
    - **Sperre für das Admin-Passwort (`server/routes/authRouter.ts`):** gleiche Staffel wie bei den PINs (`429`, `code: admin_locked`), ein gemeinsamer Zähler für `/api/admin/auth/unlock` und `/password`, global statt je Gerät, In-Memory (Neustart hebt die Sperre auf). Bestehende Admin-Sessions bleiben unberührt. Tests: `tests/api/admin-login-limit.api.test.ts` (eigene Serverinstanz).
    - **`admin`/`parent` ohne PIN haben nur Mitgliederrechte** (`restrictPinlessProfile` in `shared/profilePermissions.ts`, Server und UI). Ihre erste PIN setzt nur eine Admin-Session. Tests: `loginAsProfile(srv, id, pin)`.
5. **Authentifizierung & iOS-Safari-LAN-Regel:** `crypto.scrypt` für Passwörter/PINs (mit Legacy-SHA-256-Upgrade auf `scrypt$v1$`); `HttpOnly`-, `SameSite=Lax`-Cookies (`oh_admin_session`, `oh_profile_session`). `Secure` nur bei echtem HTTPS (`req.secure` oder `x-forwarded-proto === 'https'`), damit iPhone/iPad Safari im lokalen HTTP-Heimnetz eingeloggt bleiben.
6. **SSRF-, RCE- & XSS-Schutz:** `lanProxy.ts` erlaubt nur private Ziel-Ranges ohne Weiterleitung von Session-Cookies; `ffmpegPath`/Kamera-Aufrufe ohne Shell-Interpolation; OAuth-Callbacks mit `state`-Validierung und Output-Escaping.
7. **UI-/Domain-Schutzregeln:**
   - **Dialog-Schutz:** Modals schließen **nicht** per Klick auf das Backdrop-Overlay.
   - **Mediaplayer (`MediaPlayerView.tsx`):** Strikte Spotify-Profil-Isolation (keine Fallbacks auf fremde Accounts) und Single-Stream-Exklusivität — nicht leichtfertig refactoren.
   - **Kalender & Smart Home:** Durchgängiger ISO-8601-Wochenstart Montag (Mo–So); Home Assistant komplett ausgeblendet, solange nicht `enabled + url + token` gesetzt; LAN-Scanner strikt auf physisches CIDR-Subnetz begrenzt.
   - **Dashboard-Grid:** `S` (`md:col-span-4`), `M` (`md:col-span-6`), `L` (`md:col-span-12`) mit `aria-pressed` und `data-widget-size`; auf iPhone 1-spaltig ohne horizontales Überlaufen. Keine Google-Workspace-Integrationen (nur standardmäßiges Google Calendar OAuth/ICS).
   - **Code-Ausgaben:** Immer vollständig ohne Platzhalter; bestehende Kommentare beibehalten.

## 4. Integrationen, Workarounds & Betriebshinweise
- **Google Calendar OAuth (`server/googleCalendar.ts`):** Lese-/Schreib-Scope, deduplizierter Auto-Refresh, `createGoogleCalendarEvent`, öffentlicher `.ics`-Fallback für Feiertage. **Workaround für selbstsigniertes HTTPS:** `/api/google/oauth/callback` liefert das Ergebnis per `postMessage` **und** `localStorage` (`np_google_oauth_result` + `nonce`-Deduplizierung), da `window.opener` bei Cross-Origin-Redirects teils `null` ist.
- **Bosch Smart Home Controller:** Lokale mTLS-Verbindung (`192.168.1.177`, Ports `8444`/`8446`, `clientId`, `clientCertPem`, `clientKeyPem`); benötigt zwingend `network_mode: host` im Docker-Container.
- **Philips Hue / FRITZ!Box / Bring! / WebUntis / Open-Meteo / BVG-VBB:** Lokale Hue Bridge (`192.168.1.100`), FRITZ!Box & LAN-Scanner (`trustedMacs`, `deviceOverrides`), Bring! (`listName: "OneHome"`), WebUntis-Cache, Open-Meteo Wetter, BVG/VBB ÖPNV.
- **Bring! (`server/recipesBring.ts`, `/api/bring/*`):**
  - Verbindungsstatus kommt ausschließlich serverseitig über `configuredSecrets.bringConnected` (`isBringConnected()` in `configStore.ts`). Das Frontend leitet ihn **nie** aus `bring.*`-Secrets ab, denn die sind für Nicht-Admins redigiert (Ursache des P1-Bugs).
  - Rechte: `/connect`, `/disconnect`, `/lists` nur für Admins; `/reconcile` und `/sync` für Admin oder Profile mit `canEditShopping` (sonst `403`).
  - Erneuerte/rotierte Tokens werden über `persistBringAuthIfChanged` **immer** gespeichert, auch wenn die Anfrage danach scheitert.
  - Sync-Fehler gehen dedupliziert ins In-App-Log **und** nach stdout (`[bring] … failed`), sind also in `docker logs` sichtbar. `logEvent` allein schreibt nur in den In-Memory-Log.
  - Parallele Reconciles teilen sich einen laufenden Durchlauf (kein stilles No-op mehr).
  - **Listenauswahl (Admin, `SettingsView.tsx` und Modal in `ShoppingListView.tsx`):** Listen kommen über `/api/bring/lists` mit den gespeicherten Tokens; E-Mail/Passwort gehen nur neu eingegeben an `/connect`. Eine Auswahl speichert der Server sofort (nicht erst über „Speichern“), Fehler werden sichtbar angezeigt.
  - **Bring!-Sitzung gehört dem Server:** `PUT /api/settings` übernimmt `accessToken`, `refreshToken` und `userUuid` nie aus dem Payload (`preserveExistingSecrets`); nur `/api/bring/*` setzt sie. Ein Settings-Import stellt die Bring!-Anmeldung deshalb nicht wieder her. Nach Kontoänderungen übernehmen Formular und App-State die Serverantwort (`src/bringSettings.ts`).
  - `ONEHOME_BRING_API_BASE` (nur per Umgebungsvariable) leitet die Bring!-API um, ausschließlich für Tests/Testinstanzen mit lokalem Mock (`tests/helpers/mockBringServer.ts`).
- **Docker In-App-Update (`server/systemUpdate.ts`):** Container kennen ihren Commit über `ARG/ENV BUILD_COMMIT` (steht am Ende der Runner-Stufe, damit ein neuer Commit den Layer-Cache nicht verwirft); ohne Variable gilt der git-HEAD beim Serverstart. `POST /api/system/update` schreibt nur `data/.update-requested`, der Host-systemd-Watcher (`scripts/host-update-watcher.sh`, Intervall 5 s) führt außerhalb des Containers `HTTPS=true ./scripts/update-rpi.sh --prune` aus (Heartbeat `.update-worker-ready`, während des Laufs `.update-running`, Ergebnis `.update-last-result.json` mit `logTail` bei Fehlern, nur für Admin-Sessions sichtbar).
  - **Erfolg heißt „neuer Commit läuft“, nicht „Server antwortet“:** `/api/health` liefert `commit`; `update-rpi.sh` endet nur dann mit Exit 0. Der Dialog pollt `GET /api/system/update-progress` (ohne GitHub-Aufruf, ohne Session) und lädt erst bei neuem Commit oder neuem Ergebnis neu (`src/updateProgress.ts`, Zeitlimit 30 min).
  - Änderungen an `host-update-watcher.sh` wirken auf dem Pi erst nach `sudo systemctl restart onehome-updater`.
  - `ONEHOME_GITHUB_API_BASE` (nur Umgebungsvariable) leitet die Update-Prüfung auf einen lokalen Mock um und schaltet `git fetch` ab, ausschließlich für Tests/Testinstanzen.
- **Windows-Dev-Umgebung:** Shell-Skripte in `scripts/` zwingend mit LF-Zeilenenden und `git update-index --chmod=+x` halten.

## 5. Testumgebung & Bekannte Stolpersteine
- **Vitest (`vitest.config.ts`):** `npm test` (15 Dateien, 100 Tests; u. a. `system-update.api.test.ts` 5 mit GitHub-Mock, `updateProgress.test.ts` 6, `bring-lists.api.test.ts`, `bringSettings.test.ts`, `admin-login-limit.api.test.ts`, `profile-session.api.test.ts`, `profileSessions.test.ts`, `admin-session.api.test.ts`, `adminSessions.test.ts`, `profilePermissions.test.ts` 6, `persistence.regression.test.ts` 7, `core-flows.api.test.ts` 7, `security-and-persistence.regression.test.ts` 16, `bring-sync.api.test.ts` 4, `hub-permissions.api.test.ts` 7 — Schreibrechte-Matrix aus §3.4), `fileParallelism: false`, `testTimeout: 25_000`. API-Tests laufen gegen den echten Express-Subprozess (`tests/helpers/testServer.ts`) in `os.tmpdir()/onehome-test-*`. `startIsolatedServer` setzt `ONEHOME_DATA_DIR` immer explizit auf das Temp-Verzeichnis und akzeptiert zusätzliche Variablen über `env`.
- **Playwright (`playwright.config.ts`):** `npm run test:e2e` (7 Dateien, 24 Tests; `system-update.spec.ts` mit #19/#20 (Update-Dialog, alle Update-Routen gemockt); `bring-sync.spec.ts` mit #18 (Listenauswahl in den Admin-Einstellungen); `dashboard-tab-strip.spec.ts` mit #14/#15 (Schnellzugriffsleiste nur 768-1199 px), `profile-session.spec.ts` mit #16/#17, `admin-session.spec.ts` mit #12/#13, `tests/e2e/kiosk-exit.spec.ts` mit K1–K5 (1920×1080, Touch; zwei eigene Serverinstanzen, mit und ohne Admin-PIN); `tests/e2e/core-flows.spec.ts` mit 8 seriellen Tests inkl. Grid Sizing #8 und Chefkoch-Paginierung & Rezept-Vorschau-Dialog #9; `tests/e2e/bring-sync.spec.ts` mit eigener Serverinstanz + Bring!-Mock: #10 Bring!-Sync für Nicht-Admin-Profil, #11 reine Leseansicht für ein Profil ohne Bearbeitungsrechte (Lina, PIN 1234)), `workers: 1`. `npm run test:ci` führt `typecheck && test && build && test:e2e` aus.
- **Bring!-Tests:** niemals gegen die echte Bring!-API. Immer `startMockBringServer()` + `env: { ONEHOME_BRING_API_BASE }` verwenden; der Mock simuliert widerrufene Access-Tokens und Single-Use-Refresh-Rotation.
- **Stolpersteine (unbedingt beachten):**
  1. **E2E braucht aktuelles `dist/`:** `startIsolatedServer({ serveDist: true })` serviert das gebaute Frontend aus `dist/` — vor `npm run test:e2e` immer `npm run build` ausführen.
  2. **Top-Level-Pfadauflösung in Stores:** Unit-Tests, die `ONEHOME_DATA_DIR` wechseln, benötigen zwingend `vi.resetModules()` + dynamischen `import(...)`.
  3. **Serielle E2E-Abhängigkeit (`test.describe.serial`):** Die 8 Core-Flow-Tests teilen sich eine Server-Instanz; ein früher Fehler bricht Folgetests ab.
  4. **E2E-Mocks:** `/api/weather` und `/api/recipes/chefkoch/*` werden per `page.route` gemockt; unvollständige `/api/weather`-Mocks crashen `WeatherWidget`.
  5. **Windows-Teardown & Symlinks:** Server-Lifecycle läuft über `beforeAll`/`afterAll` (kein Playwright-`webServer`); `dist/`-Junction hat `fs.cp`-Fallback bei `EPERM`.

## 6. Aktueller Ist-Stand bei Übergabe & Offene Baustellen
- **Branch, Commit-Hash & `git status`:**
  - **Aktiver Branch:** `main` (`remotes/origin/HEAD -> origin/main`, `remotes/origin/main`; kein `beta`-Branch angelegt). `feat/bring-sync-fix` (P1-Fix `95f5065` + Schreibrechte `1490490`) wurde nach Abnahme auf der Testinstanz (Port 3101) per Merge-Commit nach `main` übernommen und lokal gelöscht.
  - **Stand vor dem Merge:** `15acc71` — `feat(ux): add profile reordering, Chefkoch pagination (24+ results) & recipe preview dialog`. Die Check-Ergebnisse unten beziehen sich noch auf diesen Commit; den aktuellen Stand siehe §5 (81 Vitest-, 21 Playwright-Tests).
  - **`git status` bei Übergabe:** Sauberer Working Tree vor Erstellung von `CLAUDE.md` — keine lokal modifizierten Dateien in `src/components/` mehr vorhanden (nach Übergabe-Vorbereitung liegt ausschließlich `CLAUDE.md` als untracked Datei vor).
- **Verifizierte Check-Ergebnisse (ausgeführt auf `15acc71`):**
  - `npm run typecheck`: **PASS** (Exit `0`; `tsc --noEmit && tsc -p tsconfig.server.json --noEmit`).
  - `npm test`: **PASS** (Exit `0`; Vitest v5.1.2, **4/4 Test-Dateien**, **32/32 Tests** in `9.35s`: `tests/api/security-and-persistence.regression.test.ts` 15, `tests/api/core-flows.api.test.ts` 7, `tests/unit/persistence.regression.test.ts` 7, `tests/unit/profilePermissions.test.ts` 3).
  - `npm run build`: **PASS** (Exit `0`; `tsc -p tsconfig.server.json && vite build`, 1638 Module in `7.50s`; `dist/index.html` 1,53 kB, `dist/assets/index-*.css` 142,25 kB, `dist/assets/index-*.js` 1.396,13 kB).
  - `npm run test:e2e`: **PASS** (Exit `0`; Playwright Chromium, **8/8 serielle Tests** in `tests/e2e/core-flows.spec.ts` in `26.4s`, `workers: 1`).
- **Infrastruktur & Pipeline (vorhanden vs. fehlend):**
  - **Vorhanden:** `Dockerfile` (`node:22-alpine`), `docker-compose.yml`, `docker-compose.linux-host.yml`, `.github/workflows/ci.yml` (aktuell Node 20, Jobs `verify` mit `typecheck`/`test`/`build` und `docker`-Image-Build-Check, noch ohne Playwright-E2E), `docs/github-actions-ci.yml`, `vitest.config.ts`, `playwright.config.ts`, `scripts/` (`host-update-watcher.sh`, `install-host-updater.sh`, `install-rpi.sh`, `sync-github.ps1`, `sync-github.sh`, `update-rpi.sh`).
  - **Fehlend:** `CONTRIBUTING.md`, `beta`-Branch (für späteren autonomen Issue-Workflow).
- **Offene Bugs, Lücken & nächste Aufgaben (Priorisiert):**
  1. **P1-Bug — Bring!-Liste (abgenommen auf 3101, nach `main` gemergt; Pi-Rollout und Live-Check offen):** Ursache: `ShoppingListView` leitete „verbunden“ aus den Bring!-Secrets ab, die `GET /api/settings` für Nicht-Admins redigiert. Die Sync-Buttons verschwanden, stattdessen kam der Anmeldedialog. Fix: serverseitiges Flag `configuredSecrets.bringConnected`, Rechteprüfung auf `/api/bring/*`, Token-Persistenz auch im Fehlerfall, Logging nach stdout, Hub-Aktualisierung nach Server-Syncs. Nach Merge auf dem Pi ausrollen und live prüfen.
     - Zweiter Commit auf demselben Branch: Schreibrechte serverseitig (Matrix in §3.4, neues Recht `canEditInventory`). Profile ohne Bearbeitungsrecht bekommen eine reine Leseansicht in Einkaufsliste, Katalog, Warenbestand und Rezept-Buttons. Bring!-Kontobutton nur noch für Admins.
     - Abnahme-Hinweis: „Mit Bring! anmelden“ bei Paula auf 3101 war kein Code-Fehler. Ein Admin hatte in der Testinstanz „Trennen“ geklickt (In-App-Log „Disconnected Bring! account“), danach waren alle Bring!-Felder leer.
  1a. **Folge-Branch (nicht umgesetzt) — Bring!-Sync-Architektur / Source of Truth:** ereignisbasierter Abgleich statt Voll-Reconcile. Am Handy in Bring! eingetragene Artikel dürfen von OneHome **niemals** gelöscht werden; strikte Trennung zwischen Einkaufsliste und Warenbestand (Abhaken in Bring! ≠ automatische Buchung ohne klare Regel). Löst zugleich Punkt 3 (Reconcile-Race).
  1b. **Folge-Branch (nicht umgesetzt) — Einkaufslisten-Vorschläge für Kinder (`canEditShopping: false`):** Kinder können Artikel vorschlagen (eigener Status, z. B. `suggested`, eigene Route mit serverseitiger Prüfung; nicht über `PUT /api/hub`). Eltern und Admins lassen Vorschläge zu oder verwerfen sie. Vorschläge gehen erst nach der Freigabe an Bring!.
  1c. **Folge-Branch (nicht umgesetzt) — Urheber-Anzeige an Einkaufslisten-Einträgen:** Jeder Eintrag zeigt, wer ihn hinzugefügt hat (z. B. `Milch · Papa`, `Lutsch · Lina`).
     - Ist-Stand: `ShoppingItem.createdByProfileId`/`createdByName` existieren, werden aber vom Client gesetzt und nur teilweise angezeigt (offene Einträge in `ShoppingListView`).
     - Offen: Urheber serverseitig aus der Session setzen (nicht dem Client vertrauen), Anzeige einheitlich in allen Ansichten (inkl. erledigt und Dashboard-Widget), Umgang mit aus Bring! importierten Artikeln (z. B. „Bring!“ als Quelle).
  1d. **Bugfix Kiosk-Exit (nach `main` gemergt, `4406a9d`):**
     - Ursache: Profile ohne `canExitKiosk` hatten ohne Admin-Profil mit PIN keinen Ausweg. Der Hinweis lag in der im Kiosk-Modus versteckten Oberfläche (`opacity 0.02`, `-z-10`), eine aktive Admin-Session wurde ignoriert, und der erste Klick auf die ausgeblendete Steuerleiste blendete sie nur ein (`inert`).
     - Fix: Hinweis und Admin-Passwortdialog werden außerhalb der versteckten Oberfläche gerendert. Admin-Passwort als Fallback ohne Admin-PIN (auch beim Abmelden des Profils im Kiosk; ohne eingerichtetes Admin-Passwort wird kein Setup-Dialog angeboten). Aktive Admin-Session darf immer beenden. Die Steuerleiste blendet nur noch aus und bleibt bedienbar.
     - `canExitKiosk` bleibt ein reines UI-Recht (Kiosk-Zustand liegt nur im `sessionStorage`, keine Serverroute).
     - Bekannte Restlücken (nicht in diesem Branch): Wechsel im Kiosk zu einem Profil ohne PIN mit `canExitKiosk` umgeht die Sperre; Gast ohne Profil darf den Kiosk immer verlassen.
  1e. **Profil-PIN serverseitig erzwungen (nach Abnahme auf 3101 nach `main` gemergt; Pi-Rollout offen, vorher allen `admin`/`parent`-Profilen eine PIN geben):** Profilrechte hängen an einer serverseitig geprüften Sitzung, siehe §3.4.
     - **Token-Leak über `POST /api/session/profile` (nach `main` gemergt, `a0ade12`):** `keepAdmin` gilt nur noch bei gültigem Admin-Cookie der Anfrage (`hasValidAdminCookie` in `server/profileStore.ts`). Nur der Inhaber der Admin-Session kann sie über diese Route behalten oder beenden.
      - **Admin-Rechte am Profil (nach `main` gemergt, `a1664b2`):** `requireAdminProfile`, `GET /api/settings` und alle Admin-Pfade verlangen die eigene Admin-Session, siehe §3.4.
      - **Offen:** Profile ohne PIN kann jeder im LAN wählen (Mitgliederrechte).
      - **Versuchslimit Admin-Passwort (nach Abnahme auf 3101 nach `main` gemergt, `1bca6f7`; Pi-Rollout offen):** siehe §3.4. Bewusster Kompromiss: Jeder im LAN kann die Admin-Anmeldung durch Fehlversuche zeitweise blockieren.
     - **Bring!-Listenauswahl für Admins (nach Abnahme auf 3101 mit Bring!-Mock nach `main` gemergt, `990bbcd`; Pi-Rollout und Live-Check mit echtem Bring!-Konto offen):** siehe §4.
     - **Bring!-Tokens bei `PUT /api/settings` geschützt (nach `main` gemergt, `a2de4d4`; Abnahme per `npm run test:ci`; Pi-Rollout offen):** siehe §4.
  1f. **Bugfix In-App-Update (Branch `fix/in-app-update`; Abnahme, Merge und Pi-Rollout offen):**
     - Ursache: Der Dialog lud nach 24 s neu, sobald `/api/health` antwortete, also noch während der alte Container lief; der Watcher prüfte nur alle 30 s. Fehler und laufende Builds waren nicht sichtbar.
     - Fix: siehe §4 „Docker In-App-Update“.
     - Rollout auf dem Pi: erstes Update per Terminal (`./scripts/update-rpi.sh --prune`), danach `sudo systemctl restart onehome-updater`.
  2. **Security — `GET /api/settings` liefert Admins Klartext-Secrets (eigener Branch):** `sanitizeSettingsForClient(…, isAdmin=true)` leert nur `adminPasswordHash`; Hue-Key, Bosch-PEM, Bring!-Passwort/Tokens, Kalender-Credentials usw. gehen im Klartext an Admin-Clients (Widerspruch zu §3.3). `POST /api/bring/connect` gibt außerdem `bring` inkl. Secrets zurück. Fix erfordert Anpassung der Einstellungs-UI (Platzhalter + `configuredSecrets`), daher separat.
  3. **Bekanntes Rennen beim Bring!-Reconcile (vorbestehend):** `runBringAutoReconcileOnce` liest `currentHubData.shoppingList` vor den Netzwerkaufrufen und speichert danach `nextList`. Ein `PUT /api/hub` in diesem Fenster (z. B. neu hinzugefügter Artikel) kann überschrieben werden. Lösung: Merge gegen den aktuellen Stand oder eine Sperre für Einkaufslisten-Schreibzugriffe.
  4. **Test- & CI-Härtung:**
     - E2E #11 (`bring-sync.spec.ts`) entflaken: der PIN-Dialog ist gelegentlich nach 5 s noch offen (auch ohne die Änderungen aus `fix/admin-session-leak` reproduziert; Ursache ungeklärt).
     - `.github/workflows/ci.yml` auf Node 22 angleichen (wie `Dockerfile`) und Playwright-E2E ergänzen; doppelte `docs/github-actions-ci.yml` abgleichen; verwaiste `tests/helpers/startE2eServer.ts` entfernen.
     - Visuelle E2E-Prüfung für `PUT /api/profiles/reorder` im `ProfileSwitcher` ergänzen.
  5. **Raspberry-Pi-Rollout & Live-Check:** `./scripts/update-rpi.sh --prune` & einmalig `./scripts/install-host-updater.sh` ausführen; Google-Kalender einmalig für Schreib-Scope neu verbinden; Live-Check auf 15,6"-Display, iPad und iPhone.
  6. **Kleinigkeiten:** Pastell- vs. Classic/Swiss-Kopfzeile (Avatar-Klick) ggf. angleichen; 3 unbenutzte Symbole in `MediaPlayerView.tsx` nur bei bewusstem Mediaplayer-Touch aufräumen.
