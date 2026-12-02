# OneHome
### `... just another Family Hub`

> Eine moderne, selbst gehostete Smart-Home- und Familienzentrale für Smart-Home-Steuerung, Energiestände & Wartung, Wetter, Familienprofile, Multi-Kalender, WebUntis-Stundenpläne, **Essen & Rezepte** (Essenskalender, eigenes Rezeptbuch, Chefkoch-Import & Kochanleitungen), separate **Einkaufsliste** (mit Bring!-Sync), To-Do-Listen, Media Player (Spotify, YouTube & Radio), LAN-Dashboards und modularen Kiosk-Modus.

---

## Highlights & Funktionen

- **Design-, Layout- & Navigationsauswahl**:
  - **Navigations-Layout**: Sofort umschaltbar zwischen **Navigation oben (Registerkarten / Tabs)** und **Navigation links (Sidebar / vertikale Tabs)** — globale Elemente (Familienprofil-Wechsler, Farbmodus, DE/EN, Kiosk-Modus, persistenter Mini-Player) bleiben außerhalb des Tab-Inhalts.
  - **Registerkarten- / Tab-Stil**: Wählbar zwischen *Klassische Registerkarten*, *Pill-Tabs* und *Kompakte Icon+Text-Leiste*.
  - **CSS-Presets + Farbmodus**: Getrennte Auswahl für **Design-Preset** (`Aktuelles Bento-Design` als Standard, `Kiosk High-Contrast`, `Warm Family Soft`, `Compact Dense`) und **Farbmodus** (`System / Auto`, `Hell`, `Dunkel`) — flackerfrei live & persistent gespeichert.
- **Übersicht (Bento-Dashboard)**: Vollständiges Wetter & 6-Tage-Vorhersage (Open-Meteo), klickbare Raum- & Szenen-Kacheln, Multi-Kalender-Vorschau, To-Do-Übersicht, deduplizierte HTTPS-Dashboards (Port 443 vor Port 80) — per Drag & Drop / Hoch-Runter frei sortierbar.
- **Familienverwaltung & Rollen**:
  - Modernes Profil- & Rollen-System (**Admin / Elternteil**, **Mitglied / Jugendlicher**, **Kind / Kiosk-Nutzer**) mit Vollname, Anzeigename, Emoji oder Initialen-Badge, eigener Profilfarbe und optionalem **4-stelligem PIN-Schutz** (SHA-256 gehasht).
  - Granulare **Berechtigungsmatrix** (Admin-Bereich, Kiosk verlassen, Profile bearbeiten, Smart Home, Essen, Einkaufsliste, To-Dos), Duplikat-Prüfung & Schutz des letzten Admin-Profils.
  - Schneller Profil-Umschalter in **Sidebar, Header und Kiosk-Modus** (inkl. Gesamtansicht „Alle / Familie“) mit sofortiger Filterung von Kalendern, WebUntis-Stundenplänen, To-Do-Listen und Essenswünschen.
- **Smart Home**:
  - Gruppierung nach System (**Philips Hue**, **Bosch Smart Home** über mTLS, **Home Assistant**, Shelly, Tasmota, ESPHome, Zigbee2MQTT) + dedizierte Raum- & Geräteansichten.
  - **Moderner Thermostat-Bogenregler** mit Soll-/Ist-Temperatur (`°C`), Status (`Heizen` / `Leerlauf` / `Aus`), `−`/`+`-Buttons, Modus-Leiste (`Auto` / `Heizen` / `Aus`), Boost-Zeitplan & Temperatur-Kalibrierung.
  - **Wartungstab**:
    - **Energiestände & Stromverbrauch**: Aktueller Verbrauch (`W`), Solar/Einspeisung (`W`), Netto-Bilanz, erfasste Energie (`kWh`), Tageskosten-Hochrechnung (einstellbarer `ct/kWh`-Tarif), Live-Leistungs-Sparkline, Top-Verbraucher-Balken und Raum-Aufschlüsselung.
    - **Batteriestände in `%`** (inkl. Bosch `BatteryLevel` & Hue `/sensors`) nach Raum gruppiert & sortiert (Umschalter für alle Batterien vs. niedrige ≤ 30 %).
    - **Nicht erreichbare / Offline-Geräte** nach Raum sortiert.
- **Nahverkehr & ÖPNV-Störungen (BVG/VBB Live-API + Bluesky & Mastodon)**:
  - **Offizielle BVG-/VBB-REST-API** (`v6.bvg.transport.rest` mit automatischem `v6.vbb.transport.rest`-Fallback, auf Deutsch, ohne API-Key): Live-Abfahrtsmonitor mit Echtzeit-Verspätungen, Ausfällen, Haltestellen-Suche (inkl. persönlicher Start-Haltestelle pro Profil) und offiziellen Störungs-/Baustellenmeldungen.
  - **Offene ÖPNV-Social-Feeds (Bluesky & Mastodon ohne Token)** sowie optionale X-/Instagram-Kanäle mit Katalog-Suche, striktem ÖPNV-Relevanz-Filter und persistentem Cache (`data/transit-cache.json`).
  - Integriert als eigener Tab (**Nahverkehr**), als sortierbares Bento-Widget in der **Übersicht** sowie als modulares Widget im **Kiosk-Modus**.
- **RTSP-Kameras, Audio & Bewegungserkennung (Admin-gesteuert)**:
  - Zugriffskontrolle im Admin-Bereich (*Nur Admin*, *Ausgewählte Profile* oder *Alle / Familie*) mit Schutz der RTSP-URLs für Nicht-Admins.
  - **Geteilter Single-Connection fMP4-Stream-Hub**: Live-Video über HTML5-`<video>` (H.264 `-c:v copy` ohne Neukodierung + optionales **AAC-Audio** mit Lautstärkeregler, automatischer MJPEG-Fallback, max. **1** RTSP-Verbindung pro Kamera inkl. sauberem `'q'`-`TEARDOWN`, `-timeout 5000000`, RAM-Schnappschüssen und verlustfreier Segment-Aufnahme nach `data/recordings`).
  - **Bewegungserkennung (Motion Detection)**: Überwacht denselben geteilten Stream ohne zweite RTSP-Verbindung, speichert automatisch Screenshots nach `data/motion` (einstellbare Empfindlichkeit, Cooldown, Intervall & Auto-Bereinigung) inkl. Galerie & Vollbild-Lightbox.
- **Persönliche Profilseite („Mein Profil“)**:
  - Jedes Familienmitglied pflegt eigene Spotify-/YouTube-Konten & Start-Favoriten, Start-Haltestelle mit Live-Abfahrten, Lieblingsessen und zugewiesene To-Do-Listen — die Mediaplayer-Bibliotheken & Favoriten sowie das Übersichts-Layout passen sich profilbezogen an.
- **Kalender & eigene View „Stundenpläne“**:
  - Mehrere Kalender (Google OAuth / ICS / CalDAV) gleichzeitig mit Sichtbarkeits-Toggles, Profil-Filter & Termin-Detailansicht (Quellen-Konfiguration geschützt im Admin-Bereich).
  - Eigene **Stundenpläne**-Ansicht (WebUntis) im Mo–Fr-Raster inkl. Entfall-/Vertretungs-Markierung, Profil-Zuordnung und In-App Untis-Live-Ansicht.
- **Essen & Rezepte**:
  - **Visueller Essenskalender** als echter **Monats- und Wochenkalender (Mo–So)** mit Rezeptbildern direkt in den Kalendertagen, Tages-Detailkarten (Foto, Zeit, Portionen, Zutaten-Chips, Anleitungsvorschau & Schnellauswahl aus dem Rezeptbuch), **eigenem Rezeptbuch**, **Chefkoch.de-Suche & URL-Import** sowie **Wochenvorlage** und **Familien-Essenswünschen**.
  - **Kochanleitung**: Klick auf einen Essensplan-Eintrag oder ein Rezept öffnet direkt das Rezept-Modal mit Zutaten-Checkliste, direkter Übernahme in die Einkaufsliste oder **Bring!**, und vollständiger Kochanleitung.
- **Separate Einkaufsliste**:
  - Eigener Hauptmenüpunkt mit lokalisierten Kategorien, Inline-Bearbeitung, Auswahl-Checkboxen für direkten **Bring!**-Sync sowie 1-Klick-Zutatenübernahme aus dem aktuellen Essenskalender und dem Rezeptbuch.
- **To-Do-Listen**: Mehrere Listen anlegen, abhaken, inline bearbeiten, priorisieren, Fälligkeitsdatum setzen, Profil-Zuordnung & sortieren.
- **Media Player (Spotify, YouTube & Radio — Hintergrundwiedergabe & Mini-Player)**:
  - **Unterbrechungsfreie Hintergrundwiedergabe**: Aktives Audio sowie Spotify-/YouTube-Embeds bleiben im App-Layout dauerhaft gemountet — auch beim Ansichts- oder Kiosk-Wechsel.
  - **Konfigurierbarer Mini-Player in den Settings**: Wählbar zwischen *Hintergrund + Mini-Player* (auf der vollen Media-View automatisch ausgeblendet), *Nur im Hintergrund weiterlaufen* und *Beim Tab-/View-Wechsel stoppen*.
  - **Spotify & YouTube**: Anwenderfreundliche Konto-Anmeldung über **Google**, **Apple-ID**, **Facebook** oder E-Mail ohne Developer-Keys, Live-Suche, Quellen-Filter & In-App-Player.
  - **Internetradio**: Radio-Browser-Live-Suche & HTML5-Stream-Player.
- **Alles im selben Fenster**: Alle Dashboards, Dienste, Spotify, YouTube und Untis öffnen direkt innerhalb der Hauptansicht.
- **Modularer Kiosk-Modus mit dedizierten Kiosk-Widgets**: Vollbild-API, Auto-Hide-Steuerung, Profil-Umschalter mit PIN-Exit-Schutz und touch-optimierten Kiosk-Widgets (**Raum-Licht-Kacheln** mit zentralem Ein/Aus & Schnell-Dimmer statt Einzellampen, Szenen-Schnellwahl, Heizung/Raumtemperatur, Kalender heute, Stundenplan heute, Essensplan heute, ÖPNV-Abfahrten & Störungen, Kiosk Mini-Player) — Widget-Reihenfolge & sichtbare Räume direkt in den Settings und im Kiosk konfigurierbar.
- **Sicherheit & Sprache**: Passwortgeschützter Admin-Bereich (SHA-256), Debug-Log-Viewer und vollständige **DE / EN**-Lokalisierung.

---

## Schnellstart (Lokal / Node.js 22+)

```bash
npm ci
npm run dev
```

- Frontend (Dev): `http://localhost:5173`
- Backend / Produktion: `http://localhost:3100`

Produktiv-Build:

```bash
npm run build
npm start
```

---

## Docker (Windows & Linux)

### 1. Windows (Docker Desktop / WSL2) & Standard-Linux

```bash
docker compose up -d --build
```

OneHome ist anschließend unter **`http://localhost:3100`** erreichbar. **`ffmpeg`** ist bereits im Docker-Image enthalten (sofort bereit für RTSP-Kameras, Schnappschüsse & Aufnahmen). Alle Konfigurationen, Zertifikate, Essenspläne, To-Dos, Kamera-Aufnahmen und Einstellungen werden dauerhaft im Named Volume `onehome_data` (`/app/data`) gespeichert.

### 2. Linux & Raspberry Pi Headless (mit Host-Netzwerk für volle LAN-Auto-Discovery: ARP / mDNS / SSDP)

`node:22-alpine` unterstützt **ARM64 (Raspberry Pi 3/4/5, 64-Bit OS)** und **x86_64** nativ – inklusive gebündeltem `ffmpeg` und Autostart (`restart: unless-stopped`).

**1-Befehl-Erstinstallation auf einem frischen Raspberry Pi (`scripts/install-rpi.sh`):**
```bash
curl -fsSL https://raw.githubusercontent.com/thielnorman-git/OneHome/main/scripts/install-rpi.sh | bash
```
Das Skript installiert `git`, `curl` und Docker (inkl. `systemctl enable docker`), klont `OneHome` nach `~/OneHome`, baut und startet den Container im Linux-Host-Netzwerk und prüft die Erreichbarkeit auf Port `3100`.

**Oder manuell:**
```bash
git clone https://github.com/thielnorman-git/OneHome.git
cd OneHome
docker compose -f docker-compose.yml -f docker-compose.linux-host.yml up -d --build
```

**Spätere Updates auf dem Raspberry Pi (`scripts/update-rpi.sh`):**
```bash
cd ~/OneHome
./scripts/update-rpi.sh --prune            # git pull + Rebuild + alte Images aufräumen
./scripts/update-rpi.sh --backup --prune   # zusätzlich vorher Backup nach ./backups/
```

**Bestehendes `data/`-Verzeichnis in das Docker-Volume übernehmen:**
```bash
docker compose stop onehome
docker cp ~/onehome-data-import/. onehome-central:/app/data/
docker compose start onehome
```

Danach ist OneHome im Heimnetz unter **`http://<RASPBERRY-PI-IP>:3100`** bzw. **`http://onehome.local:3100`** erreichbar und startet nach jedem Neustart des Raspberry Pi automatisch wieder (`restart: unless-stopped`).

> Hinweis für Windows (Docker Desktop): `network_mode: host` leitet Broadcast-Pakete unter WSL2 eingeschränkt weiter. Konfiguriere daher unter Windows im Admin-Bereich ggf. dein Ziel-Subnetz (z. B. `192.168.1.0/24`) oder die direkten Controller-IPs (Hue Bridge, Bosch SHC).

### Nützliche Docker-Befehle

```bash
# Logs ansehen
docker compose logs -f onehome

# Aktualisieren & neu bauen
docker compose up -d --build

# Backup des Daten-Volumes erstellen
docker run --rm -v onehome_data:/data -v "${PWD}:/backup" alpine tar czf /backup/onehome-backup.tar.gz -C /data .
```

---

## GitHub-Sync & CI-Workflow

**Repository:** [https://github.com/thielnorman-git/OneHome](https://github.com/thielnorman-git/OneHome)

Dieses Repository enthält:
- `scripts/install-rpi.sh`: Vollautomatische Erstinstallation für Raspberry Pi / Linux (Docker, Autostart, Clone, Build & Healthcheck).
- `scripts/update-rpi.sh`: 1-Befehl-Updater für Raspberry Pi / Linux (`--backup`, `--prune`, unterstützt Docker & Node.js/`systemd`).
- `docs/github-actions-ci.yml`: CI-Vorlage für GitHub Actions (TypeScript `tsc --noEmit`, Production Build `npm run build` und Docker-Image `docker build`).
- `scripts/sync-github.ps1` (Windows) & `scripts/sync-github.sh` (Linux/macOS) zum schnellen Committen, Rebasen und Pushen:

```powershell
# Erstmaliges Klonen
git clone https://github.com/thielnorman-git/OneHome.git
cd OneHome

# Änderungen synchronisieren (Windows PowerShell)
.\scripts\sync-github.ps1 -Message "feat: neue Funktion"
```

```bash
# Linux / macOS
./scripts/sync-github.sh "feat: neue Funktion"
```

Private Nutzerdaten unter `data/` (Zertifikate, Tokens, Passwörter) sind über `.gitignore` geschützt und werden **nicht** mit GitHub synchronisiert.

---

## Weitere Dokumentation

- [Architektur & Konfiguration (docs/ARCHITECTURE.md)](docs/ARCHITECTURE.md)
