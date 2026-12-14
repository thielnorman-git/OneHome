# OneHome
### `... just another Family Hub`

> Eine moderne, selbst gehostete Smart-Home- und Familienzentrale (Single-Container auf Raspberry Pi 5 / Linux / Windows) für Smart-Home-Steuerung, Wetter, Familienprofile mit strikter Rollenhierarchie, Multi-Kalender (Google OAuth2 / ICS / CalDAV), WebUntis-Stundenpläne, Aufgaben mit Mehrfachzuweisungen, Münzen & Schatztruhen, **Essen & Rezepte** (mit Vorrats-Bestandsabzug), **Vorrat & Einkaufsliste** (mit Bring!-Sync), Media Player (Spotify Web Playback SDK, YouTube & Radio), RTSP-Kameras, ÖPNV-Live-Abfahrten, LAN-Scanner und modularen Kiosk-Modus.

---

## Highlights & Funktionen

- **Design-System, Presets & Responsive Support (15,6"-Wanddisplay, iPad/Tablet, iPhone)**:
  - **5 wählbare CSS-Design-Presets**: `Aktuelles Bento-Design` (Standard), **`Tageslicht Pastell`** (`daylight_pastel` — helles Familien-Wanddesign mit linker Icon-Leiste, schiefergrauem aktivem Nav-Pill, `+`-FAB & sanften Pastellflächen), `Kiosk High-Contrast`, `Warm Family Soft` und `Compact Dense`.
  - **Hell / Dunkel / Auto-Umschalter** (Sonne / Mond / Auto) synchronisiert mit `localStorage`, `prefers-color-scheme`, `data-theme`, `data-color-mode` und `.dark`.
  - **Aufgeräumte Kopfzeile**: Sichtbares OneHome-Logo (verknüpft mit dem **GitHub-Update- & Info-Dialog**), Sonne/Mond/Auto-Schalter, Familienprofile, Kiosk-Zugang und Einstellungs-Zahnrad (`DE | EN` in den Einstellungen).
  - **Tablet-Segment-Tabs & Touch-Kachelsortierung**: Auf Tablets (`768px`–`1199px`) ersetzt eine obere Segment-Tab-Leiste das vertikale Dashboard-Scrollen; Kacheln im Dashboard und Kiosk lassen sich über `usePointerReorder` (`touch-action: none` am Griff) sowie direkte Tipp-Pfeile (`←` / `→`) auf Touchscreens sortieren.
  - **iPhone & Safe-Areas**: `env(safe-area-inset-*)` für Notch/Dynamic Island & Home-Indicator, `overflow-x: clip` und großzügige Touch-Ziele (`min-h-[44px]`).
- **Familienverwaltung, Rollenhierarchie (`admin` > `parent` > `member`) & Profil-Hintergrundfotos**:
  - Strikte serverseitige Rollenprüfung (`403 Forbidden` für unberechtigte Schreibzugriffe), optionaler **4-stelliger PIN-Schutz** (SHA-256) und Schutz des letzten Admin-Profils.
  - **Individuelle Profil-Hintergrundfotos**: Upload (JPG/PNG/WebP, max. 3 MB, Magic-Byte-Prüfung, gespeichert in `data/profile-backgrounds/`) & Entfernen pro Profil mit kontrastreichem Milchglas-Overlay in *Aufgaben & Schätze*, *Profil-Auswahl*, *Mein Profil* und *Familienprofile*.
  - Bidirektionale Zuweisung von Aufgabenlisten und Einzelaufgaben direkt im Admin-Profil-Dialog.
- **Aufgaben/To-Dos, Mehrfachzuweisungen, 5-Tage-Streak & Schatztruhen**:
  - **ISO-8601 Wochenstart (Montag–Sonntag)** über das gesamte System (Aufgaben, Montag-00:00-Reset, 5-Tage-Wochen-Streak, Wochenplan, Kalender).
  - **Mehrfachzuweisungen** (`assignedUserIds`, Modus `individual` vs. `first_wins`) mit Admin-only Bearbeitung für Aufgaben und Münzwerte (`403` für Nicht-Admins).
  - **Belohnungen & Schatztruhen**: Direkter Tab in der oberen Admin-Zentrale, Punkte-/Münzkonto, Wochen-Streak-Bonus und Truhenstufen.
- **Kalender & Stundenpläne**:
  - **Google Kalender (OAuth2 + ICS + CalDAV)**: Proaktiver & reaktiver OAuth2-Token-Refresh bei Ablauf oder HTTP `401` (dedupliziert pro Account & persistent gespeichert), automatischer öffentlicher `.ics`-Fallback für Feiertagskalender (z. B. `de.german#holiday@group.v.calendar.google.com`) sowie gruppierter Hinweis mit **„Google-Konto neu verbinden“**.
  - **WebUntis-Stundenpläne**: Mo–Fr-Raster inkl. Entfall-/Vertretungs-Markierung, Profil-Zuordnung und In-App Untis-Ansicht.
- **Essen, Rezepte, Vorrat & Einkaufsliste**:
  - Visueller Essenskalender (Monat & Woche Mo–So), eigenes Rezeptbuch, Chefkoch-Suche/Import und **automatischer Vorrats-Bestandsabzug** beim Umstellen einer Mahlzeit auf **„Erledigt“**.
  - Integrierte **Vorrat & Einkaufsliste** (`PantryShoppingView`) mit **Bring!**-Sync.
- **Smart Home & LAN-Scanner**:
  - **Philips Hue** (inkl. CLIP v2 Live-EventStream), **Bosch Smart Home** (mTLS), **Home Assistant** (wird ausschließlich angezeigt, wenn `enabled === true`, gültige URL **und** Token konfiguriert sind) sowie zusammengeführte Raum-Kacheln & Szenen-Leiste im Dashboard.
  - **LAN-Scanner mit strikter CIDR-Filterung**: Erkennt automatisch das aktive physische LAN-Subnetz (ignoriert Docker/Bridge/WSL/VPN-Interfaces), filtert ARP/mDNS/SSDP/Portscan sowie Altbestände strikt auf das aktive CIDR-Subnetz und zeigt das gescannte Subnetz in der UI an.
- **Media Player (Spotify Web Playback SDK, YouTube & Radio)**:
  - **Single-Stream-Exklusivität** (nur eine aktive Quelle zur Zeit) mit persistentem Mini-Player.
  - **Strikte Profil-Isolation**: Spotify-Favoriten, Playlists und Bibliotheksdaten sind strikt pro Benutzerprofil isoliert (keine Fallbacks auf fremde Profile).
- **RTSP-Kameras & ÖPNV (BVG/VBB)**:
  - Single-Connection fMP4-Stream-Hub mit Motion Detection (`data/motion`, `data/recordings`).
  - Live-Abfahrten & Störungsmeldungen über BVG/VBB REST-API + offene ÖPNV-Feeds.
- **OneHome-Logo GitHub-Update & Kiosk-Modus**:
  - Klick auf das **OneHome-Logo** prüft über `GET /api/system/update-status` gegen `origin/main` auf GitHub; entsperrte Admins können über `POST /api/system/update` (`403` für Nicht-Admins/gesperrten Kiosk) direkt `./scripts/update-rpi.sh --prune` auslösen (die Seite lädt neu, sobald der neue Stand läuft; Fehler werden im Dialog angezeigt).
  - Alle Dialoge/Modals deaktivieren konsequent das Schließen per Klick auf das Backdrop-Overlay.

---

## Schnellstart & Umgebungsvariablen (Lokal / Node.js 22+)

```bash
npm ci
npm run dev
```

- Frontend (Dev): `http://localhost:5173`
- Backend / Produktion: `http://localhost:3100`

Produktiv-Build & Typecheck:

```bash
npx tsc --noEmit
npm run build
npm start
```

### Umgebungsvariablen (siehe `.env.example`)

| Variable | Standard | Beschreibung |
|---|---|---|
| `PORT` | `3100` | HTTP-/HTTPS-Port des Servers |
| `TZ` | `Europe/Berlin` | Zeitzone für Kalender, Wochen-Reset & Streaks |
| `HTTPS` | `false` | Aktiviert eingebautes HTTPS (empfohlen für Spotify Web Playback SDK im LAN) |
| `HTTPS_CERT_PATH` | `data/certs/cert.pem` | Pfad zum TLS-Zertifikat (wird bei Bedarf automatisch erzeugt) |
| `HTTPS_KEY_PATH` | `data/certs/key.pem` | Pfad zum privaten TLS-Schlüssel |
| `HTTPS_EXTRA_SANS` | *(leer)* | Zusätzliche kommaseparierte SANs (z. B. `onehome.local,192.168.178.50`) |

---

## Docker & Raspberry Pi 5 (Single-Container)

### Erstinstallation (Raspberry Pi / Linux Host-Netzwerk)

```bash
curl -fsSL https://raw.githubusercontent.com/thielnorman-git/OneHome/main/scripts/install-rpi.sh | bash
```

Manuell mit Host-Netzwerk (für volle LAN-Auto-Discovery: ARP / mDNS / SSDP):

```bash
git clone https://github.com/thielnorman-git/OneHome.git
cd OneHome
docker compose -f docker-compose.yml -f docker-compose.linux-host.yml up -d --build
```

### Updates auf dem Raspberry Pi (`scripts/update-rpi.sh`)

```bash
cd ~/OneHome
./scripts/update-rpi.sh --prune            # git pull + Rebuild + alte Images aufräumen
./scripts/update-rpi.sh --backup --prune   # zusätzlich vorher Backup nach ./backups/ (OneHome steht dabei kurz)
```

### Windows (Docker Desktop / WSL2)

```bash
docker compose up -d --build
```

> Alle produktiven Daten liegen dauerhaft im Verzeichnis `data/` bzw. im Docker-Volume `onehome_data` (`/app/data`) und sind über `.gitignore` vor einem GitHub-Push geschützt.

### Datenbank & Sicherung

Einstellungen, Profile, Aufgaben, Einkauf, Rezepte und Caches liegen in **`data/onehome.db`** (SQLite). Vorhandene JSON-Dateien älterer Versionen werden beim ersten Start einmalig importiert und vorher nach `data/json-backup-<timestamp>/` kopiert.

- **Sichern:** `./scripts/update-rpi.sh --backup` erstellt `backups/onehome-data-<timestamp>.tar.gz` (nur für den eigenen Benutzer lesbar, enthält Passwörter und Tokens). Die Datei `onehome.db` nie bei laufendem OneHome von Hand kopieren.
- **Wiederherstellen (Docker):** Das Volume vorher leeren, sonst passen alte `-wal`/`-shm`-Dateien nicht zur wiederhergestellten Datenbank.

  ```bash
  docker compose stop onehome
  docker run --rm -v onehome_onehome_data:/data -v "$PWD/backups:/backup:ro" alpine \
    sh -c 'find /data -mindepth 1 -delete && tar xzf /backup/onehome-data-<timestamp>.tar.gz -C /data'
  docker compose start onehome
  ```

- **Zurück nach JSON** (für ältere Versionen): `docker compose exec onehome node dist-server/server/db/exportCli.js`, ohne Docker `npm run db:export`.

### Kaputte Umlaute reparieren (`db:repair`)

Für mehrfach falsch kodierte Texte aus alten Daten („heiÃŸ“ statt „heiß“). Ohne `--apply` wird nur angezeigt, was sich ändern würde.

```bash
# Docker: erst ansehen, dann mit gestopptem OneHome schreiben
docker compose exec onehome node dist-server/server/db/repairCli.js
docker compose stop onehome
docker compose run --rm onehome node dist-server/server/db/repairCli.js --apply
docker compose start onehome

# ohne Docker (nach `npm run build`)
npm run db:repair                              # onehome.db ansehen
npm run db:repair -- --apply                   # schreiben, OneHome vorher stoppen
npm run db:repair -- --json-dir <Ordner>       # JSON-Dateien, ebenfalls erst ohne --apply
```

- Vor jedem Schreiben entsteht eine Sicherung in `repair-backup-<timestamp>/` neben den Daten (enthält Passwörter und Tokens). Rückweg: OneHome stoppen, `onehome.db`, `-wal`, `-shm` wegbenennen und die gesicherte `onehome.db` an ihre Stelle kopieren.
- Passwörter, Tokens und IDs werden nicht verändert. Nicht sicher reparierbare Texte bleiben stehen und werden aufgelistet.
- Umbenannte Artikel, die schon in Bring! standen, werden neu dorthin gesendet. Den kaputten Eintrag danach in Bring! löschen; kommt er vorher als neuer Artikel zurück, auch in OneHome löschen.

---

## GitHub-Sync & Weitere Dokumentation

- **Repository:** [https://github.com/thielnorman-git/OneHome](https://github.com/thielnorman-git/OneHome)
- **Architektur & API-Referenz:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **CI-Workflow:** [docs/github-actions-ci.yml](docs/github-actions-ci.yml)
- **Hilfsskripte:** `scripts/install-rpi.sh`, `scripts/update-rpi.sh`, `scripts/sync-github.ps1`, `scripts/sync-github.sh`
