import argparse
import json
import sys

from generator import generate_case
from storyteller import (
    DEFAULT_GEMINI_MODEL,
    DEFAULT_MODEL,
    DEFAULT_OLLAMA_URL,
    build_prompt,
    generate_story_with_gemini,
    generate_story_with_ollama,
    list_ollama_models,
    strip_internal_fields,
)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Zweistufiger Detektiv-Rätsel-Generator (Deterministischer Solver + Gemini Free Tier / Ollama)."
    )
    parser.add_argument(
        "--difficulty",
        choices=["leicht", "mittel", "schwer"],
        default="leicht",
        help="Schwierigkeitsgrad (Standard: leicht)",
    )
    parser.add_argument(
        "--suspects",
        type=int,
        default=None,
        help="Anzahl Verdächtiger (optional, Standard je nach Schwierigkeit)",
    )
    parser.add_argument("--seed", type=int, default=None, help="Zufalls-Seed für reproduzierbare Fälle")
    parser.add_argument("--thema", type=str, default=None, help="Optionales Wunsch-Thema für die Geschichte")
    parser.add_argument("--alter", type=str, default=None, help="Altersgruppe (z. B. '7–9')")
    parser.add_argument(
        "--provider",
        choices=["gemini", "ollama"],
        default="gemini",
        help="LLM-Provider für Stufe 2 (Standard: gemini)",
    )
    parser.add_argument(
        "--model",
        type=str,
        default=None,
        help=f"Modellname (Standard: {DEFAULT_GEMINI_MODEL} für gemini, {DEFAULT_MODEL} für ollama)",
    )
    parser.add_argument("--gemini-api-key", type=str, default=None, help="Gemini API Key (alternativ: GEMINI_API_KEY)")
    parser.add_argument(
        "--ollama-url",
        type=str,
        default=DEFAULT_OLLAMA_URL,
        help=f"Ollama-Basis-URL (Standard: {DEFAULT_OLLAMA_URL})",
    )
    parser.add_argument(
        "--blueprint-only",
        action="store_true",
        help="Nur das deterministische Blueprint-JSON ausgeben (kein LLM-Aufruf)",
    )
    parser.add_argument(
        "--prompt-only",
        action="store_true",
        help="Nur den fertigen LLM-Prompt inkl. Blueprint ausgeben (kein LLM-Aufruf)",
    )
    parser.add_argument(
        "--list-models",
        action="store_true",
        help="Verfügbare Modelle im lokalen Ollama anzeigen und beenden",
    )
    args = parser.parse_args()

    if args.list_models:
        try:
            models = list_ollama_models(args.ollama_url)
            print("Verfügbare Ollama-Modelle:" if models else "Keine Modelle gefunden.")
            for m in models:
                print(f" - {m}")
            return 0
        except Exception as exc:
            print(f"Fehler beim Abrufen der Ollama-Modelle: {exc}", file=sys.stderr)
            return 1

    case = generate_case(difficulty=args.difficulty, n=args.suspects, seed=args.seed)

    if args.blueprint_only:
        print(json.dumps(strip_internal_fields(case), indent=2, ensure_ascii=False))
        return 0

    if args.prompt_only:
        print(build_prompt(case, alter=args.alter, thema=args.thema))
        return 0

    try:
        if args.provider == "gemini":
            story = generate_story_with_gemini(
                case=case,
                api_key=args.gemini_api_key,
                model=args.model or DEFAULT_GEMINI_MODEL,
                alter=args.alter,
                thema=args.thema,
            )
        else:
            story = generate_story_with_ollama(
                case=case,
                model=args.model or DEFAULT_MODEL,
                ollama_url=args.ollama_url,
                alter=args.alter,
                thema=args.thema,
            )
        print(story)
        return 0
    except (ConnectionError, ValueError) as exc:
        print(f"Fehler: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
