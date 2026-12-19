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
    { id: "onboarding", order: 0, label: "Onboarding & Rollen", shortLabel: "Start", suggestedMinutes: 15 },
    { id: "vor_der_tat", order: 1, label: "Vor der Tat", shortLabel: "Vorspiel", suggestedMinutes: 20 },
    { id: "tat", order: 2, label: "Die Tat", shortLabel: "Die Tat", suggestedMinutes: 15 },
    { id: "runde_1", order: 3, label: "Ermittlungsrunde 1", shortLabel: "Runde 1", suggestedMinutes: 30 },
    { id: "runde_2", order: 4, label: "Ermittlungsrunde 2", shortLabel: "Runde 2", suggestedMinutes: 35 },
    { id: "runde_3", order: 5, label: "Ermittlungsrunde 3", shortLabel: "Runde 3", suggestedMinutes: 35 },
    { id: "finale", order: 6, label: "Finale & Abstimmung", shortLabel: "Finale", suggestedMinutes: 20 },
  ];

  // Alle 7 Kategorien auf jeder Rollenkarte
  const ATTR_KEYS = ["aufenthalt", "zeitluecke", "zugang", "gegenstand", "spur", "motiv", "alibi"];
  // Die 5 forensischen Tat-Kriterien (exakt der/die Täter*in erfüllt alle 5 gemeinsam)
  const CRIME_ATTR_KEYS = ["zeitluecke", "zugang", "gegenstand", "spur", "motiv"];

  const ATTR_TO_DOMAIN_FIELD = {
    aufenthalt: "orte",
    zeitluecke: "zeitfenster",
    zugang: "zugaenge",
    gegenstand: "gegenstaende",
    spur: "spuren",
    motiv: "motive",
    alibi: "alibis",
  };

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
    if (max <= 1) return 0;
    const choices = [];
    for (let i = 0; i < max; i++) {
      if (i !== exclude) choices.push(i);
    }
    return pick(choices, rng);
  }

  function getDomainValues(scenario, attr) {
    const field = ATTR_TO_DOMAIN_FIELD[attr];
    return (field && Array.isArray(scenario[field]) ? scenario[field] : []) || [];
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
        return suspects.every((s) => !(s[clue.attrA] === clue.valA && s[clue.attrB] === clue.valB));
      case "EXTERNAL_TEXT":
        return true;
      default:
        throw new Error(`Unbekannter Hinweistyp: ${clue.type}`);
    }
  }

  // Exakter Bitmask-Domain-Solver über alle 7 Kategorien
  function solvePossibleCulprits(suspectCount, domainSizes, crime, clues, activeAttrs) {
    const dom = {};
    for (const attr of ATTR_KEYS) {
      const size = domainSizes[attr] || 1;
      const fullMask = size >= 31 ? 0x7fffffff : (1 << size) - 1;
      dom[attr] = new Int32Array(suspectCount).fill(fullMask);
    }

    let changed = true;
    let iter = 0;
    while (changed && iter < 48) {
      changed = false;
      iter++;

      for (const c of clues) {
        if (!c || c.type === "EXTERNAL_TEXT") continue;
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

    const attrsToCheck = (activeAttrs || CRIME_ATTR_KEYS).filter((a) => crime[a] !== undefined && crime[a] >= 0);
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

  function formatCrossPhrase(attr, val, isCondition) {
    switch (attr) {
      case "aufenthalt":
        return isCondition ? `sich vor der Tat in „${val}“ aufhielt` : `vor der Tat in „${val}“`;
      case "zeitluecke":
        return isCondition ? `die Zeitlücke ${val} hatte` : `die Zeitlücke ${val}`;
      case "zugang":
        return isCondition ? `den Zugang „${val}“ nutzte` : `den Zugang „${val}“`;
      case "gegenstand":
        return isCondition ? `„${val}“ bei sich trug` : `„${val}“ bei sich`;
      case "spur":
        return isCondition ? `die Spur „${val}“ aufwies` : `die Spur „${val}“`;
      case "motiv":
        return isCondition ? `den Konflikt/Grund „${val}“` + " hatte" : `den Grund „${val}“`;
      case "alibi":
        return isCondition ? `den Alibi-Status „${val}“ hatte` : `den Alibi-Status „${val}“`;
      default:
        return `„${val}“`;
    }
  }

  function renderClueText(clue, suspectNames, scenario, profile) {
    const pName = (idx) => suspectNames[idx];
    const valLabel = (attr, val) => {
      const list = getDomainValues(scenario, attr);
      return list[val] !== undefined ? list[val] : String(val);
    };
    const isFamily = profile.id === "familie";

    switch (clue.type) {
      case "PERSON_EQ":
        switch (clue.attr) {
          case "aufenthalt":
            return `Zeugen-Aussage: ${pName(clue.p)} hielt sich kurz vor dem Vorfall eindeutig im Bereich „${valLabel("aufenthalt", clue.val)}“ auf.`;
          case "zeitluecke":
            return `Zeit-Protokoll: ${pName(clue.p)} war nachweislich genau im Fenster ${valLabel("zeitluecke", clue.val)} unbeobachtet.`;
          case "zugang":
            return `Zugangs-Spur: ${pName(clue.p)} benutzte eindeutig den Weg „${valLabel("zugang", clue.val)}“.`;
          case "gegenstand":
            return `Beobachtung: ${pName(clue.p)} trug eindeutig „${valLabel("gegenstand", clue.val)}“ bei sich.`;
          case "spur":
            return `Detail-Befund: An ${pName(clue.p)} wurde eindeutig „${valLabel("spur", clue.val)}“ bemerkt.`;
          case "motiv":
            return `Hintergrund-Fakt: Bei ${pName(clue.p)} traf eindeutig das Motiv „${valLabel("motiv", clue.val)}“ zu.`;
          case "alibi":
            return `Alibi-Check: Für ${pName(clue.p)} gilt sicher: „${valLabel("alibi", clue.val)}“.`;
          default:
            return `${pName(clue.p)} hatte: „${valLabel(clue.attr, clue.val)}“.`;
        }

      case "PERSON_NEQ":
        switch (clue.attr) {
          case "aufenthalt":
            return `${pName(clue.p)} war vor der Tat NICHT im Bereich „${valLabel("aufenthalt", clue.val)}“.`;
          case "zeitluecke":
            return `${pName(clue.p)} hatte NICHT die unbeobachtete Zeitlücke ${valLabel("zeitluecke", clue.val)}.`;
          case "zugang":
            return `${pName(clue.p)} hatte NICHT den Zugang „${valLabel("zugang", clue.val)}“.`;
          case "gegenstand":
            return `${pName(clue.p)} trug NICHT „${valLabel("gegenstand", clue.val)}“ bei sich.`;
          case "spur":
            return `An ${pName(clue.p)} gab es NICHT die Spur „${valLabel("spur", clue.val)}“.`;
          case "motiv":
            return `${pName(clue.p)} hatte NICHT das Motiv „${valLabel("motiv", clue.val)}“.`;
          case "alibi":
            return `Für ${pName(clue.p)} trifft NICHT zu: „${valLabel("alibi", clue.val)}“.`;
          default:
            return `${pName(clue.p)} hatte NICHT „${valLabel(clue.attr, clue.val)}“.`;
        }

      case "PERSON_IN_PAIR": {
        const v1 = valLabel(clue.attr, clue.v1);
        const v2 = valLabel(clue.attr, clue.v2);
        switch (clue.attr) {
          case "aufenthalt":
            return `${pName(clue.p)} wurde entweder in „${v1}“ oder in „${v2}“ gesehen.`;
          case "zeitluecke":
            return `${pName(clue.p)}s unbeobachtete Zeitlücke lag entweder bei ${v1} oder bei ${v2}.`;
          case "zugang":
            return `${pName(clue.p)} nutzte entweder „${v1}“ oder „${v2}“.`;
          case "gegenstand":
            return `${pName(clue.p)} hatte entweder „${v1}“ oder „${v2}“ dabei.`;
          case "spur":
            return `An ${pName(clue.p)} zeigte sich entweder „${v1}“ oder „${v2}“.`;
          case "motiv":
            return `${pName(clue.p)} hatte entweder den Grund „${v1}“ oder „${v2}“.`;
          case "alibi":
            return `Zu ${pName(clue.p)}s Alibi passt entweder „${v1}“ oder „${v2}“.`;
          default:
            return `${pName(clue.p)}: entweder „${v1}“ oder „${v2}“.`;
        }
      }

      case "PERSON_NEQ_PAIR": {
        const v1 = valLabel(clue.attr, clue.v1);
        const v2 = valLabel(clue.attr, clue.v2);
        return `${pName(clue.p)} hatte weder „${v1}“ noch „${v2}“ (${profile.attrLabels?.[clue.attr] || clue.attr}).`;
      }

      case "SAME_ATTR":
        switch (clue.attr) {
          case "aufenthalt":
            return `${pName(clue.p1)} und ${pName(clue.p2)} hielten sich vor dem Vorfall im selben Bereich auf.`;
          case "zeitluecke":
            return `${pName(clue.p1)} und ${pName(clue.p2)} hatten dieselbe unbeobachtete Zeitlücke.`;
          case "zugang":
            return `${pName(clue.p1)} und ${pName(clue.p2)} nutzten denselben Zugangsweg.`;
          case "gegenstand":
            return `${pName(clue.p1)} und ${pName(clue.p2)} führten dieselbe Art Gegenstand mit sich.`;
          case "spur":
            return `An ${pName(clue.p1)} und ${pName(clue.p2)} fand sich dieselbe auffällige Spur.`;
          case "motiv":
            return `${pName(clue.p1)} und ${pName(clue.p2)} teilten dasselbe Motiv.`;
          case "alibi":
            return `${pName(clue.p1)} und ${pName(clue.p2)} haben denselben Alibi-Status.`;
          default:
            return `${pName(clue.p1)} und ${pName(clue.p2)} stimmen bei „${clue.attr}“ überein.`;
        }

      case "DIFF_ATTR":
        switch (clue.attr) {
          case "aufenthalt":
            return `${pName(clue.p1)} und ${pName(clue.p2)} hielten sich garantiert in verschiedenen Bereichen auf.`;
          case "zeitluecke":
            return `${pName(clue.p1)} und ${pName(clue.p2)} hatten unterschiedliche Zeitlücken.`;
          case "zugang":
            return `${pName(clue.p1)} und ${pName(clue.p2)} nutzten unterschiedliche Zugangswege.`;
          case "gegenstand":
            return `${pName(clue.p1)} und ${pName(clue.p2)} hatten unterschiedliche Gegenstände dabei.`;
          case "spur":
            return `An ${pName(clue.p1)} und ${pName(clue.p2)} zeigten sich unterschiedliche Spuren.`;
          case "motiv":
            return `${pName(clue.p1)} und ${pName(clue.p2)} hatten unterschiedliche Motive.`;
          case "alibi":
            return `${pName(clue.p1)} und ${pName(clue.p2)} haben unterschiedliche Alibi-Status.`;
          default:
            return `${pName(clue.p1)} und ${pName(clue.p2)} unterscheiden sich bei „${clue.attr}“.`;
        }

      case "GROUP_NEQ": {
        const names = clue.ps.map(pName).join(" und ");
        const v = valLabel(clue.attr, clue.val);
        switch (clue.attr) {
          case "aufenthalt":
            return `Weder ${names} waren vor der Tat in „${v}“.`;
          case "zeitluecke":
            return `Weder ${names} hatten die unbeobachtete Zeitlücke ${v}.`;
          case "zugang":
            return `Weder ${names} nutzten den Zugang „${v}“.`;
          case "gegenstand":
            return `Weder ${names} trugen „${v}“ bei sich.`;
          case "spur":
            return `Weder bei ${names} fand sich die Spur „${v}“.`;
          case "motiv":
            return `Weder ${names} hatten das Motiv „${v}“.`;
          case "alibi":
            return `Weder bei ${names} gilt das Alibi „${v}“.`;
          default:
            return `Weder ${names}: „${v}“.`;
        }
      }

      case "AT_LEAST_ONE_EQ": {
        const names = clue.ps.map(pName).join(" oder ");
        const v = valLabel(clue.attr, clue.val);
        switch (clue.attr) {
          case "aufenthalt":
            return `Mindestens eine/r von ${names} war vor dem Vorfall in „${v}“.`;
          case "zeitluecke":
            return `Mindestens eine/r von ${names} hatte die Zeitlücke ${v}.`;
          case "zugang":
            return `Mindestens eine/r von ${names} nutzte „${v}“.`;
          case "gegenstand":
            return `Mindestens eine/r von ${names} hatte „${v}“ bei sich.`;
          case "spur":
            return `Mindestens eine/r von ${names} trug die Spur „${v}“.`;
          case "motiv":
            return `Mindestens eine/r von ${names} hatte den Grund „${v}“.`;
          case "alibi":
            return `Mindestens eine/r von ${names} hat den Alibi-Status „${v}“.`;
          default:
            return `Mindestens eine/r von ${names}: „${v}“.`;
        }
      }

      case "CROSS_EQ_IMPLIES_NEQ": {
        const aVal = valLabel(clue.attrA, clue.valA);
        const bVal = valLabel(clue.attrB, clue.valB);
        const aPhrase = formatCrossPhrase(clue.attrA, aVal, true);
        const bPhrase = formatCrossPhrase(clue.attrB, bVal, false);
        return `${isFamily ? "Spuren-Regel" : "Ermittlungs-Fakt"}: Niemand, der/die ${aPhrase}, hatte gleichzeitig ${bPhrase}.`;
      }

      default:
        return "Unbekannter Hinweis.";
    }
  }

  function buildRelationshipWeb(
    n,
    chosenChars,
    victimPlayerIdx,
    victimMode,
    culpritPlayerIdx,
    scenario,
    profile,
    rng
  ) {
    const templates = profile.relationshipTemplates || [];
    const targetDegree = Math.min(n - 1, n >= 8 ? 4 : 3);
    const edgeSet = new Set();
    const adj = Array.from({ length: n }, () => []);

    const addEdge = (a, b, tpl) => {
      if (a === b) return false;
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (edgeSet.has(key)) return false;
      edgeSet.add(key);
      const flip = rng() < 0.5;
      const first = flip ? b : a;
      const second = flip ? a : b;
      adj[first].push({
        otherIdx: second,
        otherName: chosenChars[second].name,
        otherRole: chosenChars[second].role,
        intensity: tpl.intensity,
        label: tpl.label,
        text: tpl.textA.replace(/\{OTHER\}/g, chosenChars[second].name),
        prompt: tpl.promptA.replace(/\{OTHER\}/g, chosenChars[second].name),
        isVictimTarget: false,
      });
      adj[second].push({
        otherIdx: first,
        otherName: chosenChars[first].name,
        otherRole: chosenChars[first].role,
        intensity: tpl.intensity,
        label: tpl.label,
        text: tpl.textB.replace(/\{OTHER\}/g, chosenChars[first].name),
        prompt: tpl.promptB.replace(/\{OTHER\}/g, chosenChars[first].name),
        isVictimTarget: false,
      });
      return true;
    };

    const byInt = {
      3: shuffle(templates.filter((t) => t.intensity === 3), rng),
      2: shuffle(templates.filter((t) => t.intensity === 2), rng),
      1: shuffle(templates.filter((t) => t.intensity === 1), rng),
    };
    const pickTemplate = (preferredIntensity) => {
      const pool = (byInt[preferredIntensity] && byInt[preferredIntensity].length > 0)
        ? byInt[preferredIntensity]
        : templates;
      return pick(pool, rng);
    };

    // Bei Spieler-Opfer: jeder Mitspieler bekommt eine enge/angespannte Beziehung zum Opfer
    // (ohne vor "tat" zu markieren, wer das Opfer sein wird!)
    if (victimMode === "player" && victimPlayerIdx >= 0) {
      for (let i = 0; i < n; i++) {
        if (i === victimPlayerIdx) continue;
        const intLevel = i === culpritPlayerIdx ? 3 : rng() < 0.5 ? 3 : 2;
        addEdge(i, victimPlayerIdx, pickTemplate(intLevel));
      }
    }

    // Ring-Grundgerüst für garantierte Verbundenheit
    const ringOrder = shuffle(Array.from({ length: n }, (_, i) => i), rng);
    for (let i = 0; i < n; i++) {
      const a = ringOrder[i];
      const b = ringOrder[(i + 1) % n];
      addEdge(a, b, pickTemplate(i % 3 === 0 ? 3 : 2));
    }

    // Auffüllen auf targetDegree mit gemischten Intensitäten (3, 2, 1)
    let guard = 0;
    while (guard < 250) {
      guard++;
      const needy = [];
      for (let i = 0; i < n; i++) {
        if (adj[i].length < targetDegree) needy.push(i);
      }
      if (needy.length === 0) break;
      const a = needy[0];
      const otherNeedy = shuffle(needy.slice(1), rng);
      let b = otherNeedy.find((c) => !edgeSet.has(a < c ? `${a}-${c}` : `${c}-${a}`));
      if (b === undefined) {
        // Fallback: verbinde mit beliebigem noch nicht verbundenen Mitspieler (z. B. wenn ungerade Spielerzahl)
        const anyCandidates = shuffle(
          Array.from({ length: n }, (_, i) => i).filter((i) => i !== a && !edgeSet.has(a < i ? `${a}-${i}` : `${i}-${a}`)),
          rng
        );
        b = anyCandidates[0];
      }
      if (b === undefined) break;
      const existingInts = adj[a].map((x) => x.intensity);
      let desired = 1;
      if (!existingInts.includes(3)) desired = 3;
      else if (!existingInts.includes(2)) desired = 2;
      else if (!existingInts.includes(1)) desired = 1;
      else desired = pick([1, 2, 3], rng);
      addEdge(a, b, pickTemplate(desired));
    }

    // Sortiere Beziehungen pro Spieler: intensivste zuerst
    for (let i = 0; i < n; i++) {
      adj[i].sort((x, y) => y.intensity - x.intensity);
    }

    // Individuelle Beziehung zum Opfer (für NPC-Opfer sofort sichtbar, für Player-Opfer ab "tat")
    const victimName = victimMode === "player" && victimPlayerIdx >= 0
      ? chosenChars[victimPlayerIdx].name
      : scenario.npcVictim.name;
    const rawVR = scenario.victimRelations || [];
    const highVR = shuffle(rawVR.filter((r) => r.intensity === 3), rng);
    const otherVR = shuffle(rawVR.filter((r) => r.intensity !== 3), rng);
    const poolVR = highVR.slice(1).concat(otherVR);
    const victimRelations = new Array(n).fill(null);

    let vrCursor = 0;
    for (let i = 0; i < n; i++) {
      if (i === victimPlayerIdx) continue;
      let vr;
      if (i === culpritPlayerIdx && highVR.length > 0) {
        vr = highVR[0];
      } else {
        vr = poolVR[vrCursor % Math.max(1, poolVR.length)] || {
          label: "Ungelöste Spannung",
          intensity: 2,
          detail: "Zwischen dir und {VICTIM} gab es vor dem Abend noch offene Fragen.",
        };
        vrCursor++;
      }
      victimRelations[i] = {
        label: vr.label,
        intensity: vr.intensity,
        detail: vr.detail.replace(/\{VICTIM\}/g, victimName),
        targetName: victimName,
      };
    }

    return { relationshipsByPlayer: adj, victimRelationsByPlayer: victimRelations };
  }

  function buildCulpritBriefing(scenario, crimeFacts, profile, rng) {
    const coverOrt = pick(scenario.orte.filter((v) => v !== crimeFacts.tatort), rng) || scenario.orte[0];
    const coverZeit = pick(scenario.zeitfenster.filter((v) => v !== crimeFacts.zeitluecke), rng) || scenario.zeitfenster[0];
    const coverGeg = pick(scenario.gegenstaende.filter((v) => v !== crimeFacts.gegenstand), rng) || scenario.gegenstaende[0];
    const isFamily = profile.id === "familie";

    return {
      headline: isFamily
        ? `Du weißt von Anfang an: DU hast es gemopst!`
        : `Du weißt von Anfang an: DU hast die Tat begangen!`,
      summary: isFamily
        ? `Du hast heimlich in „${crimeFacts.tatort}“ zugeschlagen — genau im Fenster ${crimeFacts.zeitluecke}, über „${crimeFacts.zugang}“, mit „${crimeFacts.gegenstand}“ (Spur: „${crimeFacts.spur}“). Dein Grund: „${crimeFacts.motiv}“.`
        : `Du hast die Tat in „${crimeFacts.tatort}“ begangen — im Zeitfenster ${crimeFacts.zeitluecke}, über den Weg „${crimeFacts.zugang}“, mit „${crimeFacts.gegenstand}“ (Spur an dir: „${crimeFacts.spur}“). Dein wahres Motiv: „${crimeFacts.motiv}“.`,
      ruleReminder: isFamily
        ? `Bleib ganz gelassen! Alle App-Hinweise musst du wahrheitsgetreu vorlesen — aber mündlich darfst du ablenken, ausweichen und deine Cover-Story nutzen!`
        : `Bleib eiskalt und gelassen! Alle App-Beweiskarten musst du wahrheitsgemäß vorlesen — aber mündlich darfst du geschickt bluffen, Fragen umlenken und Verdacht auf andere streuen.`,
      coverStory: {
        aufenthalt: `Behaupte mündlich, du wärst vor der Tat eher bei „${coverOrt}“ gewesen (solange keine App-Karte das Gegenteil nennt).`,
        zeitluecke: `Lenke die Diskussion auf das Zeitfenster ${coverZeit} und hinterfrage die Zeitangaben anderer.`,
        gegenstand: `Spiele „${crimeFacts.gegenstand}“ herunter oder frage harmlos nach „${coverGeg}“.`,
        alibiTip: `Verwickle eine andere Person mit wackligem Alibi in Widersprüche — aber fälsche niemals eine echte App-Karte!`,
      },
    };
  }

  function buildForensicBriefings(scenario, crimeFacts, profile, victimDisplay) {
    const isFamily = profile.id === "familie";
    return {
      tat: {
        title: isFamily ? `Der Fundort: ${crimeFacts.tatort}` : `Erster Tatort-Befund: ${crimeFacts.tatort}`,
        text: `${scenario.crimeSceneDetail} Sicher ist zunächst nur der Ort: „${crimeFacts.tatort}“. ${
          victimDisplay.isPlayer
            ? `Besonders schockierend: ${victimDisplay.name} ist das Opfer und wird ab sofort als „${profile.ghostTitle}“ Hinweise geben!`
            : `Noch steht niemand unter konkretem Ausschluss — erst in Runde 1 sammelt ihr alle Bewegungen und Beziehungen.`
        }`,
      },
      runde_1: {
        title: "Lagebericht Runde 1: Rekonstruktion & Netz der Beziehungen",
        text: isFamily
          ? `Alle bleiben in dieser Runde im Spiel! Klärt zuerst, wer vor dem Vorfall in welchem Raum war, wer wen gesehen hat und welche Wetten oder Geheimnisse in der Luft lagen. Notiert euch alle Aussagen genau — in Runde 2 folgen die ersten echten Spuren!`
          : `In dieser Runde scheidet noch niemand aus! Eure Aufgabe ist die vollständige Rekonstruktion: Wo war jede Person vor der Tat? Wie belastbar sind die Alibis? Wer hat welche Rechnung mit ${victimDisplay.name} oder untereinander offen? Eure Hinweise legen das Fundament für die Spurensuche in Runde 2.`,
      },
      runde_2: {
        title: isFamily ? "Spuren-Update Runde 2: Zeit, Weg & Gegenstand!" : "Forensik-Bericht #2: Zeitlücke, Zugang & Tatmittel!",
        text: isFamily
          ? `Die Spurensuche hat drei wichtige Dinge entdeckt: Der Zwischenfall passierte im Zeitfenster ${crimeFacts.zeitluecke}, über den Weg „${crimeFacts.zugang}“, und die wichtige Spur war „${crimeFacts.gegenstand}“. Kombiniert das jetzt mit euren Notizen aus Runde 1!`
          : `Die Spurensicherung bestätigt drei zentrale Tat-Fakten: Die Tat geschah im Zeitfenster ${crimeFacts.zeitluecke}, der Täter nutzte „${crimeFacts.zugang}“, und „${crimeFacts.gegenstand}“ war das entscheidende Tatmittel/Indiz. Wer nur falsche Fährten gelegt hat, fällt jetzt beim genauen Abgleich mit Runde 1 durch — doch mehrere Verdächtige bleiben noch im Rennen!`,
      },
      runde_3: {
        title: isFamily ? "Letztes Spuren-Update: Das fehlende Puzzleteil!" : "Forensik-Bericht #3: Spur & Tatmotiv bestätigt!",
        text: isFamily
          ? `Jetzt kommt die letzte Enthüllung: Am Ort blieb das Merkmal „${crimeFacts.spur}“ zurück — und der Grund war „${crimeFacts.motiv}“! Mit allen Hinweisen zusammen gibt es nur noch genau eine Lösung.`
          : `Das finale Gutachten liegt vor: Gesichert wurde die Spur „${crimeFacts.spur}“, und als echtes Tatmotiv steht „${crimeFacts.motiv}“ fest! Verbindet jetzt alle drei Runden lückenlos — exakt eine Person erfüllt alle fünf Tat-Kriterien.`,
      },
    };
  }

  function buildPhasePlans(pIdx, char, isVictim, isCulprit, relationships, victimRelation, crimeFacts, profile, otherNames, rng) {
    const isFamily = profile.id === "familie";
    const relPrimary = relationships[0];
    const relSecondary = relationships[1] || relationships[0];
    const pickOther = () => pick(otherNames, rng);
    const r1Name = relPrimary ? relPrimary.otherName : pickOther();
    const r2Name = relSecondary ? relSecondary.otherName : pickOther();

    return {
      onboarding: {
        suggestedMinutes: PHASES[0].suggestedMinutes,
        headline: "Ankommen, Rolle spüren & erste Kontakte knüpfen",
        goals: [
          `Stelle dich kurz der Runde als ${char.name} (${char.role}) vor — ohne dein Geheimnis oder deinen Status zu verraten.`,
          `Lies deine persönliche Hintergrundgeschichte und deinen Spieltipp aufmerksam durch.`,
          isCulprit
            ? `Präge dir deine geheime Cover-Story ein, damit du von der ersten Minute an ruhig und glaubwürdig wirkst.`
            : victimRelation
            ? `Merke dir dein Verhältnis zum Gastgeber (${victimRelation.label}), ohne es sofort komplett preiszugeben.`
            : `Achte genau darauf, wer bei der Vorstellungsrunde besonders viel oder besonders wenig sagt.`,
        ],
        conversationPrompt: `„Ich bin hier, weil…“ — Erfinde einen kurzen, passenden Grund für deine Anwesenheit und frage ${r1Name}, was er/sie sich vom Abend erwartet.`,
        culpritTip: isCulprit
          ? `Starte entspannt und freundlich! Beobachte, wer heute Abend selbst schon nervös wirkt — das sind später deine besten Ablenkungen.`
          : null,
      },
      vor_der_tat: {
        suggestedMinutes: PHASES[1].suggestedMinutes,
        headline: "Spannungen aufbauen & Beziehungen ausspielen",
        goals: [
          relPrimary
            ? `Sprich ${relPrimary.otherName} gezielt auf eure Verbindung („${relPrimary.label}“) an.`
            : `Suche dir ${r1Name} für ein kurzes Vier-Augen-Gespräch.`,
          relSecondary && relSecondary.otherName !== r1Name
            ? `Prüfe im Gespräch mit ${relSecondary.otherName}, ob er/sie dir gegenüber ehrlich wirkt.`
            : `Beobachte, welche zwei Gäste gerade auffällig leise miteinander reden.`,
          `Bewahre dein persönliches Geheimnis — streue aber ruhig eine kleine Andeutung, um das Rollenspiel anzuheizen!`,
        ],
        conversationPrompt: relPrimary ? relPrimary.prompt : `Frage ${r1Name}, wer am Tisch seiner Meinung nach heute etwas zu verbergen hat.`,
        culpritTip: isCulprit
          ? `Nutze das Vorspiel, um Vertrauen aufzubauen! Führe ein ganz normales Gespräch mit ${r1Name}, ohne auf deine Zeitlücke oder deinen Zugang anzuspielen.`
          : null,
      },
      tat: {
        suggestedMinutes: PHASES[2].suggestedMinutes,
        headline: isVictim
          ? `Du übernimmst ab sofort als ${profile.ghostTitle}!`
          : "Den Schock verdauen & erste Reaktionen prüfen",
        goals: isVictim
          ? [
              `Lies deinen neuen Auftrag als ${profile.ghostTitle} kurz laut vor (ohne zu raten).`,
              `Notiere dir sofort, wer nach der Enthüllung besonders defensiv oder übertrieben überrascht wirkt.`,
              `Mach dich bereit: Ab Runde 1 bekommst du in jeder Runde exklusive Kernbeweise!`,
            ]
          : [
              `Lies den Tatort-Bericht aufmerksam durch — bisher ist nur der Ort („${crimeFacts.tatort}“) sicher.`,
              `Schau dir jetzt deine 7 persönlichen Fakten unten auf deiner Karte an (Aufenthalt, Zeitlücke, Zugang, Gegenstand, Spur, Motiv, Alibi).`,
              `Teile der Runde eine erste ehrliche Einschätzung mit, wen du noch für verdächtig hältst — alle bleiben vorerst im Spiel!`,
            ],
        conversationPrompt: isVictim
          ? `„Auch wenn es mich erwischt hat — ich sehe ab jetzt sehr genau hin. Wer stand zuletzt nahe bei „${crimeFacts.tatort}“?“`
          : `Frage ${r1Name} spontan: „Wo warst du eigentlich kurz vor dem Vorfall — und hat dich dort jemand gesehen?“`,
        culpritTip: isCulprit
          ? `Reagiere glaubwürdig überrascht! Betone, dass der Ort „${crimeFacts.tatort}“ allein noch niemanden überführt.`
          : null,
      },
      runde_1: {
        suggestedMinutes: PHASES[3].suggestedMinutes,
        headline: "Vollständige Bestandsaufnahme (Niemand scheidet aus!)",
        goals: [
          `Lies ALLE deine App-Indizien aus Runde 1 wahrheitsgetreu vor und hake sie danach ab.`,
          `Befrage mindestens zwei Personen (${r1Name} und ${r2Name}) zu ihrem Aufenthalt vor der Tat und ihrem Alibi-Status.`,
          `Halte dein Notizbuch sauber: In Runde 1 bleiben ALLE Verdächtigen im Rennen — eure Notizen werden gleich in Runde 2 entscheidend!`,
        ],
        conversationPrompt: `„Bevor wir vorschnell urteilen: Lasst uns einmal kurz für jede Person ihren Aufenthaltsort vor der Tat sammeln!“`,
        culpritTip: isCulprit
          ? `Stimme der Bestandsaufnahme ruhig zu und stelle selbst kluge Fragen zu den Beziehungen anderer — das lässt dich wie einen engagierten Ermittler wirken.`
          : null,
      },
      runde_2: {
        suggestedMinutes: PHASES[4].suggestedMinutes,
        headline: "Forensik abgleichen: Zeitlücke, Zugang & Tatmittel",
        goals: [
          `Lies deine neuen Indizien aus Runde 2 vor und verbinde sie laut mit den Aufenthalts-Infos aus Runde 1!`,
          `Gleiche jede Aussage gegen die drei neuen Tat-Fakten ab: ${crimeFacts.zeitluecke} · „${crimeFacts.zugang}“ · „${crimeFacts.gegenstand}“.`,
          `Aktualisiere dein Notizbuch: Wer lässt sich jetzt sicher ausschließen — und welche Personen bleiben deine heißesten Verdächtigen?`,
        ],
        conversationPrompt: `„Wer konnte nach unseren Hinweisen aus Runde 1 überhaupt den Zugang ‚${crimeFacts.zugang}‘ nutzen?“`,
        culpritTip: isCulprit
          ? `Es wird enger! Lenke die Aufmerksamkeit geschickt auf Personen, die auch „${crimeFacts.gegenstand}“ oder eine wacklige Zeitlücke haben — aber lüge niemals über deine App-Indizien.`
          : null,
      },
      runde_3: {
        suggestedMinutes: PHASES[5].suggestedMinutes,
        headline: "Das Finale Indizien-Duell: Spur & Motiv!",
        goals: [
          `Lies deine entscheidenden Hinweise aus Runde 3 vor und achte auf Verknüpfungen mit Runde 1 und 2.`,
          `Prüfe genau die verbleibenden Finalisten anhand der Spur „${crimeFacts.spur}“ und des Motivs „${crimeFacts.motiv}“.`,
          `Nenne vor der geheimen Abstimmung klar deinen Verdacht: Person, Zugang, ${profile.itemLabel} und Motiv!`,
        ],
        conversationPrompt: `„Wenn wir alle drei Runden zusammenlegen — wer passt wirklich bei allen 5 Tat-Kriterien?“`,
        culpritTip: isCulprit
          ? isFamily
            ? `Letzte Chance für ein cooles Bluff-Finale! Verteidige deine Geschichte mit einem Grinsen, bevor alle geheim abstimmen.`
            : `Letzte Chance! Bleib ruhig, stelle geschickte Gegenfragen zu einem der Finalisten und nutze jeden Zweifel vor der geheimen Abstimmung.`
          : null,
      },
      finale: {
        suggestedMinutes: PHASES[6].suggestedMinutes,
        headline: "Geheime Abstimmung & große Enthüllung",
        goals: [
          `Prüfe dein Detektiv-Notizbuch ein letztes Mal in Ruhe (Täter*in, Zugang, ${profile.itemLabel}, Motiv).`,
          `Gib deine geheime Stimme ab — niemand sieht deinen Tipp vor der Enthüllung.`,
          `Sobald alle abgestimmt haben, erscheint die vollständige Beweiskette mit allen 7 Kategorien und dem Punktestand!`,
        ],
        conversationPrompt: `„Letzte Worte vor der Abstimmung: Wer traut sich, seine Theorie laut zusammenzufassen?“`,
        culpritTip: isCulprit
          ? `Stimme wie alle anderen geheim ab (am besten für deinen stärksten Konkurrenten) und genieß die Auflösung!`
          : null,
      },
    };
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

    const suspectPlayerIndices = [];
    for (let p = 0; p < n; p++) {
      if (p !== victimPlayerIdx) suspectPlayerIndices.push(p);
    }
    const suspectCount = suspectPlayerIndices.length;

    const domainSizes = {};
    for (const attr of ATTR_KEYS) {
      domainSizes[attr] = getDomainValues(scenario, attr).length;
    }

    // Zufällige Tat-Fakten festlegen (Tatort separat von Aufenthalt!)
    const tatortIdx = Math.floor(rng() * domainSizes.aufenthalt);
    const crime = {};
    for (const attr of CRIME_ATTR_KEYS) {
      crime[attr] = Math.floor(rng() * domainSizes[attr]);
    }

    const culpritSuspectIdx = Math.floor(rng() * suspectCount);
    const culpritPlayerIdx = suspectPlayerIndices[culpritSuspectIdx];

    // Aufenthaltsorte GLEICHMÄSSIG per gemischtem Round-Robin über alle Räume verteilen!
    const roomOrder = shuffle(Array.from({ length: domainSizes.aufenthalt }, (_, i) => i), rng);
    const suspectOrderForRooms = shuffle(Array.from({ length: suspectCount }, (_, i) => i), rng);
    const assignedAufenthalt = new Array(suspectCount);
    suspectOrderForRooms.forEach((s, idx) => {
      assignedAufenthalt[s] = roomOrder[idx % roomOrder.length];
    });

    // Zwei Eliminationswellen (0 Ausgeschiedene in Runde 1!)
    const innocentIndices = [];
    for (let s = 0; s < suspectCount; s++) {
      if (s !== culpritSuspectIdx) innocentIndices.push(s);
    }
    const shuffledInnocents = shuffle(innocentIndices, rng);
    const r3Count = Math.min(shuffledInnocents.length, Math.max(2, Math.ceil(suspectCount * 0.4)));
    const r3Fails = shuffledInnocents.slice(0, r3Count);
    const r2Fails = shuffledInnocents.slice(r3Count);

    const suspects = new Array(suspectCount);
    suspects[culpritSuspectIdx] = {
      aufenthalt: assignedAufenthalt[culpritSuspectIdx],
      zeitluecke: crime.zeitluecke,
      zugang: crime.zugang,
      gegenstand: crime.gegenstand,
      spur: crime.spur,
      motiv: crime.motiv,
      alibi: Math.floor(rng() * Math.min(3, domainSizes.alibi)), // Täter hat wackliges Alibi (0..2)
      tier: "culprit",
      elimAttr: null,
    };

    const r2ElimPool = ["zeitluecke", "zugang", "gegenstand"];
    const r3ElimPool = ["spur", "motiv"];

    // Kein Klonen! Jede unschuldige Person erfüllt MAXIMAL 2 von 5 CRIME_ATTR_KEYS!
    r2Fails.forEach((s, idx) => {
      const elimAttr = r2ElimPool[idx % r2ElimPool.length];
      const otherCrimeAttrs = shuffle(CRIME_ATTR_KEYS.filter((a) => a !== elimAttr), rng);
      const matchCount = rng() < 0.55 ? 2 : 1;
      const matchSet = new Set(otherCrimeAttrs.slice(0, matchCount));
      const row = {
        aufenthalt: assignedAufenthalt[s],
        alibi: rng() < 0.55
          ? Math.floor(rng() * Math.min(3, domainSizes.alibi))
          : Math.min(domainSizes.alibi - 1, 3 + Math.floor(rng() * Math.max(1, domainSizes.alibi - 3))),
        tier: "r2_fail",
        elimAttr,
      };
      for (const attr of CRIME_ATTR_KEYS) {
        row[attr] = matchSet.has(attr) ? crime[attr] : randomOther(domainSizes[attr], crime[attr], rng);
      }
      suspects[s] = row;
    });

    r3Fails.forEach((s, idx) => {
      const elimAttr = r3ElimPool[idx % r3ElimPool.length];
      const otherCrimeAttrs = shuffle(CRIME_ATTR_KEYS.filter((a) => a !== elimAttr), rng);
      const matchCount = rng() < 0.55 ? 2 : 1;
      const matchSet = new Set(otherCrimeAttrs.slice(0, matchCount));
      const row = {
        aufenthalt: assignedAufenthalt[s],
        alibi: rng() < 0.6
          ? Math.floor(rng() * Math.min(3, domainSizes.alibi))
          : Math.min(domainSizes.alibi - 1, 3 + Math.floor(rng() * Math.max(1, domainSizes.alibi - 3))),
        tier: "r3_fail",
        elimAttr,
      };
      for (const attr of CRIME_ATTR_KEYS) {
        row[attr] = matchSet.has(attr) ? crime[attr] : randomOther(domainSizes[attr], crime[attr], rng);
      }
      suspects[s] = row;
    });

    const truthState = { suspects, crime, domainSizes };
    const suspectNames = suspectPlayerIndices.map((pIdx) => chosenChars[pIdx].name);

    const roundClues = { 1: [], 2: [], 3: [] };
    const seenKeys = new Set();

    function clueKey(c) {
      const clone = {
        type: c.type,
        attr: c.attr,
        attrA: c.attrA,
        attrB: c.attrB,
        p: c.p,
        p1: c.p1,
        p2: c.p2,
        ps: c.ps ? c.ps.slice().sort((a, b) => a - b) : undefined,
        val: c.val,
        v1: c.v1,
        v2: c.v2,
        valA: c.valA,
        valB: c.valB,
      };
      return JSON.stringify(clone);
    }

    const r3ProtectedSet = new Set([culpritSuspectIdx, ...r3Fails]);

    function canAddSafely(roundNum, clue) {
      if (!evaluateClueTruth(clue, truthState)) return false;
      const k = clueKey(clue);
      if (seenKeys.has(k)) return false;

      // Anti-Spoiler: kein einzelner Hinweis darf den Täter isolieren
      const single = solvePossibleCulprits(suspectCount, domainSizes, crime, [clue], CRIME_ATTR_KEYS);
      if (single.contradiction || single.possibleCulprits.length <= 1) return false;

      if (roundNum === 1) {
        const testR1 = roundClues[1].concat([clue]);
        const res1 = solvePossibleCulprits(suspectCount, domainSizes, crime, testR1, CRIME_ATTR_KEYS);
        if (res1.contradiction || res1.possibleCulprits.length !== suspectCount) return false;
        const testR12 = testR1.concat(roundClues[2]);
        const res12 = solvePossibleCulprits(suspectCount, domainSizes, crime, testR12, CRIME_ATTR_KEYS);
        if (res12.contradiction) return false;
        for (const prot of r3ProtectedSet) {
          if (!res12.possibleCulprits.includes(prot)) return false;
        }
      } else if (roundNum === 2) {
        const testR12 = roundClues[1].concat(roundClues[2], [clue]);
        const res12 = solvePossibleCulprits(suspectCount, domainSizes, crime, testR12, CRIME_ATTR_KEYS);
        if (res12.contradiction) return false;
        for (const prot of r3ProtectedSet) {
          if (!res12.possibleCulprits.includes(prot)) return false;
        }
      } else {
        const testAll = roundClues[1].concat(roundClues[2], roundClues[3], [clue]);
        const resAll = solvePossibleCulprits(suspectCount, domainSizes, crime, testAll, CRIME_ATTR_KEYS);
        if (resAll.contradiction || !resAll.possibleCulprits.includes(culpritSuspectIdx)) return false;
      }
      return true;
    }

    function addClue(roundNum, clue) {
      if (!canAddSafely(roundNum, clue)) return false;
      seenKeys.add(clueKey(clue));
      roundClues[roundNum].push(clue);
      return true;
    }

    // Schritt 1: Welle R2 (r2Fails) bauen — inkl. 2-Schritt-Ketten (R1 Aufenthalt/Alibi -> R2 CROSS_EQ_IMPLIES_NEQ!)
    const r2Covered = new Set();
    for (const s of r2Fails) {
      if (r2Covered.has(s)) continue;
      const attr = suspects[s].elimAttr;
      const trueVal = suspects[s][attr];
      const crimeVal = crime[attr];
      const roll = rng();
      let placed = false;

      // A) 2-Schritt-Cross-Round-Kette (~35%)
      if (roll < 0.35) {
        const anchorAttr = rng() < 0.65 ? "aufenthalt" : "alibi";
        const anchorVal = suspects[s][anchorAttr];
        const step2 = {
          type: "CROSS_EQ_IMPLIES_NEQ",
          attrA: anchorAttr,
          valA: anchorVal,
          attrB: attr,
          valB: crimeVal,
          core: true,
        };
        const step1 = {
          type: "PERSON_EQ",
          attr: anchorAttr,
          p: s,
          val: anchorVal,
          core: true,
        };
        if (evaluateClueTruth(step2, truthState) && evaluateClueTruth(step1, truthState)) {
          const step1Already = seenKeys.has(clueKey(step1));
          const step1Ok = step1Already || canAddSafely(1, step1);
          if (step1Ok) {
            if (!step1Already) addClue(1, step1);
            if (addClue(2, step2)) {
              placed = true;
              r2Covered.add(s);
            }
          }
        }
      }

      // B) Gruppen-Ausschluss mit einem anderen r2Fail
      if (!placed && roll < 0.60) {
        const partners = r2Fails.filter(
          (o) => o !== s && !r2Covered.has(o) && suspects[o][attr] !== crimeVal
        );
        if (partners.length > 0) {
          const partner = pick(partners, rng);
          const clue = { type: "GROUP_NEQ", attr, ps: [s, partner], val: crimeVal, core: true };
          if (addClue(2, clue)) {
            placed = true;
            r2Covered.add(s);
            r2Covered.add(partner);
          }
        }
      }

      // C) Entweder-Oder ohne den Tat-Wert
      if (!placed && roll < 0.76 && domainSizes[attr] >= 3) {
        const wrongVals = [];
        for (let v = 0; v < domainSizes[attr]; v++) {
          if (v !== crimeVal && v !== trueVal) wrongVals.push(v);
        }
        if (wrongVals.length > 0) {
          const pair = shuffle([trueVal, pick(wrongVals, rng)], rng);
          if (addClue(2, { type: "PERSON_IN_PAIR", attr, p: s, v1: pair[0], v2: pair[1], core: true })) {
            placed = true;
            r2Covered.add(s);
          }
        }
      }

      // D) Positiv-Bestätigung des abweichenden Werts
      if (!placed && roll < 0.88) {
        if (addClue(2, { type: "PERSON_EQ", attr, p: s, val: trueVal, core: true })) {
          placed = true;
          r2Covered.add(s);
        }
      }

      // E) Sauberer Ausschluss
      if (!placed) {
        if (addClue(2, { type: "PERSON_NEQ", attr, p: s, val: crimeVal, core: true })) {
          r2Covered.add(s);
        }
      }
    }

    // Sicherheitsnetz: sicherstellen, dass alle r2Fails nach R1+R2 ausgeschlossen sind
    let checkR2 = solvePossibleCulprits(suspectCount, domainSizes, crime, roundClues[1].concat(roundClues[2]), CRIME_ATTR_KEYS);
    for (const s of r2Fails) {
      if (checkR2.possibleCulprits.includes(s)) {
        const attr = suspects[s].elimAttr;
        addClue(2, { type: "PERSON_NEQ", attr, p: s, val: crime[attr], core: true });
      }
    }

    // Schritt 2: Welle R3 (r3Fails) bauen — erst in Runde 3 eliminieren!
    const r3Covered = new Set();
    for (const s of r3Fails) {
      if (r3Covered.has(s)) continue;
      const attr = suspects[s].elimAttr; // "spur" oder "motiv"
      const trueVal = suspects[s][attr];
      const crimeVal = crime[attr];
      const roll = rng();
      let placed = false;

      // A) 2-Schritt-Cross-Round-Kette (R1 Aufenthalt/Alibi -> R3 CROSS_EQ_IMPLIES_NEQ)
      if (roll < 0.35) {
        const anchorAttr = rng() < 0.65 ? "aufenthalt" : "alibi";
        const anchorVal = suspects[s][anchorAttr];
        const step2 = {
          type: "CROSS_EQ_IMPLIES_NEQ",
          attrA: anchorAttr,
          valA: anchorVal,
          attrB: attr,
          valB: crimeVal,
          core: true,
        };
        const step1 = {
          type: "PERSON_EQ",
          attr: anchorAttr,
          p: s,
          val: anchorVal,
          core: true,
        };
        if (evaluateClueTruth(step2, truthState) && evaluateClueTruth(step1, truthState)) {
          const step1Already = seenKeys.has(clueKey(step1));
          const step1Ok = step1Already || canAddSafely(1, step1);
          if (step1Ok) {
            if (!step1Already) addClue(1, step1);
            if (addClue(3, step2)) {
              placed = true;
              r3Covered.add(s);
            }
          }
        }
      }

      // B) Gruppen-Ausschluss unter r3Fails
      if (!placed && roll < 0.58) {
        const partners = r3Fails.filter(
          (o) => o !== s && !r3Covered.has(o) && suspects[o][attr] !== crimeVal
        );
        if (partners.length > 0) {
          const partner = pick(partners, rng);
          if (addClue(3, { type: "GROUP_NEQ", attr, ps: [s, partner], val: crimeVal, core: true })) {
            placed = true;
            r3Covered.add(s);
            r3Covered.add(partner);
          }
        }
      }

      // C) Entweder-Oder ohne Tat-Wert
      if (!placed && roll < 0.78 && domainSizes[attr] >= 3) {
        const wrongVals = [];
        for (let v = 0; v < domainSizes[attr]; v++) {
          if (v !== crimeVal && v !== trueVal) wrongVals.push(v);
        }
        if (wrongVals.length > 0) {
          const pair = shuffle([trueVal, pick(wrongVals, rng)], rng);
          if (addClue(3, { type: "PERSON_IN_PAIR", attr, p: s, v1: pair[0], v2: pair[1], core: true })) {
            placed = true;
            r3Covered.add(s);
          }
        }
      }

      // D) Positiv-Bestätigung oder direkter Ausschluss
      if (!placed && roll < 0.90) {
        if (addClue(3, { type: "PERSON_EQ", attr, p: s, val: trueVal, core: true })) {
          placed = true;
          r3Covered.add(s);
        }
      }
      if (!placed) {
        if (addClue(3, { type: "PERSON_NEQ", attr, p: s, val: crimeVal, core: true })) {
          r3Covered.add(s);
        }
      }
    }

    // Sicherheitsnetz: exakt culpritSuspectIdx bleibt nach Runde 3 übrig!
    let checkR3 = solvePossibleCulprits(
      suspectCount,
      domainSizes,
      crime,
      roundClues[1].concat(roundClues[2], roundClues[3]),
      CRIME_ATTR_KEYS
    );
    for (const s of checkR3.possibleCulprits) {
      if (s !== culpritSuspectIdx) {
        const attr = suspects[s].elimAttr || CRIME_ATTR_KEYS.find((a) => suspects[s][a] !== crime[a]);
        if (attr) addClue(3, { type: "PERSON_NEQ", attr, p: s, val: crime[attr], core: true });
      }
    }

    // Schritt 3: Reichhaltiges Futter auffüllen — MINDESTENS 2 * N Hinweise pro Runde!
    const targetPerRound = 2 * n;

    // Vorrangig natürliche, thematisch stimmige Flavor-Hinweise je Runde
    const roundThemeAttrs = {
      1: ["aufenthalt", "alibi", "zeitluecke", "aufenthalt", "alibi"],
      2: ["zugang", "gegenstand", "zeitluecke", "aufenthalt", "zugang"],
      3: ["spur", "motiv", "alibi", "gegenstand", "spur", "motiv"],
    };

    // Runde 1: zunächst sichere Aufenthalts- & Alibi-Bestätigungen sowie Paar-Aussagen
    const r1Candidates = [];
    for (let p = 0; p < suspectCount; p++) {
      r1Candidates.push({ type: "PERSON_EQ", attr: "aufenthalt", p, val: suspects[p].aufenthalt, core: false });
      r1Candidates.push({ type: "PERSON_EQ", attr: "alibi", p, val: suspects[p].alibi, core: false });
    }
    for (const fc of shuffle(r1Candidates, rng)) {
      if (roundClues[1].length >= targetPerRound) break;
      addClue(1, fc);
    }

    // Generischer sicherer Auffüller für alle 3 Runden
    for (const r of [1, 2, 3]) {
      const attrs = roundThemeAttrs[r];
      let guard = 0;
      while (roundClues[r].length < targetPerRound && guard < 600) {
        guard++;
        const attr = pick(attrs, rng);
        const p = Math.floor(rng() * suspectCount);
        const trueVal = suspects[p][attr];
        const size = domainSizes[attr];
        const modeRoll = rng();
        let fc = null;

        if (modeRoll < 0.30 && size >= 3) {
          // Für R1 immer inklusive crime[attr] bei CRIME_ATTR_KEYS, damit niemand ausscheidet!
          const otherVal = (r === 1 && CRIME_ATTR_KEYS.includes(attr) && trueVal !== crime[attr])
            ? crime[attr]
            : randomOther(size, trueVal, rng);
          const pair = shuffle([trueVal, otherVal], rng);
          fc = { type: "PERSON_IN_PAIR", attr, p, v1: pair[0], v2: pair[1], core: false };
        } else if (modeRoll < 0.58) {
          const p2 = randomOther(suspectCount, p, rng);
          fc = suspects[p][attr] === suspects[p2][attr]
            ? { type: "SAME_ATTR", attr, p1: p, p2, core: false }
            : { type: "DIFF_ATTR", attr, p1: p, p2, core: false };
        } else if (modeRoll < 0.78) {
          // AT_LEAST_ONE_EQ über zwei Personen, von denen mind. eine trueVal hat
          const p2 = randomOther(suspectCount, p, rng);
          fc = { type: "AT_LEAST_ONE_EQ", attr, ps: shuffle([p, p2], rng), val: trueVal, core: false };
        } else if (modeRoll < 0.92) {
          // Sichere PERSON_NEQ auf Nicht-Tat-Wert (oder beliebig für aufenthalt/alibi)
          const candVal = randomOther(size, trueVal, rng);
          if (!CRIME_ATTR_KEYS.includes(attr) || candVal !== crime[attr] || (r === 3 && suspects[p].tier === "r2_fail")) {
            fc = { type: "PERSON_NEQ", attr, p, val: candVal, core: false };
          }
        } else {
          // Bestätigung auf aufenthalt/alibi oder bei schon gefallener Eigenschaft
          if (attr === "aufenthalt" || attr === "alibi") {
            fc = { type: "PERSON_EQ", attr, p, val: trueVal, core: false };
          }
        }

        if (fc) addClue(r, fc);
      }
    }

    // IDs und deutsche Texte generieren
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

    // Faire Verteilung auf alle N Spieler — garantiert >= 2 Hinweise pro Spieler & Runde!
    const playerClues = Array.from({ length: n }, () => ({ 1: [], 2: [], 3: [] }));
    for (const r of [1, 2, 3]) {
      const pool = roundClues[r].slice();
      if (isPlayerVictim && pool.length > 0) {
        // Geist-Zeuge bekommt zuerst 1 Kernbeweis
        const coreIdx = pool.findIndex((c) => c.core);
        const takeIdx = coreIdx >= 0 ? coreIdx : 0;
        const [ghostClue] = pool.splice(takeIdx, 1);
        playerClues[victimPlayerIdx][r].push(ghostClue);

        // Erst alle anderen N-1 Spieler auf 1 Hinweis bringen
        const others = shuffle(Array.from({ length: n }, (_, i) => i).filter((i) => i !== victimPlayerIdx), rng);
        for (const pIdx of others) {
          if (pool.length === 0) break;
          playerClues[pIdx][r].push(pool.shift());
        }
      }
      // Rest reihum über alle N Spieler (inkl. Geist-Zeuge) verteilen
      const order = shuffle(Array.from({ length: n }, (_, i) => i), rng);
      let cursor = 0;
      while (pool.length > 0) {
        const target = order[cursor % n];
        // Wähle bevorzugt Spieler mit den wenigsten Hinweisen in dieser Runde
        let minIdx = target;
        let minCount = playerClues[target][r].length;
        for (const cand of order) {
          if (playerClues[cand][r].length < minCount) {
            minCount = playerClues[cand][r].length;
            minIdx = cand;
          }
        }
        playerClues[minIdx][r].push(pool.shift());
        cursor++;
      }
    }

    const crimeFacts = {
      tatort: scenario.orte[tatortIdx],
      zeitluecke: scenario.zeitfenster[crime.zeitluecke],
      zugang: scenario.zugaenge[crime.zugang],
      gegenstand: scenario.gegenstaende[crime.gegenstand],
      spur: scenario.spuren[crime.spur],
      motiv: scenario.motive[crime.motiv],
    };

    // Beziehungsnetzwerk (3 Intensitätsstufen) + Opfer-Beziehungen
    const { relationshipsByPlayer, victimRelationsByPlayer } = buildRelationshipWeb(
      n,
      chosenChars,
      victimPlayerIdx,
      victimMode,
      culpritPlayerIdx,
      scenario,
      profile,
      rng
    );

    const culpritBriefing = buildCulpritBriefing(scenario, crimeFacts, profile, rng);
    const victimDisplay = isPlayerVictim
      ? {
          name: chosenChars[victimPlayerIdx].name,
          role: chosenChars[victimPlayerIdx].role,
          bio: `Schockierende Wendung: Euer Mitspieler ${chosenChars[victimPlayerIdx].name} ist das Opfer! Er/sie spielt ab sofort als „${profile.ghostTitle}“ weiter und gibt euch entscheidende Hinweise.`,
          isPlayer: true,
        }
      : { ...scenario.npcVictim, isPlayer: false };
    const forensicBriefings = buildForensicBriefings(scenario, crimeFacts, profile, victimDisplay);

    // Rollen-Pakete aufbauen
    const players = Array.from({ length: n }, (_, pIdx) => {
      const isVictim = pIdx === victimPlayerIdx;
      const isCulprit = pIdx === culpritPlayerIdx;
      const sIdx = isVictim ? -1 : suspectPlayerIndices.indexOf(pIdx);
      const char = chosenChars[pIdx];
      const otherNames = [];
      for (let q = 0; q < n; q++) if (q !== pIdx) otherNames.push(chosenChars[q].name);

      const rels = relationshipsByPlayer[pIdx];
      const vRel = victimRelationsByPlayer[pIdx];
      const phasePlan = buildPhasePlans(
        pIdx,
        char,
        isVictim,
        isCulprit,
        rels,
        vRel,
        crimeFacts,
        profile,
        otherNames,
        rng
      );

      const tasks = {};
      for (const ph of PHASES) {
        tasks[ph.id] = phasePlan[ph.id].goals[0] || "";
      }

      return {
        playerIdx: pIdx,
        suspectIdx: sIdx,
        name: char.name,
        role: char.role,
        vibe: char.vibe,
        backstory: char.backstory || char.vibe,
        speakingTip: char.speakingTip || "Spiele deine Rolle lebendig und notiere alle Aussagen genau.",
        isVictim,
        isCulprit,
        secret: chosenSecrets[pIdx],
        culpritBriefing: isCulprit ? culpritBriefing : null,
        innocentBriefing: isCulprit
          ? null
          : {
              headline: profile.innocentBadge,
              text: "Du hast die Tat NICHT begangen! Einige deiner persönlichen Fakten mögen zufällig verdächtig wirken — das sind bewusste falsche Fährten. Hilf mit, die echte Täter*in zu entlarven!",
            },
        victimRelation: vRel,
        relationships: rels,
        ownFacts: isVictim
          ? null
          : {
              aufenthalt: scenario.orte[suspects[sIdx].aufenthalt],
              zeitluecke: scenario.zeitfenster[suspects[sIdx].zeitluecke],
              zugang: scenario.zugaenge[suspects[sIdx].zugang],
              gegenstand: scenario.gegenstaende[suspects[sIdx].gegenstand],
              spur: scenario.spuren[suspects[sIdx].spur],
              motiv: scenario.motive[suspects[sIdx].motiv],
              alibi: scenario.alibis[suspects[sIdx].alibi],
            },
        clues: playerClues[pIdx],
        phasePlan,
        tasks,
      };
    });

    const game = {
      version: 2,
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
      tatortIdx,
      crime,
      crimeFacts,
      truthState,
      roundClues,
      allClues: allCluesFlat,
      players,
      victimDisplay,
      forensicBriefings,
    };

    game.verification = verifyCaseIntegrity(game);
    return game;
  }

  function verifyCaseIntegrity(game, opts = {}) {
    const errors = [];
    const { suspectCount, domainSizes, crime, truthState, roundClues, allClues, culpritSuspectIdx } = game;
    const minClues = opts.minCluesPerPlayerPerRound !== undefined ? opts.minCluesPerPlayerPerRound : 2;

    // 1. 100 % Wahrheit aller Hinweise
    for (const c of allClues) {
      if (!evaluateClueTruth(c, truthState)) {
        errors.push(`Hinweis ${c.id} (${c.type}) widerspricht der wahren Lösung.`);
      }
    }

    // 2. Kein einzelner Hinweis verrät den Täter allein (Anti-Spoiler)
    for (const c of allClues) {
      if (c.type === "EXTERNAL_TEXT") continue;
      const single = solvePossibleCulprits(suspectCount, domainSizes, crime, [c], CRIME_ATTR_KEYS);
      if (single.possibleCulprits.length <= 1) {
        errors.push(`Einzelner Hinweis ${c.id} verrät den Täter alleine (Anti-Spoiler-Verletzung).`);
      }
    }

    // 3. Wellen-Spannung & exakte Eindeutigkeit
    const res1 = solvePossibleCulprits(suspectCount, domainSizes, crime, roundClues[1], CRIME_ATTR_KEYS);
    const res2 = solvePossibleCulprits(
      suspectCount,
      domainSizes,
      crime,
      roundClues[1].concat(roundClues[2]),
      CRIME_ATTR_KEYS
    );
    const res3 = solvePossibleCulprits(suspectCount, domainSizes, crime, allClues, CRIME_ATTR_KEYS);

    if (res1.contradiction || !res1.possibleCulprits.includes(culpritSuspectIdx)) {
      errors.push("Widerspruch oder Täter in Runde 1 fälschlich ausgeschlossen.");
    } else if (!opts.allowR1Elimination && res1.possibleCulprits.length !== suspectCount) {
      errors.push(`In Runde 1 darf noch niemand ausscheiden (${res1.possibleCulprits.length} von ${suspectCount} übrig).`);
    }

    const minR2 = suspectCount >= 4 ? Math.max(3, Math.ceil(suspectCount * 0.4)) : 2;
    if (res2.contradiction || !res2.possibleCulprits.includes(culpritSuspectIdx)) {
      errors.push("Widerspruch oder Täter in Runde 2 fälschlich ausgeschlossen.");
    } else if (!opts.allowR1Elimination && res2.possibleCulprits.length < minR2) {
      errors.push(`Zu wenig Verdächtige nach Runde 2 (${res2.possibleCulprits.length} < ${minR2}).`);
    } else if (!opts.allowR1Elimination && res2.possibleCulprits.length >= suspectCount) {
      errors.push("In Runde 2 ist noch niemand ausgeschieden.");
    }

    if (res3.contradiction) {
      errors.push("Logischer Widerspruch im Gesamtsystem.");
    } else if (res3.possibleCulprits.length !== 1 || res3.possibleCulprits[0] !== culpritSuspectIdx) {
      errors.push(
        `Keine eindeutige Lösung nach Runde 3: ${JSON.stringify(res3.possibleCulprits)} (erwartet [${culpritSuspectIdx}]).`
      );
    }

    // 4. Kein Klonen bei Unschuldigen (max. 2 von 5 CRIME_ATTR_KEYS)
    if (!opts.skipDiversityCheck && truthState && truthState.suspects) {
      for (let s = 0; s < suspectCount; s++) {
        if (s === culpritSuspectIdx) continue;
        let matches = 0;
        for (const attr of CRIME_ATTR_KEYS) {
          if (truthState.suspects[s][attr] === crime[attr]) matches++;
        }
        if (matches > 2) {
          errors.push(`Unschuldiger Verdächtiger #${s} matcht zu viele Tat-Kriterien (${matches}/5).`);
        }
      }
    }

    // 5. Jeder Spieler hat >= minClues Hinweise pro Runde
    for (const p of game.players) {
      for (const r of [1, 2, 3]) {
        if (!p.clues[r] || p.clues[r].length < minClues) {
          errors.push(`Spieler ${p.name} hat in Runde ${r} nur ${(p.clues[r] || []).length} statt >= ${minClues} Hinweis(e).`);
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

  // Baut ein 100 % spoilerfreies Rohpaket für genau einen Mitspieler
  function buildPlayerPacket(game, playerIdx, storyOverlay = null) {
    const p = game.players[playerIdx];
    const castPublic = game.players.map((pl) => ({
      playerIdx: pl.playerIdx,
      name: pl.name,
      role: pl.role,
      vibe: pl.vibe,
    }));

    const charStory = storyOverlay?.characters?.[playerIdx] || null;
    const mapClues = (list) => (list || []).map((c) => ({
      id: c.id,
      round: c.round,
      attr: c.attr || c.attrA || "aufenthalt",
      attrLabel: game.profile.attrLabels?.[c.attr || c.attrA] || c.attr || "Indiz",
      text: storyOverlay?.clues?.[c.id] || c.text,
      logicOriginal: c.text,
      core: !!c.core,
    }));

    return {
      version: game.version || 2,
      seed: game.seed,
      profileId: game.profileId,
      profile: {
        id: game.profile.id,
        label: game.profile.label,
        shortLabel: game.profile.shortLabel,
        crimeVerb: game.profile.crimeVerb,
        crimeNoun: game.profile.crimeNoun,
        culpritLabel: game.profile.culpritLabel,
        culpritBadge: game.profile.culpritBadge || "DU BIST DER/DIE TÄTER*IN",
        innocentBadge: game.profile.innocentBadge || "DU BIST UNSCHULDIG",
        locationLabel: game.profile.locationLabel,
        timeLabel: game.profile.timeLabel,
        itemLabel: game.profile.itemLabel,
        motiveLabel: game.profile.motiveLabel,
        attrLabels: game.profile.attrLabels || {
          aufenthalt: "Aufenthalt vor der Tat",
          zeitluecke: "Zeitlücke",
          zugang: "Zugang",
          gegenstand: "Gegenstand",
          spur: "Spur",
          motiv: "Motiv",
          alibi: "Alibi-Status",
        },
        crimeLabels: game.profile.crimeLabels || {
          tatort: "Tatort",
          zeitluecke: "Tat-Zeitlücke",
          zugang: "Genutzter Zugang",
          gegenstand: "Tatmittel / Indiz",
          spur: "Forensische Spur",
          motiv: "Tatmotiv",
        },
        ghostTitle: game.profile.ghostTitle,
        truthRule: game.profile.truthRule,
      },
      scenario: {
        id: game.scenario.id,
        title: storyOverlay?.title || game.scenario.title,
        subtitle: storyOverlay?.subtitle || game.scenario.subtitle,
        settingSummary: storyOverlay?.settingSummary || game.scenario.settingSummary,
        preCrimeEvent: game.scenario.preCrimeEvent || "",
        crimeIntro: storyOverlay?.crimeIntro || game.scenario.crimeIntro,
        crimeSceneDetail: game.scenario.crimeSceneDetail || "",
        orte: game.scenario.orte,
        zeitfenster: game.scenario.zeitfenster,
        zugaenge: game.scenario.zugaenge || [],
        gegenstaende: game.scenario.gegenstaende,
        spuren: game.scenario.spuren || [],
        motive: game.scenario.motive,
        alibis: game.scenario.alibis || [],
      },
      victimMode: game.victimMode,
      playerCount: game.playerCount,
      victimInfoPublic: {
        name: game.victimDisplay.name,
        role: game.victimDisplay.role,
        bio: storyOverlay?.victimBio || game.victimDisplay.bio,
        isPlayer: game.victimDisplay.isPlayer,
      },
      castPublic,
      crimeFacts: game.crimeFacts,
      forensicBriefings: game.forensicBriefings || {},
      myRole: {
        playerIdx: p.playerIdx,
        name: p.name,
        role: p.role,
        vibe: p.vibe,
        backstory: p.backstory || p.vibe,
        speakingTip: p.speakingTip || "",
        intro: charStory?.intro || null,
        isVictim: p.isVictim,
        isCulprit: p.isCulprit,
        secret: p.secret,
        culpritBriefing: p.culpritBriefing || null,
        innocentBriefing: p.innocentBriefing || null,
        victimRelation: p.victimRelation || null,
        relationships: p.relationships || [],
        ownFacts: p.ownFacts,
        phasePlan: p.phasePlan || {},
        tasks: p.tasks || {},
        clues: {
          1: mapClues(p.clues[1]),
          2: mapClues(p.clues[2]),
          3: mapClues(p.clues[3]),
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

  // Einheitliche Phasen-Filterung für Host-P2P-Sync UND Offline-Seed-Modus!
  function filterPlayerPacketForPhase(game, targetPlayerIdx, phase, storyOverlay = null, revealPacket = null) {
    const fullPacket = buildPlayerPacket(game, targetPlayerIdx, storyOverlay);
    const phaseIdx =
      phase === "reveal"
        ? PHASES.length
        : PHASES.findIndex((p) => p.id === phase); // -1 für "lobby"

    const onboardingIdx = 0;
    const tatIdx = 2;
    const r1Idx = 3;
    const r2Idx = 4;
    const r3Idx = 5;

    const filteredCrimeFacts = {};
    if (phaseIdx >= tatIdx) {
      filteredCrimeFacts.tatort = fullPacket.crimeFacts.tatort;
    }
    if (phaseIdx >= r2Idx) {
      filteredCrimeFacts.zeitluecke = fullPacket.crimeFacts.zeitluecke;
      filteredCrimeFacts.zugang = fullPacket.crimeFacts.zugang;
      filteredCrimeFacts.gegenstand = fullPacket.crimeFacts.gegenstand;
    }
    if (phaseIdx >= r3Idx) {
      filteredCrimeFacts.spur = fullPacket.crimeFacts.spur;
      filteredCrimeFacts.motiv = fullPacket.crimeFacts.motiv;
    }

    const filteredForensic = {};
    if (phaseIdx >= tatIdx && fullPacket.forensicBriefings.tat) filteredForensic.tat = fullPacket.forensicBriefings.tat;
    if (phaseIdx >= r1Idx && fullPacket.forensicBriefings.runde_1) filteredForensic.runde_1 = fullPacket.forensicBriefings.runde_1;
    if (phaseIdx >= r2Idx && fullPacket.forensicBriefings.runde_2) filteredForensic.runde_2 = fullPacket.forensicBriefings.runde_2;
    if (phaseIdx >= r3Idx && fullPacket.forensicBriefings.runde_3) filteredForensic.runde_3 = fullPacket.forensicBriefings.runde_3;

    const safeVictimInfo =
      game.victimMode === "player" && phaseIdx < tatIdx
        ? { name: "Noch geheim", role: "Einer von euch...", bio: "Wartet auf „Die Tat“!", isPlayer: true, hidden: true }
        : fullPacket.victimInfoPublic;

    const visibleClues = { 1: [], 2: [], 3: [] };
    if (phaseIdx >= r1Idx) visibleClues[1] = fullPacket.myRole.clues[1];
    if (phaseIdx >= r2Idx) visibleClues[2] = fullPacket.myRole.clues[2];
    if (phaseIdx >= r3Idx) visibleClues[3] = fullPacket.myRole.clues[3];

    // Ab "onboarding" (phaseIdx >= 0) weiß der Täter SOFORT eindeutig Bescheid!
    // In der "lobby" (phaseIdx === -1) bleibt noch alles verdeckt.
    const safeIsCulprit = phaseIdx >= onboardingIdx ? fullPacket.myRole.isCulprit : false;
    const safeCulpritBriefing = phaseIdx >= onboardingIdx ? fullPacket.myRole.culpritBriefing : null;
    const safeInnocentBriefing = phaseIdx >= onboardingIdx
      ? (fullPacket.myRole.innocentBriefing || (!safeIsCulprit ? { headline: fullPacket.profile.innocentBadge, text: "Du hast die Tat NICHT begangen." } : null))
      : null;

    // Vor "tat": Spieler-Opfer darf weder durch isVictim noch durch ownFacts===null noch durch victimRelation erkennbar sein
    const safeIsVictim = phaseIdx >= tatIdx ? fullPacket.myRole.isVictim : false;
    const safeOwnFacts = phaseIdx >= tatIdx ? fullPacket.myRole.ownFacts : null;
    const safeVictimRelation =
      phaseIdx < onboardingIdx
        ? null
        : game.victimMode === "player" && phaseIdx < tatIdx
        ? null
        : fullPacket.myRole.victimRelation;

    const safeRelationships = (fullPacket.myRole.relationships || []).map((rel) => ({
      ...rel,
      isVictimTarget: game.victimMode === "player" && phaseIdx >= tatIdx && rel.otherIdx === game.victimPlayerIdx,
    }));

    return {
      ...fullPacket,
      victimInfoPublic: safeVictimInfo,
      crimeFacts: filteredCrimeFacts,
      forensicBriefings: filteredForensic,
      myRole: {
        ...fullPacket.myRole,
        isCulprit: safeIsCulprit,
        culpritBriefing: safeCulpritBriefing,
        innocentBriefing: safeInnocentBriefing,
        isVictim: safeIsVictim,
        ownFacts: safeOwnFacts,
        victimRelation: safeVictimRelation,
        relationships: phaseIdx >= onboardingIdx ? safeRelationships : [],
        clues: visibleClues,
      },
      phase,
      reveal: phase === "reveal" ? revealPacket : null,
    };
  }

  // Auflösungspaket für das Finale (max. 6 Punkte: 3 Täter*in, +1 Zugang, +1 Tatmittel, +1 Motiv)
  function buildRevealPacket(game, votesByPlayer = {}) {
    const culprit = game.players[game.culpritPlayerIdx];
    const scoreboard = game.players.map((pl) => {
      const vote = votesByPlayer[pl.playerIdx] || null;
      const hitCulprit = vote && Number(vote.culpritIdx) === game.culpritPlayerIdx;
      const hitZugang = vote && vote.zugang && vote.zugang === game.crimeFacts.zugang;
      const voteGeg = vote ? (vote.gegenstand || vote.geg) : null;
      const hitGeg = voteGeg && voteGeg === game.crimeFacts.gegenstand;
      const hitMotiv = vote && vote.motiv === game.crimeFacts.motiv;
      const score = (hitCulprit ? 3 : 0) + (hitZugang ? 1 : 0) + (hitGeg ? 1 : 0) + (hitMotiv ? 1 : 0);
      return {
        playerIdx: pl.playerIdx,
        name: pl.name,
        isVictim: pl.isVictim,
        isCulprit: pl.isCulprit,
        vote,
        hitCulprit: !!hitCulprit,
        hitZugang: !!hitZugang,
        hitGeg: !!hitGeg,
        hitMotiv: !!hitMotiv,
        score,
      };
    });

    const proofSteps =
      game.externalProofSteps && game.externalProofSteps.length > 0
        ? game.externalProofSteps
        : [
            `Ausgangslage (${game.profile.crimeNoun}): ${game.profile.crimeLabels?.tatort || "Tatort"} „${game.crimeFacts.tatort}“.`,
            `Runde 1 (Bestandsaufnahme & Beziehungen): Alle ${game.verification.survivorsAfterR1} Verdächtigen blieben bewusst im Rennen — ihre Aufenthaltsorte und Alibis legten die Grundlage.`,
            `Runde 2 (Forensik: ${game.crimeFacts.zeitluecke}, Zugang „${game.crimeFacts.zugang}“, ${game.profile.itemLabel} „${game.crimeFacts.gegenstand}“): In Kombination mit Runde 1 schrumpfte der Kreis auf ${game.verification.survivorsAfterR2} Verdächtige.`,
            `Runde 3 (Spur „${game.crimeFacts.spur}“ & Motiv „${game.crimeFacts.motiv}“): Alle übrigen Fährten fallen weg — exakt 1 Person erfüllt alle 5 Tat-Kriterien: ${culprit.name}!`,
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
        aufenthalt: pl.ownFacts ? pl.ownFacts.aufenthalt : "—",
        zeitluecke: pl.ownFacts ? pl.ownFacts.zeitluecke : "—",
        zugang: pl.ownFacts ? pl.ownFacts.zugang : "—",
        gegenstand: pl.ownFacts ? pl.ownFacts.gegenstand : "—",
        spur: pl.ownFacts ? pl.ownFacts.spur : "—",
        motiv: pl.ownFacts ? pl.ownFacts.motiv : "—",
        alibi: pl.ownFacts ? pl.ownFacts.alibi : "—",
      })),
      scoreboard,
    };
  }

  return {
    PHASES,
    ATTR_KEYS,
    CRIME_ATTR_KEYS,
    ATTR_TO_DOMAIN_FIELD,
    createRng,
    evaluateClueTruth,
    solvePossibleCulprits,
    generateGame,
    verifyCaseIntegrity,
    buildPlayerPacket,
    filterPlayerPacketForPhase,
    buildRevealPacket,
  };
});
