# Autonomer Issue-Betrieb auf `beta` (Konzept, nicht aktiv)

Ausgelagert aus `CLAUDE.md`. Gilt erst nach ausdrücklicher Aktivierung durch den Nutzer.
- **Voraussetzungen vor Aktivierung:** (1) Aussagekräftige Test-Suite (`npm test` mit echten Logik-/Regressionstests), (2) durchgängige Build-/Deployment-Pipeline bis zur Zielumgebung, (3) Datenschutz-/Rollback-Leitplanken.
- **Zustandsfreier Ablauf:** Kein Agent-Framework, keine Warteschlange, keine eigene Status-DB; Zustand liegt im Issue-Tracker (Issues, Kommentare, Labels).
- **Rechte & Schutz:** `main` ist geschützt; Änderungen landen nur über Merge Request / Pull Request von `beta` nach `main`. Im Headless-Lauf (`claude -p --output-format json`) zwingend auf `subtype` und `is_error` prüfen, nur bei grünen Tests + Build auf `beta` pushen, Label auf `Claude needs review` setzen, Issues niemals schließen.
- **Headless-Sperren & Sprache:** `CLAUDE.md` (und falls vorhanden `CONTRIBUTING.md`) zuerst lesen; keine Änderungen an CI-/Deployment-Dateien (`Dockerfile`, `docker-compose*.yml`, `.gitlab-ci.yml`, `.github/workflows/*`) ohne expliziten Auftrag; `main` nicht anfassen. Issues auf Deutsch; Code, Kommentare und Conventional Commits auf Englisch.
