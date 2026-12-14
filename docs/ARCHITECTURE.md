# OneHome (`... just another Family Hub`) — Architektur & Konfiguration

## 1. Systemarchitektur

```mermaid
flowchart LR
  UI["React 19 + Vite + Tailwind v4 Frontend"] <-->|REST API + Live SSE /api/events| API["Express + TypeScript Backend (:3100)"]
  API --> DATA["Persistenz (/app/data: onehome.db (SQLite), certs, Bilder, Aufnahmen)"]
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
| `server/db/` | SQLite-Persistenz: Verbindung (`connection.ts`), Schema-Migrationen (`schema.ts`), Lese-/Schreibfunktionen (`repo.ts`), einmaliger JSON-Import (`autoImport.ts`), Export zurück nach JSON (`exporter.ts`, `npm run db:export`), Mojibake-Reparatur (`repair.ts`, `npm run db:repair`, siehe README) |
| `server/atomicFile.ts` / `server/dataDir.ts` | Atomares Schreiben von Dateien (Temp-Datei + Rename mit File-Queue) & zentraler Datenpfad (`ONEHOME_DATA_DIR`) |
| `server/configStore.ts` | Laden & Speichern der Einstellungen (Tabelle `settings`), Schutz bestehender Secrets beim Speichern |
| `server/hubStore.ts` / `server/profileStore.ts` | Haushaltsdokument & Familienprofile aus `onehome.db` (Profil-Tabelle als Single Source of Truth, `scrypt$v1$`-PIN-Hashing) |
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

Alle Anwendungsdaten liegen in einer SQLite-Datenbank, `data/onehome.db` (WAL-Modus, Rechte `0600`). Sie enthält auch Passwörter, Tokens und PIN-Hashes.

| Bereich | Tabellen |
|---|---|
| Profile & Sitzungen | `profiles`, `profile_sessions` (nur Token-Hashes) |
| Aufgaben & Belohnungen | `todo_*`, `reward_*` |
| Einkauf & Vorrat | `shopping_items`, `purchase_log`, `shopping_suggestions`, `shopping_decisions`, `pantry_items`, `catalog_products` |
| Essen | `recipes`, `recipe_ingredients`, `meal_plan`, `meal_calendar` |
| Einstellungen | `settings` (eine Zeile je Bereich) |
| Geräte & Medien | `known_devices`, `manual_devices`, `ignored_devices`, `media_presets`, `kv` |
| Caches & Verlauf | `cache_webuntis_events`, `cache_webuntis_extras` (Historie), `cache_transit` (flüchtig), `telemetry_history` |

Weiterhin als Dateien: `certs/`, `motion/`, `recordings/` (Retention über `ONEHOME_RECORDING_MAX_AGE_DAYS`, `ONEHOME_RECORDING_MAX_FILES`, `ONEHOME_RECORDING_MAX_TOTAL_MB`), `profile-avatars/`, `profile-backgrounds/`.

- **Umstieg von JSON:** Beim ersten Start werden die vorhandenen `*.json` einmalig importiert, vorher nach `json-backup-<timestamp>/` kopiert. Eine defekte Datei bricht den Start mit Dateinamen ab (Ausnahme: Transit-Cache). Die Originale bleiben liegen und werden nicht mehr gelesen.
- **Rückweg:** `npm run db:export` bzw. `docker compose exec onehome node dist-server/server/db/exportCli.js` schreibt die Daten als JSON nach `json-export-<timestamp>/`.
- **Sicherung:** Die laufende Datenbank nicht einfach kopieren. `./scripts/update-rpi.sh --backup` stoppt OneHome für die Dauer der Kopie (siehe README).

## 4. Wichtige API-Endpunkte

- **System & Updates**: `GET /api/health`, `GET /api/snapshot`, `GET /api/events` (SSE), `GET /api/system/update-status`, `GET /api/system/update-progress`, `POST /api/system/update` *(nur Admin, `403` sonst)*
- **Admin & Einstellungen**: `GET /api/admin/auth/status`, `POST /api/admin/auth/unlock`, `GET/PUT /api/settings`, `GET/PUT /api/hub`, `GET /api/admin/todo-lists`
- **Familienprofile & Hintergrundfotos**: `GET/POST /api/profiles`, `PUT/DELETE /api/profiles/:id`, `PATCH /api/profiles/:id/personal`, `POST /api/profiles/:id/verify-pin`, `POST/DELETE /api/profiles/:id/background`, `GET /api/profile-backgrounds/:filename`
- **Aufgaben & Belohnungen**: `POST /api/todos/:listId/items/:itemId/complete|approve|reject|reopen`, `GET/PUT /api/rewards/*`
- **Smart Home, Kalender & Alltag**: `POST /api/smarthome/:id/action`, `POST /api/hue/scenes/:id/activate`, `POST /api/calendars/sync`, `GET /api/weather`, `GET /api/transit`, `POST /api/recipes/chefkoch/*`, `POST /api/bring/*`
- **Medien (profilisoliert)**: `GET /api/media/search`, `GET /api/spotify/library`, `GET /api/youtube/library`
