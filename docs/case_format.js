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
    aufenthalt: "orte",
    zeitluecke: "zeitfenster",
    zugang: "zugaenge",
    gegenstand: "gegenstaende",
    spur: "spuren",
    motiv: "motive",
    alibi: "alibis",
  };
  const ATTR_ALIAS = {
    ort: "aufenthalt",
    zeit: "zeitluecke",
    geg: "gegenstand",
    aufenthalt: "aufenthalt",
    zeitluecke: "zeitluecke",
    zugang: "zugang",
    gegenstand: "gegenstand",
    spur: "spur",
    motiv: "motiv",
    alibi: "alibi",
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

  function defaultZugaenge(profileId) {
    return profileId === "familie"
      ? ["Hintertür", "Abkürzung über den Flur", "Vorhang-Durchgang", "Seitentür", "Offenes Fenster", "Geheime Ecke"]
      : ["Zweitschlüssel", "Verbindungstür", "Dienstbotentreppe", "Seiteneingang", "Offener Balkon", "Service-Durchgang"];
  }

  function defaultSpuren(profileId) {
    return profileId === "familie"
      ? ["Puderzucker-Krümel", "Bunter Kreidestaub", "Gold-Glitzer", "Winziges Blatt", "Kleiner Aufkleber", "Blauer Fussel"]
      : ["Wachstropfen am Ärmel", "Feiner Staub am Schuh", "Tintenfleck", "Dunkle Stofffaser", "Auffälliger Duft", "Kratzer am Knopf"];
  }

  function defaultAlibis(profileId) {
    return profileId === "familie"
      ? ["Kurz allein unterwegs", "Uhrzeit passt nicht ganz", "Niemand hat dich gesehen", "Kurz gewunken", "Auf Gruppenfoto", "Vom Zeugen bestätigt"]
      : ["Unbestätigtes Solo-Alibi", "Widersprüchliche Zeitangabe", "Kurze Lücke ohne Zeugen", "Kurz vom Personal gesehen", "Auf Foto im Hintergrund", "Telefonisch teilweise belegt"];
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
      "Du hast ein Gerücht gehört, das du lieber nicht laut ausspricht.",
      "Du hast einen Zweitschlüssel gefunden und ihn vorerst eingesteckt.",
    ];
  }

  function defaultVictimRelations(profileId) {
    if (profileId === "familie") {
      return [
        { label: "Große Wette", intensity: 3, detail: "Du hast mit {VICTIM} gewettet, dass du heute das beste Team anführst!" },
        { label: "Riesige Neugier", intensity: 3, detail: "Du wolltest unbedingt schon früher in {VICTIM}s Geheimnis schauen." },
        { label: "Kleines Missverständnis", intensity: 2, detail: "{VICTIM} hat vorhin über einen Spaß gelacht und du bist neugierig geworden." },
        { label: "Gute Tipps", intensity: 2, detail: "{VICTIM} hat dir vorhin noch geholfen, alle Räume zu finden." },
        { label: "Treuer Helfer", intensity: 1, detail: "Du freust dich einfach, heute bei {VICTIM} mitzuspielen." },
      ];
    }
    return [
      { label: "Offene Rechnung", intensity: 3, detail: "Zwischen dir und {VICTIM} gab es kurz vor dem Dinner einen ernsten Konflikt." },
      { label: "Gefährliches Wissen", intensity: 3, detail: "{VICTIM} wusste mehr über deine Vergangenheit, als dir lieb war." },
      { label: "Ungeklärter Deal", intensity: 2, detail: "{VICTIM} hielt ein Versprechen zurück, auf das du seit Monaten wartest." },
      { label: "Kritische Distanz", intensity: 2, detail: "Du schätzt {VICTIM}s Einfluss, traust aber seinen Motiven nicht ganz." },
      { label: "Höfliche Bekanntschaft", intensity: 1, detail: "Du kennst {VICTIM} vor allem von formellen Anlässen." },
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
    let zugaenge = cleanStrArray(obj.zugaenge);
    let spuren = cleanStrArray(obj.spuren);
    let alibis = cleanStrArray(obj.alibis);

    if (orte.length < 3) errors.push("„orte“ braucht mindestens 3 eindeutige Einträge (empfohlen: 6).");
    if (zeitfenster.length < 2) errors.push("„zeitfenster“ braucht mindestens 2 eindeutige Einträge (empfohlen: 4).");
    if (gegenstaende.length < 3) errors.push("„gegenstaende“ braucht mindestens 3 eindeutige Einträge (empfohlen: 7).");
    if (motive.length < 3) errors.push("„motive“ braucht mindestens 3 eindeutige Einträge (empfohlen: 6).");

    if (zugaenge.length < 3) {
      warnings.push("„zugaenge“ fehlt oder hat < 3 Einträge — Standard-Zugänge werden ergänzt.");
      zugaenge = defaultZugaenge(profileId);
    }
    if (spuren.length < 3) {
      warnings.push("„spuren“ fehlt oder hat < 3 Einträge — Standard-Spuren werden ergänzt.");
      spuren = defaultSpuren(profileId);
    }
    if (alibis.length < 3) {
      warnings.push("„alibis“ fehlt oder hat < 3 Einträge — Standard-Alibis werden ergänzt.");
      alibis = defaultAlibis(profileId);
    }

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
          backstory: isNonEmptyStr(c.backstory) ? c.backstory.trim() : (isNonEmptyStr(c.vibe) ? c.vibe.trim() : "Hat eigene Gründe für die Einladung heute Abend."),
          speakingTip: isNonEmptyStr(c.speakingTip) ? c.speakingTip.trim() : "Spiele deine Rolle lebendig und notiere alle Aussagen genau.",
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

    let victimRelations = [];
    if (Array.isArray(obj.victimRelations) && obj.victimRelations.length > 0) {
      victimRelations = obj.victimRelations
        .filter((vr) => vr && isNonEmptyStr(vr.label) && isNonEmptyStr(vr.detail))
        .map((vr) => ({
          label: vr.label.trim(),
          intensity: [1, 2, 3].includes(Number(vr.intensity)) ? Number(vr.intensity) : 2,
          detail: vr.detail.trim(),
        }));
    }
    if (victimRelations.length < 3) {
      warnings.push("„victimRelations“ fehlt oder hat < 3 Einträge — Standard-Beziehungen zum Opfer werden ergänzt.");
      victimRelations = defaultVictimRelations(profileId);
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
      preCrimeEvent: isNonEmptyStr(obj.preCrimeEvent)
        ? obj.preCrimeEvent.trim()
        : "Kurz vor dem Vorfall steigt die Spannung am Tisch — jeder hat noch offene Fragen.",
      crimeIntro: obj.crimeIntro.trim(),
      crimeSceneDetail: isNonEmptyStr(obj.crimeSceneDetail)
        ? obj.crimeSceneDetail.trim()
        : "Niemand konnte den Ort unbemerkt verlassen. Alle Spuren zeigen, dass die Antwort mitten unter euch sitzt.",
      npcVictim: {
        name: v.name.trim(),
        role: v.role.trim(),
        bio: v.bio.trim(),
      },
      orte,
      zeitfenster,
      zugaenge,
      gegenstaende,
      spuren,
      motive,
      alibis,
      victimRelations,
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
    const normAttr = (a) => ATTR_ALIAS[a] || null;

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
      const attr = normAttr(rawLogic.attr);
      if (!attr) return { error: `${clueLabel}: ungültiges logic.attr „${rawLogic.attr}“.` };
      const p = rawLogic.p !== undefined ? rawLogic.p : getSuspect(rawLogic.pName);
      const val = getValIdx(attr, rawLogic.val);
      if (p < 0 || !Number.isInteger(p) || p >= suspectIndexByName.size) return { error: `${clueLabel}: unbekannte Person „${rawLogic.pName ?? rawLogic.p}“.` };
      if (val < 0) return { error: `${clueLabel}: unbekannter Wert „${rawLogic.val}“ für ${attr}.` };
      return { clue: { type: t, attr, p, val } };
    }

    if (t === "PERSON_IN_PAIR" || t === "PERSON_NEQ_PAIR") {
      const attr = normAttr(rawLogic.attr);
      if (!attr) return { error: `${clueLabel}: ungültiges logic.attr „${rawLogic.attr}“.` };
      const p = rawLogic.p !== undefined ? rawLogic.p : getSuspect(rawLogic.pName);
      const v1 = getValIdx(attr, rawLogic.v1);
      const v2 = getValIdx(attr, rawLogic.v2);
      if (p < 0 || !Number.isInteger(p) || p >= suspectIndexByName.size) return { error: `${clueLabel}: unbekannte Person „${rawLogic.pName ?? rawLogic.p}“.` };
      if (v1 < 0 || v2 < 0) return { error: `${clueLabel}: ungültiges Wertepaar (${rawLogic.v1}, ${rawLogic.v2}).` };
      return { clue: { type: t, attr, p, v1, v2 } };
    }

    if (t === "SAME_ATTR" || t === "DIFF_ATTR") {
      const attr = normAttr(rawLogic.attr);
      if (!attr) return { error: `${clueLabel}: ungültiges logic.attr „${rawLogic.attr}“.` };
      const p1 = rawLogic.p1 !== undefined ? rawLogic.p1 : getSuspect(rawLogic.p1Name);
      const p2 = rawLogic.p2 !== undefined ? rawLogic.p2 : getSuspect(rawLogic.p2Name);
      if (p1 < 0 || p2 < 0 || p1 === p2) return { error: `${clueLabel}: ungültige Personen für ${t}.` };
      return { clue: { type: t, attr, p1, p2 } };
    }

    if (t === "GROUP_NEQ" || t === "AT_LEAST_ONE_EQ") {
      const attr = normAttr(rawLogic.attr);
      if (!attr) return { error: `${clueLabel}: ungültiges logic.attr „${rawLogic.attr}“.` };
      const rawPs = Array.isArray(rawLogic.ps)
        ? rawLogic.ps
        : Array.isArray(rawLogic.pNames)
        ? rawLogic.pNames.map(getSuspect)
        : [];
      const ps = rawPs.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < suspectIndexByName.size);
      const val = getValIdx(attr, rawLogic.val);
      if (ps.length < 2) return { error: `${clueLabel}: ${t} braucht mindestens 2 gültige Verdächtige in pNames/ps.` };
      if (val < 0) return { error: `${clueLabel}: unbekannter Wert „${rawLogic.val}“ für ${attr}.` };
      return { clue: { type: t, attr, ps, val } };
    }

    if (t === "CROSS_EQ_IMPLIES_NEQ") {
      const attrA = normAttr(rawLogic.attrA);
      const attrB = normAttr(rawLogic.attrB);
      if (!attrA || !attrB) return { error: `${clueLabel}: ungültige Attribute attrA/attrB.` };
      const valA = getValIdx(attrA, rawLogic.valA);
      const valB = getValIdx(attrB, rawLogic.valB);
      if (valA < 0 || valB < 0) return { error: `${clueLabel}: unbekannte Werte valA/valB.` };
      return { clue: { type: t, attrA, valA, attrB, valB } };
    }

    return { error: `${clueLabel}: unbekannter logic.type „${t}“.` };
  }

  function normalizeCrimeFacts(rawCf, warnings, profileId) {
    const cf = rawCf || {};
    const tatort = isNonEmptyStr(cf.tatort) ? cf.tatort.trim() : isNonEmptyStr(cf.ort) ? cf.ort.trim() : "";
    const zeitluecke = isNonEmptyStr(cf.zeitluecke) ? cf.zeitluecke.trim() : isNonEmptyStr(cf.zeit) ? cf.zeit.trim() : "";
    const gegenstand = isNonEmptyStr(cf.gegenstand) ? cf.gegenstand.trim() : isNonEmptyStr(cf.geg) ? cf.geg.trim() : "";
    const motiv = isNonEmptyStr(cf.motiv) ? cf.motiv.trim() : "";
    let zugang = isNonEmptyStr(cf.zugang) ? cf.zugang.trim() : "";
    let spur = isNonEmptyStr(cf.spur) ? cf.spur.trim() : "";

    if (!zugang) {
      zugang = defaultZugaenge(profileId)[0];
      warnings.push("v1-Kompatibilität: „crimeFacts.zugang“ fehlte und wurde mit einem Standardwert ergänzt.");
    }
    if (!spur) {
      spur = defaultSpuren(profileId)[0];
      warnings.push("v1-Kompatibilität: „crimeFacts.spur“ fehlte und wurde mit einem Standardwert ergänzt.");
    }
    return { tatort, zeitluecke, zugang, gegenstand, spur, motiv };
  }

  function normalizeOwnFacts(rawOf, profileId, fallbackZugang, fallbackSpur, fallbackAlibi) {
    if (!rawOf || typeof rawOf !== "object") return null;
    return {
      aufenthalt: isNonEmptyStr(rawOf.aufenthalt) ? rawOf.aufenthalt.trim() : isNonEmptyStr(rawOf.ort) ? rawOf.ort.trim() : "",
      zeitluecke: isNonEmptyStr(rawOf.zeitluecke) ? rawOf.zeitluecke.trim() : isNonEmptyStr(rawOf.zeit) ? rawOf.zeit.trim() : "",
      zugang: isNonEmptyStr(rawOf.zugang) ? rawOf.zugang.trim() : fallbackZugang,
      gegenstand: isNonEmptyStr(rawOf.gegenstand) ? rawOf.gegenstand.trim() : isNonEmptyStr(rawOf.geg) ? rawOf.geg.trim() : "",
      spur: isNonEmptyStr(rawOf.spur) ? rawOf.spur.trim() : fallbackSpur,
      motiv: isNonEmptyStr(rawOf.motiv) ? rawOf.motiv.trim() : "",
      alibi: isNonEmptyStr(rawOf.alibi) ? rawOf.alibi.trim() : fallbackAlibi,
    };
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

    const cf = normalizeCrimeFacts(obj.crimeFacts, warnings, profileId);
    for (const key of ["tatort", "zeitluecke", "gegenstand", "motiv"]) {
      if (!isNonEmptyStr(cf[key])) errors.push(`„crimeFacts.${key}“ fehlt oder ist leer.`);
    }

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

    const defZug = defaultZugaenge(profileId);
    const defSpur = defaultSpuren(profileId);
    const defAlibi = defaultAlibis(profileId);
    const normalizedOwnFactsList = rawPlayers.map((p, idx) => {
      if (idx === victimPlayerIdx) return null;
      const zFb = idx === culpritPlayerIdx ? cf.zugang : defZug[(idx + 1) % defZug.length];
      const sFb = idx === culpritPlayerIdx ? cf.spur : defSpur[(idx + 1) % defSpur.length];
      const aFb = defAlibi[idx % defAlibi.length];
      return normalizeOwnFacts(p.ownFacts, profileId, zFb, sFb, aFb);
    });

    const dIn = obj.domains || {};
    const collectDomain = (fieldKey, factKey, extraDefaults = []) => {
      const base = cleanStrArray(dIn[fieldKey]);
      const add = (val) => {
        if (isNonEmptyStr(val) && !base.includes(val.trim())) base.push(val.trim());
      };
      if (factKey && cf[factKey]) add(cf[factKey]);
      normalizedOwnFactsList.forEach((of) => {
        if (of && isNonEmptyStr(of[factKey === "tatort" ? "aufenthalt" : factKey])) {
          add(of[factKey === "tatort" ? "aufenthalt" : factKey]);
        }
      });
      extraDefaults.forEach(add);
      return base;
    };

    const domains = {
      orte: collectDomain("orte", "tatort"),
      zeitfenster: collectDomain("zeitfenster", "zeitluecke"),
      zugaenge: collectDomain("zugaenge", "zugang", defZug),
      gegenstaende: collectDomain("gegenstaende", "gegenstand"),
      spuren: collectDomain("spuren", "spur", defSpur),
      motive: collectDomain("motive", "motiv"),
      alibis: collectDomain("alibis", "alibi", defAlibi),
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
      zeitluecke: domains.zeitfenster.indexOf(cf.zeitluecke),
      zugang: domains.zugaenge.indexOf(cf.zugang),
      gegenstand: domains.gegenstaende.indexOf(cf.gegenstand),
      spur: domains.spuren.indexOf(cf.spur),
      motiv: domains.motive.indexOf(cf.motiv),
    };

    const suspects = suspectPlayerIndices.map((pIdx, sIdx) => {
      const p = rawPlayers[pIdx];
      const of = normalizedOwnFactsList[pIdx];
      if (!of) {
        errors.push(`players[${pIdx}] (${p.name}) braucht „ownFacts“.`);
        return null;
      }
      for (const k of ["aufenthalt", "zeitluecke", "gegenstand", "motiv"]) {
        if (!isNonEmptyStr(of[k])) {
          errors.push(`players[${pIdx}] (${p.name}) braucht „ownFacts.${k}“.`);
        }
      }
      if (pIdx === culpritPlayerIdx) {
        for (const k of ["zeitluecke", "gegenstand", "motiv"]) {
          if (isNonEmptyStr(of[k]) && of[k] !== cf[k]) {
            errors.push(`Täter*in „${p.name}“: ownFacts.${k} muss mit crimeFacts.${k} übereinstimmen.`);
          }
        }
      }
      return {
        aufenthalt: domains.orte.indexOf(of.aufenthalt),
        zeitluecke: domains.zeitfenster.indexOf(of.zeitluecke),
        zugang: domains.zugaenge.indexOf(of.zugang),
        gegenstand: domains.gegenstaende.indexOf(of.gegenstand),
        spur: domains.spuren.indexOf(of.spur),
        motiv: domains.motive.indexOf(of.motiv),
        alibi: domains.alibis.indexOf(of.alibi),
        tier: sIdx === culpritSuspectIdx ? "culprit" : "external",
      };
    });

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
        const list = p.clues && Array.isArray(p.clues[String(r)])
          ? p.clues[String(r)]
          : p.clues && Array.isArray(p.clues[r])
          ? p.clues[r]
          : [];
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
            ...(logicObj || { type: "EXTERNAL_TEXT", attr: "aufenthalt" }),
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

      const defaultPhasePlan = {
        onboarding: {
          suggestedMinutes: 15,
          headline: "Ankommen & Rolle vorstellen",
          goals: [`Stelle dich kurz als ${p.name.trim()} vor.`, "Lies dein Dossier und deinen Status genau durch."],
          conversationPrompt: "Was hat dich heute hierhergeführt?",
          culpritTip: isCulprit ? "Bleib ruhig und präge dir deine Rolle ein." : null,
        },
        vor_der_tat: {
          suggestedMinutes: 20,
          headline: "Spannungen vor der Tat",
          goals: ["Komme mit anderen Gästen ins Gespräch, ohne dein Geheimnis zu verraten."],
          conversationPrompt: "Wen am Tisch kannst du bisher am schlechtesten einschätzen?",
          culpritTip: isCulprit ? "Baue Vertrauen auf!" : null,
        },
        tat: {
          suggestedMinutes: 15,
          headline: isVictim ? `Du übernimmst als ${profile.ghostTitle}!` : "Erster Tatort-Befund",
          goals: [isVictim ? profile.ghostIntro : `Prüfe den Tatort „${cf.tatort}“ und deine eigenen Fakten.`],
          conversationPrompt: `Wo warst du kurz vor dem Vorfall bei „${cf.tatort}“?`,
          culpritTip: isCulprit ? "Reagiere ruhig und glaubwürdig überrascht." : null,
        },
        runde_1: { suggestedMinutes: 30, headline: "Runde 1: Bestandsaufnahme", goals: ["Teile alle Hinweise aus Runde 1 wahrheitsgetreu."], conversationPrompt: "Sammelt zunächst alle Aufenthaltsorte!", culpritTip: isCulprit ? "Stell selbst kluge Fragen!" : null },
        runde_2: { suggestedMinutes: 35, headline: "Runde 2: Spuren abgleichen", goals: ["Teile alle Hinweise aus Runde 2 und verbinde sie mit Runde 1."], conversationPrompt: `Wer hatte Zugang über „${cf.zugang}“?`, culpritTip: isCulprit ? "Lenke geschickt ab — lüge niemals über App-Karten!" : null },
        runde_3: { suggestedMinutes: 35, headline: "Runde 3: Finale Spuren & Motiv", goals: ["Teile alle Hinweise aus Runde 3 vor der Abstimmung."], conversationPrompt: "Wer erfüllt wirklich alle Kriterien?", culpritTip: isCulprit ? "Letzte Bluff-Chance vor der Wahl!" : null },
        finale: { suggestedMinutes: 20, headline: "Geheime Abstimmung", goals: ["Gib deine geheime Stimme ab."], conversationPrompt: "Wer traut sich eine Zusammenfassung zu?", culpritTip: isCulprit ? "Stimme geheim ab." : null },
      };

      const phasePlan = p.phasePlan && typeof p.phasePlan === "object"
        ? { ...defaultPhasePlan, ...p.phasePlan }
        : defaultPhasePlan;

      const tasks = {};
      for (const ph of engine.PHASES) {
        tasks[ph.id] = (p.tasks && isNonEmptyStr(p.tasks[ph.id])) ? p.tasks[ph.id].trim() : phasePlan[ph.id].goals[0];
      }

      return {
        playerIdx: pIdx,
        suspectIdx: sIdx,
        name: p.name.trim(),
        role: p.role.trim(),
        vibe: isNonEmptyStr(p.vibe) ? p.vibe.trim() : "Verdächtige Person am Tisch.",
        backstory: isNonEmptyStr(p.backstory) ? p.backstory.trim() : (isNonEmptyStr(p.vibe) ? p.vibe.trim() : "Hat eigene Beweggründe."),
        speakingTip: isNonEmptyStr(p.speakingTip) ? p.speakingTip.trim() : "Spiele deine Rolle aktiv mit.",
        isVictim,
        isCulprit,
        secret: isNonEmptyStr(p.secret)
          ? p.secret.trim()
          : "Du hast heute Abend eine kleine Heimlichkeit, die nichts mit der Tat zu tun hat.",
        culpritBriefing: isCulprit
          ? (p.culpritBriefing || {
              headline: profile.culpritBadge,
              summary: `Du hast die Tat in „${cf.tatort}“ begangen (${cf.zeitluecke}, Zugang „${cf.zugang}“, ${cf.gegenstand}, Spur „${cf.spur}“, Motiv „${cf.motiv}“).`,
              ruleReminder: profile.truthRule,
              coverStory: {
                aufenthalt: "Weiche ruhig auf einen anderen Raum aus (solange keine App-Karte das Gegenteil nennt).",
                zeitluecke: "Hinterfrage die Zeitangaben der anderen.",
                gegenstand: `Spiele „${cf.gegenstand}“ herunter.`,
                alibiTip: "Lüge niemals über eine echte App-Beweiskarte!",
              },
            })
          : null,
        innocentBriefing: isCulprit
          ? null
          : (p.innocentBriefing || {
              headline: profile.innocentBadge,
              text: "Du hast die Tat NICHT begangen! Hilf mit, die echte Täter*in zu entlarven.",
            }),
        victimRelation: p.victimRelation || null,
        relationships: Array.isArray(p.relationships) ? p.relationships : [],
        ownFacts: isVictim ? null : normalizedOwnFactsList[pIdx],
        clues: pClues,
        phasePlan,
        tasks,
      };
    });

    if (errors.length > 0) {
      return { ok: false, mode: "fixed_case", errors, warnings };
    }

    const domainSizes = {
      aufenthalt: domains.orte.length,
      zeitluecke: domains.zeitfenster.length,
      zugang: domains.zugaenge.length,
      gegenstand: domains.gegenstaende.length,
      spur: domains.spuren.length,
      motiv: domains.motive.length,
      alibi: domains.alibis.length,
    };

    const truthState = { suspects, crime, domainSizes };
    const npcVictimRaw = obj.victim || obj.npcVictim || {};
    const scenario = {
      id: isNonEmptyStr(obj.id) ? `ext_${slugify(obj.id)}` : `ext_${slugify(obj.title)}`,
      isExternal: true,
      title: obj.title.trim(),
      subtitle: isNonEmptyStr(obj.subtitle) ? obj.subtitle.trim() : "Extern importierter Fall",
      settingSummary: obj.settingSummary.trim(),
      preCrimeEvent: isNonEmptyStr(obj.preCrimeEvent) ? obj.preCrimeEvent.trim() : "",
      crimeIntro: obj.crimeIntro.trim(),
      crimeSceneDetail: isNonEmptyStr(obj.crimeSceneDetail) ? obj.crimeSceneDetail.trim() : "",
      orte: domains.orte,
      zeitfenster: domains.zeitfenster,
      zugaenge: domains.zugaenge,
      gegenstaende: domains.gegenstaende,
      spuren: domains.spuren,
      motive: domains.motive,
      alibis: domains.alibis,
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
      version: 2,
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
      crimeFacts: cf,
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
      forensicBriefings: obj.forensicBriefings || {
        tat: { title: `Tatort: ${cf.tatort}`, text: scenario.crimeSceneDetail || scenario.crimeIntro },
        runde_1: { title: "Runde 1: Bestandsaufnahme", text: "Sammelt alle Aufenthaltsorte und Alibis." },
        runde_2: { title: "Runde 2: Forensik", text: `Bestätigt: ${cf.zeitluecke}, Zugang „${cf.zugang}“, ${cf.gegenstand}.` },
        runde_3: { title: "Runde 3: Spur & Motiv", text: `Bestätigt: Spur „${cf.spur}“, Motiv „${cf.motiv}“.` },
      },
      isExternalFixedCase: true,
      externalProofSteps: Array.isArray(obj.proofSteps) ? cleanStrArray(obj.proofSteps) : null,
    };

    let verification;
    let verificationStatus;
    if (totalClues > 0 && cluesWithLogic === totalClues) {
      verification = engine.verifyCaseIntegrity(game, {
        minCluesPerPlayerPerRound: 1,
        skipDiversityCheck: true,
        allowR1Elimination: true,
      });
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
      preCrimeEvent: game.scenario.preCrimeEvent || "",
      crimeIntro: game.scenario.crimeIntro,
      crimeSceneDetail: game.scenario.crimeSceneDetail || "",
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
        zugaenge: (game.scenario.zugaenge || []).slice(),
        gegenstaende: game.scenario.gegenstaende.slice(),
        spuren: (game.scenario.spuren || []).slice(),
        motive: game.scenario.motive.slice(),
        alibis: (game.scenario.alibis || []).slice(),
      },
      players: game.players.map((pl) => ({
        name: pl.name,
        role: pl.role,
        vibe: pl.vibe,
        backstory: pl.backstory,
        speakingTip: pl.speakingTip,
        isCulprit: !!pl.isCulprit,
        isVictim: !!pl.isVictim,
        secret: pl.secret,
        culpritBriefing: pl.culpritBriefing || undefined,
        victimRelation: pl.victimRelation || undefined,
        relationships: pl.relationships || [],
        ownFacts: pl.ownFacts ? { ...pl.ownFacts } : null,
        phasePlan: pl.phasePlan || undefined,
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
        "Zwischen dichten Nebelschwaden rast der Luxus-Nachtzug „Nordstern“ durch die Nacht. Ein einflussreicher Kunstsammler hat seine engsten Geschäftspartner und Rivalen eingeladen.\n\nNoch vor dem Hauptgang im Speisewagen ließ er durchblicken, dass er in Zürich unbequeme Wahrheiten veröffentlichen will.",
      preCrimeEvent:
        "Während der Kellner den Aperitif einschenkt, verschwindet der Gastgeber kurz mit einer versiegelten Mappe Richtung Schlafwagen. Zwei Minuten später bremst der Zug scharf ab.",
      crimeIntro:
        "Bei der Notbremsung im Tunnel fällt das Abteillicht für zwei Minuten aus. Als die Lampen flackern, steht fest: Der Gastgeber ist tot — und kein Abteil wurde seit dem letzten Halt geöffnet.",
      crimeSceneDetail:
        "Die Notbremse wurde gezielt im Dienstgang betätigt, eine Seitentür stand nur einen Spalt offen, und der Zug fährt erst in einer Stunde wieder ein. Der Täter ist sicher noch im Wagen.",
      npcVictim: {
        name: "Konrad von Esche",
        role: "Sammler & Finanzier",
        bio: "Er trug eine verschlossene Dokumentenmappe mit sich, deren Inhalt mehrere Karrieren zerstören konnte.",
      },
      orte: ["Speisewagen", "Aussichts-Lounge", "Schlafwagen A", "Gepäckabteil", "Barwagen", "Dienstgang"],
      zeitfenster: ["22:00–22:20", "22:20–22:40", "22:40–23:00", "23:00–23:20"],
      zugaenge: ["Messing-Zweitschlüssel", "Verbindungstür am Dienstgang", "Gepäck-Durchreiche", "Schmaler Gang hinter der Bar", "Notriegel am Schlafwagen", "Offene Plattform-Tür"],
      gegenstaende: [
        "Messing-Abteilschlüssel",
        "Zerbrochenes Monokel",
        "Kaffee-Thermosflasche",
        "Seidenhandschuh",
        "Gestempelter Gepäckschein",
        "Antiker Füllfederhalter",
        "Gefaltetes Telegramm",
      ],
      spuren: ["Rußstreifen am Ärmel", "Schwarzer Tintenfleck", "Feine Seidenfaser", "Kaffeefleck auf dem Billet", "Metallstaub an den Fingern", "Regentropfen am Mantel"],
      motive: [
        "Erpressung mit alten Briefen",
        "Streit um eine gefälschte Skizze",
        "Verlust eines Familienbetriebs",
        "Geheimer Verrat an die Presse",
        "Unerledigte Schulden",
        "Verhinderung einer Enterbung",
      ],
      alibis: [
        "Unbestätigtes Solo-Alibi im Abteil",
        "Widersprüchliche Zeitangabe zur Bremsung",
        "Kurz allein ohne Zeugen",
        "Vom Schaffner im Flur kurz erkannt",
        "Im Speisewagen auf Foto im Hintergrund",
        "Durch bezahlten Beleg an der Bar teilweise gestützt",
      ],
      victimRelations: [
        { label: "Erzwungene Enthüllung", intensity: 3, detail: "{VICTIM} drohte, deine geheimen Briefe noch in Zürich der Presse zu übergeben." },
        { label: "Geklautes Gutachten", intensity: 3, detail: "Eine Skizze, die dich retten sollte, wollte {VICTIM} als Fälschung abstempeln." },
        { label: "Hohe Spielschulden", intensity: 2, detail: "{VICTIM} erinnerte dich im Speisewagen kühl an eine offene Rückzahlung." },
        { label: "Alter Verrat", intensity: 2, detail: "Seit einem früheren Geschäft redet ihr nur noch unterkühlt miteinander." },
        { label: "Ruhige Distanz", intensity: 1, detail: "Du fährst meist auf eigene Faust und kennst {VICTIM} nur flüchtig." },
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
        { name: "Dr. Vera Lindemann", role: "Kunsthistorikerin", vibe: "Scharfsinnig, bestimmt, erkennt jede Fälschung.", backstory: "Sie sollte die Skizzen in Zürich offiziell prüfen.", speakingTip: "Prüfe genau, welche Details nicht ins Bild passen." },
        { name: "Maximilian Berger", role: "Zugschaffner im VIP-Dienst", vibe: "Höflich, weiß genau, welche Tür wann klappert.", backstory: "Er bedient diese Strecke seit zehn Jahren und kennt jeden Winkel.", speakingTip: "Frag nach Zugangswegen und Schlüsselkarten." },
        { name: "Sonia Keller", role: "Reisejournalistin", vibe: "Stellt genau die Fragen, die niemand beantworten will.", backstory: "Ein anonymer Tipp lockte sie in den Nachtzug.", speakingTip: "Notiere jede kleine Ausrede und vergleiche sie." },
        { name: "Anton Graf von Roth", role: "Ehemaliger Diplomat", vibe: "Weltgewandt, glatt, redet gern um den heißen Brei.", backstory: "Ein altes Dossier könnte seinen guten Ruf ruinieren.", speakingTip: "Bleib gelassen und stell elegante Gegenfragen." },
        { name: "Hannah Busch", role: "Privatsekretärin", vibe: "Organisiert, still, verpasst kein einziges Detail.", backstory: "Sie verwaltete Termine, Telegramme und Schlüssel.", speakingTip: "Liefere scharfe Beobachtungen zum richtigen Moment." },
        { name: "David Novak", role: "Antiquitätenhändler", vibe: "Charmant, aber spürbar unter finanziellem Druck.", backstory: "Ein geplatzter Deal in Hamburg setzte ihm schwer zu.", speakingTip: "Verteidige deine Finanzen, aber behalte den Überblick." },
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
