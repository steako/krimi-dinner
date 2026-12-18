# Krimi-Dinner App

Eigenständige Kopie auf Basis von [`steako/detektiv-raetsel`](https://github.com/steako/detektiv-raetsel) als Grundlage für eine **Krimi-Dinner-App**.

## Enthaltene Basis
1. **Stufe 1 (Deterministischer Solver & Generator):**
   - Exakter Permutations-/Bitmask-CSP-Solver (garantiert exakt 1 Lösung)
   - Minimalitäts-Pruning (keine überflüssigen Füllsätze)
   - Anti-Spoiler-Sperre für den Täter
   - 14 Hinweistypen & frei wählbare Indizienkategorien (`Ort`, `Gegenstand`, `Motiv`, `Uhrzeit`, `Spur`, eigene Kategorien) für 3–6 Verdächtige

2. **Stufe 2 (Storytelling):**
   - **Web-App (`docs/index.html` & `webapp/`):** Gemini-Free-Tier-Integration (`gemini-3.5-flash-lite`, `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-4-neon`), Live-SSE-Streaming & Standard-Request-Modus, Watchdog-Timeouts, Auto-Fallback, Live-Gedanken und KI-Schnittstellen-Log.
   - **Python-CLI (`main.py`, `generator.py`, `storyteller.py`):** Unterstützt `--provider gemini` und `--provider ollama`.

## Schnellstart (Web-App)
```bash
cd webapp
npm install
npm start
```

## Schnellstart (Python-CLI & Tests)
```bash
python3 -m unittest -v test_generator.py
python3 main.py --difficulty leicht --seed 42 --blueprint-only
```
