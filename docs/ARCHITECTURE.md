# OneHome (`... just another Family Hub`) — Architektur & Konfiguration

## 1. Systemarchitektur

```mermaid
flowchart LR
  UI["React 19 + Vite + Tailwind v4 Frontend"] <-->|REST API + Live SSE /api/events| API["Express + TypeScript Backend (:3100)"]
  API --> DATA["Persistenz (/app/data: settings, hub, profiles, rewards, recipes, profile-backgrounds)"]
  API --> LAN["LAN Discovery (CIDR-gefiltertes ARP, mDNS, SSDP, TCP Port-Probe)"]
  API --> SH["Smart Home (Philips Hue CLIP v2, Bosch SHC mTLS, Home Assistant wenn aktiv)"]
  API --> CAL["Kalender & WebUntis (Google OAuth2 Auto-Refresh + Public ICS Fallback, CalDAV, WebUntis)"]
  API --> EXT["Externe Dienste (Open-Meteo, Chefkoch, Bring!, BVG/VBB, Radio Browser, Spotify/YouTube)"]
```

## 2. Verzeichnisstruktur

| Pfad | Aufgabe |
|---|---|
| `shared/types.ts` / `shared/profilePermissions.ts` | Gemeinsame TypeScript-Modelle & Rollen-/Berechtigungslogik (`admin` > `parent` > `member`) |
| `shared/rewardsLogic.ts` | Aufgaben-Zuweisungen (`assignedUserIds`, `individual` vs. `first_wins`), ISO-8601-Wochenlogik (Mo–So), 5-Tage-Streak & Schatztruhen |
| `server/index.ts` | Composition Root: lädt den Zustand, verdrahtet Dienste und Router in Montage-Reihenfolge, liefert das gebaute Frontend aus |
| `server/context.ts` / `server/middleware/` | Gemeinsame Typen (`AppState`, `AppContext`), Session-Guards und Verlängerung der Profil-Sitzung |
| `server/lib/` | Zustand laden (`appState.ts`), HTTP(S)-Server mit Zertifikat, WS-Upgrade und Shutdown (`httpServer.ts`), Dienste (`createX(ctx, deps)`: SSE, Scan, Automationen, Bring!-Sync, Hue-Live) und reine Helfer |
| `server/routes/` | Alle Express-Router. System: `systemRouter`, `calendarRouter`, `devicesRouter`, `mediaRouter`, `camerasRouter`, `lanProxyRouter`, `settingsWeatherRouter`, `smartHomeRouter`, `transitRouter`, `authRouter`. Haushalt: `hubRouter`, `rewardsRouter`, `todosRouter`, `profilesRouter`, `recipesRouter`, `shoppingRouter`, `shoppingSuggestionsRouter` |
| `server/atomicFile.ts` / `server/dataDir.ts` | Atomares JSON-Schreiben (Temp-Datei + Rename mit File-Queue) & zentraler Datenpfad (`ONEHOME_DATA_DIR`) |
| `server/configStore.ts` | Laden & atomares Speichern von `data/settings.json` inkl. Redaktion sensibler Felder für Nicht-Admins |
| `server/hubStore.ts` / `server/profileStore.ts` | Laden & atomares Speichern von `data/hub.json` & `data/profiles.json` (`profiles.json` als Single Source of Truth, `scrypt$v1$`-PIN-Hashing) |
| `server/discovery.ts` | Physische LAN-Subnetz-Erkennung (`detectLocalNetwork`, `parseCidr`, `isIpInCidr`) & strikt CIDR-gefilterter LAN-Scan |
| `server/integrations.ts` / `server/boschSmartHome.ts` | Philips Hue (CLIP v2 SSE + Szenen), Bosch SHC mTLS, strikt aktiv-geprüftes Home Assistant (`isHomeAssistantConfigured`) |
| `server/calendars.ts` / `server/googleCalendar.ts` | Deduplizierter Google OAuth2 Token-Refresh + Persistenz, öffentlicher ICS-Fallback, CalDAV, RRULE (Mo–So) & WebUntis |
| `server/spotify.ts` / `server/youtube.ts` | Strikt profilisolierte Spotify- & YouTube-Bibliotheken/Suche |
| `server/recipesBring.ts` / `server/inventoryMatch.ts` | Chefkoch-Import, Bring!-Sync & Vorrats-Bestandsabzug bei „Erledigt“ |
| `server/cameras.ts` / `server/weather.ts` / `server/transitSocial.ts` | RTSP fMP4-Hub + Motion Detection + Aufnahmen-Retention (`pruneCameraRecordings`), Open-Meteo Wetter, BVG/VBB Live-API & ÖPNV-Feeds |
| `src/App.tsx` | Einheitliche Haupt-Shell (`SwissLayout`), aufgeräumte Kopfzeile, OneHome-Logo-Update-Trigger, Kiosk-Schutz & persistenter Media-Host |
| `src/theme.ts` / `src/index.css` | Theme-System für alle **5 Design-Presets** (`default`, `daylight_pastel`, `kiosk_high_contrast`, `warm_family_soft`, `compact_dense`) + `light` / `dark` / `system`, 15,6"-/Tablet-/iPhone-Responsive, Touch-Mindestgrößen & Safe-Areas |
| `src/components/ui/Dialog.tsx` | Zentrale, barrierefreie `<Dialog>`-Basis (`role="dialog"`, `aria-modal`, Fokus-Trap, `Escape`-Schließen, Fokus-Rückgabe) |
| `src/hooks/usePointerReorder.ts` | Touch-, Pen- & Maus-kompatible Kachel-Sortierung über Pointer Events (`touch-action: none` am Handle) |
| `src/components/` | Modulare Ansichten (`OverviewView`, `SmartHomeView`, `CalendarsView`, `TimetablesView`, `TodoListsView`, `MealsRecipesView`, `PantryShoppingView`, `ShoppingListView`, `FamilyProfilesView`, `RewardsAdminView`, `MyProfileView`, `MediaPlayerView`, `KioskView`, `AdminCenterView`, `SettingsView`, `SystemUpdateModal`) |
| `tests/` & `docs/github-actions-ci.yml` | Automatisierte Test-Suite (`tests/unit/`, `tests/api/` mit Vitest + Supertest, `tests/e2e/` mit Playwright) sowie CI-Workflow-Vorlage |

## 3. Persistenz & Datensicherheit (`data/` bzw. `/app/data`)

- `data/settings.json`: Integrationen, Admin-Passwort-Hash (`scrypt$v1$` mit Salt, abwärtskompatibles Upgrade für SHA-256), Bosch mTLS Zertifikate, Kalender-Quellen & erneuerte OAuth-Tokens, Design-Preset (`designPreset`), Farbmodus (`colorMode`), Kiosk-/Dashboard-Layouts, Sprache (`de`/`en`).
- `data/hub.json`: Essenskalender (`mealCalendar`), Einkaufsliste, Vorrat (`pantry`), To-Do-Listen (`todoLists`), Geräte-/Inventarlisten & Medien-Favoriten (`mediaPresets`).
- `data/profiles.json`: Single Source of Truth für Familienprofile, Rollen (`admin` / `parent` / `member`), `scrypt$v1$`-PIN-Hashes, Berechtigungen sowie Avatar-/Hintergrundfoto-URLs.
- `data/profile-avatars/` & `data/profile-backgrounds/`: Hochgeladene Profilbilder und Hintergrundfotos.
- `data/rewards.json`: Punktekonten, 5-Tage-Streaks, Schatztruhen & Gutscheine (defekte Dateien werden als `.corrupt.<ts>` gesichert statt still überschrieben).
- `data/recipes.json`, `data/history.json`, `data/transit-cache.json`, `data/webuntis-cache.json`, `data/certs/`, `data/motion/`, `data/recordings/`: Weitere Laufzeit- und Cache-Daten (Kamera-Aufnahmen mit automatischer Retention-Bereinigung über `ONEHOME_RECORDING_MAX_AGE_DAYS`, `ONEHOME_RECORDING_MAX_FILES`, `ONEHOME_RECORDING_MAX_TOTAL_MB`).

## 4. Wichtige API-Endpunkte

- **System & Updates**: `GET /api/health`, `GET /api/snapshot`, `GET /api/events` (SSE), `GET /api/system/update-status`, `GET /api/system/update-progress`, `POST /api/system/update` *(nur Admin, `403` sonst)*
- **Admin & Einstellungen**: `GET /api/admin/auth/status`, `POST /api/admin/auth/unlock`, `GET/PUT /api/settings`, `GET/PUT /api/hub`, `GET /api/admin/todo-lists`
- **Familienprofile & Hintergrundfotos**: `GET/POST /api/profiles`, `PUT/DELETE /api/profiles/:id`, `PATCH /api/profiles/:id/personal`, `POST /api/profiles/:id/verify-pin`, `POST/DELETE /api/profiles/:id/background`, `GET /api/profile-backgrounds/:filename`
- **Aufgaben & Belohnungen**: `POST /api/todos/:listId/items/:itemId/complete|approve|reject|reopen`, `GET/PUT /api/rewards/*`
- **Smart Home, Kalender & Alltag**: `POST /api/smarthome/:id/action`, `POST /api/hue/scenes/:id/activate`, `POST /api/calendars/sync`, `GET /api/weather`, `GET /api/transit`, `POST /api/recipes/chefkoch/*`, `POST /api/bring/*`
- **Medien (profilisoliert)**: `GET /api/media/search`, `GET /api/spotify/library`, `GET /api/youtube/library`
