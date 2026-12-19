# Krimi-Dinner ohne Spielleiter

Eine kostenlose, statische Web-App für **spielleiterlose Krimi-Dinner (5–12 Mitspieler)** mit mathematisch geprüftem Logik-Solver, direktem **Peer-to-Peer-Sync (WebRTC/PeerJS)**, **Offline/Seed-Fallback** und optionaler **Gemini Free Tier** Story-Veredelung.

**Live-App (GitHub Pages):** https://steako.github.io/krimi-dinner/

## Features

- **Kein Spielleiter, keine Spoiler:** Auch der Host sieht ausschließlich seine eigene geheime Rolle und erfährt die Lösung erst bei der gemeinsamen Enthüllung.
- **5 bis 12 Mitspieler & 2 Opfer-Modi:**
  - **NPC-Opfer** (Standard): Alle `N` Personen ermitteln aktiv bis ins Finale.
  - **Spieler-Opfer**: Eine Person wird ab *Die Tat* zum **Geist-Zeugen** und erhält exklusive Kernbeweise.
- **2 Alters- & Setting-Profile:**
  - **Erwachsene-Krimi (ab 14 J.):** 3 Szenarien (*Alpen-Chalet*, *Villa Goldener Salon*, *Galerie Moderna*).
  - **Familien-Geheimnis (ab 8–10 J., gewaltfrei):** 3 Szenarien (*Hotel-Rezept*, *Museum-Kristall*, *Schulfest-Pokal*).
- **Exakter CSP-/Bitmask-Solver ([`docs/engine.js`](docs/engine.js)):**
  - 100 % der App-Hinweise sind mathematisch wahr und widerspruchsfrei.
  - **Anti-Early-Solve:** Mehrere Verdächtige bleiben nach Runde 1 & Runde 2 übrig; erst nach Runde 3 bleibt exakt 1 Täter*in.
  - **Anti-Spoiler:** Kein einzelner Hinweis überführt die schuldige Person allein.
  - **Hybride Wahrheitsregel:** App-Hinweise dürfen nicht gefälscht werden — mündlich bluffen bleibt bei Geheimnissen erlaubt.
- **Phasen-Ablauf mit automatischem Ready-Gate:**
  `Onboarding` → `Vor der Tat` → `Die Tat` → `Runde 1` → `Runde 2` → `Runde 3` → `Finale (geheime Abstimmung)` → `Enthüllung & Punktestand`.
  Sobald alle Personen **„Bereit“** tippen, schaltet der Raum automatisch weiter.
- **P2P-Sync & Offline/Seed-Fallback ([`docs/sync.js`](docs/sync.js)):**
  - Kurzer 5-stelliger Raumcode & Einladungslink (`?room=XXXXX`).
  - Lokales Reconnect-Token in `localStorage`, falls ein Handy neu lädt.
  - Falls WebRTC im WLAN blockiert ist, können alle offline über denselben **Seed** + Rollennummer `#1–N` spielen.
- **Optionales KI-Storytelling ([`docs/storyteller.js`](docs/storyteller.js)):**
  - Nur der Host gibt optional einen eigenen Gemini Free Tier API Key ein (bleibt lokal im Browser, wird nie an Mitspieler übertragen und in Logs geschwärzt).
  - Verneinungen werden nach der KI-Antwort automatisch geprüft; fehlerhafte Hinweise fallen auf die exakte Original-Vorlage zurück.
  - Sofort spielbar ganz ohne API Key mit den integrierten deutschen Vorlagen.
- **Detektiv-Notizbuch:** Lokales Ausschluss-Raster (`Unklar` / `Verdächtig` / `Ausgeschlossen`) und freie Notizen auf jedem Gerät.
- **Test-Modus (ohne 5 Handys):**
  - **Allein in 1 Tab:** In der Lobby freie Plätze mit **Test-Bots** füllen (klicken automatisch *Bereit* und stimmen im Finale ab).
  - **Echtes P2P in mehreren Tabs:** Links mit `?room=CODE&test=1&nick=Test+2` oder Checkbox *Test-Tab-Modus* nutzen `sessionStorage` statt `localStorage` (pro Tab eigenes Token & Notizbuch).
- **Externes Fall-Format (`krimi-case/v1`, [`docs/case_format.js`](docs/case_format.js)):**
  - Importiere eigene **Szenario-Vorlagen** (`mode: "scenario"`) oder **feste Fälle** (`mode: "fixed_case"`, optional inkl. exakter Logik-Prüfung) per Datei oder Copy-Paste.
  - Vollständige Doku in [`CASE_FORMAT.md`](CASE_FORMAT.md) und Beispiele in [`examples/`](examples/); gespielte Fälle lassen sich auf dem Enthüllungs-Screen als JSON exportieren.

## Projektstruktur

- `docs/` — Produktionsreife Web-App für GitHub Pages (`index.html`, `app.js`, `engine.js`, `case_format.js`, `scenarios.js`, `storyteller.js`, `sync.js`)
- `webapp/public/` — Identische Kopie für den optionalen Node/Express-Server
- `CASE_FORMAT.md` & `examples/` — Format-Spezifikation und fertige JSON-Beispiele (`krimi-case/v1`)
- `test_krimi_engine.js` — Automatisierte Node.js-Testsuite (15 Tests: 96 Fälle von 5–12 Spielern, Anti-Spoiler, Ready-Gate, Test-Bots, Externes Fall-Format, Gemini-Payloads)
- `generator.py`, `main.py`, `storyteller.py` — Ursprüngliches Python-Logikrätsel (Referenz aus der Kopie)

## Tests ausführen

```bash
node test_krimi_engine.js
```

Alle 96 Kombinationen (`5–12` Spieler × `npc`/`player` × `erwachsene`/`familie` × 3 Seeds) werden in Ø ~1–2 ms pro Fall auf 100 % Schlüssigkeit geprüft.
