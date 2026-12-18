import json
import unittest

from generator import count_solutions, generate_case
from storyteller import build_prompt, strip_internal_fields


class TestPuzzleGenerator(unittest.TestCase):
    def test_uniqueness_minimality_and_anti_spoiler(self):
        configs = [
            ("leicht", 3),
            ("mittel", 4),
            ("schwer", 4),
            ("schwer", 5),
        ]
        for difficulty, n in configs:
            for seed in range(10):
                case = generate_case(difficulty=difficulty, n=n, seed=seed)
                clues = case["hinweise_raw"]

                # 1. Exakt eine Lösung
                self.assertEqual(
                    count_solutions(n, clues, limit=2),
                    1,
                    f"Nicht eindeutig für {difficulty}, n={n}, seed={seed}",
                )

                # 2. Minimalität (Pruning)
                for i in range(len(clues)):
                    without_one = clues[:i] + clues[i + 1 :]
                    self.assertGreaterEqual(
                        count_solutions(n, without_one, limit=2),
                        2,
                        f"Redundanter Hinweis gefunden bei {difficulty}, n={n}, seed={seed}, idx={i}",
                    )

                # 3. Anti-Spoiler-Sperre
                culprit = case["loesung"]["taeter"]
                culprit_idx = case["slots"]["personen"].index(culprit)
                mode = case["culprit_mode"]
                for c in clues:
                    if mode == "ort" and c["type"] == "PERSON_ORT_EQ":
                        self.assertNotEqual(c["p"], culprit_idx)
                    if mode == "gegenstand" and c["type"] == "PERSON_GEG_EQ":
                        self.assertNotEqual(c["p"], culprit_idx)

    def test_storyteller_prompt_strips_internal_fields(self):
        case = generate_case(difficulty="leicht", seed=42)
        stripped = strip_internal_fields(case)
        self.assertNotIn("hinweise_raw", stripped)
        self.assertNotIn("culprit_mode", stripped)

        prompt = build_prompt(case, thema="Der verschwundene Geburtstagskuchen")
        self.assertIn("Der verschwundene Geburtstagskuchen", prompt)
        self.assertIn("STRENGE LOGIK-REGELN", prompt)
        self.assertIn(json.dumps(stripped["taeter_hinweis"], ensure_ascii=False), prompt)


if __name__ == "__main__":
    unittest.main()
