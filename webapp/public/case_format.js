(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    const scenarios = require("./scenarios.js");
    const engine = require("./engine.js");
    module.exports = factory(scenarios, engine);
  } else {
    root.KRIMI_CASE_FORMAT = factory(root.KRIMI_SCENARIOS, root.KRIMI_ENGINE);
  }
})(typeof self !== "undefined" ? self : this, function (SCENARIOS, ENGINE) {
  "use strict";

  const FORMAT_VERSION = "krimi-case/v1";
  const ATTR_MAP = {
    ort: "orte",
    zeit: "zeitfenster",
    geg: "gegenstaende",
    motiv: "motive",
  };

  function isNonEmptyStr(v) {
    return typeof v === "string" && v.trim().length > 0;
  }

  function cleanStrArray(arr) {
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const out = [];
    for (const item of arr) {
      if (isNonEmptyStr(item)) {
        const s = item.trim();
        if (!seen.has(s)) {
          seen.add(s);
          out.push(s);
        }
      }
    }
    return out;
  }

  function slugify(str) {
    return String(str || "custom_case")
      .toLowerCase()
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "custom_case";
  }

  function defaultHarmlessSecrets(profileId) {
    if (profileId === "familie") {
      return [
        "Du hast heimlich den letzten Keks vom Buffet probiert.",
        "Du hast deinen Glücksbringer verlegt und suchst ihn leise.",
        "Du hast vergessen, wem du eben zugewinkt hast.",
        "Du wolltest heute einen Zaubertrick zeigen, bist aber nervös.",
        "Du hast dir heimlich schon einen Wunsch fürs Finale überlegt.",
        "Du hast vorhin eine lustige Notiz in der falschen Tasche gefunden.",
        "Du hast aus Versehen zweimal denselben Stuhl reserviert.",
        "Du hast eine geheime Abkürzung zum Tisch entdeckt.",
        "Du hast die Musik kurz leiser gedreht, um besser zu hören.",
        "Du hast ein Foto von der Deko gemacht, bevor es alle sahen.",
        "Du hast heimlich geübt, möglichst geheimnisvoll zu gucken.",
        "Du hast einen Zettel mit einer falschen Fährte gezeichnet und versteckt.",
      ];
    }
    return [
      "Du hast heute ein vertrauliches Telefonat geführt, das niemand hören sollte.",
      "Du hast vor dem Dinner heimlich in eine Akte geblinzelt, aber nichts verändert.",
      "Du hast dir ein Glas reserviert, das eigentlich für jemand anderen gedacht war.",
      "Du wolltest den Abend eigentlich früher verlassen und hast schon ein Taxi gesucht.",
      "Du hast einen alten Brief in der Jackentasche, den du vor niemandem zeigen willst.",
      "Du hast beim Reinkommen ein Flüstern gehört, konntest die Stimme aber nicht zuordnen.",
      "Du hast eine offene Rechnung mit dem Gastgeber, über die du lieber schweigst.",
      "Du hast vor dem Essen nervös deine Einladung zerknittert.",
      "Du hast jemanden beobachtet, der eilig den Raum verließ, weißt aber nicht wen.",
      "Du trägst ein Schmuckstück, das du nur für heute Abend ausgeliehen hast.",
      "Du hast ein Gerücht gehört, das du lieber nicht laut aussprichst.",
      "Du hast einen Zweitschlüssel gefunden und ihn vorerst eingesteckt.",
    ];
  }

  function validateScenarioPack(obj) {
    const errors = [];
    const warnings = [];
    const profileId = obj.profile === "familie" ? "familie" : "erwachsene";
    if (obj.profile && obj.profile !== "erwachsene" && obj.profile !== "familie") {
      warnings.push(`Unbekanntes profile „${obj.profile}“ — nutze „erwachsene“.`);
    }

    if (!isNonEmptyStr(obj.title)) errors.push("Feld „title“ fehlt oder ist leer.");
    if (!isNonEmptyStr(obj.subtitle)) warnings.push("Feld „subtitle“ ist leer (Standardtext wird genutzt).");
    if (!isNonEmptyStr(obj.settingSummary)) errors.push("Feld „settingSummary“ fehlt oder ist leer.");
    if (!isNonEmptyStr(obj.crimeIntro)) errors.push("Feld „crimeIntro“ fehlt oder ist leer.");

    const v = obj.npcVictim;
    if (!v || typeof v !== "object" || !isNonEmptyStr(v.name) || !isNonEmptyStr(v.role) || !isNonEmptyStr(v.bio)) {
      errors.push("„npcVictim“ muss { name, role, bio } mit Text enthalten.");
    }

    const orte = cleanStrArray(obj.orte);
    const zeitfenster = cleanStrArray(obj.zeitfenster);
    const gegenstaende = cleanStrArray(obj.gegenstaende);
    const motive = cleanStrArray(obj.motive);

    if (orte.length < 3) errors.push("„orte“ braucht mindestens 3 eindeutige Einträge (empfohlen: 6).");
    if (zeitfenster.length < 2) errors.push("„zeitfenster“ braucht mindestens 2 eindeutige Einträge (empfohlen: 4).");
    if (gegenstaende.length < 3) errors.push("„gegenstaende“ braucht mindestens 3 eindeutige Einträge (empfohlen: 7).");
    if (motive.length < 3) errors.push("„motive“ braucht mindestens 3 eindeutige Einträge (empfohlen: 6).");

    const characters = [];
    if (!Array.isArray(obj.characters)) {
      errors.push("Feld „characters“ muss ein Array mit mindestens 5 Rollen sein.");
    } else {
      const seenNames = new Set();
      obj.characters.forEach((c, idx) => {
        if (!c || !isNonEmptyStr(c.name) || !isNonEmptyStr(c.role)) {
          errors.push(`characters[${idx}] braucht mindestens „name“ und „role“.`);
          return;
        }
        const name = c.name.trim();
        if (seenNames.has(name)) {
          errors.push(`Doppelter Charaktername: „${name}“.`);
          return;
        }
        seenNames.add(name);
        characters.push({
          name,
          role: c.role.trim(),
          vibe: isNonEmptyStr(c.vibe) ? c.vibe.trim() : "Rätselhafter Gast am Tisch.",
        });
      });
      if (characters.length < 5) {
        errors.push(`„characters“ hat nur ${characters.length} gültige Rollen — mindestens 5 erforderlich.`);
      }
      if (characters.length > 12) {
        warnings.push(`„characters“ hat ${characters.length} Rollen — im Spiel werden maximal 12 pro Runde genutzt.`);
      }
    }

    let harmlessSecrets = cleanStrArray(obj.harmlessSecrets);
    if (harmlessSecrets.length < 5) {
      warnings.push("Weniger als 5 „harmlessSecrets“ angegeben — es werden passende Standard-Geheimnisse ergänzt.");
      const extras = defaultHarmlessSecrets(profileId).filter((s) => !harmlessSecrets.includes(s));
      harmlessSecrets = harmlessSecrets.concat(extras);
    }
    while (harmlessSecrets.length < characters.length) {
      const extras = defaultHarmlessSecrets(profileId);
      harmlessSecrets.push(extras[harmlessSecrets.length % extras.length]);
    }

    if (errors.length > 0) {
      return { ok: false, mode: "scenario", errors, warnings };
    }

    const id = isNonEmptyStr(obj.id) ? slugify(obj.id) : slugify(obj.title);
    const scenario = {
      id: id.startsWith("ext_") ? id : `ext_${id}`,
      isExternal: true,
      profileId,
      title: obj.title.trim(),
      subtitle: isNonEmptyStr(obj.subtitle) ? obj.subtitle.trim() : "Extern importiertes Szenario",
      settingSummary: obj.settingSummary.trim(),
      crimeIntro: obj.crimeIntro.trim(),
      npcVictim: {
        name: v.name.trim(),
        role: v.role.trim(),
        bio: v.bio.trim(),
      },
      orte,
      zeitfenster,
      gegenstaende,
      motive,
      harmlessSecrets,
      characters,
    };

    return {
      ok: true,
      mode: "scenario",
      id: scenario.id,
      title: scenario.title,
      profileId,
      maxPlayers: Math.min(12, characters.length),
      scenario,
      verificationStatus: "scenario_solver",
      warnings,
      errors: [],
    };
  }

  function resolveLogicClue(rawLogic, suspectIndexByName, domains, clueLabel) {
    if (!rawLogic || typeof rawLogic !== "object" || !isNonEmptyStr(rawLogic.type)) {
      return { error: `${clueLabel}: „logic.type“ fehlt.` };
    }
    const t = rawLogic.type.trim();

    const getSuspect = (name) => {
      if (!isNonEmptyStr(name)) return -1;
      const idx = suspectIndexByName.get(name.trim());
      return idx === undefined ? -1 : idx;
    };
    const getValIdx = (attr, val) => {
      const list = domains[ATTR_MAP[attr]];
      if (!list) return -1;
      if (typeof val === "number" && Number.isInteger(val) && val >= 0 && val < list.length) return val;
      if (isNonEmptyStr(val)) return list.indexOf(val.trim());
      return -1;
    };

    if (t === "PERSON_EQ" || t === "PERSON_NEQ") {
      if (!ATTR_MAP[rawLogic.attr]) return { error: `${clueLabel}: ungültiges logic.attr „${rawLogic.attr}“.` };
      const p = rawLogic.p !== undefined ? rawLogic.p : getSuspect(rawLogic.pName);
      const val = getValIdx(rawLogic.attr, rawLogic.val);
      if (p < 0 || !Number.isInteger(p) || p >= suspectIndexByName.size) return { error: `${clueLabel}: unbekannte Person „${rawLogic.pName ?? rawLogic.p}“.` };
      if (val < 0) return { error: `${clueLabel}: unbekannter Wert „${rawLogic.val}“ für ${rawLogic.attr}.` };
      return { clue: { type: t, attr: rawLogic.attr, p, val } };
    }

    if (t === "PERSON_IN_PAIR" || t === "PERSON_NEQ_PAIR") {
      if (!ATTR_MAP[rawLogic.attr]) return { error: `${clueLabel}: ungültiges logic.attr „${rawLogic.attr}“.` };
      const p = rawLogic.p !== undefined ? rawLogic.p : getSuspect(rawLogic.pName);
      const v1 = getValIdx(rawLogic.attr, rawLogic.v1);
      const v2 = getValIdx(rawLogic.attr, rawLogic.v2);
      if (p < 0 || !Number.isInteger(p) || p >= suspectIndexByName.size) return { error: `${clueLabel}: unbekannte Person „${rawLogic.pName ?? rawLogic.p}“.` };
      if (v1 < 0 || v2 < 0) return { error: `${clueLabel}: ungültiges Wertepaar (${rawLogic.v1}, ${rawLogic.v2}).` };
      return { clue: { type: t, attr: rawLogic.attr, p, v1, v2 } };
    }

    if (t === "SAME_ATTR" || t === "DIFF_ATTR") {
      if (!ATTR_MAP[rawLogic.attr]) return { error: `${clueLabel}: ungültiges logic.attr „${rawLogic.attr}“.` };
      const p1 = rawLogic.p1 !== undefined ? rawLogic.p1 : getSuspect(rawLogic.p1Name);
      const p2 = rawLogic.p2 !== undefined ? rawLogic.p2 : getSuspect(rawLogic.p2Name);
      if (p1 < 0 || p2 < 0 || p1 === p2) return { error: `${clueLabel}: ungültige Personen für ${t}.` };
      return { clue: { type: t, attr: rawLogic.attr, p1, p2 } };
    }

    if (t === "GROUP_NEQ" || t === "AT_LEAST_ONE_EQ") {
      if (!ATTR_MAP[rawLogic.attr]) return { error: `${clueLabel}: ungültiges logic.attr „${rawLogic.attr}“.` };
      const rawPs = Array.isArray(rawLogic.ps)
        ? rawLogic.ps
        : Array.isArray(rawLogic.pNames)
        ? rawLogic.pNames.map(getSuspect)
        : [];
      const ps = rawPs.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < suspectIndexByName.size);
      const val = getValIdx(rawLogic.attr, rawLogic.val);
      if (ps.length < 2) return { error: `${clueLabel}: ${t} braucht mindestens 2 gültige Verdächtige in pNames/ps.` };
      if (val < 0) return { error: `${clueLabel}: unbekannter Wert „${rawLogic.val}“ für ${rawLogic.attr}.` };
      return { clue: { type: t, attr: rawLogic.attr, ps, val } };
    }

    if (t === "CROSS_EQ_IMPLIES_NEQ") {
      if (!ATTR_MAP[rawLogic.attrA] || !ATTR_MAP[rawLogic.attrB]) {
        return { error: `${clueLabel}: ungültige Attribute attrA/attrB.` };
      }
      const valA = getValIdx(rawLogic.attrA, rawLogic.valA);
      const valB = getValIdx(rawLogic.attrB, rawLogic.valB);
      if (valA < 0 || valB < 0) return { error: `${clueLabel}: unbekannte Werte valA/valB.` };
      return { clue: { type: t, attrA: rawLogic.attrA, valA, attrB: rawLogic.attrB, valB } };
    }

    return { error: `${clueLabel}: unbekannter logic.type „${t}“.` };
  }

  function validateAndBuildFixedCase(obj, engine, scenariosLib) {
    const errors = [];
    const warnings = [];
    const profileId = obj.profile === "familie" ? "familie" : "erwachsene";
    const profile = scenariosLib.getProfile(profileId);
    const victimMode = obj.victimMode === "player" ? "player" : "npc";

    if (!isNonEmptyStr(obj.title)) errors.push("Feld „title“ fehlt.");
    if (!isNonEmptyStr(obj.settingSummary)) errors.push("Feld „settingSummary“ fehlt.");
    if (!isNonEmptyStr(obj.crimeIntro)) errors.push("Feld „crimeIntro“ fehlt.");

    const rawPlayers = Array.isArray(obj.players) ? obj.players : [];
    if (rawPlayers.length < 5 || rawPlayers.length > 12) {
      errors.push(`„players“ muss zwischen 5 und 12 Personen enthalten (aktuell: ${rawPlayers.length}).`);
    }

    const cf = obj.crimeFacts || {};
    for (const key of ["ort", "zeit", "geg", "motiv"]) {
      if (!isNonEmptyStr(cf[key])) errors.push(`„crimeFacts.${key}“ fehlt oder ist leer.`);
    }

    // Check names, culprits, victims
    const seenNames = new Set();
    let culpritPlayerIdx = -1;
    let victimPlayerIdx = -1;
    rawPlayers.forEach((p, idx) => {
      if (!p || !isNonEmptyStr(p.name) || !isNonEmptyStr(p.role)) {
        errors.push(`players[${idx}] braucht „name“ und „role“.`);
        return;
      }
      const nm = p.name.trim();
      if (seenNames.has(nm)) errors.push(`Doppelter Spielername: „${nm}“.`);
      seenNames.add(nm);
      if (p.isCulprit) {
        if (culpritPlayerIdx !== -1) errors.push("Es darf genau 1 Person „isCulprit: true“ haben.");
        culpritPlayerIdx = idx;
      }
      if (p.isVictim) {
        if (victimPlayerIdx !== -1) errors.push("Es darf höchstens 1 Person „isVictim: true“ haben.");
        victimPlayerIdx = idx;
      }
    });

    if (culpritPlayerIdx === -1) errors.push("Keine Person hat „isCulprit: true“.");
    if (victimMode === "player") {
      if (victimPlayerIdx === -1) errors.push("Bei „victimMode: player“ muss genau 1 Person „isVictim: true“ haben.");
      if (victimPlayerIdx === culpritPlayerIdx && culpritPlayerIdx !== -1) {
        errors.push("Opfer und Täter*in dürfen nicht dieselbe Person sein.");
      }
    } else {
      victimPlayerIdx = -1;
      const npc = obj.victim || obj.npcVictim;
      if (!npc || !isNonEmptyStr(npc.name) || !isNonEmptyStr(npc.role)) {
        errors.push("Bei „victimMode: npc“ muss „victim“ ({ name, role, bio }) angegeben sein.");
      }
    }

    if (errors.length > 0) {
      return { ok: false, mode: "fixed_case", errors, warnings };
    }

    // Collect domains (use explicit obj.domains if provided, otherwise derive from crimeFacts + players' ownFacts)
    const dIn = obj.domains || {};
    const collectDomain = (fieldKey, factKey) => {
      const base = cleanStrArray(dIn[fieldKey]);
      const add = (val) => {
        if (isNonEmptyStr(val) && !base.includes(val.trim())) base.push(val.trim());
      };
      add(cf[factKey]);
      rawPlayers.forEach((p) => {
        if (p.ownFacts && isNonEmptyStr(p.ownFacts[factKey])) add(p.ownFacts[factKey]);
      });
      return base;
    };

    const domains = {
      orte: collectDomain("orte", "ort"),
      zeitfenster: collectDomain("zeitfenster", "zeit"),
      gegenstaende: collectDomain("gegenstaende", "geg"),
      motive: collectDomain("motive", "motiv"),
    };

    const suspectPlayerIndices = [];
    rawPlayers.forEach((_, pIdx) => {
      if (pIdx !== victimPlayerIdx) suspectPlayerIndices.push(pIdx);
    });
    const suspectCount = suspectPlayerIndices.length;
    const suspectIndexByName = new Map();
    const suspectNames = suspectPlayerIndices.map((pIdx, sIdx) => {
      const nm = rawPlayers[pIdx].name.trim();
      suspectIndexByName.set(nm, sIdx);
      return nm;
    });

    const culpritSuspectIdx = suspectPlayerIndices.indexOf(culpritPlayerIdx);

    const crime = {
      ort: domains.orte.indexOf(cf.ort.trim()),
      zeit: domains.zeitfenster.indexOf(cf.zeit.trim()),
      geg: domains.gegenstaende.indexOf(cf.geg.trim()),
      motiv: domains.motive.indexOf(cf.motiv.trim()),
    };

    // Build suspects truth state
    const suspects = suspectPlayerIndices.map((pIdx, sIdx) => {
      const p = rawPlayers[pIdx];
      const of = p.ownFacts || {};
      for (const k of ["ort", "zeit", "geg", "motiv"]) {
        if (!isNonEmptyStr(of[k])) {
          errors.push(`players[${pIdx}] (${p.name}) braucht „ownFacts.${k}“.`);
        }
      }
      if (pIdx === culpritPlayerIdx) {
        for (const k of ["ort", "zeit", "geg", "motiv"]) {
          if (isNonEmptyStr(of[k]) && of[k].trim() !== cf[k].trim()) {
            errors.push(`Täter*in „${p.name}“: ownFacts.${k} muss mit crimeFacts.${k} übereinstimmen.`);
          }
        }
      }
      return {
        ort: isNonEmptyStr(of.ort) ? domains.orte.indexOf(of.ort.trim()) : -1,
        zeit: isNonEmptyStr(of.zeit) ? domains.zeitfenster.indexOf(of.zeit.trim()) : -1,
        geg: isNonEmptyStr(of.geg) ? domains.gegenstaende.indexOf(of.geg.trim()) : -1,
        motiv: isNonEmptyStr(of.motiv) ? domains.motive.indexOf(of.motiv.trim()) : -1,
        tier: sIdx === culpritSuspectIdx ? "culprit" : "external",
      };
    });

    // Validate & collect clues
    const roundClues = { 1: [], 2: [], 3: [] };
    const allClues = [];
    let clueSeq = 1;
    let totalClues = 0;
    let cluesWithLogic = 0;

    const builtPlayers = rawPlayers.map((p, pIdx) => {
      const isVictim = pIdx === victimPlayerIdx;
      const isCulprit = pIdx === culpritPlayerIdx;
      const sIdx = isVictim ? -1 : suspectPlayerIndices.indexOf(pIdx);
      const pClues = { 1: [], 2: [], 3: [] };

      for (const r of [1, 2, 3]) {
        const list = p.clues && Array.isArray(p.clues[String(r)]) ? p.clues[String(r)] : p.clues && Array.isArray(p.clues[r]) ? p.clues[r] : [];
        if (list.length < 1) {
          errors.push(`Spieler „${p.name}“ hat in Runde ${r} keinen Hinweis.`);
          continue;
        }
        list.forEach((rawC, cIdx) => {
          const text = typeof rawC === "string" ? rawC.trim() : isNonEmptyStr(rawC?.text) ? rawC.text.trim() : "";
          if (!text) {
            errors.push(`Spieler „${p.name}“, Runde ${r}, Hinweis #${cIdx + 1}: Text fehlt.`);
            return;
          }
          const id = typeof rawC === "object" && isNonEmptyStr(rawC.id) ? rawC.id.trim() : `C${clueSeq}`;
          clueSeq++;
          totalClues++;

          let logicObj = null;
          if (rawC && typeof rawC === "object" && rawC.logic) {
            const resolved = resolveLogicClue(rawC.logic, suspectIndexByName, domains, `${p.name} R${r} ${id}`);
            if (resolved.error) {
              errors.push(resolved.error);
            } else {
              logicObj = resolved.clue;
              cluesWithLogic++;
            }
          }

          const clueObj = {
            ...(logicObj || { type: "EXTERNAL_TEXT", attr: "ort" }),
            id,
            round: r,
            text,
            core: !!(rawC && typeof rawC === "object" && rawC.core),
          };
          pClues[r].push(clueObj);
          roundClues[r].push(clueObj);
          allClues.push(clueObj);
        });
      }

      const defaultTasks = {
        onboarding: `Stelle dich kurz als ${p.name.trim()} vor.`,
        vor_der_tat: `Komme mit einem anderen Gast ins Gespräch, ohne dein Geheimnis zu verraten.`,
        tat: isVictim
          ? profile.ghostIntro
          : isCulprit
          ? `Bleib ruhig! Du bist ${profile.culpritLabel}. Lies App-Hinweise wahrheitsgemäß vor — mündlich darfst du bluffen.`
          : `Beachte die neuen Tatort-Fakten und tausche erste Vermutungen aus.`,
        runde_1: `Teile deinen Hinweis aus Runde 1 mit der Runde.`,
        runde_2: `Bringe deine Spur aus Runde 2 in die Diskussion ein.`,
        runde_3: `Nutze deinen finalen Hinweis und bereite dich auf die Abstimmung vor.`,
        finale: `Gib deine geheime Stimme ab.`,
      };

      const tasks = { ...defaultTasks };
      if (p.tasks && typeof p.tasks === "object") {
        for (const k of Object.keys(defaultTasks)) {
          if (isNonEmptyStr(p.tasks[k])) tasks[k] = p.tasks[k].trim();
        }
      }

      return {
        playerIdx: pIdx,
        suspectIdx: sIdx,
        name: p.name.trim(),
        role: p.role.trim(),
        vibe: isNonEmptyStr(p.vibe) ? p.vibe.trim() : "Verdächtige Person am Tisch.",
        isVictim,
        isCulprit,
        secret: isCulprit && !isNonEmptyStr(p.secret)
          ? `DU BIST ${profile.culpritLabel.toUpperCase()}! Dein wahres Motiv: „${cf.motiv.trim()}“.`
          : isNonEmptyStr(p.secret)
          ? p.secret.trim()
          : "Du hast heute Abend eine kleine Heimlichkeit, die nichts mit der Tat zu tun hat.",
        ownFacts: isVictim
          ? null
          : {
              ort: p.ownFacts.ort.trim(),
              zeit: p.ownFacts.zeit.trim(),
              geg: p.ownFacts.geg.trim(),
              motiv: p.ownFacts.motiv.trim(),
            },
        clues: pClues,
        tasks,
      };
    });

    if (errors.length > 0) {
      return { ok: false, mode: "fixed_case", errors, warnings };
    }

    const domainSizes = {
      ort: domains.orte.length,
      zeit: domains.zeitfenster.length,
      geg: domains.gegenstaende.length,
      motiv: domains.motive.length,
    };

    const truthState = { suspects, crime, domainSizes };
    const npcVictimRaw = obj.victim || obj.npcVictim || {};
    const scenario = {
      id: isNonEmptyStr(obj.id) ? `ext_${slugify(obj.id)}` : `ext_${slugify(obj.title)}`,
      isExternal: true,
      title: obj.title.trim(),
      subtitle: isNonEmptyStr(obj.subtitle) ? obj.subtitle.trim() : "Extern importierter Fall",
      settingSummary: obj.settingSummary.trim(),
      crimeIntro: obj.crimeIntro.trim(),
      orte: domains.orte,
      zeitfenster: domains.zeitfenster,
      gegenstaende: domains.gegenstaende,
      motive: domains.motive,
      npcVictim: victimMode === "player"
        ? { name: builtPlayers[victimPlayerIdx].name, role: builtPlayers[victimPlayerIdx].role, bio: "Einer von euch!" }
        : {
            name: npcVictimRaw.name.trim(),
            role: npcVictimRaw.role.trim(),
            bio: isNonEmptyStr(npcVictimRaw.bio) ? npcVictimRaw.bio.trim() : "Das Opfer dieses Abends.",
          },
    };

    const seed = Number.isInteger(Number(obj.seed)) && Number(obj.seed) > 0 ? Number(obj.seed) : 7777;
    const game = {
      seed,
      profileId,
      profile,
      scenario,
      victimMode,
      playerCount: builtPlayers.length,
      suspectCount,
      victimPlayerIdx,
      culpritPlayerIdx,
      culpritSuspectIdx,
      suspectPlayerIndices,
      suspectNames,
      domainSizes,
      crime,
      crimeFacts: {
        ort: cf.ort.trim(),
        zeit: cf.zeit.trim(),
        geg: cf.geg.trim(),
        motiv: cf.motiv.trim(),
      },
      truthState,
      roundClues,
      allClues,
      players: builtPlayers,
      victimDisplay: victimMode === "player"
        ? {
            name: builtPlayers[victimPlayerIdx].name,
            role: builtPlayers[victimPlayerIdx].role,
            bio: isNonEmptyStr(obj.victimBio)
              ? obj.victimBio.trim()
              : `Schockierende Wendung: Euer Mitspieler ${builtPlayers[victimPlayerIdx].name} ist das Opfer und ermittelt als „${profile.ghostTitle}“ weiter!`,
            isPlayer: true,
          }
        : { ...scenario.npcVictim, isPlayer: false },
      isExternalFixedCase: true,
      externalProofSteps: Array.isArray(obj.proofSteps) ? cleanStrArray(obj.proofSteps) : null,
    };

    // Mathematical verification if ALL clues provide structured logic
    let verification;
    let verificationStatus;
    if (totalClues > 0 && cluesWithLogic === totalClues) {
      verification = engine.verifyCaseIntegrity(game);
      if (!verification.ok) {
        return {
          ok: false,
          mode: "fixed_case",
          errors: verification.errors.map((e) => `Logik-Prüfung: ${e}`),
          warnings,
        };
      }
      verificationStatus = "verified_logic";
    } else {
      if (cluesWithLogic > 0 && cluesWithLogic < totalClues) {
        warnings.push(`Nur ${cluesWithLogic} von ${totalClues} Hinweisen haben „logic“-Struktur — Fall wird als Freitext importiert.`);
      } else {
        warnings.push("Hinweise sind Freitext ohne „logic“-Felder — Struktur OK, mathematische Eindeutigkeit bitte selbst prüfen.");
      }
      verification = {
        ok: true,
        errors: [],
        survivorsAfterR1: "?",
        survivorsAfterR2: "?",
        survivorsAfterR3: 1,
        coreClueCount: allClues.filter((c) => c.core).length,
        totalClueCount: allClues.length,
        textOnly: true,
      };
      verificationStatus = "text_only";
    }

    game.verification = verification;

    return {
      ok: true,
      mode: "fixed_case",
      id: scenario.id,
      title: scenario.title,
      profileId,
      playerCount: game.playerCount,
      victimMode,
      game,
      verificationStatus,
      warnings,
      errors: [],
    };
  }

  function parseAndValidateExternalCase(rawOrObj, engine, scenariosLib) {
    const eng = engine || ENGINE;
    const scen = scenariosLib || SCENARIOS;
    let obj;
    if (typeof rawOrObj === "string") {
      try {
        obj = JSON.parse(rawOrObj);
      } catch (err) {
        return { ok: false, errors: [`Ungültiges JSON: ${err.message}`], warnings: [] };
      }
    } else {
      obj = rawOrObj;
    }

    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return { ok: false, errors: ["Root muss ein JSON-Objekt sein."], warnings: [] };
    }

    const warnings = [];
    if (obj.format && obj.format !== FORMAT_VERSION) {
      warnings.push(`Unbekannte Format-Version „${obj.format}“ (erwartet: „${FORMAT_VERSION}“).`);
    }

    const mode = obj.mode || (Array.isArray(obj.players) ? "fixed_case" : Array.isArray(obj.characters) ? "scenario" : "");
    if (mode === "scenario") {
      const res = validateScenarioPack(obj);
      res.warnings = warnings.concat(res.warnings || []);
      return res;
    }
    if (mode === "fixed_case") {
      const res = validateAndBuildFixedCase(obj, eng, scen);
      res.warnings = warnings.concat(res.warnings || []);
      return res;
    }

    return {
      ok: false,
      errors: [`„mode“ muss „scenario“ oder „fixed_case“ sein (oder gib „characters“ bzw. „players“ an).`],
      warnings,
    };
  }

  function serializeLogicClue(clue, suspectNames, scenario) {
    const t = clue.type;
    if (!t || t === "EXTERNAL_TEXT") return null;
    const valName = (attr, idx) => scenario[ATTR_MAP[attr]][idx];

    if (t === "PERSON_EQ" || t === "PERSON_NEQ") {
      return { type: t, attr: clue.attr, pName: suspectNames[clue.p], val: valName(clue.attr, clue.val) };
    }
    if (t === "PERSON_IN_PAIR" || t === "PERSON_NEQ_PAIR") {
      return { type: t, attr: clue.attr, pName: suspectNames[clue.p], v1: valName(clue.attr, clue.v1), v2: valName(clue.attr, clue.v2) };
    }
    if (t === "SAME_ATTR" || t === "DIFF_ATTR") {
      return { type: t, attr: clue.attr, p1Name: suspectNames[clue.p1], p2Name: suspectNames[clue.p2] };
    }
    if (t === "GROUP_NEQ" || t === "AT_LEAST_ONE_EQ") {
      return { type: t, attr: clue.attr, pNames: clue.ps.map((i) => suspectNames[i]), val: valName(clue.attr, clue.val) };
    }
    if (t === "CROSS_EQ_IMPLIES_NEQ") {
      return {
        type: t,
        attrA: clue.attrA,
        valA: valName(clue.attrA, clue.valA),
        attrB: clue.attrB,
        valB: valName(clue.attrB, clue.valB),
      };
    }
    return null;
  }

  function exportGameAsExternalJson(game) {
    return {
      format: FORMAT_VERSION,
      mode: "fixed_case",
      id: game.scenario.id,
      profile: game.profileId,
      victimMode: game.victimMode,
      seed: game.seed,
      title: game.scenario.title,
      subtitle: game.scenario.subtitle,
      settingSummary: game.scenario.settingSummary,
      crimeIntro: game.scenario.crimeIntro,
      victim: game.victimMode === "npc" ? {
        name: game.victimDisplay.name,
        role: game.victimDisplay.role,
        bio: game.victimDisplay.bio,
      } : undefined,
      victimBio: game.victimMode === "player" ? game.victimDisplay.bio : undefined,
      crimeFacts: { ...game.crimeFacts },
      domains: {
        orte: game.scenario.orte.slice(),
        zeitfenster: game.scenario.zeitfenster.slice(),
        gegenstaende: game.scenario.gegenstaende.slice(),
        motive: game.scenario.motive.slice(),
      },
      players: game.players.map((pl) => ({
        name: pl.name,
        role: pl.role,
        vibe: pl.vibe,
        isCulprit: !!pl.isCulprit,
        isVictim: !!pl.isVictim,
        secret: pl.secret,
        ownFacts: pl.ownFacts ? { ...pl.ownFacts } : null,
        tasks: { ...pl.tasks },
        clues: {
          1: pl.clues[1].map((c) => {
            const logic = serializeLogicClue(c, game.suspectNames, game.scenario);
            return logic ? { id: c.id, core: !!c.core, text: c.text, logic } : { id: c.id, core: !!c.core, text: c.text };
          }),
          2: pl.clues[2].map((c) => {
            const logic = serializeLogicClue(c, game.suspectNames, game.scenario);
            return logic ? { id: c.id, core: !!c.core, text: c.text, logic } : { id: c.id, core: !!c.core, text: c.text };
          }),
          3: pl.clues[3].map((c) => {
            const logic = serializeLogicClue(c, game.suspectNames, game.scenario);
            return logic ? { id: c.id, core: !!c.core, text: c.text, logic } : { id: c.id, core: !!c.core, text: c.text };
          }),
        },
      })),
    };
  }

  function getExampleScenarioJson() {
    return {
      format: FORMAT_VERSION,
      mode: "scenario",
      id: "nachtzug_nordstern",
      profile: "erwachsene",
      title: "Mord im Nachtzug „Nordstern“",
      subtitle: "Ein abgeriegelter Schlafwagen zwischen Hamburg und Zürich.",
      settingSummary:
        "Zwischen dichten Nebelschwaden rast der Luxus-Nachtzug „Nordstern“ durch die Nacht. Ein einflussreicher Kunstsammler hat fünf bis acht alte Weggefährten eingeladen — doch nicht jeder soll Zürich unbeschadet erreichen.",
      crimeIntro:
        "Bei der Notbremsung im Tunnel fällt das Abteillicht für zwei Minuten aus. Als die Lampen flackern, steht fest: Der Gastgeber ist tot — und kein Abteil wurde seit dem letzten Halt geöffnet.",
      npcVictim: {
        name: "Konrad von Esche",
        role: "Sammler & Finanzier",
        bio: "Er trug eine verschlossene Dokumentenmappe mit sich, deren Inhalt mehrere Karrieren zerstören konnte.",
      },
      orte: ["Speisewagen", "Aussichts-Lounge", "Schlafwagen A", "Gepäckabteil", "Barwagen", "Dienstgang"],
      zeitfenster: ["22:00–22:20", "22:20–22:40", "22:40–23:00", "23:00–23:20"],
      gegenstaende: [
        "Messing-Abteilschlüssel",
        "Zerbrochenes Monokel",
        "Kaffee-Thermosflasche",
        "Seidenhandschuh",
        "Gestempelter Gepäckschein",
        "Antiker Füllfederhalter",
        "Gefaltetes Telegramm",
      ],
      motive: [
        "Erpressung mit alten Briefen",
        "Streit um eine gefälschte Skizze",
        "Verlust eines Familienbetriebs",
        "Geheimer Verrat an die Presse",
        "Unerledigte Schulden",
        "Verhinderung einer Enterbung",
      ],
      harmlessSecrets: [
        "Du hast heimlich den Sitzplatz getauscht, um näher am Fenster zu sitzen.",
        "Du hast dein Zugticket erst fünf Minuten vor Abfahrt gefunden.",
        "Du hast im Speisewagen aus Versehen die falsche Jacke gegriffen.",
        "Du hast heute ein kurzes Telegramm verschickt, das nichts mit dem Opfer zu tun hat.",
        "Du besitzt ein geborgtes Taschenbuch mit peinlichen Randnotizen.",
        "Du hast kurz im Dienstgang nach einem ruhigen Ort zum Telefonieren gesucht.",
        "Du hast beim Anstoßen deinen Drink fast verschüttet und es niemandem gesagt.",
        "Du wolltest eigentlich in Frankfurt aussteigen.",
      ],
      characters: [
        { name: "Dr. Vera Lindemann", role: "Kunsthistorikerin", vibe: "Scharfsinnig, bestimmt, erkennt jede Fälschung." },
        { name: "Maximilian Berger", role: "Zugschaffner im VIP-Dienst", vibe: "Höflich, weiß genau, welche Tür wann klappert." },
        { name: "Sonia Keller", role: "Reisejournalistin", vibe: "Stellt genau die Fragen, die niemand beantworten will." },
        { name: "Anton Graf von Roth", role: "Ehemaliger Diplomat", vibe: "Weltgewandt, glatt, redet gern um den heißen Brei." },
        { name: "Hannah Busch", role: "Privatsekretärin", vibe: "Organisiert, still, verpasst kein einziges Detail." },
        { name: "David Novak", role: "Antiquitätenhändler", vibe: "Charmant, aber spürbar unter finanziellem Druck." },
      ],
    };
  }

  function getExampleFixedCaseJson(engine, scenariosLib) {
    const sample = (engine || ENGINE).generateGame({
      playerCount: 5,
      victimMode: "npc",
      profileId: "familie",
      scenarioId: "hotel_rezept",
      seed: 4242,
    });
    return exportGameAsExternalJson(sample);
  }

  return {
    FORMAT_VERSION,
    parseAndValidateExternalCase,
    exportGameAsExternalJson,
    getExampleScenarioJson,
    getExampleFixedCaseJson,
  };
});
