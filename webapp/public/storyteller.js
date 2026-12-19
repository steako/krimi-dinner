(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.KRIMI_STORYTELLER = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const GEMINI_MODEL_CONFIG = {
    "gemini-3.5-flash-lite": {
      freeTier: true,
      levels: ["MINIMAL", "LOW", "MEDIUM", "HIGH"],
      fallbackForMinimal: "MINIMAL",
      label: "gemini-3.5-flash-lite (Schnellstes Free-Tier · Empfohlen)",
    },
    "gemini-4-hydrogen": {
      freeTier: true,
      levels: ["LOW", "MEDIUM", "HIGH", "XHIGH"],
      fallbackForMinimal: "LOW",
      label: "gemini-4-hydrogen (Hohe Qualität · Free Tier)",
    },
    "gemini-3.8-flash": {
      freeTier: true,
      levels: ["LOW", "MEDIUM", "HIGH"],
      fallbackForMinimal: "LOW",
      label: "gemini-3.8-flash (Free Tier)",
    },
    "gemini-4-neon": {
      freeTier: false,
      levels: ["LOW", "MEDIUM", "HIGH", "XHIGH"],
      fallbackForMinimal: "LOW",
      label: "gemini-4-neon (Nur Paid Tier)",
    },
  };

  const FREE_TIER_FALLBACK_ORDER = [
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-4-hydrogen",
  ];

  function sanitizeErrorText(str) {
    return String(str || "")
      .replace(/([?&]key=)[^&\s"']+/gi, "$1***")
      .replace(/AIza[0-9A-Za-z_-]{10,}/g, "AIza***");
  }

  function buildGeminiPayload(model, prompt, thinkingMode, includeThoughts, jsonMode) {
    const cfg = GEMINI_MODEL_CONFIG[model] || {
      freeTier: true,
      levels: ["LOW", "MEDIUM", "HIGH"],
      fallbackForMinimal: "LOW",
    };

    const generationConfig = {
      maxOutputTokens: 16384,
    };
    if (jsonMode) {
      generationConfig.responseMimeType = "application/json";
    }

    let resolvedLevel = null;
    let mappedNote = null;
    if (thinkingMode === "minimal") {
      resolvedLevel = cfg.fallbackForMinimal;
      if (resolvedLevel !== "MINIMAL") {
        mappedNote = `${model} unterstützt kein MINIMAL -> automatisch auf ${resolvedLevel} umgestellt`;
      }
    } else if (thinkingMode === "low" || thinkingMode === "medium" || thinkingMode === "high") {
      resolvedLevel = thinkingMode.toUpperCase();
    }

    if (resolvedLevel || includeThoughts) {
      generationConfig.thinkingConfig = {};
      if (resolvedLevel) generationConfig.thinkingConfig.thinkingLevel = resolvedLevel;
      if (includeThoughts) generationConfig.thinkingConfig.includeThoughts = true;
    }

    return {
      payload: {
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig,
      },
      resolvedLevel,
      mappedNote,
    };
  }

  function buildEnrichmentPrompt(game, customTheme) {
    const isFamily = game.profileId === "familie";
    const toneDesc = isFamily
      ? "gewaltfrei, witzig, kind- und familientauglich (ab 8–10 Jahren), KEIN Mord/Blut"
      : "elegant, spannend, wie ein klassisches Krimi-Dinner für Erwachsene (ab 14 Jahren), atmosphärisch und nicht übermäßig brutal";

    const cluesMap = {};
    for (const c of game.allClues) {
      cluesMap[c.id] = c.text;
    }

    const cast = game.players.map((p) => ({
      idx: p.playerIdx,
      name: p.name,
      role: p.role,
      vibe: p.vibe,
      backstory: p.backstory || p.vibe,
    }));

    const payload = {
      setting: game.scenario.title,
      wunsch_thema: customTheme || null,
      victim_is_player: game.victimMode === "player",
      victim_name: game.victimDisplay.name,
      cast,
      orte: game.scenario.orte,
      zeitfenster: game.scenario.zeitfenster,
      zugaenge: game.scenario.zugaenge || [],
      gegenstaende: game.scenario.gegenstaende,
      spuren: game.scenario.spuren || [],
      motive: game.scenario.motive,
      alibis: game.scenario.alibis || [],
      hinweise_exact: cluesMap,
    };

    return `Du bist Autor*in für ein interaktives Krimi-Dinner ohne Spielleiter.
Tonalität: ${toneDesc}.

Du erhältst einen mathematisch geprüften Fall als JSON. Veredle die Texte atmosphärisch, OHNE die Logik, Namen, Orte, Zeiten, Gegenstände oder Motive zu verändern!

GIB AUSSCHLIESSLICH VALIDES JSON IN EXAKT DIESEM SCHEMA ZURÜCK:
{
  "title": "Packender Titel (max 8 Wörter)",
  "subtitle": "1 kurzer Untertitel",
  "settingSummary": "2–3 atmosphärische Sätze zur Einstimmung (KEINE Indizien verraten!)",
  "crimeIntro": "2–3 spannende Sätze zum Moment der Tat (KEINEN Täter verraten!)",
  "victimBio": "1–2 Sätze über das Opfer",
  "characters": [
    { "idx": 0, "intro": "2 kurze Sätze Charakter-Intro für genau diese Person (KEINE Fremdgeheimnisse, KEINE Täter-Spoiler!)" }
  ],
  "clues": {
    "C1": "Atmosphärisch umformulierter Satz mit IDENTISCHEM Wahrheitsgehalt!"
  }
}

STRENGE LOGIK-REGELN:
- Jeder Eintrag aus \`hinweise_exact\` (jede ID) MUSS in \`clues\` exakt wieder vorkommen.
- Verändere niemals Verneinungen ("NICHT", "weder ... noch", "Niemand", "mindestens eine/r").
- Nenne in einem Hinweis KEINE zusätzlichen Personen, Orte, Zeiten, Gegenstände oder Motive, die im Original-Satz nicht vorkommen.
- Behalte exakte Namen, Raum-, Zeit-, Gegenstands- und Motivbezeichnungen bei (keine Synonyme).
- Rechne das Rätsel NICHT nach und verrate niemals, wer schuldig ist!

INPUT-JSON:
${JSON.stringify(payload)}`;
  }

  function validateStoryOverlay(overlay, game) {
    if (!overlay || typeof overlay !== "object") {
      return { ok: false, reason: "Antwort ist kein JSON-Objekt." };
    }
    const cluesOut = {};
    const srcClues = overlay.clues && typeof overlay.clues === "object" ? overlay.clues : {};
    let acceptedClues = 0;
    let fallbackClues = 0;

    for (const c of game.allClues) {
      const candidate = typeof srcClues[c.id] === "string" ? srcClues[c.id].trim() : "";
      // Sicherheitsprüfung: keine leeren Texte, Verneinungen müssen erhalten bleiben
      const origNeg = /\b(NICHT|weder|niemand|unterschiedlich)\b/i.test(c.text);
      const candNeg = /\b(nicht|kein|keine|keinen|keiner|weder|niemand|nie|nirgend|unterschiedlich|ander)\b/i.test(candidate);
      if (candidate.length >= 12 && (!origNeg || candNeg)) {
        cluesOut[c.id] = candidate;
        acceptedClues++;
      } else {
        cluesOut[c.id] = c.text;
        fallbackClues++;
      }
    }

    const charsOut = {};
    if (Array.isArray(overlay.characters)) {
      for (const ch of overlay.characters) {
        if (ch && typeof ch.idx === "number" && typeof ch.intro === "string" && ch.intro.trim()) {
          charsOut[ch.idx] = { intro: ch.intro.trim() };
        }
      }
    }

    return {
      ok: true,
      acceptedClues,
      fallbackClues,
      overlay: {
        title: typeof overlay.title === "string" && overlay.title.trim() ? overlay.title.trim() : game.scenario.title,
        subtitle: typeof overlay.subtitle === "string" && overlay.subtitle.trim() ? overlay.subtitle.trim() : game.scenario.subtitle,
        settingSummary:
          typeof overlay.settingSummary === "string" && overlay.settingSummary.trim()
            ? overlay.settingSummary.trim()
            : game.scenario.settingSummary,
        crimeIntro:
          typeof overlay.crimeIntro === "string" && overlay.crimeIntro.trim()
            ? overlay.crimeIntro.trim()
            : game.scenario.crimeIntro,
        victimBio:
          typeof overlay.victimBio === "string" && overlay.victimBio.trim()
            ? overlay.victimBio.trim()
            : game.victimDisplay.bio,
        characters: charsOut,
        clues: cluesOut,
      },
    };
  }

  function extractJsonObject(rawText) {
    const cleaned = String(rawText || "").trim();
    try {
      return JSON.parse(cleaned);
    } catch (_) {}
    const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) {
      return JSON.parse(fence[1].trim());
    }
    const first = cleaned.indexOf("{");
    const last = cleaned.lastIndexOf("}");
    if (first >= 0 && last > first) {
      return JSON.parse(cleaned.slice(first, last + 1));
    }
    throw new Error("Kein gültiges JSON in der Gemini-Antwort gefunden.");
  }

  function diagnoseGeminiError({ status = 0, message = "", code = "", model = "" }) {
    const cleanMsg = sanitizeErrorText(message);
    if (code === "USER_ABORT") return { title: "Manuell abgebrochen", advice: "Du kannst jederzeit erneut starten oder ohne KI weiterspielen.", retryable: false };
    if (code === "CONNECT_TIMEOUT" || code === "STALL_TIMEOUT" || code === "TOTAL_TIMEOUT") {
      return {
        title: `Zeitüberschreitung bei ${model} (${code})`,
        advice: "Free-Tier-Server antwortet verzögert. Versuche 'gemini-3.5-flash-lite' mit 'Ultraschnell' oder starte einfach mit den sofort bereiten Vorlagen.",
        retryable: true,
      };
    }
    if (status === 429) {
      return { title: "Free-Tier Rate-Limit (HTTP 429)", advice: "Kurz warten oder automatisch auf das nächste Modell ausweichen.", retryable: true };
    }
    if (status === 500 || status === 502 || status === 503 || status === 504) {
      return { title: `Google-Server überlastet (HTTP ${status})`, advice: "Vorübergehender Engpass — Auto-Fallback wird versucht.", retryable: true };
    }
    if (status === 401 || status === 403) {
      return {
        title: `Zugriff verweigert (HTTP ${status})`,
        advice: model === "gemini-4-neon" ? "'gemini-4-neon' ist nur im Paid Tier verfügbar." : "API Key ungültig oder eingeschränkt.",
        retryable: false,
      };
    }
    if (status === 400) {
      return { title: "Ungültige Anfrage (HTTP 400)", advice: cleanMsg || "Parameter wurden abgelehnt.", retryable: false };
    }
    return { title: `Fehler${status ? ` (HTTP ${status})` : ""}`, advice: cleanMsg || "Unbekannter Fehler.", retryable: /failed to fetch|network|load failed/i.test(cleanMsg) };
  }

  async function enrichGameWithGemini({
    apiKey,
    game,
    model = "gemini-3.5-flash-lite",
    thinkingMode = "minimal",
    customTheme = "",
    idleTimeoutSec = 45,
    autoFallback = true,
    onLog = () => {},
    onStatus = () => {},
    signal = null,
  }) {
    if (!apiKey || !apiKey.trim()) {
      throw new Error("Bitte zuerst einen Gemini API Key eingeben.");
    }
    const cleanKey = apiKey.trim();
    const prompt = buildEnrichmentPrompt(game, customTheme);
    const attempts = [{ model, thinking: thinkingMode }];
    if (autoFallback) {
      for (const fb of FREE_TIER_FALLBACK_ORDER) {
        if (fb !== model) {
          attempts.push({ model: fb, thinking: fb === "gemini-3.5-flash-lite" ? "minimal" : "low" });
        }
      }
    }

    const maxAttempts = autoFallback ? Math.min(3, attempts.length) : 1;
    let lastError = null;
    let lastDiag = null;

    for (let i = 0; i < maxAttempts; i++) {
      const att = attempts[i];
      if (i > 0) {
        const waitMs = lastError?.status === 429 ? 2500 : 1200;
        onStatus(`Fallback ${i + 1}/${maxAttempts}: ${att.model}...`);
        onLog(`Auto-Fallback auf ${att.model} (${att.thinking}) nach ${waitMs}ms`, "warn");
        await new Promise((res) => setTimeout(res, waitMs));
      }

      const { payload, resolvedLevel, mappedNote } = buildGeminiPayload(att.model, prompt, att.thinking, false, true);
      if (mappedNote) onLog(mappedNote, "warn");

      const innerCtrl = new AbortController();
      let timeoutCode = "";
      const onExt = () => {
        timeoutCode = "USER_ABORT";
        innerCtrl.abort();
      };
      if (signal) {
        if (signal.aborted) onExt();
        else signal.addEventListener("abort", onExt, { once: true });
      }
      const timer = setTimeout(() => {
        timeoutCode = "CONNECT_TIMEOUT";
        innerCtrl.abort();
      }, idleTimeoutSec * 1000);

      const t0 = performance.now();
      try {
        onStatus(`Veredle Story mit ${att.model} (${resolvedLevel || "DEFAULT"})...`);
        onLog(`POST ${att.model}:generateContent (Prompt: ${prompt.length} Z., Thinking: ${resolvedLevel || "DEFAULT"})`);

        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(att.model)}:generateContent?key=${encodeURIComponent(cleanKey)}`;
        const resp = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: innerCtrl.signal,
        });

        const ms = Math.round(performance.now() - t0);
        onLog(`HTTP ${resp.status} von ${att.model} in ${ms}ms`, resp.ok ? "ok" : "err");

        if (!resp.ok) {
          const txt = await resp.text();
          let msg = `HTTP ${resp.status}`;
          try { msg = JSON.parse(txt)?.error?.message || msg; } catch (_) {}
          const err = new Error(sanitizeErrorText(msg));
          err.status = resp.status;
          throw err;
        }

        const data = await resp.json();
        const rawText = (data?.candidates?.[0]?.content?.parts || [])
          .filter((p) => !p.thought)
          .map((p) => p.text || "")
          .join("");
        const usage = data?.usageMetadata;
        if (usage) {
          onLog(`Tokens: in=${usage.promptTokenCount ?? "?"}, thought=${usage.thoughtsTokenCount ?? 0}, out=${usage.candidatesTokenCount ?? "?"}`, "ok");
        }

        const parsed = extractJsonObject(rawText);
        const validated = validateStoryOverlay(parsed, game);
        if (!validated.ok) throw new Error(validated.reason);

        onLog(`Story validiert: ${validated.acceptedClues} KI-Hinweise übernommen, ${validated.fallbackClues} Original-Vorlagen behalten.`, "ok");
        return { overlay: validated.overlay, modelUsed: att.model, elapsedMs: ms };
      } catch (err) {
        if (timeoutCode) {
          err.code = timeoutCode;
        }
        lastError = err;
        lastDiag = diagnoseGeminiError({ status: err.status || 0, message: err.message, code: err.code || "", model: att.model });
        onLog(`Fehler bei ${att.model}: ${lastDiag.title} — ${lastDiag.advice}`, "err");
        if (!lastDiag.retryable || err.code === "USER_ABORT") break;
      } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onExt);
      }
    }

    const finalErr = new Error(lastDiag ? `${lastDiag.title}: ${lastDiag.advice}` : lastError?.message || "Gemini Fehler");
    finalErr.diagnosis = lastDiag;
    throw finalErr;
  }

  return {
    GEMINI_MODEL_CONFIG,
    FREE_TIER_FALLBACK_ORDER,
    sanitizeErrorText,
    buildGeminiPayload,
    buildEnrichmentPrompt,
    validateStoryOverlay,
    extractJsonObject,
    diagnoseGeminiError,
    enrichGameWithGemini,
  };
});
