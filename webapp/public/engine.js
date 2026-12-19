(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    const scenarios = require("./scenarios.js");
    module.exports = factory(scenarios);
  } else {
    root.KRIMI_ENGINE = factory(root.KRIMI_SCENARIOS);
  }
})(typeof self !== "undefined" ? self : this, function (SCENARIOS) {
  "use strict";

  const PHASES = [
    { id: "onboarding", order: 0, label: "Onboarding", shortLabel: "Start" },
    { id: "vor_der_tat", order: 1, label: "Vor der Tat", shortLabel: "Vorspiel" },
    { id: "tat", order: 2, label: "Die Tat", shortLabel: "Die Tat" },
    { id: "runde_1", order: 3, label: "Ermittlungsrunde 1", shortLabel: "Runde 1" },
    { id: "runde_2", order: 4, label: "Ermittlungsrunde 2", shortLabel: "Runde 2" },
    { id: "runde_3", order: 5, label: "Ermittlungsrunde 3", shortLabel: "Runde 3" },
    { id: "finale", order: 6, label: "Finale & Abstimmung", shortLabel: "Finale" },
  ];

  const ATTR_KEYS = ["ort", "zeit", "geg", "motiv"];

  // Deterministischer PRNG (Mulberry32)
  function createRng(seed) {
    let a = (Number(seed) >>> 0) || 1;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(arr, rng) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function pick(arr, rng) {
    return arr[Math.floor(rng() * arr.length)];
  }

  function randomOther(max, exclude, rng) {
    const choices = [];
    for (let i = 0; i < max; i++) {
      if (i !== exclude) choices.push(i);
    }
    return pick(choices, rng);
  }

  // Exakte Wahrheitsprüfung jedes Hinweistyps gegen den wahren Zustand
  function evaluateClueTruth(clue, state) {
    const { suspects } = state;
    switch (clue.type) {
      case "PERSON_EQ":
        return suspects[clue.p][clue.attr] === clue.val;
      case "PERSON_NEQ":
        return suspects[clue.p][clue.attr] !== clue.val;
      case "PERSON_IN_PAIR":
        return suspects[clue.p][clue.attr] === clue.v1 || suspects[clue.p][clue.attr] === clue.v2;
      case "PERSON_NEQ_PAIR":
        return suspects[clue.p][clue.attr] !== clue.v1 && suspects[clue.p][clue.attr] !== clue.v2;
      case "SAME_ATTR":
        return suspects[clue.p1][clue.attr] === suspects[clue.p2][clue.attr];
      case "DIFF_ATTR":
        return suspects[clue.p1][clue.attr] !== suspects[clue.p2][clue.attr];
      case "GROUP_NEQ":
        return clue.ps.every((p) => suspects[p][clue.attr] !== clue.val);
      case "AT_LEAST_ONE_EQ":
        return clue.ps.some((p) => suspects[p][clue.attr] === clue.val);
      case "CROSS_EQ_IMPLIES_NEQ":
        // Wenn eine Person attrA === valA hat, dann hat sie NICHT attrB === valB
        return suspects.every((s) => !(s[clue.attrA] === clue.valA && s[clue.attrB] === clue.valB));
      case "ALIBI_SAFE_ATTR":
        // Bestätigt für zwei Verdächtige, dass mindestens eine der genannten Aussagen wahr ist (beide sind wahr)
        return suspects[clue.p1][clue.attr1] === clue.val1 || suspects[clue.p2][clue.attr2] === clue.val2;
      default:
        throw new Error(`Unbekannter Hinweistyp: ${clue.type}`);
    }
  }

  // Exakter Bitmask-Domain-Solver: bestimmt alle noch möglichen Täter
  function solvePossibleCulprits(suspectCount, domainSizes, crime, clues, activeAttrs) {
    const dom = {};
    for (const attr of ATTR_KEYS) {
      const fullMask = (1 << domainSizes[attr]) - 1;
      dom[attr] = new Int32Array(suspectCount).fill(fullMask);
    }

    // Statische Constraint-Propagation (Fixpunkt)
    let changed = true;
    let iter = 0;
    while (changed && iter < 40) {
      changed = false;
      iter++;

      for (const c of clues) {
        if (c.type === "PERSON_EQ") {
          const bit = 1 << c.val;
          const next = dom[c.attr][c.p] & bit;
          if (next === 0) return { contradiction: true, possibleCulprits: [], domains: dom };
          if (next !== dom[c.attr][c.p]) {
            dom[c.attr][c.p] = next;
            changed = true;
          }
        } else if (c.type === "PERSON_NEQ") {
          const next = dom[c.attr][c.p] & ~(1 << c.val);
          if (next === 0) return { contradiction: true, possibleCulprits: [], domains: dom };
          if (next !== dom[c.attr][c.p]) {
            dom[c.attr][c.p] = next;
            changed = true;
          }
        } else if (c.type === "PERSON_IN_PAIR") {
          const mask = (1 << c.v1) | (1 << c.v2);
          const next = dom[c.attr][c.p] & mask;
          if (next === 0) return { contradiction: true, possibleCulprits: [], domains: dom };
          if (next !== dom[c.attr][c.p]) {
            dom[c.attr][c.p] = next;
            changed = true;
          }
        } else if (c.type === "PERSON_NEQ_PAIR") {
          const mask = ~((1 << c.v1) | (1 << c.v2));
          const next = dom[c.attr][c.p] & mask;
          if (next === 0) return { contradiction: true, possibleCulprits: [], domains: dom };
          if (next !== dom[c.attr][c.p]) {
            dom[c.attr][c.p] = next;
            changed = true;
          }
        } else if (c.type === "GROUP_NEQ") {
          const mask = ~(1 << c.val);
          for (const p of c.ps) {
            const next = dom[c.attr][p] & mask;
            if (next === 0) return { contradiction: true, possibleCulprits: [], domains: dom };
            if (next !== dom[c.attr][p]) {
              dom[c.attr][p] = next;
              changed = true;
            }
          }
        } else if (c.type === "SAME_ATTR") {
          const common = dom[c.attr][c.p1] & dom[c.attr][c.p2];
          if (common === 0) return { contradiction: true, possibleCulprits: [], domains: dom };
          if (common !== dom[c.attr][c.p1] || common !== dom[c.attr][c.p2]) {
            dom[c.attr][c.p1] = common;
            dom[c.attr][c.p2] = common;
            changed = true;
          }
        } else if (c.type === "DIFF_ATTR") {
          const m1 = dom[c.attr][c.p1];
          const m2 = dom[c.attr][c.p2];
          if ((m1 & (m1 - 1)) === 0 && (m2 & m1) !== 0) {
            const next2 = m2 & ~m1;
            if (next2 === 0) return { contradiction: true, possibleCulprits: [], domains: dom };
            dom[c.attr][c.p2] = next2;
            changed = true;
          }
          if ((m2 & (m2 - 1)) === 0 && (dom[c.attr][c.p1] & m2) !== 0) {
            const next1 = dom[c.attr][c.p1] & ~m2;
            if (next1 === 0) return { contradiction: true, possibleCulprits: [], domains: dom };
            dom[c.attr][c.p1] = next1;
            changed = true;
          }
        } else if (c.type === "AT_LEAST_ONE_EQ") {
          const bit = 1 << c.val;
          const carriers = c.ps.filter((p) => (dom[c.attr][p] & bit) !== 0);
          if (carriers.length === 0) return { contradiction: true, possibleCulprits: [], domains: dom };
          if (carriers.length === 1 && dom[c.attr][carriers[0]] !== bit) {
            dom[c.attr][carriers[0]] = bit;
            changed = true;
          }
        } else if (c.type === "CROSS_EQ_IMPLIES_NEQ") {
          const bitA = 1 << c.valA;
          const bitB = 1 << c.valB;
          for (let p = 0; p < suspectCount; p++) {
            if (dom[c.attrA][p] === bitA && (dom[c.attrB][p] & bitB) !== 0) {
              const nextB = dom[c.attrB][p] & ~bitB;
              if (nextB === 0) return { contradiction: true, possibleCulprits: [], domains: dom };
              dom[c.attrB][p] = nextB;
              changed = true;
            }
            if (dom[c.attrB][p] === bitB && (dom[c.attrA][p] & bitA) !== 0) {
              const nextA = dom[c.attrA][p] & ~bitA;
              if (nextA === 0) return { contradiction: true, possibleCulprits: [], domains: dom };
              dom[c.attrA][p] = nextA;
              changed = true;
            }
          }
        }
      }
    }

    const attrsToCheck = activeAttrs || ATTR_KEYS;
    const possibleCulprits = [];
    for (let s = 0; s < suspectCount; s++) {
      let ok = true;
      for (const attr of attrsToCheck) {
        const bit = 1 << crime[attr];
        if ((dom[attr][s] & bit) === 0) {
          ok = false;
          break;
        }
      }
      if (ok) possibleCulprits.push(s);
    }

    return { contradiction: false, possibleCulprits, domains: dom };
  }

  function renderClueText(clue, suspectNames, scenario, profile) {
    const pName = (idx) => suspectNames[idx];
    const valLabel = (attr, val) => {
      if (attr === "ort") return scenario.orte[val];
      if (attr === "zeit") return scenario.zeitfenster[val];
      if (attr === "geg") return scenario.gegenstaende[val];
      if (attr === "motiv") return scenario.motive[val];
      return String(val);
    };
    const isFamily = profile.id === "familie";

    switch (clue.type) {
      case "PERSON_EQ":
        if (clue.attr === "ort") return `${pName(clue.p)} war sicher im/auf dem Bereich „${valLabel("ort", clue.val)}“.`;
        if (clue.attr === "zeit") return `${pName(clue.p)} war eindeutig im Zeitfenster ${valLabel("zeit", clue.val)} unterwegs.`;
        if (clue.attr === "geg") return `${pName(clue.p)} hatte eindeutig „${valLabel("geg", clue.val)}“ dabei.`;
        return `${pName(clue.p)} hatte nachweislich folgendes Motiv: „${valLabel("motiv", clue.val)}“.`;

      case "PERSON_NEQ":
        if (clue.attr === "ort") return `${pName(clue.p)} war NICHT im/auf dem Bereich „${valLabel("ort", clue.val)}“.`;
        if (clue.attr === "zeit") return `${pName(clue.p)} war im Zeitfenster ${valLabel("zeit", clue.val)} NICHT am Tatgeschehen (sicheres Alibi).`;
        if (clue.attr === "geg") return `${pName(clue.p)} hatte NICHT „${valLabel("geg", clue.val)}“ dabei.`;
        return `${pName(clue.p)} hatte NICHT das Motiv „${valLabel("motiv", clue.val)}“.`;

      case "PERSON_IN_PAIR":
        if (clue.attr === "ort")
          return `${pName(clue.p)} hielt sich entweder in „${valLabel("ort", clue.v1)}“ oder in „${valLabel("ort", clue.v2)}“ auf.`;
        if (clue.attr === "zeit")
          return `${pName(clue.p)} war entweder um ${valLabel("zeit", clue.v1)} oder um ${valLabel("zeit", clue.v2)} unterwegs.`;
        if (clue.attr === "geg")
          return `${pName(clue.p)} hatte entweder „${valLabel("geg", clue.v1)}“ oder „${valLabel("geg", clue.v2)}“ bei sich.`;
        return `${pName(clue.p)} hatte entweder das Motiv „${valLabel("motiv", clue.v1)}“ oder „${valLabel("motiv", clue.v2)}“.`;

      case "PERSON_NEQ_PAIR":
        if (clue.attr === "ort")
          return `${pName(clue.p)} war weder in „${valLabel("ort", clue.v1)}“ noch in „${valLabel("ort", clue.v2)}“.`;
        if (clue.attr === "zeit")
          return `${pName(clue.p)} war weder um ${valLabel("zeit", clue.v1)} noch um ${valLabel("zeit", clue.v2)} aktiv.`;
        if (clue.attr === "geg")
          return `${pName(clue.p)} hatte weder „${valLabel("geg", clue.v1)}“ noch „${valLabel("geg", clue.v2)}“.`;
        return `${pName(clue.p)} hatte weder das Motiv „${valLabel("motiv", clue.v1)}“ noch „${valLabel("motiv", clue.v2)}“.`;

      case "SAME_ATTR":
        if (clue.attr === "ort") return `${pName(clue.p1)} und ${pName(clue.p2)} waren zur selben Zeit am selben Ort.`;
        if (clue.attr === "zeit") return `${pName(clue.p1)} und ${pName(clue.p2)} waren im selben Zeitfenster unterwegs.`;
        if (clue.attr === "geg") return `${pName(clue.p1)} und ${pName(clue.p2)} führten die gleiche Art Gegenstand/Spur mit sich.`;
        return `${pName(clue.p1)} und ${pName(clue.p2)} hatten dasselbe Motiv.`;

      case "DIFF_ATTR":
        if (clue.attr === "ort") return `${pName(clue.p1)} und ${pName(clue.p2)} waren garantiert an verschiedenen Orten.`;
        if (clue.attr === "zeit") return `${pName(clue.p1)} und ${pName(clue.p2)} waren in unterschiedlichen Zeitfenstern unterwegs.`;
        if (clue.attr === "geg") return `${pName(clue.p1)} und ${pName(clue.p2)} hatten unterschiedliche Gegenstände/Spuren.`;
        return `${pName(clue.p1)} und ${pName(clue.p2)} hatten unterschiedliche Motive.`;

      case "GROUP_NEQ": {
        const names = clue.ps.map(pName).join(" und ");
        if (clue.attr === "ort") return `Weder ${names} waren im/auf dem Bereich „${valLabel("ort", clue.val)}“.`;
        if (clue.attr === "zeit") return `Weder ${names} waren im Zeitfenster ${valLabel("zeit", clue.val)} ohne Alibi.`;
        if (clue.attr === "geg") return `Weder ${names} hatten „${valLabel("geg", clue.val)}“.`;
        return `Weder ${names} hatten das Motiv „${valLabel("motiv", clue.val)}“.`;
      }

      case "AT_LEAST_ONE_EQ": {
        const names = clue.ps.map(pName).join(" oder ");
        if (clue.attr === "ort") return `Mindestens eine/r von ${names} war in „${valLabel("ort", clue.val)}“.`;
        if (clue.attr === "zeit") return `Mindestens eine/r von ${names} war um ${valLabel("zeit", clue.val)} unterwegs.`;
        if (clue.attr === "geg") return `Mindestens eine/r von ${names} hatte „${valLabel("geg", clue.val)}“.`;
        return `Mindestens eine/r von ${names} hatte das Motiv „${valLabel("motiv", clue.val)}“.`;
      }

      case "CROSS_EQ_IMPLIES_NEQ": {
        const aPhrase =
          clue.attrA === "ort"
            ? `in „${valLabel("ort", clue.valA)}“`
            : clue.attrA === "zeit"
            ? `im Zeitfenster ${valLabel("zeit", clue.valA)}`
            : clue.attrA === "geg"
            ? `mit „${valLabel("geg", clue.valA)}“`
            : `mit dem Motiv „${valLabel("motiv", clue.valA)}“`;
        const bPhrase =
          clue.attrB === "ort"
            ? `in „${valLabel("ort", clue.valB)}“`
            : clue.attrB === "zeit"
            ? `im Zeitfenster ${valLabel("zeit", clue.valB)}`
            : clue.attrB === "geg"
            ? `„${valLabel("geg", clue.valB)}“ dabei`
            : `das Motiv „${valLabel("motiv", clue.valB)}“`;
        return `${isFamily ? "Spuren-Regel" : "Ermittlungs-Fakt"}: Niemand, der/die ${aPhrase} war, hatte gleichzeitig ${bPhrase}.`;
      }

      default:
        return "Unbekannter Hinweis.";
    }
  }

  function buildSocialTask(phaseId, charName, otherName, profile, rng) {
    const isFamily = profile.id === "familie";
    if (phaseId === "onboarding") {
      return isFamily
        ? `Stelle dich der Runde kurz als ${charName} vor und verrate einen lustigen Spleen — aber noch nicht dein Geheimnis!`
        : `Stelle dich kurz in der Rolle von ${charName} vor und erkläre, warum du die Einladung angenommen hast.`;
    }
    if (phaseId === "vor_der_tat") {
      const options = isFamily
        ? [
            `Suche dir ${otherName} und frage, was er/sie vor dem großen Fest am liebsten entdecken möchte.`,
            `Erzähle der Runde von einem kleinen Missgeschick, das dir heute schon passiert ist — ohne dein Geheimnis zu verraten.`,
            `Mache ${otherName} ein freundliches Kompliment und merke dir genau, wer nervös wirkt!`,
          ]
        : [
            `Verwickle ${otherName} in ein kurzes Gespräch und finde heraus, in welchem Verhältnis er/sie zum Gastgeber steht.`,
            `Stoße mit ${otherName} an und lass nebenbei fallen, dass heute Abend „nicht jeder ganz ehrlich“ ist.`,
            `Behalte ${otherName} im Auge und merke dir eine Aussage, auf die du später zurückkommen kannst.`,
          ];
      return pick(options, rng);
    }
    if (phaseId === "runde_1") {
      return isFamily
        ? `Teile deinen neuen Hinweis mit der Runde und frage ${otherName}, wo er/sie zuerst war!`
        : `Lege deinen ersten Hinweis auf den Tisch und konfrontiere ${otherName} charmant mit der Frage nach dem Alibi.`;
    }
    if (phaseId === "runde_2") {
      return isFamily
        ? `Vergleiche deine Spur laut mit den anderen und prüfe, wer gerade besonders verdächtig schmunzelt.`
        : `Bring deinen Gegenstands-/Spurenhinweis in die Diskussion ein und fordere ${otherName} auf, dazu Stellung zu nehmen.`;
    }
    if (phaseId === "runde_3") {
      return isFamily
        ? `Jetzt zählt alles! Teile deinen letzten Hinweis und sage laut, welche 2 Personen du am verdächtigsten findest.`
        : `Letzte Runde: Setze dein entscheidendes Indiz ein und benenne vor der Abstimmung deinen stärksten Verdacht — inklusive Motiv!`;
    }
    return isFamily
      ? `Gib deinen geheimen Tipp ab und diskutiere mit, bevor die Auflösung startet.`
      : `Gib deine geheime Stimme ab. Erst wenn alle abgestimmt haben, wird der Fall enthüllt!`;
  }

  function generateSingleAttempt({ playerCount, victimMode, profileId, scenarioId, seed, customScenario }) {
    const rng = createRng(seed);
    const profile = SCENARIOS.getProfile(profileId);
    const scenario = customScenario
      ? customScenario
      : scenarioId && scenarioId !== "random"
      ? SCENARIOS.getScenario(profileId, scenarioId)
      : pick(profile.scenarios, rng);

    const n = Math.min(12, Math.max(5, Number(playerCount) || 6));
    const chosenChars = shuffle(scenario.characters, rng).slice(0, n);
    const chosenSecrets = shuffle(scenario.harmlessSecrets, rng).slice(0, n);

    const isPlayerVictim = victimMode === "player";
    const victimPlayerIdx = isPlayerVictim ? Math.floor(rng() * n) : -1;

    // Zuordnung Player-Index -> Verdächtigen-Index (oder -1 für Spieler-Opfer)
    const suspectPlayerIndices = [];
    for (let p = 0; p < n; p++) {
      if (p !== victimPlayerIdx) suspectPlayerIndices.push(p);
    }
    const suspectCount = suspectPlayerIndices.length; // N oder N-1

    const domainSizes = {
      ort: scenario.orte.length,
      zeit: scenario.zeitfenster.length,
      geg: scenario.gegenstaende.length,
      motiv: scenario.motive.length,
    };

    // Zufällige Tat-Fakten festlegen
    const crime = {
      ort: Math.floor(rng() * domainSizes.ort),
      zeit: Math.floor(rng() * domainSizes.zeit),
      geg: Math.floor(rng() * domainSizes.geg),
      motiv: Math.floor(rng() * domainSizes.motiv),
    };

    const culpritSuspectIdx = Math.floor(rng() * suspectCount);
    const culpritPlayerIdx = suspectPlayerIndices[culpritSuspectIdx];

    // Realistisches Krimi-Modell mit bewussten Red Herrings!
    // Unschuldige erhalten gezielt Muster, damit:
    // - ~35% sowohl Tatort als auch Tatzeit matchen (überleben Runde 1!)
    // - einige davon sogar die Tatwaffe/Indiz matchen (überleben Runde 2 -> fallen erst in Runde 3!)
    // - andere haben Motiv + Gegenstand, aber ein Alibi
    const innocentIndices = [];
    for (let s = 0; s < suspectCount; s++) {
      if (s !== culpritSuspectIdx) innocentIndices.push(s);
    }
    const shuffledInnocents = shuffle(innocentIndices, rng);

    const suspects = new Array(suspectCount);
    suspects[culpritSuspectIdx] = {
      ort: crime.ort,
      zeit: crime.zeit,
      geg: crime.geg,
      motiv: crime.motiv,
      tier: "culprit",
    };

    // Ziel-Stufen für gestaffelte Spannung über alle 3 Runden
    const r2SurvivorsNeeded = Math.min(shuffledInnocents.length, Math.max(1, Math.floor(suspectCount / 4))); // + culprit >= 2
    const r1ExtraSurvivorsNeeded = Math.min(
      shuffledInnocents.length - r2SurvivorsNeeded,
      Math.max(1, Math.ceil(suspectCount * 0.35))
    );

    shuffledInnocents.forEach((s, idx) => {
      if (idx < r2SurvivorsNeeded) {
        // Top-Red-Herring: matcht Ort + Zeit + Gegenstand, scheitert NUR am Motiv (Runde 3!)
        suspects[s] = {
          ort: crime.ort,
          zeit: crime.zeit,
          geg: crime.geg,
          motiv: randomOther(domainSizes.motiv, crime.motiv, rng),
          tier: "r3_fail",
          elimAttr: "motiv",
        };
      } else if (idx < r2SurvivorsNeeded + r1ExtraSurvivorsNeeded) {
        // Mittlerer Red-Herring: matcht Ort + Zeit (überlebt Runde 1!), scheitert an Gegenstand (und teils Motiv)
        const failMotivToo = rng() < 0.45;
        suspects[s] = {
          ort: crime.ort,
          zeit: crime.zeit,
          geg: randomOther(domainSizes.geg, crime.geg, rng),
          motiv: failMotivToo ? randomOther(domainSizes.motiv, crime.motiv, rng) : crime.motiv,
          tier: "r2_fail",
          elimAttr: "geg",
        };
      } else {
        // Früh eliminierbar in Runde 1 (Ort oder Zeit falsch), darf aber verdächtiges Motiv/Gegenstand haben!
        const failOrt = rng() < 0.55;
        const failZeit = !failOrt || rng() < 0.45;
        suspects[s] = {
          ort: failOrt ? randomOther(domainSizes.ort, crime.ort, rng) : crime.ort,
          zeit: failZeit ? randomOther(domainSizes.zeit, crime.zeit, rng) : crime.zeit,
          geg: rng() < 0.55 ? crime.geg : randomOther(domainSizes.geg, crime.geg, rng),
          motiv: rng() < 0.65 ? crime.motiv : randomOther(domainSizes.motiv, crime.motiv, rng),
          tier: "r1_fail",
          elimAttr: failOrt ? "ort" : "zeit",
        };
      }
    });

    const truthState = { suspects, crime, domainSizes };
    const suspectNames = suspectPlayerIndices.map((pIdx) => chosenChars[pIdx].name);

    // Für jeden unschuldigen Verdächtigen bauen wir einen garantierten, abwechslungsreichen Kernbeweis
    // (einzelner Ausschluss, Paar-Ausschluss, Gruppen-Ausschluss, Cross-Ausschluss, oder DIFF/IN_PAIR)
    const r1CoreClues = [];
    const r2CoreClues = [];
    const r3CoreClues = [];

    function pushClue(targetArr, clueObj) {
      if (!evaluateClueTruth(clueObj, truthState)) {
        throw new Error(`Solver-Fehler: Erzeugter Hinweis ist falsch! ${JSON.stringify(clueObj)}`);
      }
      targetArr.push(clueObj);
    }

    function createEliminationClueFor(s, attr, allSameTierOthers) {
      const trueVal = suspects[s][attr];
      const crimeVal = crime[attr];
      const roll = rng();

      // 1. Gruppen-Ausschluss mit einem anderen Unschuldigen, der crimeVal ebenfalls nicht hat
      if (roll < 0.24 && allSameTierOthers.length > 0) {
        const partner = pick(allSameTierOthers, rng);
        const clue = { type: "GROUP_NEQ", attr, ps: [s, partner], val: crimeVal, targetSuspects: [s, partner], core: true };
        if (evaluateClueTruth(clue, truthState)) return clue;
      }

      // 2. Entweder-Oder (PERSON_IN_PAIR) ohne den Tat-Wert
      if (roll < 0.44 && domainSizes[attr] >= 3) {
        const wrongVals = [];
        for (let v = 0; v < domainSizes[attr]; v++) {
          if (v !== crimeVal && v !== trueVal) wrongVals.push(v);
        }
        if (wrongVals.length > 0) {
          const pair = shuffle([trueVal, pick(wrongVals, rng)], rng);
          const clue = { type: "PERSON_IN_PAIR", attr, p: s, v1: pair[0], v2: pair[1], targetSuspects: [s], core: true };
          if (evaluateClueTruth(clue, truthState)) return clue;
        }
      }

      // 3. Direkte Positiv-Bestätigung eines anderen Werts (PERSON_EQ != crimeVal)
      if (roll < 0.66) {
        return { type: "PERSON_EQ", attr, p: s, val: trueVal, targetSuspects: [s], core: true };
      }

      // 4. Cross-Regel (Niemand mit X hat gleichzeitig crimeVal)
      if (roll < 0.80) {
        const otherAttrs = ATTR_KEYS.filter((a) => a !== attr);
        const otherAttr = pick(otherAttrs, rng);
        const candidate = {
          type: "CROSS_EQ_IMPLIES_NEQ",
          attrA: otherAttr,
          valA: suspects[s][otherAttr],
          attrB: attr,
          valB: crimeVal,
          targetSuspects: [s],
          core: true,
        };
        if (evaluateClueTruth(candidate, truthState)) {
          return candidate;
        }
      }

      // 5. Sauberer Ausschluss (PERSON_NEQ)
      return { type: "PERSON_NEQ", attr, p: s, val: crimeVal, targetSuspects: [s], core: true };
    }

    const r1Fails = shuffledInnocents.filter((s) => suspects[s].tier === "r1_fail");
    const r2Fails = shuffledInnocents.filter((s) => suspects[s].tier === "r2_fail");
    const r3Fails = shuffledInnocents.filter((s) => suspects[s].tier === "r3_fail");

    // Helper: verhindert doppelte Eliminierung bei GROUP_NEQ
    function buildWaveClues(targetList, destArr) {
      const covered = new Set();
      for (const s of targetList) {
        if (covered.has(s)) continue;
        const attr = suspects[s].elimAttr;
        const partners = targetList.filter(
          (o) => o !== s && !covered.has(o) && suspects[o][attr] !== crime[attr]
        );
        const clue = createEliminationClueFor(s, attr, partners);
        pushClue(destArr, clue);
        if (clue.targetSuspects) {
          clue.targetSuspects.forEach((id) => covered.add(id));
        } else {
          covered.add(s);
        }
      }
    }

    buildWaveClues(r1Fails, r1CoreClues);
    buildWaveClues(r2Fails, r2CoreClues);
    buildWaveClues(r3Fails, r3CoreClues);

    // Zusätzliche stimmige Querverbindungs- & Verdachtsmoment-Hinweise (100 % wahr, keine frühen Eliminationen!)
    const flavorClues = { 1: [], 2: [], 3: [] };

    // Zeugen-Paare für Runde 1 (wer war zusammen am selben Ort / im selben Zeitfenster?)
    for (let i = 0; i < suspectCount; i++) {
      for (let j = i + 1; j < suspectCount; j++) {
        if (suspects[i].ort === suspects[j].ort && rng() < 0.35) {
          flavorClues[1].push({ type: "SAME_ATTR", attr: "ort", p1: i, p2: j, core: false });
        } else if (suspects[i].ort !== suspects[j].ort && rng() < 0.20) {
          flavorClues[1].push({ type: "DIFF_ATTR", attr: "ort", p1: i, p2: j, core: false });
        }
        if (suspects[i].geg === suspects[j].geg && rng() < 0.22) {
          flavorClues[2].push({ type: "SAME_ATTR", attr: "geg", p1: i, p2: j, core: false });
        }
        if (suspects[i].motiv === suspects[j].motiv && rng() < 0.22) {
          flavorClues[3].push({ type: "SAME_ATTR", attr: "motiv", p1: i, p2: j, core: false });
        }
      }
    }

    // Bestätigungen der red-herring-Merkmale (erzeugt Spannung, ohne Täter vorzeitig zu verraten!)
    for (const s of r3Fails) {
      flavorClues[1].push({ type: "PERSON_EQ", attr: "ort", p: s, val: crime.ort, core: false });
      flavorClues[2].push({ type: "PERSON_EQ", attr: "geg", p: s, val: crime.geg, core: false });
    }
    for (const s of r2Fails) {
      if (suspects[s].motiv === crime.motiv) {
        flavorClues[3].push({ type: "PERSON_EQ", attr: "motiv", p: s, val: crime.motiv, core: false });
      }
    }
    // Auch für den Täter darf es 1–2 wahre (nicht allein überführende!) Indizien geben:
    // z. B. AT_LEAST_ONE_EQ mit einem anderen Red Herring — niemals alle 4 allein!
    if (r3Fails.length > 0) {
      const pair = shuffle([culpritSuspectIdx, r3Fails[0]], rng);
      flavorClues[2].push({ type: "AT_LEAST_ONE_EQ", attr: "geg", ps: pair, val: crime.geg, core: false });
      flavorClues[3].push({ type: "AT_LEAST_ONE_EQ", attr: "motiv", ps: shuffle([culpritSuspectIdx, r3Fails[0]], rng), val: crime.motiv, core: false });
    }
    if (r2Fails.length > 0) {
      const pairOrt = shuffle([culpritSuspectIdx, r2Fails[0]], rng);
      flavorClues[1].push({ type: "AT_LEAST_ONE_EQ", attr: "ort", ps: pairOrt, val: crime.ort, core: false });
    }

    // Weiche thematische Mischung ("wie 1, aber nicht ganz so streng"):
    // ein kleiner Teil der Nicht-Eliminierungs-Flavor-Hinweise darf in benachbarte Runden wandern
    const roundClues = {
      1: r1CoreClues.slice(),
      2: r2CoreClues.slice(),
      3: r3CoreClues.slice(),
    };

    // Prüfen, ob ein Flavor-Hinweis eine Welle verfrüht löst
    function canAddSafely(roundNum, clue) {
      if (!evaluateClueTruth(clue, truthState)) return false;
      const testR1 = roundNum === 1 ? roundClues[1].concat([clue]) : roundClues[1];
      const testR2 = roundNum <= 2 ? testR1.concat(roundNum === 2 ? roundClues[2].concat([clue]) : roundClues[2]) : null;
      if (roundNum === 1) {
        const res1 = solvePossibleCulprits(suspectCount, domainSizes, crime, testR1, ["ort", "zeit"]);
        if (res1.contradiction || res1.possibleCulprits.length < Math.max(3, Math.ceil(suspectCount * 0.5))) {
          return false;
        }
      }
      if (roundNum <= 2 && testR2) {
        const res2 = solvePossibleCulprits(suspectCount, domainSizes, crime, testR2, ["ort", "zeit", "geg"]);
        if (res2.contradiction || res2.possibleCulprits.length < 2) {
          return false;
        }
      }
      return true;
    }

    // Sicherstellen, dass jede Runde mindestens N (bzw. alle aktiven Spieler) Hinweise hat!
    // Fehlende Slots füllen wir mit geprüften Flavor-Hinweisen auf.
    for (const r of [1, 2, 3]) {
      const pool = shuffle(flavorClues[r], rng);
      // Auch sanft mischen mit Nachbarrunde
      const neighbor = r === 1 ? flavorClues[2] : r === 2 ? flavorClues[3] : flavorClues[1];
      const mixedPool = pool.concat(shuffle(neighbor, rng).slice(0, 2));
      for (const fc of mixedPool) {
        if (roundClues[r].length >= n) break;
        const dup = roundClues[r].some((x) => JSON.stringify(x) === JSON.stringify(fc));
        if (!dup && canAddSafely(r, fc)) {
          roundClues[r].push(fc);
        }
      }
    }

    // Falls für große Gruppen (z. B. 12 Spieler) noch Hinweise fehlen, sichere DIFF/PAIR-Zeugenaussagen erzeugen
    for (const r of [1, 2, 3]) {
      let guard = 0;
      while (roundClues[r].length < n && guard < 120) {
        guard++;
        const attr = r === 1 ? (rng() < 0.7 ? "ort" : "zeit") : r === 2 ? (rng() < 0.7 ? "geg" : "ort") : (rng() < 0.7 ? "motiv" : "geg");
        const p = Math.floor(rng() * suspectCount);
        const trueVal = suspects[p][attr];
        let fc;
        if (rng() < 0.5 && domainSizes[attr] >= 3) {
          const otherVal = randomOther(domainSizes[attr], trueVal, rng);
          const pair = shuffle([trueVal, otherVal], rng);
          fc = { type: "PERSON_IN_PAIR", attr, p, v1: pair[0], v2: pair[1], core: false };
        } else {
          const p2 = randomOther(suspectCount, p, rng);
          if (suspects[p][attr] === suspects[p2][attr]) {
            fc = { type: "SAME_ATTR", attr, p1: p, p2, core: false };
          } else {
            fc = { type: "DIFF_ATTR", attr, p1: p, p2, core: false };
          }
        }
        const key = JSON.stringify(fc);
        const exists = [1, 2, 3].some((rn) => roundClues[rn].some((x) => JSON.stringify(x) === key));
        if (!exists && canAddSafely(r, fc)) {
          roundClues[r].push(fc);
        }
      }
    }

    // IDs und fertige deutsche Texte für alle Hinweise generieren
    let nextClueId = 1;
    const allCluesFlat = [];
    for (const r of [1, 2, 3]) {
      roundClues[r] = shuffle(roundClues[r], rng).map((c) => {
        const clueObj = {
          ...c,
          id: `C${nextClueId++}`,
          round: r,
          text: renderClueText(c, suspectNames, scenario, profile),
        };
        allCluesFlat.push(clueObj);
        return clueObj;
      });
    }

    // Fairness-Verteilung auf alle N Spieler (inkl. Spieler-Opfer als Geist-Zeuge in Runden 1–3!)
    const playerClues = Array.from({ length: n }, () => ({ 1: [], 2: [], 3: [] }));
    for (const r of [1, 2, 3]) {
      const shuffledList = roundClues[r].slice();
      // Bei Spieler-Opfer: 1 Kernbeweis zuerst an den Geist-Zeugen geben!
      if (isPlayerVictim && shuffledList.length > 0) {
        const coreIdx = shuffledList.findIndex((c) => c.core);
        const takeIdx = coreIdx >= 0 ? coreIdx : 0;
        const [ghostClue] = shuffledList.splice(takeIdx, 1);
        playerClues[victimPlayerIdx][r].push(ghostClue);
      }
      // Restliche Hinweise reihum fair verteilen (Spieler-Opfer hat seinen Geist-Hinweis bereits erhalten)
      const recipients = isPlayerVictim
        ? Array.from({ length: n }, (_, i) => i).filter((i) => i !== victimPlayerIdx)
        : Array.from({ length: n }, (_, i) => i);
      const order = shuffle(recipients, rng);
      let cursor = 0;
      for (const clue of shuffledList) {
        const assignedTo = order[cursor % order.length];
        cursor++;
        playerClues[assignedTo][r].push(clue);
      }
    }

    // Rollen-Pakete aufbauen
    const players = Array.from({ length: n }, (_, pIdx) => {
      const isVictim = pIdx === victimPlayerIdx;
      const isCulprit = pIdx === culpritPlayerIdx;
      const sIdx = isVictim ? -1 : suspectPlayerIndices.indexOf(pIdx);
      const char = chosenChars[pIdx];
      const otherPlayers = [];
      for (let q = 0; q < n; q++) if (q !== pIdx) otherPlayers.push(chosenChars[q].name);
      const tasks = {
        onboarding: buildSocialTask("onboarding", char.name, pick(otherPlayers, rng), profile, rng),
        vor_der_tat: buildSocialTask("vor_der_tat", char.name, pick(otherPlayers, rng), profile, rng),
        tat: isVictim
          ? profile.ghostIntro
          : isCulprit
          ? `Bleib ganz ruhig! Du bist ${profile.culpritLabel}. Lies alle App-Beweise wahrheitsgemäß vor — aber mündlich darfst du geschickt bluffen!`
          : `Schau dir die neuen Tatort-Infos an und überlege, wer von euch im genannten Bereich oder Zeitfenster war.`,
        runde_1: buildSocialTask("runde_1", char.name, pick(otherPlayers, rng), profile, rng),
        runde_2: buildSocialTask("runde_2", char.name, pick(otherPlayers, rng), profile, rng),
        runde_3: buildSocialTask("runde_3", char.name, pick(otherPlayers, rng), profile, rng),
        finale: buildSocialTask("finale", char.name, pick(otherPlayers, rng), profile, rng),
      };

      return {
        playerIdx: pIdx,
        suspectIdx: sIdx,
        name: char.name,
        role: char.role,
        vibe: char.vibe,
        isVictim,
        isCulprit,
        secret: isCulprit
          ? `DU BIST ${profile.culpritLabel.toUpperCase()}! Dein wahres Motiv: „${scenario.motive[crime.motiv]}“. Du darfst mündlich bluffen, aber KEINE App-Hinweise fälschen!`
          : chosenSecrets[pIdx],
        ownFacts: isVictim
          ? null
          : {
              ort: scenario.orte[suspects[sIdx].ort],
              zeit: scenario.zeitfenster[suspects[sIdx].zeit],
              geg: scenario.gegenstaende[suspects[sIdx].geg],
              motiv: scenario.motive[suspects[sIdx].motiv],
            },
        clues: playerClues[pIdx],
        tasks,
      };
    });

    const game = {
      seed,
      profileId: profile.id,
      profile,
      scenario,
      victimMode,
      playerCount: n,
      suspectCount,
      victimPlayerIdx,
      culpritPlayerIdx,
      culpritSuspectIdx,
      suspectPlayerIndices,
      suspectNames,
      domainSizes,
      crime,
      crimeFacts: {
        ort: scenario.orte[crime.ort],
        zeit: scenario.zeitfenster[crime.zeit],
        geg: scenario.gegenstaende[crime.geg],
        motiv: scenario.motive[crime.motiv],
      },
      truthState,
      roundClues,
      allClues: allCluesFlat,
      players,
      victimDisplay: isPlayerVictim
        ? {
            name: chosenChars[victimPlayerIdx].name,
            role: chosenChars[victimPlayerIdx].role,
            bio: `Schockierende Wendung: Euer Mitspieler ${chosenChars[victimPlayerIdx].name} ist das Opfer! Er/sie spielt ab sofort als „${profile.ghostTitle}“ weiter und gibt euch entscheidende Hinweise.`,
            isPlayer: true,
          }
        : { ...scenario.npcVictim, isPlayer: false },
    };

    const verification = verifyCaseIntegrity(game);
    game.verification = verification;
    return game;
  }

  function verifyCaseIntegrity(game) {
    const errors = [];
    const { suspectCount, domainSizes, crime, truthState, roundClues, allClues, culpritSuspectIdx } = game;

    // 1. Jeder einzelne Hinweis muss im wahren Zustand 100 % wahr sein
    for (const c of allClues) {
      if (!evaluateClueTruth(c, truthState)) {
        errors.push(`Hinweis ${c.id} (${c.type}) widerspricht der wahren Lösung.`);
      }
    }

    // 2. Kein einzelner Hinweis allein darf den Täter komplett isolieren (Anti-Spoiler)
    for (const c of allClues) {
      const single = solvePossibleCulprits(suspectCount, domainSizes, crime, [c], ATTR_KEYS);
      if (single.possibleCulprits.length <= 1) {
        errors.push(`Einzelner Hinweis ${c.id} verrät den Täter alleine (Anti-Spoiler-Verletzung).`);
      }
    }

    // 3. Wellen-Spannung & exakte Eindeutigkeit
    const res1 = solvePossibleCulprits(suspectCount, domainSizes, crime, roundClues[1], ["ort", "zeit"]);
    const res2 = solvePossibleCulprits(
      suspectCount,
      domainSizes,
      crime,
      roundClues[1].concat(roundClues[2]),
      ["ort", "zeit", "geg"]
    );
    const res3 = solvePossibleCulprits(suspectCount, domainSizes, crime, allClues, ATTR_KEYS);

    const minR1 = Math.max(2, Math.floor(suspectCount * 0.45));
    if (res1.contradiction || !res1.possibleCulprits.includes(culpritSuspectIdx)) {
      errors.push("Widerspruch oder Täter in Runde 1 fälschlich ausgeschlossen.");
    } else if (res1.possibleCulprits.length < minR1) {
      errors.push(`Zu früh zu wenig Verdächtige nach Runde 1 (${res1.possibleCulprits.length} < ${minR1}).`);
    }

    if (res2.contradiction || !res2.possibleCulprits.includes(culpritSuspectIdx)) {
      errors.push("Widerspruch oder Täter in Runde 2 fälschlich ausgeschlossen.");
    } else if (res2.possibleCulprits.length < 2) {
      errors.push("Fall ist schon nach Runde 2 eindeutig gelöst (zu früh).");
    }

    if (res3.contradiction) {
      errors.push("Logischer Widerspruch im Gesamtsystem.");
    } else if (res3.possibleCulprits.length !== 1 || res3.possibleCulprits[0] !== culpritSuspectIdx) {
      errors.push(
        `Keine eindeutige Lösung nach Runde 3: ${JSON.stringify(res3.possibleCulprits)} (erwartet [${culpritSuspectIdx}]).`
      );
    }

    // 4. Jeder Spieler hat in jeder Runde mindestens 1 Hinweis
    for (const p of game.players) {
      for (const r of [1, 2, 3]) {
        if (!p.clues[r] || p.clues[r].length < 1) {
          errors.push(`Spieler ${p.name} hat in Runde ${r} keinen Hinweis.`);
        }
      }
    }

    return {
      ok: errors.length === 0,
      errors,
      survivorsAfterR1: res1.possibleCulprits.length,
      survivorsAfterR2: res2.possibleCulprits.length,
      survivorsAfterR3: res3.possibleCulprits.length,
      coreClueCount: allClues.filter((c) => c.core).length,
      totalClueCount: allClues.length,
    };
  }

  function generateGame(opts = {}) {
    const baseSeed = opts.seed !== undefined && opts.seed !== null && opts.seed !== ""
      ? Number(opts.seed)
      : Math.floor(Math.random() * 900000) + 1000;

    let lastGame = null;
    for (let attempt = 0; attempt < 25; attempt++) {
      const game = generateSingleAttempt({
        playerCount: opts.playerCount || 6,
        victimMode: opts.victimMode || "npc",
        profileId: opts.profileId || "erwachsene",
        scenarioId: opts.scenarioId || "random",
        seed: baseSeed + attempt,
        customScenario: opts.customScenario || null,
      });
      if (game.verification.ok) {
        return game;
      }
      lastGame = game;
    }
    return lastGame;
  }

  // Baut ein 100 % spoilerfreies Paket für genau einen Mitspieler!
  function buildPlayerPacket(game, playerIdx, storyOverlay = null) {
    const p = game.players[playerIdx];
    const castPublic = game.players.map((pl) => ({
      playerIdx: pl.playerIdx,
      name: pl.name,
      role: pl.role,
      vibe: pl.vibe,
    }));

    const charStory = storyOverlay?.characters?.[playerIdx] || null;

    return {
      seed: game.seed,
      profileId: game.profileId,
      profile: {
        id: game.profile.id,
        label: game.profile.label,
        shortLabel: game.profile.shortLabel,
        crimeVerb: game.profile.crimeVerb,
        crimeNoun: game.profile.crimeNoun,
        culpritLabel: game.profile.culpritLabel,
        itemLabel: game.profile.itemLabel,
        motiveLabel: game.profile.motiveLabel,
        locationLabel: game.profile.locationLabel,
        timeLabel: game.profile.timeLabel,
        ghostTitle: game.profile.ghostTitle,
        truthRule: game.profile.truthRule,
      },
      scenario: {
        id: game.scenario.id,
        title: storyOverlay?.title || game.scenario.title,
        subtitle: storyOverlay?.subtitle || game.scenario.subtitle,
        settingSummary: storyOverlay?.settingSummary || game.scenario.settingSummary,
        crimeIntro: storyOverlay?.crimeIntro || game.scenario.crimeIntro,
        orte: game.scenario.orte,
        zeitfenster: game.scenario.zeitfenster,
        gegenstaende: game.scenario.gegenstaende,
        motive: game.scenario.motive,
      },
      victimMode: game.victimMode,
      playerCount: game.playerCount,
      // Hinweis: bei player-victim darf vor "Die Tat" niemand wissen, wer Opfer ist — wird UI-seitig ab Phase "tat" gezeigt!
      victimInfoPublic: {
        name: game.victimDisplay.name,
        role: game.victimDisplay.role,
        bio: storyOverlay?.victimBio || game.victimDisplay.bio,
        isPlayer: game.victimDisplay.isPlayer,
      },
      castPublic,
      // Tatort-Fakten (gestaffelt per Phase in UI angezeigt)
      crimeFacts: game.crimeFacts,
      // Nur die eigene geheime Rolle!
      myRole: {
        playerIdx: p.playerIdx,
        name: p.name,
        role: p.role,
        vibe: p.vibe,
        intro: charStory?.intro || null,
        isVictim: p.isVictim,
        isCulprit: p.isCulprit,
        secret: p.secret,
        ownFacts: p.ownFacts,
        tasks: p.tasks,
        clues: {
          1: p.clues[1].map((c) => ({
            id: c.id,
            round: c.round,
            attr: c.attr || c.attrA,
            text: storyOverlay?.clues?.[c.id] || c.text,
            logicOriginal: c.text,
            core: !!c.core,
          })),
          2: p.clues[2].map((c) => ({
            id: c.id,
            round: c.round,
            attr: c.attr || c.attrA,
            text: storyOverlay?.clues?.[c.id] || c.text,
            logicOriginal: c.text,
            core: !!c.core,
          })),
          3: p.clues[3].map((c) => ({
            id: c.id,
            round: c.round,
            attr: c.attr || c.attrA,
            text: storyOverlay?.clues?.[c.id] || c.text,
            logicOriginal: c.text,
            core: !!c.core,
          })),
        },
      },
      usedAiStory: !!storyOverlay,
      verificationSummary: {
        ok: game.verification.ok,
        textOnly: !!game.verification.textOnly,
        isExternal: !!(game.isExternalFixedCase || game.scenario.isExternal),
        survivorsAfterR1: game.verification.survivorsAfterR1,
        survivorsAfterR2: game.verification.survivorsAfterR2,
        survivorsAfterR3: game.verification.survivorsAfterR3,
      },
    };
  }

  // Auflösungspaket für das Finale (erst freigegeben, wenn alle abgestimmt haben!)
  function buildRevealPacket(game, votesByPlayer = {}) {
    const culprit = game.players[game.culpritPlayerIdx];
    const scoreboard = game.players.map((pl) => {
      const vote = votesByPlayer[pl.playerIdx] || null;
      const hitCulprit = vote && Number(vote.culpritIdx) === game.culpritPlayerIdx;
      const hitGeg = vote && vote.geg === game.crimeFacts.geg;
      const hitMotiv = vote && vote.motiv === game.crimeFacts.motiv;
      const score = (hitCulprit ? 3 : 0) + (hitGeg ? 1 : 0) + (hitMotiv ? 1 : 0);
      return {
        playerIdx: pl.playerIdx,
        name: pl.name,
        isVictim: pl.isVictim,
        isCulprit: pl.isCulprit,
        vote,
        hitCulprit: !!hitCulprit,
        hitGeg: !!hitGeg,
        hitMotiv: !!hitMotiv,
        score,
      };
    });

    const proofSteps =
      game.externalProofSteps && game.externalProofSteps.length > 0
        ? game.externalProofSteps
        : [
            `Ausgangslage (${game.profile.crimeNoun}): ${game.profile.locationLabel} „${game.crimeFacts.ort}“ im Zeitfenster ${game.crimeFacts.zeit}.`,
            `Runde 1 (Alibis & Orte): Nach den ersten Aussagen blieben noch ${game.verification.survivorsAfterR1} Verdächtige im Rennen.`,
            `Runde 2 (${game.profile.itemLabel}: „${game.crimeFacts.geg}“): Durch die Spurenhinweise reduzierte sich der Kreis auf ${game.verification.survivorsAfterR2} Verdächtige.`,
            `Runde 3 (${game.profile.motiveLabel}: „${game.crimeFacts.motiv}“): Die letzten Kernbeweise schließen alle Unschuldigen aus — exakt 1 Person bleibt übrig: ${culprit.name}!`,
          ];

    return {
      culpritPlayerIdx: game.culpritPlayerIdx,
      culpritName: culprit.name,
      culpritRole: culprit.role,
      crimeFacts: game.crimeFacts,
      proofSteps,
      coreClues: game.allClues.filter((c) => c.core).map((c) => ({
        id: c.id,
        round: c.round,
        text: c.text,
      })),
      table: game.players.map((pl) => ({
        name: pl.name,
        role: pl.role,
        isVictim: pl.isVictim,
        isCulprit: pl.isCulprit,
        ort: pl.ownFacts ? pl.ownFacts.ort : "—",
        zeit: pl.ownFacts ? pl.ownFacts.zeit : "—",
        geg: pl.ownFacts ? pl.ownFacts.geg : "—",
        motiv: pl.ownFacts ? pl.ownFacts.motiv : "—",
      })),
      scoreboard,
    };
  }

  return {
    PHASES,
    ATTR_KEYS,
    createRng,
    evaluateClueTruth,
    solvePossibleCulprits,
    generateGame,
    verifyCaseIntegrity,
    buildPlayerPacket,
    buildRevealPacket,
  };
});
