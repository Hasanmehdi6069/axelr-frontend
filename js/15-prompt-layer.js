// js/15-prompt-layer.js — Axelr outbound prompt layer (production)
// Single replacement for 15-cognitive.js + 16-shrinker.js + 17-personas.js.
// Those three were one pipeline: profile memory and persona compose the
// outbound instruction, shrinker minifies fenced code in the prompt.
// All pure client, no DOM, same window.Axelr surface and storage keys:
//   Axelr.CognitiveLayer, Axelr.TokenShrinker, Axelr.Personas
// Load at the old 15 position; delete the 16 and 17 script tags.
//
// Behaviour changes (deliberate):
// - Shrinker is string-aware. Regex comment stripping corrupted string
//   literals containing //, /* */, # or CSS content. It also silently
//   truncated prompts at 40k chars mid-fence; it never truncates now.
// - Cognitive header claimed CompressionStream persistence that was
//   never implemented; claim removed, addEntry (claimed, missing) added.
// - Persona create/update/remove reported success even when the
//   localStorage write failed; they now return null/false on failure.
(function () {
    "use strict";
    window.Axelr = window.Axelr || {};
    if (window.Axelr.__promptLayerFinal) return;
    window.Axelr.__promptLayerFinal = true;

    // ── Shared storage helpers ───────────────────────────────────────
    function lsGet(key) {
        try { return localStorage.getItem(key); } catch (_) { return null; }
    }
    function lsSet(key, value) {
        try { localStorage.setItem(key, value); return true; }
        catch (_) { return false; }
    }
    function lsRemove(key) {
        try { localStorage.removeItem(key); } catch (_) {}
    }

    /* ════════════════ Cognitive profile (was 15) ════════════════ */
    const COG_KEY = "axelr_cognitive_profile_v2";
    const COG_LEGACY_KEY = "axelr_cognitive_profile_v1";
    const MAX_PROFILE_CHARS = 4096;
    const OBSERVE_COOLDOWN_MS = 5000;
    const MAX_ITEMS_PER_CATEGORY = 8;
    const STALE_MS = 30 * 24 * 60 * 60 * 1000;
    const CATEGORIES = ["role", "stack", "language", "style", "constraint", "domain"];

    const PII_PATTERNS = [
        /[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}/i,
        /(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/,
        /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/,
        /\bsk-[A-Za-z0-9_\-]{20,}\b/,                    // OpenAI-style keys
        /\bBearer\s+[A-Za-z0-9._\-]{16,}\b/i,
        /\bAKIA[0-9A-Z]{16}\b/,
        /\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
        /\bxox[baprs]-[0-9A-Za-z\-]{10,}\b/,
        /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
        /\b(?:password|passwd|api[_-]?key|secret)\s*[:=]\s*\S+/i,
        /\b(?:\d[ -]?){13,19}\b/,                        // card-like digit runs
    ];
    function containsPII(text) {
        if (!text) return false;
        for (const rx of PII_PATTERNS) if (rx.test(text)) return true;
        return false;
    }

    const KNOWN_LANGUAGES = new Set([
        "english", "hindi", "spanish", "french", "german", "portuguese",
        "italian", "dutch", "russian", "japanese", "korean", "chinese",
        "arabic", "urdu", "bengali", "tamil", "telugu", "marathi",
        "gujarati", "punjabi", "kannada", "malayalam", "turkish",
        "polish", "ukrainian", "vietnamese", "thai", "indonesian",
    ]);
    const ROLE_STOPWORDS = new Set([
        "bit", "result", "matter", "fact", "general", "particular",
        "student of", "fan", "beginner", "newbie",
    ]);

    const RULES = [
        { category: "role",
          pattern: /\b(?:i(?:'m| am)|as)\s+(?:a|an)\s+([a-z][a-z\s]{2,30}?)(?:\.|,|\s+(?:who|that|and|who's)\b|$)/i,
          extract: (m) => normalize(m[1]),
          valid: (v) => !ROLE_STOPWORDS.has(v) && !/^(bit|result|matter)\b/.test(v) },
        { category: "stack",
          pattern: /\bi (?:prefer|use|like|work with|write)\s+(?:in\s+|using\s+|with\s+)?([A-Za-z][A-Za-z0-9.+#\s\-]{1,40}?)(?:\.|,|$|\s+(?:for|when)\b)/i,
          extract: (m) => normalize(m[1]) },
        { category: "language",
          pattern: /\b(?:respond|answer|reply|write)\s+(?:in|using)\s+([A-Za-z][A-Za-z\s]{2,30}?)(?:\.|,|$)/i,
          extract: (m) => normalize(m[1]),
          // "write in the morning" is not a language preference.
          valid: (v) => KNOWN_LANGUAGES.has(v) },
        { category: "style",
          pattern: /\b(?:keep|make|be|write)\s+(?:it\s+)?(concise|brief|detailed|thorough|formal|casual|technical|simple|minimal)(?:\.|,|$)/i,
          extract: (m) => normalize(m[1]) },
        { category: "constraint",
          pattern: /\b(?:always|never)\s+([a-z][a-z\s\-]{3,60}?)(?:\.|,|$)/i,
          extract: (m) => normalize(m[0]) },
        { category: "domain",
          pattern: /\bi (?:work|specialize|focus)\s+(?:in|on)\s+([A-Za-z][A-Za-z\s\-]{2,40}?)(?:\.|,|$)/i,
          extract: (m) => normalize(m[1]) },
    ];

    function normalize(s) {
        return String(s || "").trim().toLowerCase()
            .replace(/\s+/g, " ").slice(0, 60);
    }

    function emptyProfile() {
        const entries = {};
        for (const cat of CATEGORIES) entries[cat] = [];
        return { v: 2, updatedAt: 0, entries };
    }

    // Stored data is untrusted: sanitize shape instead of crashing
    // later in save/render on a non-array category or bad entry.
    function sanitizeProfile(p) {
        const out = emptyProfile();
        if (!p || typeof p !== "object" || !p.entries) return out;
        out.updatedAt = typeof p.updatedAt === "number" ? p.updatedAt : 0;
        for (const cat of CATEGORIES) {
            const list = Array.isArray(p.entries[cat]) ? p.entries[cat] : [];
            out.entries[cat] = list
                .filter(e => e && typeof e.v === "string" && e.v)
                .map(e => ({ v: e.v.slice(0, 60),
                             ts: typeof e.ts === "number" ? e.ts : 0 }))
                .slice(0, MAX_ITEMS_PER_CATEGORY);
        }
        return out;
    }

    function loadProfile() {
        const raw = lsGet(COG_KEY);
        if (raw) {
            try {
                const p = JSON.parse(raw);
                if (p && p.v === 2) return sanitizeProfile(p);
            } catch (_) {}
        }
        const legacy = lsGet(COG_LEGACY_KEY);
        if (legacy) {
            try {
                const old = JSON.parse(legacy);
                const p = emptyProfile();
                for (const cat of CATEGORIES) {
                    if (Array.isArray(old[cat])) {
                        p.entries[cat] = old[cat]
                            .filter(v => typeof v === "string")
                            .map(v => ({ v: normalize(v), ts: Date.now() }));
                    }
                }
                lsRemove(COG_LEGACY_KEY);
                saveProfile(p);
                return p;
            } catch (_) {}
        }
        return emptyProfile();
    }

    function saveProfile(p) {
        p.updatedAt = Date.now();
        for (const cat of CATEGORIES) {
            p.entries[cat].sort((a, b) => b.ts - a.ts);
            if (p.entries[cat].length > MAX_ITEMS_PER_CATEGORY) {
                p.entries[cat] = p.entries[cat].slice(0, MAX_ITEMS_PER_CATEGORY);
            }
        }
        let serialized = JSON.stringify(p);
        while (serialized.length > MAX_PROFILE_CHARS) {
            let oldest = null;
            for (const cat of CATEGORIES) {
                for (const e of p.entries[cat]) {
                    if (!oldest || e.ts < oldest.e.ts) oldest = { cat, e };
                }
            }
            if (!oldest) break;
            const list = p.entries[oldest.cat];
            list.splice(list.indexOf(oldest.e), 1);
            serialized = JSON.stringify(p);
        }
        return lsSet(COG_KEY, serialized);
    }

    function pruneStale(p) {
        const cutoff = Date.now() - STALE_MS;
        let changed = false;
        for (const cat of CATEGORIES) {
            const before = p.entries[cat].length;
            p.entries[cat] = p.entries[cat].filter(e => e.ts >= cutoff);
            if (p.entries[cat].length !== before) changed = true;
        }
        return changed;
    }

    let lastObserved = { text: "", ts: 0 };

    function observe(text) {
        if (!text || typeof text !== "string") return false;
        // Scan the head of long messages instead of ignoring them.
        const trimmed = text.trim().slice(0, 2000);
        if (trimmed.length < 4) return false;
        if (trimmed === lastObserved.text
            && Date.now() - lastObserved.ts < OBSERVE_COOLDOWN_MS) return false;

        const p = loadProfile();
        let changed = false;
        for (const rule of RULES) {
            const m = rule.pattern.exec(trimmed);
            if (!m) continue;
            const value = rule.extract(m);
            if (!value || value.length < 2) continue;
            if (rule.valid && !rule.valid(value)) continue;
            if (containsPII(value) || containsPII(m[0])) continue;
            const list = p.entries[rule.category];
            const existing = list.find(e => e.v === value);
            if (existing) existing.ts = Date.now();
            else list.push({ v: value, ts: Date.now() });
            changed = true;
        }
        if (changed) {
            pruneStale(p);
            saveProfile(p);
        }
        lastObserved = { text: trimmed, ts: Date.now() };
        return changed;
    }

    function addEntry(category, value) {
        if (!CATEGORIES.includes(category)) return false;
        const v = normalize(value);
        if (!v || v.length < 2 || containsPII(v)) return false;
        const p = loadProfile();
        const existing = p.entries[category].find(e => e.v === v);
        if (existing) existing.ts = Date.now();
        else p.entries[category].push({ v, ts: Date.now() });
        return saveProfile(p);
    }

    function renderContextBlock() {
        const p = loadProfile();
        // Stale entries must not render forever just because nothing
        // new was observed; prune on read too.
        if (pruneStale(p)) saveProfile(p);
        const lines = [];
        for (const cat of CATEGORIES) {
            const list = p.entries[cat];
            if (!list.length) continue;
            const values = list.slice()
                .sort((a, b) => b.ts - a.ts)
                .map(e => e.v)
                .slice(0, MAX_ITEMS_PER_CATEGORY);
            lines.push(`${cat === "stack" ? "prefers" : cat}: ${values.join(", ")}`);
        }
        if (!lines.length) return "";
        return (
            "<user_state_profile>\n" +
            "Durable preferences inferred from prior messages in this browser. " +
            "Respect these unless the current request overrides them.\n" +
            lines.join("\n") + "\n" +
            "</user_state_profile>"
        );
    }

    function listEntries() {
        const p = loadProfile();
        const out = [];
        for (const cat of CATEGORIES) {
            for (const e of p.entries[cat]) {
                out.push({ category: cat, value: e.v, ts: e.ts });
            }
        }
        return out;
    }

    function removeEntry(category, value) {
        if (!CATEGORIES.includes(category)) return false;
        const p = loadProfile();
        const before = p.entries[category].length;
        const target = normalize(value);
        p.entries[category] = p.entries[category]
            .filter(e => e.v !== value && e.v !== target);
        if (p.entries[category].length !== before) return saveProfile(p);
        return false;
    }

    function clearProfile() {
        lsRemove(COG_KEY);
        lsRemove(COG_LEGACY_KEY);
    }

    window.Axelr.CognitiveLayer = {
        observe, addEntry, renderContextBlock, listEntries,
        removeEntry, loadProfile, clearProfile, containsPII,
        STORAGE_KEY: COG_KEY, MAX_ITEMS_PER_CATEGORY,
    };

    /* ════════════════ Token shrinker (was 16) ════════════════
       String-aware scanners. Regex stripping corrupted literals:
       slashes or hash marks inside JS/Py/CSS string literals.
       Only comments outside strings are removed; no whitespace
       collapsing inside literals; output is never truncated. */
    const MIN_BLOCK_CHARS_TO_SHRINK = 2000;

    function shrinkJS(code) {
        let out = "", i = 0;
        const n = code.length;
        let prevSignificant = "";   // last non-space char emitted
        let prevWord = "";
        const regexAllowedAfter = "(,=:[!&|?{};+-*%<>^~";
        const regexKeywords = new Set(["return", "typeof", "case", "in",
            "of", "new", "delete", "void", "instanceof", "do", "else"]);
        while (i < n) {
            const ch = code[i], next = code[i + 1] || "";
            if (ch === "/" && next === "/") {
                while (i < n && code[i] !== "\n") i++;
                continue;
            }
            if (ch === "/" && next === "*") {
                i += 2;
                while (i < n && !(code[i] === "*" && code[i + 1] === "/")) i++;
                i = Math.min(n, i + 2);
                if (/[\w$]/.test(prevSignificant) && /[\w$]/.test(code[i] || "")) {
                    out += " ";
                }
                continue;
            }
            if (ch === '"' || ch === "'" || ch === "`") {
                const quote = ch;
                let depth = 0; // ${ } nesting inside template literals
                out += ch; i++;
                while (i < n) {
                    const c = code[i];
                    out += c; i++;
                    if (c === "\\") { if (i < n) { out += code[i]; i++; } continue; }
                    if (quote === "`" && c === "$" && code[i] === "{") {
                        out += "{"; i++; depth++; continue;
                    }
                    if (quote === "`" && depth > 0) {
                        if (c === "{") depth++;
                        else if (c === "}") depth--;
                        continue;
                    }
                    if (c === quote) break;
                    if (quote !== "`" && c === "\n") break; // unterminated
                }
                prevSignificant = quote; prevWord = "";
                continue;
            }
            if (ch === "/" && (prevSignificant === "" ||
                    regexAllowedAfter.includes(prevSignificant) ||
                    regexKeywords.has(prevWord))) {
                // Regex literal: copy verbatim incl. character classes.
                out += ch; i++;
                let inClass = false;
                while (i < n) {
                    const c = code[i];
                    out += c; i++;
                    if (c === "\\") { if (i < n) { out += code[i]; i++; } continue; }
                    if (c === "[") inClass = true;
                    else if (c === "]") inClass = false;
                    else if (c === "/" && !inClass) break;
                    else if (c === "\n") break;
                }
                while (i < n && /[a-z]/i.test(code[i])) { out += code[i]; i++; }
                prevSignificant = "/"; prevWord = "";
                continue;
            }
            out += ch; i++;
            if (!/\s/.test(ch)) {
                prevSignificant = ch;
                prevWord = /[\w$]/.test(ch) ? prevWord + ch : "";
            }
        }
        return out.trim();
    }

    function shrinkPy(code) {
        let out = "", i = 0;
        const n = code.length;
        while (i < n) {
            const ch = code[i];
            if (ch === "#") {
                while (i < n && code[i] !== "\n") i++;
                continue;
            }
            if (ch === '"' || ch === "'") {
                const triple = code.startsWith(ch.repeat(3), i);
                const delim = triple ? ch.repeat(3) : ch;
                out += delim; i += delim.length;
                while (i < n) {
                    if (code[i] === "\\") {
                        out += code.slice(i, i + 2); i += 2; continue;
                    }
                    if (code.startsWith(delim, i)) {
                        out += delim; i += delim.length; break;
                    }
                    if (!triple && code[i] === "\n") break;
                    out += code[i]; i++;
                }
                continue;
            }
            out += ch; i++;
        }
        // Docstrings are kept: removing them changes __doc__ semantics.
        return out.replace(/\n{3,}/g, "\n\n").trim();
    }

    function shrinkJSON(code) {
        try { return JSON.stringify(JSON.parse(code)); }
        catch (_) { return code; }
    }

    function shrinkCSS(code) {
        let out = "", i = 0;
        const n = code.length;
        let pendingSpace = false;
        function emit(s) {
            if (pendingSpace && out && !/[{;:,]$/.test(out) &&
                    !/^[};,]/.test(s)) {
                out += " ";
            }
            pendingSpace = false;
            out += s;
        }
        while (i < n) {
            const ch = code[i], next = code[i + 1] || "";
            if (ch === "/" && next === "*") {
                i += 2;
                while (i < n && !(code[i] === "*" && code[i + 1] === "/")) i++;
                i = Math.min(n, i + 2);
                pendingSpace = true;
                continue;
            }
            if (ch === '"' || ch === "'") {
                let j = i + 1;
                while (j < n) {
                    if (code[j] === "\\") { j += 2; continue; }
                    if (code[j] === ch) { j++; break; }
                    j++;
                }
                emit(code.slice(i, j));
                i = j;
                continue;
            }
            if (/\s/.test(ch)) { pendingSpace = true; i++; continue; }
            // Space before ':' is kept: "a :hover" != "a:hover".
            // calc() spacing around + and - is preserved by emit().
            emit(ch);
            i++;
        }
        return out.trim();
    }

    function shrinkHTML(code) {
        return code.replace(/<!--[\s\S]*?-->/g, "").trim();
    }

    function shrinkFencedBlock(lang, body) {
        const l = (lang || "").toLowerCase();
        if (body.length < MIN_BLOCK_CHARS_TO_SHRINK) return body;
        let out = body;
        try {
            if (["javascript", "js", "typescript", "ts", "tsx", "jsx"].includes(l)) out = shrinkJS(body);
            else if (l === "python" || l === "py") out = shrinkPy(body);
            else if (l === "json") out = shrinkJSON(body);
            else if (l === "css") out = shrinkCSS(body);
            else if (l === "html") out = shrinkHTML(body);
        } catch (_) { out = body; }
        return out.length < body.length ? out : body;
    }

    const FENCE_RE = /^(```|~~~)([^\n\r]*)\r?\n([\s\S]*?)^\1[ \t]*\r?$/gm;
    function shrinkPrompt(prompt) {
        if (!prompt || prompt.length < MIN_BLOCK_CHARS_TO_SHRINK) return prompt;
        // Never truncate: silently slicing at a byte cap dropped the
        // tail of the user's prompt mid-fence. Caller decides limits.
        return prompt.replace(FENCE_RE, (full, fence, info, body) => {
            const lang = info.trim().split(/\s+/)[0] || "";
            const shrunk = shrinkFencedBlock(lang, body);
            return fence + info + "\n" + shrunk + "\n" + fence;
        });
    }

    window.Axelr.TokenShrinker = { shrinkPrompt, shrinkFencedBlock };

    /* ════════════════ Persona store (was 17) ════════════════ */
    const PERSONA_STORE_KEY = "axelr_personas_v1";
    const PERSONA_DEFAULT_KEY = "axelr_default_persona_id";
    const MAX_PERSONAS = 50;
    const MAX_NAME = 60;
    const MAX_PROMPT = 4000;
    const MAX_MODIFIER = 200;

    function sanitizePersona(p) {
        if (!p || typeof p !== "object" || typeof p.id !== "string" || !p.id) {
            return null;
        }
        return {
            id: p.id,
            name: String(p.name || "Untitled").slice(0, MAX_NAME),
            base: String(p.base || "engineer").slice(0, 40),
            modifiers: Array.isArray(p.modifiers)
                ? p.modifiers.filter(m => typeof m === "string")
                    .map(m => m.slice(0, MAX_MODIFIER)).slice(0, 8)
                : [],
            systemPrompt: String(p.systemPrompt || "").slice(0, MAX_PROMPT),
            updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : 0,
        };
    }

    function loadPersonas() {
        const raw = lsGet(PERSONA_STORE_KEY);
        if (!raw) return [];
        try {
            const arr = JSON.parse(raw);
            if (!Array.isArray(arr)) return [];
            return arr.map(sanitizePersona).filter(Boolean)
                .slice(0, MAX_PERSONAS);
        } catch (_) { return []; }
    }

    function savePersonas(list) {
        return lsSet(PERSONA_STORE_KEY,
            JSON.stringify(list.slice(0, MAX_PERSONAS)));
    }

    function newPersonaId() {
        const rand = (window.crypto && crypto.randomUUID)
            ? crypto.randomUUID().slice(0, 8)
            : Math.random().toString(36).slice(2, 8);
        return "p_" + Date.now().toString(36) + rand;
    }

    function cleanModifiers(modifiers, fallback) {
        if (!Array.isArray(modifiers)) return fallback;
        return modifiers.filter(m => typeof m === "string")
            .map(m => m.trim().slice(0, MAX_MODIFIER)).filter(Boolean)
            .slice(0, 8);
    }

    function createPersona({ name, base = "engineer", modifiers = [],
                             systemPrompt = "" } = {}) {
        if (!name || typeof name !== "string" || !name.trim()) return null;
        const list = loadPersonas();
        if (list.length >= MAX_PERSONAS) return null;
        const persona = {
            id: newPersonaId(),
            name: name.trim().slice(0, MAX_NAME),
            base: String(base || "engineer").slice(0, 40),
            modifiers: cleanModifiers(modifiers, []),
            systemPrompt: String(systemPrompt || "").slice(0, MAX_PROMPT),
            updatedAt: Date.now(),
        };
        list.push(persona);
        // Report failure honestly instead of returning a persona that
        // was never persisted (quota exceeded).
        return savePersonas(list) ? persona : null;
    }

    function updatePersona(id, patch) {
        if (!patch || typeof patch !== "object") patch = {};
        const list = loadPersonas();
        const idx = list.findIndex(p => p.id === id);
        if (idx === -1) return null;
        const cur = list[idx];
        const next = {
            ...cur,
            name: patch.name !== undefined
                ? String(patch.name).trim().slice(0, MAX_NAME) || cur.name
                : cur.name,
            base: patch.base !== undefined
                ? String(patch.base).slice(0, 40) : cur.base,
            modifiers: patch.modifiers !== undefined
                ? cleanModifiers(patch.modifiers, cur.modifiers)
                : cur.modifiers,
            systemPrompt: patch.systemPrompt !== undefined
                ? String(patch.systemPrompt).slice(0, MAX_PROMPT)
                : cur.systemPrompt,
            updatedAt: Date.now(),
        };
        list[idx] = next;
        return savePersonas(list) ? next : null;
    }

    function removePersona(id) {
        const list = loadPersonas();
        const filtered = list.filter(p => p.id !== id);
        if (filtered.length === list.length) return false;
        if (!savePersonas(filtered)) return false;
        if (getDefaultId() === id) setDefaultId(null);
        return true;
    }

    function getPersona(id) {
        return loadPersonas().find(p => p.id === id) || null;
    }
    function listPersonas() { return loadPersonas(); }

    function getDefaultId() { return lsGet(PERSONA_DEFAULT_KEY) || null; }
    function setDefaultId(id) {
        if (!id) { lsRemove(PERSONA_DEFAULT_KEY); return true; }
        if (!getPersona(id)) return false; // no dangling default
        return lsSet(PERSONA_DEFAULT_KEY, id);
    }

    const BASE_PREAMBLE = {
        engineer: "You are a senior software engineer.",
        designer: "You are a senior UI/UX designer.",
        analyst: "You are a senior data analyst.",
        writer: "You are a professional technical writer.",
        researcher: "You are a careful researcher.",
    };

    function composeSystemPrompt(persona) {
        const p = sanitizePersona(persona);
        if (!p) return "";
        const parts = [BASE_PREAMBLE[p.base] || BASE_PREAMBLE.engineer];
        if (p.modifiers.length) {
            parts.push("Active directives: " + p.modifiers.join("; ") + ".");
        }
        if (p.systemPrompt) parts.push(p.systemPrompt);
        return parts.join("\n\n");
    }

    function applyToRequest() {
        const id = getDefaultId();
        if (!id) return "";
        return composeSystemPrompt(getPersona(id));
    }

    window.Axelr.Personas = {
        create: createPersona, update: updatePersona,
        remove: removePersona, get: getPersona, list: listPersonas,
        getDefaultId, setDefaultId, composeSystemPrompt, applyToRequest,
    };
})();
