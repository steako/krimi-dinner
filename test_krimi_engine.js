"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const SCENARIOS = require("./docs/scenarios.js");
const ENGINE = require("./docs/engine.js");
const CASE_FORMAT = require("./docs/case_format.js");
const STORY = require("./docs/storyteller.js");
const SYNC = require("./docs/sync.js");

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error("       ", err.message);
    process.exitCode = 1;
  }
}

console.log("\n=== 1. Szenario-Pakete (v2: 7 Kategorien & tiefe Dossiers) ===");
test("Beide Profile mit je 3 vollständigen Szenarien, 7 Domains, Dossiers & Opfer-Beziehungen", () => {
  for (const pid of ["erwachsene", "familie"]) {
    const profile = SCENARIOS.getProfile(pid);
    assert.strictEqual(profile.id, pid);
    assert.ok(profile.attrLabels && profile.crimeLabels, `${pid} braucht attrLabels & crimeLabels`);
    assert.ok(Array.isArray(profile.relationshipTemplates) && profile.relationshipTemplates.length >= 12, `${pid} braucht >= 12 relationshipTemplates`);
    assert.strictEqual(profile.scenarios.length, 3, `${pid} muss 3 Szenarien haben`);
    for (const s of profile.scenarios) {
      assert.ok(s.characters.length >= 12, `${s.id} braucht >= 12 Charaktere`);
      for (const ch of s.characters) {
        assert.ok(ch.backstory && ch.backstory.length >= 20, `${s.id}/${ch.name} braucht backstory`);
        assert.ok(ch.speakingTip && ch.speakingTip.length >= 15, `${s.id}/${ch.name} braucht speakingTip`);
      }
      assert.ok(s.preCrimeEvent && s.preCrimeEvent.length >= 20, `${s.id} braucht preCrimeEvent`);
      assert.ok(s.crimeSceneDetail && s.crimeSceneDetail.length >= 20, `${s.id} braucht crimeSceneDetail`);
      assert.ok(s.orte.length >= 6, `${s.id} braucht >= 6 Orte`);
      assert.ok(s.zeitfenster.length >= 4, `${s.id} braucht >= 4 Zeitfenster`);
      assert.ok(s.zugaenge.length >= 6, `${s.id} braucht >= 6 Zugänge`);
      assert.ok(s.gegenstaende.length >= 7, `${s.id} braucht >= 7 Gegenstände`);
      assert.ok(s.spuren.length >= 6, `${s.id} braucht >= 6 Spuren`);
      assert.ok(s.motive.length >= 6, `${s.id} braucht >= 6 Motive`);
      assert.ok(s.alibis.length >= 6, `${s.id} braucht >= 6 Alibis`);
      assert.ok(s.victimRelations.length >= 12, `${s.id} braucht >= 12 victimRelations`);
      assert.ok(s.harmlessSecrets.length >= 12, `${s.id} braucht >= 12 Geheimnisse`);
      assert.ok(s.npcVictim && s.npcVictim.name, `${s.id} braucht npcVictim`);
    }
  }
});

console.log("\n=== 2. Deterministischer 7-Kategorien-Solver (5–12 Spieler, 96 Fälle) ===");
let totalGames = 0;
let maxGenMs = 0;
let totalGenMs = 0;
const failures = [];

test("Alle 96 Kombinationen erfüllen v2-Garantien (0 R1-Elim, max 2/5 Matches, >=2 Clues/Runde, Beziehungen)", () => {
  const seeds = [42, 1337, 9001];
  for (const profileId of ["erwachsene", "familie"]) {
    for (const victimMode of ["npc", "player"]) {
      for (let playerCount = 5; playerCount <= 12; playerCount++) {
        for (const seed of seeds) {
          const t0 = performance.now();
          const game = ENGINE.generateGame({ playerCount, victimMode, profileId, scenarioId: "random", seed });
          const ms = performance.now() - t0;
          totalGames++;
          totalGenMs += ms;
          if (ms > maxGenMs) maxGenMs = ms;

          if (!game.verification || !game.verification.ok) {
            failures.push({ profileId, victimMode, playerCount, seed, errors: game.verification?.errors });
            continue;
          }

          // 0 Ausgeschiedene in Runde 1!
          assert.strictEqual(game.verification.survivorsAfterR1, game.suspectCount, `R1 elim (${profileId}/${victimMode}/${playerCount}/${seed})`);
          const minR2 = game.suspectCount >= 4 ? Math.max(3, Math.ceil(game.suspectCount * 0.4)) : 2;
          assert.ok(game.verification.survivorsAfterR2 >= minR2 && game.verification.survivorsAfterR2 < game.suspectCount);
          assert.strictEqual(game.verification.survivorsAfterR3, 1);

          // Gleichmäßige Aufenthaltsverteilung
          const roomCounts = {};
          for (const s of game.truthState.suspects) {
            roomCounts[s.aufenthalt] = (roomCounts[s.aufenthalt] || 0) + 1;
          }
          const maxPerRoom = Math.max(...Object.values(roomCounts));
          const allowedMax = Math.ceil(game.suspectCount / game.domainSizes.aufenthalt);
          assert.ok(maxPerRoom <= allowedMax, `Zu viele im selben Raum (${maxPerRoom} > ${allowedMax})`);

          // Kein Klonen (max 2/5 CRIME_ATTR_KEYS)
          for (let sIdx = 0; sIdx < game.suspectCount; sIdx++) {
            if (sIdx === game.culpritSuspectIdx) continue;
            let matches = 0;
            for (const a of ENGINE.CRIME_ATTR_KEYS) {
              if (game.truthState.suspects[sIdx][a] === game.crime[a]) matches++;
            }
            assert.ok(matches <= 2, `Unschuldiger hat ${matches}/5 Tat-Matches`);
          }

          // >= 2 Hinweise pro Spieler & Runde + Beziehungen + Phasen-Pläne
          for (const pl of game.players) {
            for (const r of [1, 2, 3]) {
              assert.ok(pl.clues[r].length >= 2, `${pl.name} hat in R${r} nur ${pl.clues[r].length} Hinweise`);
            }
            assert.ok(pl.relationships.length >= Math.min(playerCount - 1, 3), `${pl.name} hat zu wenig Beziehungen`);
            for (const ph of ENGINE.PHASES) {
              assert.ok(pl.phasePlan[ph.id] && pl.phasePlan[ph.id].goals.length >= 2);
            }
          }

          // Spieler-Opfer-Secret darf nicht verräterisch sein
          if (victimMode === "player") {
            const victim = game.players[game.victimPlayerIdx];
            assert.ok(game.scenario.harmlessSecrets.includes(victim.secret));
          }
        }
      }
    }
  }
  assert.strictEqual(failures.length, 0, `Integritätsfehler: ${JSON.stringify(failures.slice(0, 3))}`);
  console.log(`        -> ${totalGames} Spiele OK | Ø ${(totalGenMs / totalGames).toFixed(2)} ms | Max ${maxGenMs.toFixed(2)} ms`);
});

test("12-Spieler-Generierung bleibt deutlich unter 150ms", () => {
  const t0 = performance.now();
  const game = ENGINE.generateGame({ playerCount: 12, victimMode: "player", profileId: "erwachsene", seed: 7777 });
  const ms = performance.now() - t0;
  assert.ok(game.verification.ok);
  assert.ok(ms < 150, `Erwartet < 150ms, war ${ms.toFixed(2)}ms`);
});

console.log("\n=== 3. Täter-Status, Anti-Spoiler & Phasen-Gating (engine.js / sync.js) ===");
test("Täter weiß ab onboarding Bescheid; Unschuldige sehen Unschulds-Status; Lobby bleibt verdeckt", () => {
  const game = ENGINE.generateGame({ playerCount: 6, victimMode: "player", profileId: "erwachsene", seed: 5150 });
  const room = new SYNC.KrimiHostRoom({ roomCode: "TEST1", game, storyOverlay: null, engine: ENGINE });
  const cIdx = game.culpritPlayerIdx;
  const vIdx = game.victimPlayerIdx;
  const innIdx = game.players.findIndex((pl) => !pl.isCulprit && !pl.isVictim);

  // lobby: noch nichts enthüllt
  room.phase = "lobby";
  let pc = room._buildPhasePayload(cIdx);
  assert.strictEqual(pc.myRole.isCulprit, false);
  assert.strictEqual(pc.myRole.culpritBriefing, null);
  assert.strictEqual(pc.myRole.ownFacts, null);
  assert.strictEqual(pc.myRole.relationships.length, 0);

  // onboarding: Täter WEISS es sofort + hat Cover-Story! Unschuldige & Opfer sehen Unschulds-Status!
  room.phase = "onboarding";
  pc = room._buildPhasePayload(cIdx);
  assert.strictEqual(pc.myRole.isCulprit, true);
  assert.ok(pc.myRole.culpritBriefing && pc.myRole.culpritBriefing.coverStory);
  assert.ok(pc.myRole.relationships.length >= 3);

  const pv = room._buildPhasePayload(vIdx);
  assert.strictEqual(pv.myRole.isVictim, false);
  assert.strictEqual(pv.myRole.ownFacts, null);
  assert.strictEqual(pv.victimInfoPublic.hidden, true);
  assert.strictEqual(pv.myRole.victimRelation, null);
  assert.ok(pv.myRole.innocentBriefing);
  assert.strictEqual(pv.myRole.relationships.some((r) => r.isVictimTarget), false);

  const pi = room._buildPhasePayload(innIdx);
  assert.strictEqual(pi.myRole.isCulprit, false);
  assert.ok(pi.myRole.innocentBriefing);
  assert.strictEqual(pi.myRole.ownFacts, null); // kein null-Leak für Spieler-Opfer!

  // tat: Tatort + Opfer-Twist + ownFacts sichtbar; noch keine zeitluecke/zugang/gegenstand/spur/motiv!
  room.phase = "tat";
  const pvTat = room._buildPhasePayload(vIdx);
  assert.strictEqual(pvTat.myRole.isVictim, true);
  assert.ok(!pvTat.victimInfoPublic.hidden);
  assert.ok(pvTat.crimeFacts.tatort);
  assert.strictEqual(pvTat.crimeFacts.zeitluecke, undefined);
  assert.strictEqual(pvTat.crimeFacts.zugang, undefined);
  assert.strictEqual(pvTat.crimeFacts.gegenstand, undefined);
  assert.ok(room._buildPhasePayload(innIdx).myRole.ownFacts.aufenthalt);
  assert.ok(room._buildPhasePayload(innIdx).myRole.relationships.some((r) => r.isVictimTarget));

  // runde_1: >=2 Clues in R1, 0 in R2/R3, noch keine zeitluecke/zugang/gegenstand
  room.phase = "runde_1";
  const p1 = room._buildPhasePayload(innIdx);
  assert.ok(p1.myRole.clues[1].length >= 2);
  assert.strictEqual(p1.myRole.clues[2].length, 0);
  assert.strictEqual(p1.crimeFacts.gegenstand, undefined);

  // runde_2: zeitluecke + zugang + gegenstand sichtbar; noch kein spur/motiv
  room.phase = "runde_2";
  const p2 = room._buildPhasePayload(innIdx);
  assert.ok(p2.crimeFacts.zeitluecke && p2.crimeFacts.zugang && p2.crimeFacts.gegenstand);
  assert.strictEqual(p2.crimeFacts.spur, undefined);
  assert.strictEqual(p2.crimeFacts.motiv, undefined);
  assert.ok(p2.myRole.clues[2].length >= 2);

  // runde_3: alle 6 Tat-Fakten sichtbar
  room.phase = "runde_3";
  const p3 = room._buildPhasePayload(innIdx);
  assert.ok(p3.crimeFacts.spur && p3.crimeFacts.motiv);
  assert.ok(p3.myRole.clues[3].length >= 2);
  assert.strictEqual(p3.reveal, null);

  // reveal: alles sichtbar
  room.phase = "reveal";
  room.revealPacket = ENGINE.buildRevealPacket(game, {});
  const pr = room._buildPhasePayload(innIdx);
  assert.ok(pr.reveal && pr.reveal.culpritName);
  assert.ok(pr.crimeFacts.tatort && pr.crimeFacts.spur && pr.crimeFacts.motiv);
  assert.ok(pr.myRole.clues[1].length >= 2 && pr.myRole.clues[2].length >= 2 && pr.myRole.clues[3].length >= 2);
});

test("buildPlayerPacket enthält keinerlei Fremdgeheimnisse oder Täter-ID", () => {
  const game = ENGINE.generateGame({ playerCount: 8, victimMode: "player", profileId: "erwachsene", seed: 2026 });
  for (let i = 0; i < game.playerCount; i++) {
    const pkt = ENGINE.buildPlayerPacket(game, i);
    assert.strictEqual(pkt.culpritPlayerIdx, undefined);
    assert.strictEqual(pkt.players, undefined);
    assert.strictEqual(pkt.truthState, undefined);
    const json = JSON.stringify(pkt);
    for (let j = 0; j < game.playerCount; j++) {
      if (j === i) continue;
      if (game.players[j].secret && game.players[j].secret.length > 20) {
        assert.ok(!json.includes(game.players[j].secret), `Paket ${i} leakt Secret von Spieler ${j}`);
      }
    }
  }
});

test("Ready-Gate schaltet Phasen automatisch weiter & max. 6 Punkte beim Reveal", () => {
  const game = ENGINE.generateGame({ playerCount: 5, victimMode: "npc", profileId: "familie", seed: 8080 });
  const room = new SYNC.KrimiHostRoom({ roomCode: "AUTO1", game, storyOverlay: null, engine: ENGINE });
  for (let i = 0; i < 5; i++) {
    if (i === 0) room.registerHostPlayer(`tok-0`, "Host");
    else room._allocateSlot(`tok-${i}`, `Gast ${i}`, false);
  }
  for (let i = 0; i < 5; i++) room.setPlayerReady(i, true);
  assert.strictEqual(room.phase, "onboarding");
  for (const ph of ["vor_der_tat", "tat", "runde_1", "runde_2", "runde_3", "finale"]) {
    for (let i = 0; i < 5; i++) room.setPlayerReady(i, true);
    assert.strictEqual(room.phase, ph);
  }
  for (let i = 0; i < 4; i++) {
    room.submitVote(i, {
      culpritIdx: game.culpritPlayerIdx,
      zugang: game.crimeFacts.zugang,
      gegenstand: game.crimeFacts.gegenstand,
      motiv: game.crimeFacts.motiv,
    });
    assert.strictEqual(room.phase, "finale");
  }
  room.submitVote(4, { culpritIdx: 0, zugang: "x", gegenstand: "y", motiv: "z" });
  assert.strictEqual(room.phase, "reveal");
  assert.ok(room.revealPacket.scoreboard.filter((s) => s.score === 6).length >= 4);
});

console.log("\n=== 4. Gemini Storyteller-Schicht (storyteller.js) ===");
test("buildGeminiPayload entfernt veraltete Parameter, mappt MINIMAL & enthält alle 7 Domains", () => {
  const lite = STORY.buildGeminiPayload("gemini-3.5-flash-lite", "Hallo", "minimal", false, true);
  assert.strictEqual(lite.resolvedLevel, "MINIMAL");
  assert.strictEqual(lite.payload.generationConfig.maxOutputTokens, 16384);
  assert.strictEqual(lite.payload.generationConfig.temperature, undefined);
  for (const m of ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-4-neon"]) {
    const res = STORY.buildGeminiPayload(m, "Hallo", "minimal", false, true);
    assert.strictEqual(res.resolvedLevel, "LOW");
  }
  const game = ENGINE.generateGame({ playerCount: 5, victimMode: "npc", profileId: "erwachsene", seed: 101 });
  const prompt = STORY.buildEnrichmentPrompt(game, "Test");
  assert.ok(prompt.includes("zugaenge") && prompt.includes("spuren") && prompt.includes("alibis"));
});

test("validateStoryOverlay schützt Verneinungen und sanitizeErrorText schwärzt Keys", () => {
  const game = ENGINE.generateGame({ playerCount: 5, victimMode: "npc", profileId: "erwachsene", seed: 101 });
  const negClue = game.allClues.find((c) => /\b(NICHT|weder|niemand|unterschiedlich)\b/i.test(c.text));
  assert.ok(negClue);
  const res = STORY.validateStoryOverlay({ clues: { [negClue.id]: "Diese Person stand sicher dort." } }, game);
  assert.strictEqual(res.overlay.clues[negClue.id], negClue.text);
  const redacted = STORY.sanitizeErrorText("GET https://x/y?key=AIzaSyDummySecret1234567890&a=1");
  assert.ok(!redacted.includes("AIzaSyDummySecret1234567890"));
});

console.log("\n=== 5. HTML / JS Verdrahtung prüfen ===");
test("Alle statischen Top-Level IDs & Scripts in index.html vorhanden", () => {
  const html = fs.readFileSync(path.join(__dirname, "docs/index.html"), "utf8");
  for (const id of ["appRoot", "footerGate", "toastHost", "topRoomPill", "leaveBtn", "themeToggleBtn", "brandBtn"]) {
    assert.ok(html.includes(`id="${id}"`));
  }
  for (const file of ["scenarios.js", "engine.js", "case_format.js", "storyteller.js", "sync.js", "app.js"]) {
    assert.ok(html.includes(`src="${file}"`));
  }
});

console.log("\n=== 6. Externes Fall-Format (krimi-case/v1, v2 + v1-Rückwärtskompatibilität) ===");
test("Beispiel-Szenario (v2) importieren und mit Solver generieren", () => {
  const ex = CASE_FORMAT.getExampleScenarioJson();
  const res = CASE_FORMAT.parseAndValidateExternalCase(JSON.stringify(ex), ENGINE, SCENARIOS);
  assert.strictEqual(res.ok, true, JSON.stringify(res.errors));
  const game = ENGINE.generateGame({ playerCount: 6, victimMode: "npc", profileId: res.profileId, customScenario: res.scenario, seed: 555 });
  assert.strictEqual(game.verification.ok, true, JSON.stringify(game.verification.errors));
});

test("Round-Trip Export -> Import eines festen Falls (v2) mit exakter Logik-Prüfung", () => {
  const exFixed = CASE_FORMAT.getExampleFixedCaseJson(ENGINE, SCENARIOS);
  const res = CASE_FORMAT.parseAndValidateExternalCase(JSON.stringify(exFixed), ENGINE, SCENARIOS);
  assert.strictEqual(res.ok, true, JSON.stringify(res.errors));
  assert.strictEqual(res.verificationStatus, "verified_logic");
});

test("Ältere v1-JSON (nur 4 Kategorien, Freitext) bleibt kompatibel", () => {
  const legacyV1 = {
    format: "krimi-case/v1",
    mode: "fixed_case",
    profile: "erwachsene",
    victimMode: "npc",
    title: "Alter v1 Testfall",
    settingSummary: "Ein Testabend.",
    crimeIntro: "Es geschah im Salon.",
    victim: { name: "Gastgeber", role: "Besitzer", bio: "Reich." },
    crimeFacts: { ort: "Salon", zeit: "20:00", geg: "Brief", motiv: "Geld" },
    players: Array.from({ length: 5 }, (_, i) => ({
      name: `Person ${i + 1}`,
      role: "Gast",
      isCulprit: i === 0,
      ownFacts: { ort: i === 0 ? "Salon" : "Garten", zeit: "20:00", geg: "Brief", motiv: "Geld" },
      clues: { 1: ["Hinweis 1"], 2: ["Hinweis 2"], 3: ["Hinweis 3"] },
    })),
  };
  const res = CASE_FORMAT.parseAndValidateExternalCase(legacyV1, ENGINE, SCENARIOS);
  assert.strictEqual(res.ok, true, JSON.stringify(res.errors));
  assert.strictEqual(res.verificationStatus, "text_only");
  assert.ok(res.warnings.length >= 1);
});

test("Ungültiger externer Fall (2 Täter) wird abgelehnt", () => {
  const bad = CASE_FORMAT.getExampleFixedCaseJson(ENGINE, SCENARIOS);
  bad.players[0].isCulprit = true;
  bad.players[1].isCulprit = true;
  assert.strictEqual(CASE_FORMAT.parseAndValidateExternalCase(bad, ENGINE, SCENARIOS).ok, false);
});

console.log("\n=== 7. Test-Bots (Allein-Durchspielen in 1 Tab) ===");
test("1 Host + 4 Test-Bots spielen komplett von Lobby bis Reveal durch", () => {
  const game = ENGINE.generateGame({ playerCount: 5, victimMode: "player", profileId: "erwachsene", seed: 3030 });
  const room = new SYNC.KrimiHostRoom({ roomCode: "BOT99", game, storyOverlay: null, engine: ENGINE });
  room.registerHostPlayer("host-tok", "Tester");
  assert.strictEqual(room.fillWithTestBots(), 4);
  assert.strictEqual(room.removeTestBots(), 4);
  assert.strictEqual(room.fillWithTestBots(), 4);
  for (const ph of ["onboarding", "vor_der_tat", "tat", "runde_1", "runde_2", "runde_3", "finale"]) {
    room.setPlayerReady(room.hostPlayerIdx, true);
    assert.strictEqual(room.phase, ph);
  }
  assert.strictEqual(Object.keys(room.votes).length, 4);
  room.submitVote(room.hostPlayerIdx, {
    culpritIdx: game.culpritPlayerIdx,
    zugang: game.crimeFacts.zugang,
    gegenstand: game.crimeFacts.gegenstand,
    motiv: game.crimeFacts.motiv,
  });
  assert.strictEqual(room.phase, "reveal");
  assert.ok(room.revealPacket && room.revealPacket.culpritName);
});

console.log(`\nErgebnis: ${passed} Tests bestanden.\n`);
