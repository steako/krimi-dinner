# Externes Fall-Format (`krimi-case/v1`)

Mit diesem JSON-Format kannst du eigene **Szenario-Vorlagen** oder **komplette, fertige Fälle** von außen in die Krimi-Dinner-App bringen (z. B. selbst geschrieben oder mit einem anderen Tool/LLM erzeugt).

**Wo importieren?**
Startseite → **„📂 Eigenen Fall / Szenario mitbringen (JSON)“** → Datei wählen oder JSON einfügen → **„✓ Prüfen & übernehmen“**.
Deine Gäste brauchen keine Datei: Der Host verteilt alle Rollenpakete automatisch über P2P.

---

## Variante 1: `"mode": "scenario"` (Szenario-Vorlage — empfohlen)

Du lieferst die Welt (Rollen, Orte, Zeiten, Indizien, Motive, Geheimnisse). Der exakte Solver der App erzeugt daraus beliebig viele mathematisch geprüfte, eindeutige Fälle.

```json
{
  "format": "krimi-case/v1",
  "mode": "scenario",
  "id": "nachtzug_nordstern",
  "profile": "erwachsene",
  "title": "Mord im Nachtzug „Nordstern“",
  "subtitle": "Ein abgeriegelter Schlafwagen zwischen Hamburg und Zürich.",
  "settingSummary": "2–3 Sätze Einstimmung ohne Indizien.",
  "crimeIntro": "2–3 Sätze zum Moment der Tat ohne Täter-Spoiler.",
  "npcVictim": {
    "name": "Konrad von Esche",
    "role": "Sammler & Finanzier",
    "bio": "Kurze Beschreibung des Opfers."
  },
  "orte": ["Speisewagen", "Aussichts-Lounge", "Schlafwagen A", "Gepäckabteil", "Barwagen", "Dienstgang"],
  "zeitfenster": ["22:00–22:20", "22:20–22:40", "22:40–23:00", "23:00–23:20"],
  "gegenstaende": ["Messing-Abteilschlüssel", "Zerbrochenes Monokel", "Kaffee-Thermosflasche", "Seidenhandschuh", "Gepäckschein", "Füllfederhalter", "Telegramm"],
  "motive": ["Erpressung", "Streit um Fälschung", "Verlust einer Firma", "Verrat", "Schulden", "Enterbung"],
  "harmlessSecrets": [
    "Du hast heimlich den Sitzplatz getauscht."
  ],
  "characters": [
    { "name": "Dr. Vera Lindemann", "role": "Kunsthistorikerin", "vibe": "Scharfsinnig, ruhig." }
  ]
}
```

**Mindestanforderungen:**
- `profile`: `"erwachsene"` oder `"familie"`
- `orte`: ≥ 3 (empfohlen 6), `zeitfenster`: ≥ 2 (empfohlen 4), `gegenstaende`: ≥ 3 (empfohlen 7), `motive`: ≥ 3 (empfohlen 6)
- `characters`: ≥ 5 eindeutige Namen (bis 12 werden pro Runde genutzt)
- `harmlessSecrets`: optional (fehlende werden automatisch ergänzt)

---

## Variante 2: `"mode": "fixed_case"` (Fertiger, fester Fall)

Du bringst einen kompletten Fall mit genau 5–12 festen Rollen, konkretem Opfer, Tat-Fakten und Hinweisen für Runde 1–3 mit.

```json
{
  "format": "krimi-case/v1",
  "mode": "fixed_case",
  "id": "mein_fester_fall",
  "profile": "erwachsene",
  "victimMode": "npc",
  "title": "Titel des Falls",
  "subtitle": "Kurzer Untertitel",
  "settingSummary": "Einstimmung...",
  "crimeIntro": "Moment der Tat...",
  "victim": { "name": "Opfer Name", "role": "Rolle", "bio": "Kurzbio" },
  "crimeFacts": {
    "ort": "Speisewagen",
    "zeit": "22:00–22:20",
    "geg": "Seidenhandschuh",
    "motiv": "Erpressung"
  },
  "domains": {
    "orte": ["Speisewagen", "Barwagen", "Dienstgang"],
    "zeitfenster": ["22:00–22:20", "22:20–22:40"],
    "gegenstaende": ["Seidenhandschuh", "Monokel", "Telegramm"],
    "motive": ["Erpressung", "Schulden", "Verrat"]
  },
  "players": [
    {
      "name": "Anna",
      "role": "Journalistin",
      "vibe": "Neugierig, scharf.",
      "isCulprit": false,
      "isVictim": false,
      "secret": "Du hast heute heimlich telefoniert.",
      "ownFacts": {
        "ort": "Barwagen",
        "zeit": "22:00–22:20",
        "geg": "Monokel",
        "motiv": "Schulden"
      },
      "clues": {
        "1": [{ "id": "C1", "core": true, "text": "Anna war sicher im Barwagen." }],
        "2": [{ "id": "C2", "core": false, "text": "Beispiel-Hinweis Runde 2." }],
        "3": [{ "id": "C3", "core": false, "text": "Beispiel-Hinweis Runde 3." }]
      }
    }
  ],
  "proofSteps": ["Optionaler Schritt 1", "Optionaler Schritt 2"]
}
```

### Optional: Mathematische Logik-Prüfung (`logic`)
Wenn **alle** Hinweise zusätzlich ein `logic`-Objekt enthalten, prüft die App beim Import exakt auf Widerspruchsfreiheit, Anti-Spoiler und eindeutige Lösung nach Runde 3. Dabei kannst du direkt Namen & Strings verwenden:

Unterstützte `attr`-Werte (v2, volle 7 Kategorien — alte v1-Aliase `ort`/`zeit`/`geg` werden automatisch akzeptiert):
`aufenthalt` (Aliase: `ort`), `zeitluecke` (Alias: `zeit`), `zugang`, `gegenstand` (Alias: `geg`), `spur`, `motiv`, `alibi`.

| `logic.type` | Felder |
| --- | --- |
| `PERSON_EQ` / `PERSON_NEQ` | `attr`, `pName`, `val` |
| `PERSON_IN_PAIR` / `PERSON_NEQ_PAIR` | `attr`, `pName`, `v1`, `v2` |
| `SAME_ATTR` / `DIFF_ATTR` | `attr`, `p1Name`, `p2Name` |
| `GROUP_NEQ` / `AT_LEAST_ONE_EQ` | `attr`, `pNames` (Array ≥ 2), `val` |
| `CROSS_EQ_IMPLIES_NEQ` | `attrA`, `valA`, `attrB`, `valB` |

Ohne `logic`-Felder wird der Fall als **Freitext-Fall** (`text_only`) mit Strukturprüfung importiert und entsprechend gekennzeichnet.

### v2-Erweiterungen (optional, werden bei älteren v1-JSONs automatisch ergänzt)
- **Szenario (`mode: "scenario"`):** `preCrimeEvent`, `crimeSceneDetail`, `zugaenge`, `spuren`, `alibis`, `victimRelations` (`[{ label, intensity: 1..3, detail }]`), sowie pro Charakter `backstory` und `speakingTip`.
- **Fester Fall (`mode: "fixed_case"`):** `crimeFacts` mit `tatort`, `zeitluecke`, `zugang`, `gegenstand`, `spur`, `motiv`; `ownFacts` mit allen 7 Feldern; optional `culpritBriefing`, `victimRelation`, `relationships`, `phasePlan`.

### Tipp: Export & Beispiele
- In der App unter **„Externen Fall / Szenario mitbringen“** gibt es fertige Download-Buttons für beide Beispiel-Dateien (auch im Ordner [`examples/`](examples/)).
- Nach jeder abgeschlossenen Runde kannst du auf dem **Enthüllungs-Screen** mit **„Fall als JSON exportieren“** den kompletten Fall inkl. verifizierter `logic`-Felder speichern.
