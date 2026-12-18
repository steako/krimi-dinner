import json
import os
import urllib.error
import urllib.request

DEFAULT_OLLAMA_URL = os.environ.get("OLLAMA_HOST", "http://localhost:11434").rstrip("/")
DEFAULT_MODEL = os.environ.get("OLLAMA_MODEL", "codestral")

DIFFICULTY_TO_AGE = {
    "leicht": "6–7",
    "mittel": "8–10",
    "schwer": "10–12",
}

STORY_PROMPT_TEMPLATE = """Du bist ein Kinderbuch-Autor für spannende, gewaltfreie Detektiv-Rätsel (Zielgruppe: {alter} Jahre).
Du erhältst ein mathematisch geprüftes Rätsel-JSON mit Platzhaltern und logischen Hinweisen.

DEINE AUFGABE:
1. Erfinde ein kindgerechtes Setting (z. B. verschwundener Kuchen im Zoo, geklauter Pokal beim Schulfest) und erstelle ein 1:1-Mapping für alle Platzhalter in `slots`.
2. Schreibe eine kurze Einleitung (max. 4 Sätze) und stelle alle Verdächtigen und alle aktiven Indizienkategorien als übersichtliche Liste vor.
3. Formuliere JEDEN Eintrag aus `hinweise_template` als genau einen nummerierten, atmosphärischen Hinweis-Satz um.
4. Baue `taeter_hinweis` als abschließendes Beweisstück ein ("Wer war es?").
5. Füge ganz am Ende (getrennt durch "---") die Lösungstabelle aus `loesung` und eine kurze, kindgerechte Zusammenfassung (3–4 Sätze) hinzu. WICHTIG: Die Lösung im JSON ist bereits mathematisch bewiesen — rechne das Rätsel NICHT neu durch und prüfe keine Permutationen, sondern übertrage die Platzhalter 1:1.

STRENGE LOGIK-REGELN (NICHT VERLETZEN):
- Verändere niemals die Wahrheitswerte oder Verneinungen ("NICHT" / "weder ... noch" muss eindeutig verneint bleiben, kein "wahrscheinlich" oder "kaum").
- Erwähne in einem Hinweis-Satz KEINE weiteren Personen, Orte, Gegenstände oder Kategorien aus den Listen, die in der jeweiligen JSON-Vorlage nicht vorkommen.
- Verwende überall exakt dieselben Namen und Begriffe wie in der Eingangsliste (keine Synonyme wie "Taschenlampe" und später "Leuchte").
- Füge keine eigenen zusätzlichen Indizien in der Einleitung hinzu.

HIER IST DAS RÄTSEL-JSON:
{blueprint_json}
"""


def strip_internal_fields(case: dict) -> dict:
    """Entfernt interne Solver-Felder, bevor das Blueprint-JSON an das LLM geht."""
    return {
        "schwierigkeit": case["schwierigkeit"],
        "anzahl_verdaechtige": case["anzahl_verdaechtige"],
        "slots": case["slots"],
        "hinweise_template": case["hinweise_template"],
        "taeter_hinweis": case["taeter_hinweis"],
        "loesung": case["loesung"],
    }


def build_prompt(case: dict, alter: str | None = None, thema: str | None = None) -> str:
    zielgruppe = alter or DIFFICULTY_TO_AGE.get(case["schwierigkeit"], "8–10")
    blueprint = strip_internal_fields(case)
    prompt = STORY_PROMPT_TEMPLATE.format(
        alter=zielgruppe,
        blueprint_json=json.dumps(blueprint, ensure_ascii=False),
    )
    if thema:
        prompt += f"\nWUNSCH-THEMA FÜR DAS SETTING:\n{thema}\n"
    return prompt


def list_ollama_models(ollama_url: str = DEFAULT_OLLAMA_URL, timeout: int = 5) -> list[str]:
    """Fragt die lokal verfügbaren Ollama-Modelle ab."""
    req = urllib.request.Request(f"{ollama_url}/api/tags", method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return [m["name"] for m in data.get("models", [])]


def generate_story_with_ollama(
    case: dict,
    model: str = DEFAULT_MODEL,
    ollama_url: str = DEFAULT_OLLAMA_URL,
    alter: str | None = None,
    thema: str | None = None,
    temperature: float = 0.4,
    timeout: int = 120,
) -> str:
    """Sendet das geprüfte Rätsel-Blueprint an lokales Ollama (z. B. Mistral Code / codestral)."""
    prompt = build_prompt(case, alter=alter, thema=thema)
    payload = {
        "model": model,
        "messages": [
            {
                "role": "system",
                "content": (
                    "Du hältst dich strikt an alle logischen Regeln und Platzhalter-Mappings. "
                    "Antworte auf Deutsch in klarem Markdown."
                ),
            },
            {"role": "user", "content": prompt},
        ],
        "stream": False,
        "options": {
            "temperature": temperature,
        },
    }

    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        f"{ollama_url}/api/chat",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.URLError as exc:
        raise ConnectionError(
            f"Lokales Ollama unter {ollama_url} nicht erreichbar ({exc.reason}). "
            f"Bitte Ollama starten (`ollama serve`) und sicherstellen, dass '{model}' "
            f"geladen ist (`ollama pull {model}`)."
        ) from exc

    return data["message"]["content"]


DEFAULT_GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite")


def generate_story_with_gemini(
    case: dict,
    api_key: str | None = None,
    model: str = DEFAULT_GEMINI_MODEL,
    alter: str | None = None,
    thema: str | None = None,
    thinking_level: str | None = None,
    timeout: int = 90,
) -> str:
    """Sendet das geprüfte Rätsel-Blueprint an die Gemini API (Free Tier)."""
    key = api_key or os.environ.get("GEMINI_API_KEY", "")
    if not key:
        raise ValueError(
            "Kein Gemini API Key gefunden. Bitte GEMINI_API_KEY setzen oder --gemini-api-key angeben."
        )

    level = (thinking_level or ("MINIMAL" if "flash-lite" in model else "LOW")).upper()
    if level == "MINIMAL" and "flash-lite" not in model:
        level = "LOW"

    prompt = build_prompt(case, alter=alter, thema=thema)
    payload = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "maxOutputTokens": 16384,
            "thinkingConfig": {"thinkingLevel": level},
        },
    }
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        f"?key={key}"
    )
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise ConnectionError(f"Gemini API Fehler ({exc.code}): {detail}") from exc
    except urllib.error.URLError as exc:
        raise ConnectionError(f"Gemini API nicht erreichbar: {exc.reason}") from exc

    candidates = data.get("candidates", [])
    if not candidates:
        raise ValueError(f"Keine Antwort von Gemini erhalten: {data}")
    parts = candidates[0].get("content", {}).get("parts", [])
    return "".join(p.get("text", "") for p in parts if not p.get("thought"))
