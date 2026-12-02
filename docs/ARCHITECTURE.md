# OneHome (`... just another Family Hub`) — Architektur & Konfiguration

## 1. Systemarchitektur

```mermaid
flowchart LR
  UI["React 19 + Vite + Tailwind v4 Frontend"] <-->|REST API + Live SSE /api/events| API["Express + TypeScript Backend (:3100)"]
  API --> DATA["Persistenz (/app/data: settings.json, hub.json, history.json)"]
  API --> LAN["LAN Discovery (ARP, mDNS, SSDP, TCP Port-Probe, Port-443 Deduplizierung)"]
  API --> SH["Smart Home (Philips Hue, Bosch SHC mTLS :8443/:8444, Home Assistant)"]
  API --> CAL["Kalender & WebUntis (Google OAuth/ICS, CalDAV, WebUntis JSON-RPC)"]
  API --> EXT["Externe Dienste (Open-Meteo, Chefkoch, Bring!, Radio Browser, Spotify/YouTube)"]
```

## 2. Verzeichnisstruktur

| Pfad | Aufgabe |
|---|---|
| `shared/types.ts` | Gemeinsame TypeScript-Datenmodelle (Backend & Frontend) |
| `server/index.ts` | Express-Server, SSE-Push, Port-443-Deduplizierung, Admin-Auth, REST-Endpunkte |
| `server/configStore.ts` | Laden & Speichern von `data/settings.json` |
| `server/hubStore.ts` | Laden & Speichern von `data/hub.json` (Essensplan/-kalender, Rezeptbuch, Einkaufsliste, To-Dos, Medien-Favoriten, Familienprofile) |
| `server/boschSmartHome.ts` | RSA-2048 X.509 mTLS Client-Zertifikate, SHC-Discovery & Klimasteuerung |
| `server/integrations.ts` | Philips Hue (xy-Farben, Farbtemperatur, Szenen), Home Assistant & Service-Probing |
| `server/calendars.ts` / `server/googleCalendar.ts` | Google OAuth/ICS, CalDAV, RRULE-Expansion & WebUntis-Sync |
| `server/spotify.ts` | Spotify Live-Suche (Wikidata/Embed + MusicBrainz-Fallback), Account-Bibliothek & oEmbed-Resolver |
| `server/youtube.ts` | YouTube InnerTube Live-Suche, Account-Bibliothek & In-App Embed |
| `server/recipesBring.ts` | Chefkoch-Suche/JSON-LD-Import (inkl. Zutaten & Kochanleitung) & Bring!-REST-API-Sync |
| `server/weather.ts` | Open-Meteo Wetter & 6-Tage-Vorhersage inkl. Ortssuche |
| `server/transitSocial.ts` | X/Twitter- & Instagram-ÖPNV-Kanal-Katalog, strikter ÖPNV-Relevanz-Filter (Linien/Verkehrsmittel/Severity/Excludes), Multi-Strategie-Fetcher & Cache-Fallback (`data/transit-cache.json`) |
| `src/App.tsx` | Tab-basierte Haupt-Shell, globale Top-Bar, dauerhaft gemounteter Media-Host + Mini-Player, Familienprofil-Kontext & PIN-Auth, DE/EN-Kontext |
| `src/theme.ts` / `src/index.css` | Zweistufiges Theme-System (`designPreset` + `colorMode` inkl. flackerfreiem Boot-Script & CSS-Tokens für alle 4 Presets in Hell & Dunkel) |
| `src/components/` | Modulare Ansichten (`OverviewView`, `SmartHomeView`, `ThermostatDial`, `CalendarsView`, `TimetablesView`, `MealsRecipesView`, `ShoppingListView`, `FamilyProfilesView`, `ProfileSwitcher`, `MediaPlayerView`, `MediaMiniPlayer`, `TodoListsView`, `KioskView`, `SettingsView`) |

## 3. Persistenz & Datensicherheit

Alle Laufzeitdaten liegen im Verzeichnis `data/` (bzw. Docker-Volume `/app/data`):
- `data/settings.json`: Integrationen, Admin-Passwort-Hash (`SHA-256` mit festem Salt-Präfix), Bosch mTLS Zertifikat/Key, Kalender, Layout-Reihenfolge (`overviewOrder`, `kioskLayout`), Design-Preset (`designPreset`), Farbmodus (`colorMode`), Hintergrundwiedergabe (`mediaBackgroundMode`), aktives Familienprofil (`activeProfileId`), Sprache (`de`/`en`).
- `data/hub.json`: Essenskalender (`mealCalendar`), Wochenvorlage (`mealPlan`), eigenes Rezeptbuch (`savedRecipes`), Einkaufsliste (`shoppingList`), To-Do-Listen (`todoLists`), Medien-Favoriten (`mediaPresets`), Familienprofile (`familyProfiles`).
- `data/history.json`: Telemetrie-Verlauf (Leistung, Solar, Latenz, Temperatur, CO₂).

## 4. Wichtige API-Endpunkte

- `GET /api/snapshot` & `GET /api/events` (SSE): Live-Systemzustand
- `GET /api/admin/auth/status`, `POST /api/admin/auth/unlock`, `POST /api/admin/auth/password`: Passwortgeschützter Admin-Zugang
- `GET/PUT /api/settings`, `GET/PUT /api/hub`: Persistente Konfiguration (`mediaBackgroundMode`, `activeProfileId`) & Hub-Daten
- `GET/POST /api/profiles`, `PUT/DELETE /api/profiles/:id`, `POST /api/profiles/:id/verify-pin`: Familienverwaltung mit Validierung, Duplikat-/Last-Admin-Schutz & 4-stelligem PIN-Check
- `POST /api/smarthome/:id/action`, `POST /api/hue/scenes/:id/activate`: Smart-Home-Steuerung
- `GET /api/media/search`, `POST /api/media/resolve`: Spotify, YouTube & Radio Suche/Resolver
- `GET /api/spotify/library`, `POST /api/spotify/auth-url`, `GET /api/spotify/oauth/callback`: Spotify Account & Bibliothek
- `GET /api/youtube/library`, `POST /api/youtube/auth-url`, `GET /api/youtube/oauth/callback`: YouTube Account & Bibliothek
- `GET /api/recipes/chefkoch/search`, `POST /api/recipes/chefkoch/import`: Chefkoch-Suche & Import inkl. Kochanleitung
- `POST /api/bring/lists`, `POST /api/bring/sync`: Bring!-Listen & Artikel-Sync
- `GET /api/weather`, `GET /api/weather/search`: Wetter & Vorhersage
- `GET /api/transit`, `POST /api/transit/refresh`, `GET /api/transit/stops`, `GET /api/transit/catalog`, `POST /api/transit/test-filter`: BVG/VBB Live-API (Abfahrten, Haltestellen-Suche & Störungen) + X/Instagram ÖPNV-Verkehrsmeldungen & Filter-Test
