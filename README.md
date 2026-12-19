# Krimi-Dinner ohne Spielleiter

Eine kostenlose, statische Web-App für **spielleiterlose Krimi-Dinner (5–12 Mitspieler)** mit mathematisch geprüftem Logik-Solver, direktem **Peer-to-Peer-Sync (WebRTC/PeerJS)**, **Offline/Seed-Fallback** und optionaler **Gemini Free Tier** Story-Veredelung.

**Live-App (GitHub Pages):** https://steako.github.io/krimi-dinner/

## Features

- **Kein Spielleiter, keine Spoiler — aber glasklarer Status ab Minute 1:**
  - Die schuldige Person weiß **ab Phase 1 (`Onboarding`)** eindeutig, dass sie der/die Täter*in ist (roter Status-Banner + **Cover-Story / Bluff-Tipps**).
  - Unschuldige sehen klar **„DU BIST UNSCHULDIG“** (ohne Verwirrung durch verdächtige Fakten). Auch der Host sieht nur seine eigene Rolle.
- **Abendfüllendes 2–3h Design mit 7 Kategorien & tiefem Beziehungsnetz:**
  - **7 Kategorien auf jeder Karte:** `Aufenthalt vor der Tat` (gleichmäßig über alle Räume verteilt!), `Zeitlücke`, `Zugang`, `Gegenstand`, `Spur`, `Motiv`, `Alibi-Status`.
  - **Kein Klonen:** Jede unschuldige Person erfüllt maximal 2 von 5 Tat-Kriterien.
  - **Beziehungsnetzwerk (3 Intensitätsstufen):** Gegenseitige Kanten (*Brisant / Angespannt / Flüchtig*) + individuelle Beziehung zum Opfer.
  - **Abhakbare Phasen-Checklisten & Gesprächsstarter:** Richtzeiten (`~170 Min.`), 2–3 konkrete Aufgaben pro Phase, geheimer Täter-Tipp und *„Am Tisch vorgelesen“*-Haken pro Indiz.
- **5 bis 12 Mitspieler & 2 Opfer-Modi:**
  - **NPC-Opfer** (Standard): Alle `N` Personen ermitteln aktiv bis ins Finale.
  - **Spieler-Opfer**: Eine Person wird ab *Die Tat* zum **Geist-Zeugen** und erhält exklusive Kernbeweise.
- **2 Alters- & Setting-Profile:**
  - **Erwachsene-Krimi (ab 14 J.):** 3 ausführliche Szenarien (*Alpen-Chalet*, *Villa Goldener Salon*, *Galerie Moderna*) mit 12 Charakter-Dossiers (`backstory`, `speakingTip`), 12 Opfer-Beziehungen, `preCrimeEvent` & `crimeSceneDetail`.
  - **Familien-Geheimnis (ab 8–10 J., gewaltfrei):** 3 ausführliche Szenarien (*Hotel-Rezept*, *Museum-Kristall*, *Schulfest-Pokal*).
- **Exakter CSP-/Bitmask-Solver ([`docs/engine.js`](docs/engine.js)):**
  - 100 % der App-Hinweise sind mathematisch wahr und widerspruchsfrei — **mindestens 2 Indizien pro Spieler und Runde** (≥ 6 Indizien pro Person).
  - **Niemand scheidet in Runde 1 aus** (`survivorsAfterR1 === suspectCount`); erst Runde 2 reduziert deutlich (inkl. 2-stufiger Cross-Round-Ketten), und nach Runde 3 bleibt exakt 1 Täter*in.
  - **Anti-Spoiler:** Kein einzelner Hinweis überführt die schuldige Person allein.
  - **Hybride Wahrheitsregel:** App-Hinweise dürfen nicht gefälscht werden — mündlich bluffen bleibt bei Geheimnissen und Cover-Stories erlaubt.
- **Phasen-Ablauf mit automatischem Ready-Gate:**
  `Onboarding (~15 Min.)` → `Vor der Tat (~20 Min.)` → `Die Tat (~15 Min.)` → `Runde 1 (~30 Min.)` → `Runde 2 (~35 Min.)` → `Runde 3 (~35 Min.)` → `Finale (~20 Min., 4-Feld-Abstimmung, max. 6 P.)` → `Enthüllung & 7-Spalten-Wahrheitstabelle`.
- **P2P-Sync & Offline/Seed-Fallback ([`docs/sync.js`](docs/sync.js)):**
  - Kurzer 5-stelliger Raumcode, Einladungslink (`?room=XXXXX`), Multi-STUN & Live-Diagnoselog, lokales Reconnect-Token sowie einheitliche Phasen-Filterung (`filterPlayerPacketForPhase`) für P2P und Offline-Seed-Modus.
- **Optionales KI-Storytelling ([`docs/storyteller.js`](docs/storyteller.js)):**
  - Host-only Gemini Free Tier API Key (nur lokal gespeichert, geschwärzt in Logs, nie übertragen), alle 7 Kategorien + Backstories im Prompt, automatische Verneinungsprüfung & Original-Fallback.
- **Erweitertes Detektiv-Notizbuch:** Status-Toggle (`Unklar`/`Verdächtig`/`Ausgeschlossen`), 1-Zeilen-Notiz pro Person, Aufgaben-/Indizien-Checkboxes und Referenzliste aller 7 Kategorien.
- **Test-Modus (ohne 5 Handys):**
  - **Allein in 1 Tab:** Freie Plätze in der Lobby mit **Test-Bots** füllen.
  - **Echtes P2P in mehreren Tabs:** Links mit `?room=CODE&test=1&nick=Test+2` oder Checkbox *Test-Tab-Modus* (`sessionStorage`).
- **Externes Fall-Format (`krimi-case/v1`, [`docs/case_format.js`](docs/case_format.js)):**
  - Importiere eigene **Szenario-Vorlagen** (`mode: "scenario"`) oder **feste Fälle** (`mode: "fixed_case"`) inkl. voller 7-Kategorien-Unterstützung und Abwärtskompatibilität für ältere 4-Kategorien-JSONs. Doku in [`CASE_FORMAT.md`](CASE_FORMAT.md), Beispiele in [`examples/`](examples/).

## Projektstruktur

- `docs/` — Produktionsreife Web-App für GitHub Pages (`index.html`, `app.js`, `engine.js`, `case_format.js`, `scenarios.js`, `storyteller.js`, `sync.js`)
- `webapp/public/` — Identische Kopie für den optionalen Node/Express-Server
- `CASE_FORMAT.md` & `examples/` — Format-Spezifikation und fertige JSON-Beispiele (`krimi-case/v1`)
- `test_krimi_engine.js` — Automatisierte Node.js-Testsuite (14 Tests: 96 Fälle 5–12 Spieler, 0 R1-Eliminierungen, Raumverteilung, max 2/5 Matches, Täter-Status, Beziehungen, Phasen-Pläne, Bots, Import/Export inkl. Legacy-v1, Gemini-Payloads)
- `generator.py`, `main.py`, `storyteller.py` — Ursprüngliches Python-Logikrätsel (Referenz aus der Kopie)

## Tests ausführen

```bash
node test_krimi_engine.js
```

Alle 96 Kombinationen (`5–12` Spieler × `npc`/`player` × `erwachsene`/`familie` × 3 Seeds) werden in Ø ~3–4 ms pro Fall auf 100 % Schlüssigkeit geprüft.
