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
| `server/index.ts` | Express-Server, SSE-Push, Admin-RBAC, Profil-Hintergrundfotos, GitHub-Update-Endpunkte, REST-API |
| `server/configStore.ts` | Laden & Speichern von `data/settings.json` |
| `server/hubStore.ts` / `server/profileStore.ts` | Laden & Speichern von `data/hub.json` & `data/profiles.json` (Profil-Normalisierung, Session-Extraktion) |
| `server/discovery.ts` | Physische LAN-Subnetz-Erkennung (`detectLocalNetwork`, `parseCidr`, `isIpInCidr`) & strikt CIDR-gefilterter LAN-Scan |
| `server/integrations.ts` / `server/boschSmartHome.ts` | Philips Hue (CLIP v2 SSE + Szenen), Bosch SHC mTLS, strikt aktiv-geprüftes Home Assistant (`isHomeAssistantConfigured`) |
| `server/calendars.ts` / `server/googleCalendar.ts` | Deduplizierter Google OAuth2 Token-Refresh + Persistenz, öffentlicher ICS-Fallback, CalDAV, RRULE (Mo–So) & WebUntis |
| `server/spotify.ts` / `server/youtube.ts` | Strikt profilisolierte Spotify- & YouTube-Bibliotheken/Suche |
| `server/recipesBring.ts` / `server/inventoryMatch.ts` | Chefkoch-Import, Bring!-Sync & Vorrats-Bestandsabzug bei „Erledigt“ |
| `server/cameras.ts` / `server/weather.ts` / `server/transitSocial.ts` | RTSP fMP4-Hub + Motion Detection, Open-Meteo Wetter, BVG/VBB Live-API & ÖPNV-Feeds |
| `src/App.tsx` | Haupt-Shell (Daylight Pastel / Classic / Swiss), aufgeräumte Kopfzeile, OneHome-Logo-Update-Trigger, persistenter Media-Host |
| `src/theme.ts` / `src/index.css` | Theme-System für alle **5 Design-Presets** (`default`, `daylight_pastel`, `kiosk_high_contrast`, `warm_family_soft`, `compact_dense`) + `light` / `dark` / `system`, 15,6"-/Tablet-/iPhone-Responsive & Safe-Areas |
| `src/hooks/usePointerReorder.ts` | Touch-, Pen- & Maus-kompatible Kachel-Sortierung über Pointer Events (`touch-action: none` am Handle) |
| `src/components/` | Modulare Ansichten (`OverviewView`, `SmartHomeView`, `CalendarsView`, `TimetablesView`, `TodoListsView`, `MealsRecipesView`, `PantryShoppingView`, `ShoppingListView`, `FamilyProfilesView`, `RewardsAdminView`, `MyProfileView`, `MediaPlayerView`, `KioskView`, `AdminCenterView`, `SettingsView`, `SystemUpdateModal`) |

## 3. Persistenz & Datensicherheit (`data/` bzw. `/app/data`)

- `data/settings.json`: Integrationen, Admin-Passwort-Hash (SHA-256), Bosch mTLS Zertifikate, Kalender-Quellen & erneuerte OAuth-Tokens, Design-Preset (`designPreset`), Farbmodus (`colorMode`), Kiosk-/Dashboard-Layouts, Sprache (`de`/`en`).
- `data/hub.json`: Essenskalender (`mealCalendar`), Einkaufsliste, Vorrat (`pantry`), To-Do-Listen (`todoLists`), Medien-Favoriten (`mediaPresets`).
- `data/profiles.json`: Familienprofile, Rollen (`admin` / `parent` / `member`), PIN-Hashes, Berechtigungen & Profil-Hintergrundfoto-URLs.
- `data/profile-backgrounds/`: Hochgeladene Profil-Hintergrundbilder (`bg-<profileId>.<jpg|png|webp>`).
- `data/rewards.json`: Punktekonten, 5-Tage-Streaks, Schatztruhen & Gutscheine.
- `data/recipes.json`, `data/history.json`, `data/transit-cache.json`, `data/webuntis-cache.json`, `data/certs/`, `data/motion/`, `data/recordings/`: Weitere Laufzeit- und Cache-Daten.

## 4. Wichtige API-Endpunkte

- **System & Updates**: `GET /api/health`, `GET /api/snapshot`, `GET /api/events` (SSE), `GET /api/system/update-status`, `POST /api/system/update` *(nur Admin, `403` sonst)*
- **Admin & Einstellungen**: `GET /api/admin/auth/status`, `POST /api/admin/auth/unlock`, `GET/PUT /api/settings`, `GET/PUT /api/hub`, `GET /api/admin/todo-lists`
- **Familienprofile & Hintergrundfotos**: `GET/POST /api/profiles`, `PUT/DELETE /api/profiles/:id`, `PATCH /api/profiles/:id/personal`, `POST /api/profiles/:id/verify-pin`, `POST/DELETE /api/profiles/:id/background`, `GET /api/profile-backgrounds/:filename`
- **Aufgaben & Belohnungen**: `POST /api/todos/:listId/items/:itemId/complete|approve|reject|reopen`, `GET/PUT /api/rewards/*`
- **Smart Home, Kalender & Alltag**: `POST /api/smarthome/:id/action`, `POST /api/hue/scenes/:id/activate`, `POST /api/calendars/sync`, `GET /api/weather`, `GET /api/transit`, `POST /api/recipes/chefkoch/*`, `POST /api/bring/*`
- **Medien (profilisoliert)**: `GET /api/media/search`, `GET /api/spotify/library`, `GET /api/youtube/library`
