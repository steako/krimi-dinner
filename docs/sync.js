(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.KRIMI_SYNC = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const ROOM_PREFIX = "kd-dinner-";
  const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const DEFAULT_ICE_CONFIG = {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:stun2.l.google.com:19302" },
      { urls: "stun:stun.cloudflare.com:3478" },
    ],
  };

  function generateRoomCode(len = 5) {
    let out = "";
    for (let i = 0; i < len; i++) {
      out += CHARS[Math.floor(Math.random() * CHARS.length)];
    }
    return out;
  }

  function generateToken() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return "tok_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  class KrimiHostRoom {
    constructor({ roomCode, game, storyOverlay, onStateChange, onLog, engine }) {
      this.roomCode = roomCode;
      this.game = game;
      this.storyOverlay = storyOverlay || null;
      this.engine = engine;
      this.onStateChange = onStateChange || (() => {});
      this.onLog = onLog || (() => {});

      this.peer = null;
      this.connections = new Map(); // playerIdx -> DataConnection
      this.slots = new Map(); // token -> { playerIdx, nickname, connected, isHost, isBot }
      this.readySet = new Set(); // playerIdx
      this.votes = {}; // playerIdx -> { culpritIdx, geg, motiv }
      this.phase = "lobby"; // lobby | onboarding | vor_der_tat | tat | runde_1 | runde_2 | runde_3 | finale | reveal
      this.hostToken = null;
      this.hostPlayerIdx = -1;
      this.revealPacket = null;
      this.nextSlotCursor = 0;
      this.slotOrder = this._shuffledSlots(game.playerCount, game.seed);
    }

    _shuffledSlots(n, seed) {
      const rng = this.engine.createRng(seed ^ 0x5f3759df);
      const arr = Array.from({ length: n }, (_, i) => i);
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    }

    _allocateSlot(token, nickname, isHost = false, isBot = false) {
      if (this.slots.has(token)) {
        const existing = this.slots.get(token);
        existing.connected = true;
        if (nickname) existing.nickname = nickname;
        return existing;
      }
      if (this.nextSlotCursor >= this.game.playerCount) {
        return null; // Raum voll
      }
      const playerIdx = this.slotOrder[this.nextSlotCursor++];
      const entry = {
        playerIdx,
        nickname: nickname || `Gast ${playerIdx + 1}`,
        connected: true,
        isHost,
        isBot,
      };
      this.slots.set(token, entry);
      return entry;
    }

    _getPublicRoster() {
      const byIdx = new Map();
      for (const s of this.slots.values()) {
        byIdx.set(s.playerIdx, s);
      }
      return Array.from({ length: this.game.playerCount }, (_, i) => {
        const slot = byIdx.get(i);
        return {
          slotNumber: i + 1,
          claimed: !!slot,
          nickname: slot ? slot.nickname : null,
          connected: slot ? slot.connected : false,
          ready: this.readySet.has(i),
          voted: this.votes[i] !== undefined,
          isHost: slot ? slot.isHost : false,
          isBot: slot ? !!slot.isBot : false,
        };
      });
    }

    _buildPhasePayload(targetPlayerIdx) {
      const fullPacket = this.engine.buildPlayerPacket(this.game, targetPlayerIdx, this.storyOverlay);
      // Strenge Anti-Spoiler-Filterung auf Netzwerk-Ebene:
      // Vor "tat": bei Spieler-Opfer noch nicht zeigen, wer das Opfer ist!
      const phaseIdx =
        this.phase === "reveal"
          ? this.engine.PHASES.length
          : this.engine.PHASES.findIndex((p) => p.id === this.phase);
      const tatIdx = 2;
      const r2Idx = 4;
      const r3Idx = 5;

      const filteredCrimeFacts = {};
      if (phaseIdx >= tatIdx) {
        filteredCrimeFacts.ort = fullPacket.crimeFacts.ort;
        filteredCrimeFacts.zeit = fullPacket.crimeFacts.zeit;
      }
      if (phaseIdx >= r2Idx) {
        filteredCrimeFacts.geg = fullPacket.crimeFacts.geg;
      }
      if (phaseIdx >= r3Idx) {
        filteredCrimeFacts.motiv = fullPacket.crimeFacts.motiv;
      }

      const safeVictimInfo =
        this.game.victimMode === "player" && phaseIdx < tatIdx
          ? { name: "Noch geheim", role: "Einer von euch...", bio: "Wartet auf die nächste Phase!", isPlayer: true, hidden: true }
          : fullPacket.victimInfoPublic;

      // Nur Hinweise bis zur aktuellen Runde ausliefern
      const visibleClues = { 1: [], 2: [], 3: [] };
      if (phaseIdx >= 3) visibleClues[1] = fullPacket.myRole.clues[1];
      if (phaseIdx >= 4) visibleClues[2] = fullPacket.myRole.clues[2];
      if (phaseIdx >= 5) visibleClues[3] = fullPacket.myRole.clues[3];

      // Vor "tat" wissen weder Opfer noch Täter-Twist die Opfer-Rolle im Spieler-Opfer-Modus;
      // ownFacts werden für alle erst ab "tat" gezeigt, damit null keinen Hinweis auf das Opfer gibt.
      const safeIsVictim = phaseIdx >= tatIdx ? fullPacket.myRole.isVictim : false;
      const safeOwnFacts = phaseIdx >= tatIdx ? fullPacket.myRole.ownFacts : null;

      return {
        ...fullPacket,
        victimInfoPublic: safeVictimInfo,
        crimeFacts: filteredCrimeFacts,
        myRole: {
          ...fullPacket.myRole,
          isVictim: safeIsVictim,
          ownFacts: safeOwnFacts,
          clues: visibleClues,
        },
        phase: this.phase,
        roster: this._getPublicRoster(),
        readyCount: this.readySet.size,
        totalPlayers: this.game.playerCount,
        votedCount: Object.keys(this.votes).length,
        reveal: this.phase === "reveal" ? this.revealPacket : null,
      };
    }

    registerHostPlayer(token, nickname) {
      this.hostToken = token;
      const slot = this._allocateSlot(token, nickname, true);
      this.hostPlayerIdx = slot.playerIdx;
      this._emitLocalAndBroadcast();
      return slot;
    }

    fillWithTestBots() {
      let added = 0;
      let num = 1;
      while (this.nextSlotCursor < this.game.playerCount) {
        const botToken = `bot_${this.roomCode}_${num}_${Math.random().toString(36).slice(2, 6)}`;
        const botName = `Test-Bot ${num}`;
        num++;
        const slot = this._allocateSlot(botToken, botName, false, true);
        if (!slot) break;
        added++;
      }
      if (added > 0) {
        this.onLog(`${added} Test-Bot(s) hinzugefügt.`, "ok");
        this._syncBotsForPhase();
        this._emitLocalAndBroadcast();
      }
      return added;
    }

    removeTestBots() {
      if (this.phase !== "lobby") return 0;
      const freedIndices = [];
      for (const [tok, s] of Array.from(this.slots.entries())) {
        if (s.isBot) {
          freedIndices.push(s.playerIdx);
          this.readySet.delete(s.playerIdx);
          this.slots.delete(tok);
        }
      }
      if (freedIndices.length > 0) {
        // Put freed player indices back at the tail of slotOrder and rewind cursor
        const remainingClaimed = new Set(Array.from(this.slots.values()).map((s) => s.playerIdx));
        const claimedArr = this.slotOrder.filter((idx) => remainingClaimed.has(idx));
        const openArr = this.slotOrder.filter((idx) => !remainingClaimed.has(idx));
        this.slotOrder = claimedArr.concat(openArr);
        this.nextSlotCursor = claimedArr.length;
        this.onLog(`${freedIndices.length} Test-Bot(s) entfernt.`, "warn");
        this._emitLocalAndBroadcast();
      }
      return freedIndices.length;
    }

    _syncBotsForPhase() {
      const bots = Array.from(this.slots.values()).filter((s) => s.isBot);
      if (bots.length === 0) return;

      if (this.phase === "finale") {
        const validSuspects = this.game.players
          .filter((p) => !p.isVictim)
          .map((p) => p.playerIdx);
        for (const b of bots) {
          if (this.votes[b.playerIdx] === undefined) {
            const culpritIdx = validSuspects[Math.floor(Math.random() * validSuspects.length)];
            const geg = this.game.scenario.gegenstaende[Math.floor(Math.random() * this.game.scenario.gegenstaende.length)];
            const motiv = this.game.scenario.motive[Math.floor(Math.random() * this.game.scenario.motive.length)];
            this.votes[b.playerIdx] = { culpritIdx, geg, motiv };
          }
        }
      } else if (this.phase !== "reveal") {
        for (const b of bots) {
          this.readySet.add(b.playerIdx);
        }
      }
    }

    setHostStoryOverlay(overlay) {
      this.storyOverlay = overlay;
      this._emitLocalAndBroadcast();
    }

    startPeer() {
      return new Promise((resolve, reject) => {
        if (typeof Peer === "undefined") {
          reject(new Error("PeerJS konnte nicht geladen werden (Offline- oder Firewall-Problem)."));
          return;
        }
        const peerId = ROOM_PREFIX + this.roomCode;
        this.onLog(`Starte P2P-Raum ${this.roomCode}...`);
        const peer = new Peer(peerId, { debug: 1, config: DEFAULT_ICE_CONFIG });
        this.peer = peer;

        const openTimeout = setTimeout(() => {
          reject(new Error("Timeout beim Verbinden zum PeerJS-Signaling-Server (20s)."));
        }, 20000);

        peer.on("open", (id) => {
          clearTimeout(openTimeout);
          this.onLog(`Raum bereit! Code: ${this.roomCode} (${id})`, "ok");
          resolve(this.roomCode);
        });

        peer.on("connection", (conn) => {
          this._handleIncomingConn(conn);
        });

        peer.on("error", (err) => {
          clearTimeout(openTimeout);
          this.onLog(`PeerJS Fehler: ${err.type || err.message}`, "err");
          if (err.type === "unavailable-id") {
            reject(new Error("Raumcode bereits vergeben — bitte neuen Code versuchen."));
          } else {
            reject(err);
          }
        });
      });
    }

    _handleIncomingConn(conn) {
      let boundPlayerIdx = null;
      conn.on("data", (msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "JOIN") {
          const slot = this._allocateSlot(msg.token, msg.nickname, false, false);
          if (!slot) {
            conn.send({ type: "ERROR", message: `Dieser Raum ist bereits voll (${this.game.playerCount} Plätze vergeben).` });
            return;
          }
          boundPlayerIdx = slot.playerIdx;
          this.connections.set(boundPlayerIdx, conn);
          this.onLog(`Spieler verbunden: ${slot.nickname} (Rolle #${slot.playerIdx + 1})`, "ok");
          this._emitLocalAndBroadcast();
        } else if (msg.type === "READY" && boundPlayerIdx !== null) {
          this.setPlayerReady(boundPlayerIdx, !!msg.ready);
        } else if (msg.type === "VOTE" && boundPlayerIdx !== null) {
          this.submitVote(boundPlayerIdx, msg.vote);
        } else if (msg.type === "PING") {
          conn.send({ type: "PONG" });
        }
      });

      conn.on("close", () => {
        if (boundPlayerIdx !== null) {
          for (const s of this.slots.values()) {
            if (s.playerIdx === boundPlayerIdx) {
              s.connected = false;
              this.onLog(`Verbindung kurz getrennt: ${s.nickname}`, "warn");
              break;
            }
          }
          this.connections.delete(boundPlayerIdx);
          this._emitLocalAndBroadcast();
        }
      });
    }

    setPlayerReady(playerIdx, ready) {
      if (ready) this.readySet.add(playerIdx);
      else this.readySet.delete(playerIdx);

      // Automatisches Weiterschalten, wenn ALLE Plätze bereit sind!
      const claimedCount = this.slots.size;
      if (this.phase === "lobby") {
        // Im Lobby-Screen starten, wenn alle N Spieler da & bereit sind
        if (claimedCount === this.game.playerCount && this.readySet.size === this.game.playerCount) {
          this.advancePhase();
          return;
        }
      } else if (this.phase !== "finale" && this.phase !== "reveal") {
        if (this.readySet.size === claimedCount && claimedCount === this.game.playerCount) {
          this.advancePhase();
          return;
        }
      }
      this._emitLocalAndBroadcast();
    }

    advancePhase() {
      const order = ["lobby", ...this.engine.PHASES.map((p) => p.id), "reveal"];
      const idx = order.indexOf(this.phase);
      if (idx < order.length - 1) {
        this.phase = order[idx + 1];
        this.readySet.clear();
        if (this.phase === "reveal") {
          this.revealPacket = this.engine.buildRevealPacket(this.game, this.votes);
        } else {
          this._syncBotsForPhase();
        }
        this.onLog(`Neue Phase: ${this.phase}`, "ok");
        this._emitLocalAndBroadcast();
      }
    }

    submitVote(playerIdx, vote) {
      this.votes[playerIdx] = vote;
      if (Object.keys(this.votes).length >= this.game.playerCount && this.phase === "finale") {
        this.phase = "reveal";
        this.revealPacket = this.engine.buildRevealPacket(this.game, this.votes);
        this.onLog("Alle Stimmen eingegangen — Enthüllung!", "ok");
      }
      this._emitLocalAndBroadcast();
    }

    _emitLocalAndBroadcast() {
      // Jedem verbundenen Gast nur SEIN spoilerfreies Paket senden
      for (const [pIdx, conn] of this.connections.entries()) {
        try {
          if (conn && conn.open) {
            conn.send({
              type: "STATE",
              payload: this._buildPhasePayload(pIdx),
            });
          }
        } catch (_) {}
      }
      // Host-UI bekommt ebenfalls NUR das eigene spoilerfreie Paket!
      if (this.hostPlayerIdx >= 0) {
        this.onStateChange(this._buildPhasePayload(this.hostPlayerIdx));
      }
    }

    destroy() {
      try {
        for (const conn of this.connections.values()) conn.close();
        if (this.peer) this.peer.destroy();
      } catch (_) {}
      this.connections.clear();
      this.peer = null;
    }
  }

  class KrimiClientRoom {
    constructor({ roomCode, token, nickname, onStateChange, onError, onLog }) {
      this.roomCode = roomCode.trim().toUpperCase();
      this.token = token;
      this.nickname = nickname;
      this.onStateChange = onStateChange || (() => {});
      this.onError = onError || (() => {});
      this.onLog = onLog || (() => {});
      this.peer = null;
      this.conn = null;
    }

    connect() {
      return new Promise((resolve, reject) => {
        if (typeof Peer === "undefined") {
          reject(new Error("PeerJS nicht verfügbar. Bitte Offline-Seed-Modus nutzen."));
          return;
        }
        this.onLog("Verbinde zum PeerJS-Signaling-Server...");
        const peer = new Peer({ debug: 1, config: DEFAULT_ICE_CONFIG });
        this.peer = peer;
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            this.onLog("Zeitüberschreitung nach 20s (prüfe VPN, Mobilfunk, Privates DNS oder nutze Offline-Modus).", "err");
            reject(new Error("Raum nicht erreichbar (Zeitüberschreitung nach 20s). Prüfe VPN/WLAN/Raumcode oder nutze den Offline-Modus."));
          }
        }, 20000);

        peer.on("open", (myId) => {
          const hostId = ROOM_PREFIX + this.roomCode;
          this.onLog(`Signaling OK (${myId.slice(0, 8)}…). Suche Raum ${this.roomCode}...`, "ok");
          const conn = peer.connect(hostId, { reliable: true });
          this.conn = conn;

          if (conn.peerConnection && conn.peerConnection.addEventListener) {
            conn.peerConnection.addEventListener("iceconnectionstatechange", () => {
              const ice = conn.peerConnection.iceConnectionState;
              this.onLog(`WebRTC ICE-Status: ${ice}`, ice === "failed" || ice === "disconnected" ? "warn" : "info");
            });
          }

          conn.on("open", () => {
            this.onLog("P2P-Datenkanal offen — sende JOIN...", "ok");
            conn.send({ type: "JOIN", token: this.token, nickname: this.nickname });
          });

          conn.on("error", (err) => {
            this.onLog(`Datenkanal-Fehler: ${err.type || err.message || err}`, "err");
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              reject(new Error(`WebRTC-Verbindungsfehler: ${err.message || err}`));
            }
          });

          conn.on("data", (msg) => {
            if (!msg || typeof msg !== "object") return;
            if (msg.type === "STATE") {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                this.onLog("Rollenpaket vom Host empfangen!", "ok");
                resolve(msg.payload);
              }
              this.onStateChange(msg.payload);
            } else if (msg.type === "ERROR") {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                reject(new Error(msg.message));
              }
              this.onError(msg.message);
            }
          });

          conn.on("close", () => {
            this.onLog("Verbindung zum Raum unterbrochen.", "warn");
            this.onError("Verbindung kurz getrennt — Seite neu laden zum Wiederverbinden.");
          });
        });

        peer.on("error", (err) => {
          this.onLog(`PeerJS Fehler: ${err.type || err.message || err}`, "err");
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error(err.type === "peer-unavailable" ? `Raum „${this.roomCode}“ wurde nicht gefunden.` : err.message || String(err)));
          }
          this.onError(err.message || String(err));
        });
      });
    }

    sendReady(ready) {
      if (this.conn && this.conn.open) {
        this.conn.send({ type: "READY", ready });
      }
    }

    sendVote(vote) {
      if (this.conn && this.conn.open) {
        this.conn.send({ type: "VOTE", vote });
      }
    }

    destroy() {
      try {
        if (this.conn) this.conn.close();
        if (this.peer) this.peer.destroy();
      } catch (_) {}
      this.conn = null;
      this.peer = null;
    }
  }

  return {
    generateRoomCode,
    generateToken,
    KrimiHostRoom,
    KrimiClientRoom,
  };
});
