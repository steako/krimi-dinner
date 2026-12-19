"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const SCENARIOS = require("./docs/scenarios.js");
const ENGINE = require("./docs/engine.js");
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

console.log("\n=== 1. Szenario-Pakete prüfen ===");
test("Beide Profile (erwachsene, familie) mit je 3 vollständigen Szenarien", () => {
  for (const pid of ["erwachsene", "familie"]) {
    const profile = SCENARIOS.getProfile(pid);
    assert.strictEqual(profile.id, pid);
    assert.strictEqual(profile.scenarios.length, 3, `${pid} muss 3 Szenarien haben`);
    for (const s of profile.scenarios) {
      assert.ok(s.characters.length >= 12, `${s.id} braucht >= 12 Charaktere`);
      assert.ok(s.orte.length >= 6, `${s.id} braucht >= 6 Orte`);
      assert.ok(s.zeitfenster.length >= 4, `${s.id} braucht >= 4 Zeitfenster`);
      assert.ok(s.gegenstaende.length >= 7, `${s.id} braucht >= 7 Gegenstände`);
      assert.ok(s.motive.length >= 6, `${s.id} braucht >= 6 Motive`);
      assert.ok(s.harmlessSecrets.length >= 12, `${s.id} braucht >= 12 Geheimnisse`);
      assert.ok(s.npcVictim && s.npcVictim.name, `${s.id} braucht npcVictim`);
    }
  }
});

console.log("\n=== 2. Deterministischer Solver & Integrität (5–12 Spieler, 96 Fälle) ===");
let totalGames = 0;
let maxGenMs = 0;
let totalGenMs = 0;
const failures = [];

test("Alle 96 Kombinationen (5..12 × npc/player × erwachsene/familie × 3 Seeds) sind 100% schlüssig", () => {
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
          } else {
            // Zusätzliche Anti-Spoiler-Prüfung: Spieler-Opfer darf kein verräterisches Secret haben
            if (victimMode === "player") {
              const victim = game.players[game.victimPlayerIdx];
              assert.ok(
                game.scenario.harmlessSecrets.includes(victim.secret),
                `Opfer-Secret muss aus harmlessSecrets stammen (${profileId}/${playerCount}/${seed})`
              );
            }
          }
        }
      }
    }
  }
  assert.strictEqual(failures.length, 0, `Integritätsfehler: ${JSON.stringify(failures.slice(0, 3))}`);
  console.log(`        -> ${totalGames} Spiele OK | Ø ${(totalGenMs / totalGames).toFixed(2)} ms | Max ${maxGenMs.toFixed(2)} ms`);
});

test("12-Spieler-Generierung bleibt deutlich unter 100ms", () => {
  const t0 = performance.now();
  const game = ENGINE.generateGame({ playerCount: 12, victimMode: "player", profileId: "erwachsene", seed: 7777 });
  const ms = performance.now() - t0;
  assert.ok(game.verification.ok);
  assert.ok(ms < 100, `Erwartet < 100ms, war ${ms.toFixed(2)}ms`);
});

console.log("\n=== 3. Anti-Spoiler & Netzwerk-Phasen-Gating (sync.js) ===");
test("buildPlayerPacket enthält keinerlei Fremdgeheimnisse oder Täter-ID", () => {
  const game = ENGINE.generateGame({ playerCount: 8, victimMode: "player", profileId: "erwachsene", seed: 2026 });
  for (let i = 0; i < game.playerCount; i++) {
    const pkt = ENGINE.buildPlayerPacket(game, i);
    assert.strictEqual(pkt.culpritPlayerIdx, undefined);
    assert.strictEqual(pkt.players, undefined);
    assert.strictEqual(pkt.truthState, undefined);
    assert.strictEqual(pkt.myRole.playerIdx, i);
    const json = JSON.stringify(pkt);
    // Anderer Mitspieler-Secret darf nicht auftauchen
    for (let j = 0; j < game.playerCount; j++) {
      if (j === i) continue;
      const otherSecret = game.players[j].secret;
      if (otherSecret && otherSecret.length > 20) {
        assert.ok(!json.includes(otherSecret), `Paket ${i} leakt Secret von Spieler ${j}`);
      }
    }
  }
});

test("KrimiHostRoom._buildPhasePayload filtert strikt nach Phase (inkl. reveal)", () => {
  const game = ENGINE.generateGame({ playerCount: 6, victimMode: "player", profileId: "erwachsene", seed: 5150 });
  const room = new SYNC.KrimiHostRoom({
    roomCode: "TEST1",
    game,
    storyOverlay: null,
    engine: ENGINE,
  });

  const vIdx = game.victimPlayerIdx;

  // lobby
  room.phase = "lobby";
  let p = room._buildPhasePayload(vIdx);
  assert.strictEqual(p.victimInfoPublic.hidden, true);
  assert.strictEqual(p.myRole.isVictim, false);
  assert.strictEqual(p.myRole.ownFacts, null);
  assert.deepStrictEqual(p.crimeFacts, {});
  assert.strictEqual(p.myRole.clues[1].length, 0);

  // vor_der_tat
  room.phase = "vor_der_tat";
  p = room._buildPhasePayload(vIdx);
  assert.strictEqual(p.victimInfoPublic.hidden, true);
  assert.strictEqual(p.myRole.isVictim, false);
  assert.strictEqual(p.myRole.ownFacts, null);
  // Auch für Nicht-Opfer ist ownFacts vor "tat" null!
  const nonVictimIdx = (vIdx + 1) % game.playerCount;
  assert.strictEqual(room._buildPhasePayload(nonVictimIdx).myRole.ownFacts, null);

  // tat
  room.phase = "tat";
  p = room._buildPhasePayload(vIdx);
  assert.ok(!p.victimInfoPublic.hidden);
  assert.strictEqual(p.myRole.isVictim, true);
  assert.ok(p.crimeFacts.ort && p.crimeFacts.zeit);
  assert.strictEqual(p.crimeFacts.geg, undefined);
  assert.strictEqual(p.crimeFacts.motiv, undefined);
  assert.ok(room._buildPhasePayload(nonVictimIdx).myRole.ownFacts !== null);

  // runde_1
  room.phase = "runde_1";
  p = room._buildPhasePayload(vIdx);
  assert.ok(p.myRole.clues[1].length >= 1);
  assert.strictEqual(p.myRole.clues[2].length, 0);
  assert.strictEqual(p.crimeFacts.geg, undefined);

  // runde_2
  room.phase = "runde_2";
  p = room._buildPhasePayload(vIdx);
  assert.ok(p.crimeFacts.geg);
  assert.strictEqual(p.crimeFacts.motiv, undefined);
  assert.ok(p.myRole.clues[2].length >= 1);
  assert.strictEqual(p.myRole.clues[3].length, 0);

  // runde_3
  room.phase = "runde_3";
  p = room._buildPhasePayload(vIdx);
  assert.ok(p.crimeFacts.motiv);
  assert.ok(p.myRole.clues[3].length >= 1);
  assert.strictEqual(p.reveal, null);

  // reveal: ALLE Fakten und Hinweise müssen sichtbar bleiben!
  room.phase = "reveal";
  room.revealPacket = ENGINE.buildRevealPacket(game, {});
  p = room._buildPhasePayload(vIdx);
  assert.ok(p.reveal && p.reveal.culpritName);
  assert.ok(p.crimeFacts.ort && p.crimeFacts.zeit && p.crimeFacts.geg && p.crimeFacts.motiv);
  assert.ok(p.myRole.clues[1].length >= 1 && p.myRole.clues[2].length >= 1 && p.myRole.clues[3].length >= 1);
  assert.ok(!p.victimInfoPublic.hidden);
});

test("Ready-Gate schaltet Phasen automatisch weiter und Reveal startet nach letzter Stimme", () => {
  const game = ENGINE.generateGame({ playerCount: 5, victimMode: "npc", profileId: "familie", seed: 8080 });
  const room = new SYNC.KrimiHostRoom({
    roomCode: "AUTO1",
    game,
    storyOverlay: null,
    engine: ENGINE,
  });

  const tokens = Array.from({ length: 5 }, (_, i) => `tok-${i}`);
  room.registerHostPlayer(tokens[0], "Host");
  for (let i = 1; i < 5; i++) {
    room._allocateSlot(tokens[i], `Gast ${i}`, false);
  }
  assert.strictEqual(room.phase, "lobby");

  // 4 von 5 bereit -> bleibt in lobby
  for (let i = 0; i < 4; i++) room.setPlayerReady(i, true);
  assert.strictEqual(room.phase, "lobby");

  // 5. Person bereit -> automatisch onboarding!
  room.setPlayerReady(4, true);
  assert.strictEqual(room.phase, "onboarding");
  assert.strictEqual(room.readySet.size, 0);

  // Weiter durch alle Phasen bis finale
  const expected = ["vor_der_tat", "tat", "runde_1", "runde_2", "runde_3", "finale"];
  for (const ph of expected) {
    for (let i = 0; i < 5; i++) room.setPlayerReady(i, true);
    assert.strictEqual(room.phase, ph);
  }

  // Abstimmung: erst nach 5. Stimme -> reveal
  for (let i = 0; i < 4; i++) {
    room.submitVote(i, { culpritIdx: game.culpritPlayerIdx, geg: game.crimeFacts.geg, motiv: game.crimeFacts.motiv });
    assert.strictEqual(room.phase, "finale");
  }
  room.submitVote(4, { culpritIdx: 0, geg: "falsch", motiv: "falsch" });
  assert.strictEqual(room.phase, "reveal");
  assert.strictEqual(room.revealPacket.scoreboard.filter((s) => s.score === 5).length >= 4, true);
});

console.log("\n=== 4. Gemini Storyteller-Schicht (storyteller.js) ===");
test("buildGeminiPayload entfernt veraltete Parameter und mappt MINIMAL korrekt", () => {
  const lite = STORY.buildGeminiPayload("gemini-3.5-flash-lite", "Hallo", "minimal", false, true);
  assert.strictEqual(lite.resolvedLevel, "MINIMAL");
  assert.strictEqual(lite.payload.generationConfig.maxOutputTokens, 16384);
  assert.strictEqual(lite.payload.generationConfig.responseMimeType, "application/json");
  assert.strictEqual(lite.payload.generationConfig.temperature, undefined);
  assert.strictEqual(lite.payload.generationConfig.topP, undefined);
  assert.strictEqual(lite.payload.generationConfig.topK, undefined);
  assert.strictEqual(lite.payload.generationConfig.thinkingBudget, undefined);

  for (const m of ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-4-neon"]) {
    const res = STORY.buildGeminiPayload(m, "Hallo", "minimal", false, true);
    assert.strictEqual(res.resolvedLevel, "LOW", `${m} darf kein MINIMAL senden`);
    assert.strictEqual(res.payload.generationConfig.thinkingConfig.thinkingLevel, "LOW");
    assert.strictEqual(res.payload.generationConfig.temperature, undefined);
  }
});

test("validateStoryOverlay schützt Verneinungen und nutzt Original-Fallback", () => {
  const game = ENGINE.generateGame({ playerCount: 5, victimMode: "npc", profileId: "erwachsene", seed: 101 });
  const negClue = game.allClues.find((c) => /\b(NICHT|weder|niemand|unterschiedlich)\b/i.test(c.text));
  assert.ok(negClue, "Testspiel sollte mindestens eine Verneinung enthalten");

  const overlay = {
    title: "Neuer Titel",
    clues: {
      [negClue.id]: "Diese Person stand genau dort und war sicher dabei.", // Verneinung verloren!
    },
  };
  const res = STORY.validateStoryOverlay(overlay, game);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.overlay.title, "Neuer Titel");
  assert.strictEqual(res.overlay.clues[negClue.id], negClue.text, "Verneinungsverlust muss auf Original zurückfallen");
});

test("sanitizeErrorText und extractJsonObject funktionieren zuverlässig", () => {
  const redacted = STORY.sanitizeErrorText("GET https://x/y?key=AIzaSyDummySecret1234567890&a=1 failed");
  assert.ok(!redacted.includes("AIzaSyDummySecret1234567890"));
  assert.ok(redacted.includes("key=***"));

  const fenced = "Hier ist dein JSON:\n```json\n{\"title\":\"Test\",\"ok\":true}\n```";
  assert.deepStrictEqual(STORY.extractJsonObject(fenced), { title: "Test", ok: true });
});

console.log("\n=== 5. HTML / JS Verdrahtung prüfen ===");
test("Alle statischen Top-Level IDs in app.js existieren in index.html", () => {
  const html = fs.readFileSync(path.join(__dirname, "docs/index.html"), "utf8");
  const required = ["appRoot", "footerGate", "toastHost", "topRoomPill", "leaveBtn", "themeToggleBtn", "brandBtn"];
  for (const id of required) {
    assert.ok(html.includes(`id="${id}"`), `index.html fehlt id="${id}"`);
  }
  for (const file of ["scenarios.js", "engine.js", "case_format.js", "storyteller.js", "sync.js", "app.js"]) {
    assert.ok(html.includes(`src="${file}"`), `index.html lädt ${file} nicht`);
  }
});

console.log("\n=== 6. Externes Fall-Format (krimi-case/v1) ===");
const CASE_FORMAT = require("./docs/case_format.js");

test("Beispiel-Szenario importieren und mit Solver generieren", () => {
  const ex = CASE_FORMAT.getExampleScenarioJson();
  const res = CASE_FORMAT.parseAndValidateExternalCase(JSON.stringify(ex), ENGINE, SCENARIOS);
  assert.strictEqual(res.ok, true, JSON.stringify(res.errors));
  assert.strictEqual(res.mode, "scenario");
  const game = ENGINE.generateGame({
    playerCount: 6,
    victimMode: "npc",
    profileId: res.profileId,
    customScenario: res.scenario,
    seed: 555,
  });
  assert.strictEqual(game.verification.ok, true, JSON.stringify(game.verification.errors));
  assert.strictEqual(game.scenario.title, ex.title);
});

test("Round-Trip Export -> Import eines festen Falls mit exakter Logik-Prüfung", () => {
  const exFixed = CASE_FORMAT.getExampleFixedCaseJson(ENGINE, SCENARIOS);
  const res = CASE_FORMAT.parseAndValidateExternalCase(JSON.stringify(exFixed), ENGINE, SCENARIOS);
  assert.strictEqual(res.ok, true, JSON.stringify(res.errors));
  assert.strictEqual(res.mode, "fixed_case");
  assert.strictEqual(res.verificationStatus, "verified_logic");
  assert.strictEqual(res.game.verification.ok, true);
  assert.strictEqual(res.game.isExternalFixedCase, true);
});

test("Freitext-Import ohne logic-Felder wird als text_only akzeptiert mit Warnung", () => {
  const exFixed = CASE_FORMAT.getExampleFixedCaseJson(ENGINE, SCENARIOS);
  for (const pl of exFixed.players) {
    for (const r of ["1", "2", "3"]) {
      for (const c of pl.clues[r]) delete c.logic;
    }
  }
  const res = CASE_FORMAT.parseAndValidateExternalCase(exFixed, ENGINE, SCENARIOS);
  assert.strictEqual(res.ok, true, JSON.stringify(res.errors));
  assert.strictEqual(res.verificationStatus, "text_only");
  assert.ok(res.warnings.length >= 1);
  assert.strictEqual(res.game.verification.textOnly, true);
});

test("Ungültiger externer Fall (2 Täter) wird sauber abgelehnt", () => {
  const bad = CASE_FORMAT.getExampleFixedCaseJson(ENGINE, SCENARIOS);
  bad.players[0].isCulprit = true;
  bad.players[1].isCulprit = true;
  const res = CASE_FORMAT.parseAndValidateExternalCase(bad, ENGINE, SCENARIOS);
  assert.strictEqual(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes("isCulprit")));
});

console.log("\n=== 7. Test-Bots (Allein-Durchspielen in 1 Tab) ===");
test("1 Host + 4 Test-Bots spielen komplett von Lobby bis Reveal durch", () => {
  const game = ENGINE.generateGame({ playerCount: 5, victimMode: "player", profileId: "erwachsene", seed: 3030 });
  const room = new SYNC.KrimiHostRoom({
    roomCode: "BOT99",
    game,
    storyOverlay: null,
    engine: ENGINE,
  });
  room.registerHostPlayer("host-tok", "Tester");
  const added = room.fillWithTestBots();
  assert.strictEqual(added, 4);
  assert.strictEqual(room.readySet.size, 4);
  assert.strictEqual(room._getPublicRoster().filter((r) => r.isBot).length, 4);

  // Entfernen & neu füllen testen
  const removed = room.removeTestBots();
  assert.strictEqual(removed, 4);
  assert.strictEqual(room.slots.size, 1);
  assert.strictEqual(room.fillWithTestBots(), 4);

  // Host klickt in jeder Phase bereit -> automatischer Durchlauf bis finale
  const expected = ["onboarding", "vor_der_tat", "tat", "runde_1", "runde_2", "runde_3", "finale"];
  for (const ph of expected) {
    room.setPlayerReady(room.hostPlayerIdx, true);
    assert.strictEqual(room.phase, ph, `Erwartete Phase ${ph}, war ${room.phase}`);
  }

  // Im Finale haben alle 4 Bots schon abgestimmt -> Host-Stimme triggert sofort reveal!
  assert.strictEqual(Object.keys(room.votes).length, 4);
  room.submitVote(room.hostPlayerIdx, {
    culpritIdx: game.culpritPlayerIdx,
    geg: game.crimeFacts.geg,
    motiv: game.crimeFacts.motiv,
  });
  assert.strictEqual(room.phase, "reveal");
  assert.ok(room.revealPacket && room.revealPacket.culpritName);
});

console.log(`\nErgebnis: ${passed} Tests bestanden.\n`);
