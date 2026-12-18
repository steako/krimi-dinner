import itertools
import json
import random

DIFFICULTY_PROFILES = {
    "leicht": {  # Ab ca. 6 Jahren: 3 Verdächtige, direkte & einfache Ausschluss-Hinweise
        "default_n": 3,
        "weights": {
            "PERSON_ORT_EQ": 3,
            "PERSON_GEG_EQ": 3,
            "PERSON_ORT_NEQ": 4,
            "PERSON_GEG_NEQ": 4,
            "ORT_GEG_EQ": 2,
            "PERSON_OR_ORT": 1,
            "PERSON_OR_GEG": 1,
        },
    },
    "mittel": {  # Ab ca. 8 Jahren: 4 Verdächtige, mehr Querverbindungen & Weder-Noch
        "default_n": 4,
        "weights": {
            "PERSON_ORT_EQ": 1,
            "PERSON_GEG_EQ": 1,
            "PERSON_ORT_NEQ": 3,
            "PERSON_GEG_NEQ": 3,
            "ORT_GEG_EQ": 4,
            "ORT_GEG_NEQ": 2,
            "PERSON_OR_ORT": 2,
            "PERSON_OR_GEG": 2,
            "ORT_OR_GEG": 2,
            "PERSON_NEQ_PAIR_ORT": 2,
            "PERSON_NEQ_PAIR_GEG": 2,
            "EITHER_PERSON_AT_ORT": 2,
            "EITHER_PERSON_HAS_GEG": 2,
        },
    },
    "schwer": {  # Profis: 4-5 Verdächtige, keine direkten Zuordnungen, Entweder-Oder & Gruppen
        "default_n": 4,
        "weights": {
            "PERSON_ORT_NEQ": 3,
            "PERSON_GEG_NEQ": 3,
            "ORT_GEG_EQ": 4,
            "ORT_GEG_NEQ": 3,
            "PERSON_OR_ORT": 3,
            "PERSON_OR_GEG": 3,
            "ORT_OR_GEG": 3,
            "PERSON_NEQ_PAIR_ORT": 3,
            "PERSON_NEQ_PAIR_GEG": 3,
            "TWO_PERSONS_SAME_POOL_ORT": 3,
            "EITHER_PERSON_AT_ORT": 3,
            "EITHER_PERSON_HAS_GEG": 3,
        },
    },
}

ORT_ONLY_TYPES = (
    "PERSON_ORT_EQ",
    "PERSON_ORT_NEQ",
    "PERSON_OR_ORT",
    "PERSON_NEQ_PAIR_ORT",
    "TWO_PERSONS_SAME_POOL_ORT",
    "EITHER_PERSON_AT_ORT",
)
GEG_ONLY_TYPES = (
    "PERSON_GEG_EQ",
    "PERSON_GEG_NEQ",
    "PERSON_OR_GEG",
    "PERSON_NEQ_PAIR_GEG",
    "EITHER_PERSON_HAS_GEG",
)
CROSS_TYPES = ("ORT_GEG_EQ", "ORT_GEG_NEQ", "ORT_OR_GEG")


def satisfies_clue(clue, o_perm, g_perm):
    t = clue["type"]
    if t == "PERSON_ORT_EQ":
        return o_perm[clue["p"]] == clue["o"]
    if t == "PERSON_ORT_NEQ":
        return o_perm[clue["p"]] != clue["o"]
    if t == "PERSON_GEG_EQ":
        return g_perm[clue["p"]] == clue["g"]
    if t == "PERSON_GEG_NEQ":
        return g_perm[clue["p"]] != clue["g"]
    if t == "PERSON_OR_ORT":
        return o_perm[clue["p"]] in (clue["o1"], clue["o2"])
    if t == "PERSON_OR_GEG":
        return g_perm[clue["p"]] in (clue["g1"], clue["g2"])
    if t == "PERSON_NEQ_PAIR_ORT":
        return o_perm[clue["p"]] not in (clue["o1"], clue["o2"])
    if t == "PERSON_NEQ_PAIR_GEG":
        return g_perm[clue["p"]] not in (clue["g1"], clue["g2"])
    if t == "TWO_PERSONS_SAME_POOL_ORT":
        return o_perm[clue["p1"]] in (clue["o1"], clue["o2"]) and o_perm[clue["p2"]] in (clue["o1"], clue["o2"])
    if t == "EITHER_PERSON_AT_ORT":
        return o_perm[clue["p1"]] == clue["o"] or o_perm[clue["p2"]] == clue["o"]
    if t == "EITHER_PERSON_HAS_GEG":
        return g_perm[clue["p1"]] == clue["g"] or g_perm[clue["p2"]] == clue["g"]
    if t == "ORT_GEG_EQ":
        return g_perm[o_perm.index(clue["o"])] == clue["g"]
    if t == "ORT_GEG_NEQ":
        return g_perm[o_perm.index(clue["o"])] != clue["g"]
    if t == "ORT_OR_GEG":
        return g_perm[o_perm.index(clue["o"])] in (clue["g1"], clue["g2"])
    raise ValueError(f"Unbekannter Hinweistyp: {t}")


def count_solutions(n, clues, limit=2, must_violate=None):
    """Zählt gültige Lösungen bis maximal `limit` (schneller Abbruch)."""
    p_ort = [c for c in clues if c["type"] in ORT_ONLY_TYPES]
    p_geg = [c for c in clues if c["type"] in GEG_ONLY_TYPES]
    cross = [c for c in clues if c["type"] in CROSS_TYPES]

    valid_o = [p for p in itertools.permutations(range(n)) if all(satisfies_clue(c, p, None) for c in p_ort)]
    if not valid_o:
        return 0
    valid_g = [p for p in itertools.permutations(range(n)) if all(satisfies_clue(c, None, p) for c in p_geg)]
    if not valid_g:
        return 0

    count = 0
    for o_perm in valid_o:
        ort_to_p = {o_val: p_idx for p_idx, o_val in enumerate(o_perm)}
        for g_perm in valid_g:
            ok = True
            for c in cross:
                p_idx = ort_to_p[c["o"]]
                if c["type"] == "ORT_GEG_EQ" and g_perm[p_idx] != c["g"]:
                    ok = False
                    break
                if c["type"] == "ORT_GEG_NEQ" and g_perm[p_idx] == c["g"]:
                    ok = False
                    break
                if c["type"] == "ORT_OR_GEG" and g_perm[p_idx] not in (c["g1"], c["g2"]):
                    ok = False
                    break
            if not ok:
                continue
            if must_violate and satisfies_clue(must_violate, o_perm, g_perm):
                continue
            count += 1
            if count >= limit:
                return count
    return count


def build_candidate_clues(n, true_o, true_g, culprit_idx, culprit_mode):
    """Erzeugt alle wahren Hinweise zur Lösung (ohne Täter-Spoiler)."""
    clues = []
    for p in range(n):
        o_true, g_true = true_o[p], true_g[p]

        # Anti-Spoiler: Täter nicht direkt mit dem entscheidenden Tat-Merkmal verknüpfen
        if not (p == culprit_idx and culprit_mode == "ort"):
            clues.append({"type": "PERSON_ORT_EQ", "p": p, "o": o_true})
        if not (p == culprit_idx and culprit_mode == "gegenstand"):
            clues.append({"type": "PERSON_GEG_EQ", "p": p, "g": g_true})

        clues.append({"type": "ORT_GEG_EQ", "o": o_true, "g": g_true})

        wrong_o = [o for o in range(n) if o != o_true]
        for o in wrong_o:
            clues.append({"type": "PERSON_ORT_NEQ", "p": p, "o": o})
            pair = [o_true, o]
            random.shuffle(pair)
            clues.append({"type": "PERSON_OR_ORT", "p": p, "o1": pair[0], "o2": pair[1]})

        for o1, o2 in itertools.combinations(wrong_o, 2):
            clues.append({"type": "PERSON_NEQ_PAIR_ORT", "p": p, "o1": o1, "o2": o2})

        wrong_g = [g for g in range(n) if g != g_true]
        for g in wrong_g:
            clues.append({"type": "PERSON_GEG_NEQ", "p": p, "g": g})
            clues.append({"type": "ORT_GEG_NEQ", "o": o_true, "g": g})

            g_pair = [g_true, g]
            random.shuffle(g_pair)
            clues.append({"type": "PERSON_OR_GEG", "p": p, "g1": g_pair[0], "g2": g_pair[1]})

            og_pair = [g_true, g]
            random.shuffle(og_pair)
            clues.append({"type": "ORT_OR_GEG", "o": o_true, "g1": og_pair[0], "g2": og_pair[1]})

        for g1, g2 in itertools.combinations(wrong_g, 2):
            clues.append({"type": "PERSON_NEQ_PAIR_GEG", "p": p, "g1": g1, "g2": g2})

    for p1, p2 in itertools.combinations(range(n), 2):
        o_pair = [true_o[p1], true_o[p2]]
        random.shuffle(o_pair)
        clues.append({"type": "TWO_PERSONS_SAME_POOL_ORT", "p1": p1, "p2": p2, "o1": o_pair[0], "o2": o_pair[1]})

        # Entweder Person A oder Person B war an Ort O / hatte Gegenstand G
        p_pair_o = [p1, p2]
        random.shuffle(p_pair_o)
        clues.append({"type": "EITHER_PERSON_AT_ORT", "p1": p_pair_o[0], "p2": p_pair_o[1], "o": true_o[p1]})

        p_pair_g = [p1, p2]
        random.shuffle(p_pair_g)
        clues.append({"type": "EITHER_PERSON_HAS_GEG", "p1": p_pair_g[0], "p2": p_pair_g[1], "g": true_g[p2]})

    return clues


def render_clue_template(c, personen, orte, gegenstaende):
    """Erzeugt eine eindeutige, logisch unverfälschte Satzvorlage für das LLM."""
    t = c["type"]
    if t == "PERSON_ORT_EQ":
        return f"{personen[c['p']]} war am Ort: {orte[c['o']]}."
    if t == "PERSON_ORT_NEQ":
        return f"{personen[c['p']]} war NICHT am Ort: {orte[c['o']]}."
    if t == "PERSON_GEG_EQ":
        return f"{personen[c['p']]} hatte den Gegenstand: {gegenstaende[c['g']]}."
    if t == "PERSON_GEG_NEQ":
        return f"{personen[c['p']]} hatte NICHT den Gegenstand: {gegenstaende[c['g']]}."
    if t == "ORT_GEG_EQ":
        return f"Die Person am Ort '{orte[c['o']]}' hatte den Gegenstand: {gegenstaende[c['g']]}."
    if t == "ORT_GEG_NEQ":
        return f"Die Person am Ort '{orte[c['o']]}' hatte NICHT den Gegenstand: {gegenstaende[c['g']]}."
    if t == "PERSON_OR_ORT":
        return f"{personen[c['p']]} war entweder am Ort '{orte[c['o1']]}' oder am Ort '{orte[c['o2']]}'."
    if t == "PERSON_OR_GEG":
        return f"{personen[c['p']]} hatte entweder den Gegenstand '{gegenstaende[c['g1']]}' oder den Gegenstand '{gegenstaende[c['g2']]}'."
    if t == "ORT_OR_GEG":
        return f"Die Person am Ort '{orte[c['o']]}' hatte entweder den Gegenstand '{gegenstaende[c['g1']]}' oder den Gegenstand '{gegenstaende[c['g2']]}'."
    if t == "PERSON_NEQ_PAIR_ORT":
        return f"{personen[c['p']]} war weder am Ort '{orte[c['o1']]}' noch am Ort '{orte[c['o2']]}'."
    if t == "PERSON_NEQ_PAIR_GEG":
        return f"{personen[c['p']]} hatte weder den Gegenstand '{gegenstaende[c['g1']]}' noch den Gegenstand '{gegenstaende[c['g2']]}'."
    if t == "TWO_PERSONS_SAME_POOL_ORT":
        return f"{personen[c['p1']]} und {personen[c['p2']]} waren an den Orten '{orte[c['o1']]}' und '{orte[c['o2']]}' (Reihenfolge unbekannt)."
    if t == "EITHER_PERSON_AT_ORT":
        return f"Entweder {personen[c['p1']]} oder {personen[c['p2']]} war am Ort '{orte[c['o']]}'."
    if t == "EITHER_PERSON_HAS_GEG":
        return f"Entweder {personen[c['p1']]} oder {personen[c['p2']]} hatte den Gegenstand '{gegenstaende[c['g']]}'."
    raise ValueError(t)


def generate_case(difficulty="leicht", n=None, seed=None):
    if difficulty not in DIFFICULTY_PROFILES:
        raise ValueError(f"Unbekannte Schwierigkeit: {difficulty}")

    if seed is not None:
        random.seed(seed)

    profile = DIFFICULTY_PROFILES[difficulty]
    n = n or profile["default_n"]
    weights_map = profile["weights"]

    # Neutrale Platzhalter – das LLM (oder eine Themenliste) ersetzt diese konsistent
    personen = [f"VERDÄCHTIGE_R_{i+1}" for i in range(n)]
    orte = [f"ORT_{i+1}" for i in range(n)]
    gegenstaende = [f"GEGENSTAND_{i+1}" for i in range(n)]

    true_o = list(range(n))
    true_g = list(range(n))
    random.shuffle(true_o)
    random.shuffle(true_g)

    culprit_idx = random.randrange(n)
    culprit_mode = random.choice(["ort", "gegenstand"])

    all_clues = build_candidate_clues(n, true_o, true_g, culprit_idx, culprit_mode)
    pool = [c for c in all_clues if weights_map.get(c["type"], 0) > 0]

    # Gewichtete Ziehung ohne Zurücklegen
    ordered = []
    while pool:
        w = [weights_map[c["type"]] for c in pool]
        chosen = random.choices(pool, weights=w, k=1)[0]
        ordered.append(chosen)
        pool.remove(chosen)

    # 1. Hinweissammlung aufbauen, nur wirklich einschränkende Hinweise aufnehmen
    selected = []
    for clue in ordered:
        if count_solutions(n, selected, limit=1, must_violate=clue) >= 1:
            selected.append(clue)
            if count_solutions(n, selected, limit=2) == 1:
                break

    # 2. Minimierung (Pruning): redundante Hinweise entfernen
    random.shuffle(selected)
    for i in range(len(selected) - 1, -1, -1):
        trial = selected[:i] + selected[i + 1:]
        if count_solutions(n, trial, limit=2) == 1:
            selected = trial

    # Täter-Indiz für die finale Deduktion
    if culprit_mode == "ort":
        taeter_hinweis = f"Die Tat geschah am Ort: {orte[true_o[culprit_idx]]}."
    else:
        taeter_hinweis = f"Am Tatort wurde zurückgelassen: {gegenstaende[true_g[culprit_idx]]}."

    return {
        "schwierigkeit": difficulty,
        "anzahl_verdaechtige": n,
        "slots": {
            "personen": personen,
            "orte": orte,
            "gegenstaende": gegenstaende,
        },
        "hinweise_raw": selected,
        "hinweise_template": [
            {"id": idx + 1, "typ": c["type"], "logik": render_clue_template(c, personen, orte, gegenstaende)}
            for idx, c in enumerate(selected)
        ],
        "taeter_hinweis": taeter_hinweis,
        "culprit_mode": culprit_mode,
        "loesung": {
            "taeter": personen[culprit_idx],
            "tabelle": [
                {
                    "person": personen[i],
                    "ort": orte[true_o[i]],
                    "gegenstand": gegenstaende[true_g[i]],
                }
                for i in range(n)
            ],
        },
    }


if __name__ == "__main__":
    case = generate_case(difficulty="leicht", seed=42)
    print(json.dumps(case, indent=2, ensure_ascii=False))
