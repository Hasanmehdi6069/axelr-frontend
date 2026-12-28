/*!
 * axelr-ux.js — ShadowTyping · FixItOverlay · VelocityAdaptor ·
 * VisualFeedback · SHISHotkeyManager · accessibilityProxy (production)
 * Load order: after context, before orchestrator.
 * Owns NO mic button: #mic-trigger belongs to axelr-aether-ux.js.
 * Installs NS.hotkeys adapter over SHISHotkeyManager, which is the
 * contract aether-ux registers against.
 */
(function (global) {
    "use strict";
    const NS = global.AxelrInput;
    if (!NS || !NS.READY) { console.warn("axelr-ux: core required"); return; }
    if (NS.__uxFinal) return;
    NS.__uxFinal = true;
    const log = typeof NS.log === "function" ? NS.log : function () {};
    const telemetry = NS.telemetry && typeof NS.telemetry.count === "function"
        ? NS.telemetry : { count() {} };
    function tCount(name) { try { telemetry.count(name); } catch (_) {} }

    // ══════════════════════════════════════════════════════════════════
    // §1 — ShadowTyping
    // ══════════════════════════════════════════════════════════════════
    class ShadowTyping {
        constructor(inputEl, ghostEl, capacity = 50) {
            if (!inputEl || !ghostEl) throw new TypeError("ShadowTyping: input and ghost elements required");
            this.input = inputEl; this.ghost = ghostEl;
            this.cap = Math.max(1, Math.floor(capacity) || 50);
            this._disposed = false;
            this.history = new Array(this.cap).fill("");
            this.ptr = 0; this.len = 0;
            this.abort = new AbortController();
            inputEl.addEventListener("input", () => this._update(), { signal: this.abort.signal, passive: true });
            inputEl.addEventListener("keydown", (e) => {
                // Accept only at end of value; otherwise Tab must
                // keep its navigation job instead of being trapped.
                const atEnd = inputEl.selectionStart == null ||
                    (inputEl.selectionStart === inputEl.value.length &&
                     inputEl.selectionEnd === inputEl.value.length);
                if (e.key === "Tab" && this.ghost.textContent && atEnd) {
                    e.preventDefault();
                    inputEl.value += this.ghost.textContent;
                    inputEl.dispatchEvent(new Event("input", { bubbles: true }));
                    this.ghost.textContent = "";
                }
            }, { signal: this.abort.signal });
        }
        record(command) {
            if (this._disposed || !command || typeof command !== "string") return;
            if (this.history.includes(command)) return;
            this.history[this.ptr] = command;
            this.ptr = (this.ptr + 1) % this.cap;
            if (this.len < this.cap) this.len++;
        }
        _update() {
            if (this._disposed || !this.input || !this.ghost) return;
            const v = this.input.value || "";
            if (!v) { this.ghost.textContent = ""; return; }
            let best = "";
            for (let i = 0; i < this.len; i++) {
                const c = this.history[i];
                if (c.length > v.length && c.startsWith(v)) {
                    if (best === "" || c.length < best.length) best = c;
                }
            }
            this.ghost.textContent = best ? best.slice(v.length) : "";
        }
        dispose() { this._disposed = true; this.abort.abort(); this.history.fill(""); this.input = null; this.ghost = null; }
    }
    NS.ShadowTyping = ShadowTyping;

    // ══════════════════════════════════════════════════════════════════
    // §2 — FixItOverlay
    // ══════════════════════════════════════════════════════════════════
    const SWAP_RE = /(?:swap|replace|change)\s+(?:the\s+word\s+)?["']?(\w+)["']?\s+(?:with|to|for)\s+["']?(\w+)["']?/i;
    const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    class FixItOverlay {
        constructor(inputEl, voice, opts = {}) {
            this.input = inputEl; this.voice = voice;
            this.timeoutMs = opts.timeoutMs || 10000;
            this.abort = new AbortController();
            this.frozen = false; this._disposed = false;
            if (typeof global.addEventListener === "function") {
                global.addEventListener("keydown", (e) => this._onKey(e), { signal: this.abort.signal, passive: false });
            }
        }
        _onKey(e) {
            if (!e.ctrlKey || !e.shiftKey || (e.key !== "X" && e.key !== "x")) return;
            e.preventDefault();
            this.trigger();
        }
        trigger() {
            if (!this.voice || !this.input || this.frozen || this._disposed) return;
            this.frozen = true;
            this.input.readOnly = true;
            tCount("fixit.trigger");
            // Timeout: a voice.once() that never resolves must not
            // leave the input read-only forever.
            const once = Promise.race([
                Promise.resolve().then(() => this.voice.once()),
                new Promise(resolve => setTimeout(() => resolve(""), this.timeoutMs)),
            ]);
            once.then((cmd) => {
                if (this._disposed || !this.input) return;
                this.frozen = false;
                this.input.readOnly = false;
                if (!cmd || typeof cmd !== "string") return;
                const m = SWAP_RE.exec(cmd);
                if (!m) return;
                const [, from, to] = m;
                // Apply to the CURRENT value, not a stale capture:
                // ASR/programmatic edits may have landed meanwhile.
                const prev = this.input.value;
                const re = new RegExp(`\\b${escapeRe(from)}\\b`, "gi");
                const next = prev.replace(re, (hit) =>
                    /^[A-Z]/.test(hit)
                        ? to.charAt(0).toUpperCase() + to.slice(1) : to);
                if (next === prev) return;
                this.input.value = next;
                this.input.dispatchEvent(new Event("input", { bubbles: true }));
                this.input.dispatchEvent(new CustomEvent("axelr:corrected", { detail: { prev, next, undoMs: 5000 } }));
                tCount("fixit.applied");
            }).catch(() => {
                this.frozen = false;
                if (this.input) this.input.readOnly = false;
            });
        }
        dispose() {
            this._disposed = true;
            this.abort.abort();
            this.frozen = false;
            if (this.input) this.input.readOnly = false;
            this.input = null; this.voice = null;
        }
    }
    NS.FixItOverlay = FixItOverlay;

    // ══════════════════════════════════════════════════════════════════
    // §3 — VelocityAdaptor
    // ══════════════════════════════════════════════════════════════════
    class VelocityAdaptor {
        constructor(targetEl, onAggressive, opts = {}) {
            this.target = targetEl;
            this.cb = onAggressive;
            this.windowMs = opts.windowMs || 5000;
            this.aggressiveWpm = opts.aggressiveWpm || 90;
            // Mask arithmetic requires a power of two.
            const requested = Math.max(16, Math.floor(opts.capacity) || 128);
            this.cap = Math.pow(2, Math.ceil(Math.log2(requested)));
            this.mask = this.cap - 1;
            this._disposed = false;
            this._listening = true;
            this.times = new Float64Array(this.cap);
            this.ptr = 0; this.len = 0;
            this.aggressive = false; this._enabled = true;
            // Injectable clock for testability, defaults to real time
            this._clock = opts.clock || { now: () => performance.now() };
            this.abort = new AbortController();
            targetEl.addEventListener("keydown", () => this._onKey(), { signal: this.abort.signal, passive: true });
        }
        /** Public test helper to record keypress at specific timestamp (for synthetic tests) */
        recordKeypressAt(ts) {
            if (this._enabled) this._onKey(ts);
        }
        setEnabled(on) {
            if (this._disposed) return;
            if (on === false) {
                if (!this._enabled) return;
                this._enabled = false;
                this._listening = false;
                if (this.abort) this.abort.abort();
                this.abort = new AbortController();
                this.times.fill(0); this.len = 0; this.ptr = 0;
                const was = this.aggressive;
                this.aggressive = false;
                if (was && this.cb) this.cb(false, 0);
            } else {
                if (this._enabled && this._listening) return;
                this._enabled = true;
                if (this.target && !this._listening) {
                    this._listening = true;
                    this.target.addEventListener("keydown", () => this._onKey(), { signal: this.abort.signal, passive: true });
                }
            }
        }
        _onKey(customTs = null) {
            if (!this._enabled) return;
            const now = customTs !== null ? customTs : this._clock.now();
            this.times[this.ptr] = now;
            this.ptr = (this.ptr + 1) & this.mask;
            if (this.len < this.cap) this.len++;
            const wpm = this.getWPM(now);
            const next = wpm >= this.aggressiveWpm;
            if (next !== this.aggressive) {
                this.aggressive = next;
                if (this.cb) this.cb(next, wpm);
                tCount(next ? "velocity.on" : "velocity.off");
            }
        }
        getWPM(atTs) {
            if (this.len === 0) return 0;
            const now = atTs != null ? atTs : this._clock.now();
            let n = 0;
            for (let i = 0; i < this.len; i++) {
                const idx = (this.ptr - 1 - i) & this.mask;
                if (now - this.times[idx] > this.windowMs) break;
                n++;
            }
            return (n / 5) * (60000 / this.windowMs);
        }
        isAggressive() { return this.aggressive; }
        dispose() { this._disposed = true; this._listening = false; this.abort.abort(); this.times.fill(0); this.target = null; this.cb = null; }
    }
    NS.VelocityAdaptor = VelocityAdaptor;

    // ══════════════════════════════════════════════════════════════════
    // §4 — VisualFeedback
    // ══════════════════════════════════════════════════════════════════
    const STYLE_ID = "axelr-input-vfx";
    function ensureStyles() {
        if (document.getElementById(STYLE_ID)) return;
        const s = document.createElement("style");
        s.id = STYLE_ID;
        s.textContent = `.axelr-input-corrected{background-color:rgba(46,204,113,0.28)!important;transition:background-color 500ms ease-out;border-radius:3px}.axelr-input-ghost{color:var(--text-muted,#94a3b8);opacity:0.55;font-style:italic;pointer-events:none;user-select:none}`;
        document.head.appendChild(s);
    }
    class VisualFeedback {
        constructor(targetEl, inputEl, opts = {}) {
            this.target = targetEl; this.input = inputEl;
            this.undoMs = opts.undoMs || 5000;
            this._cleanup = null; this._timer = null;
            ensureStyles();
        }
        flash(previousValue, onUndo, expectedCurrent) {
            const target = this.target, input = this.input;
            if (!target) return;
            if (this._cleanup) this._cleanup();
            if (this._timer) { clearTimeout(this._timer); this._timer = null; }
            target.classList.add("axelr-input-corrected");
            const expected = expectedCurrent != null ? expectedCurrent
                : (input ? input.value : null);
            const handleUndo = (e) => {
                // Do not hijack Ctrl+Z after the user edited further;
                // that would silently destroy their newer text.
                if (input && expected != null && input.value !== expected) {
                    cleanup();
                    return;
                }
                if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) {
                    e.preventDefault(); e.stopPropagation();
                    if (input) { input.value = previousValue; input.dispatchEvent(new Event("input", { bubbles: true })); }
                    if (onUndo) try { onUndo(); } catch (_) {}
                    cleanup();
                }
            };
            const cleanup = () => {
                if (typeof global.removeEventListener === "function") {
                    global.removeEventListener("keydown", handleUndo, true);
                }
                target.classList.remove("axelr-input-corrected");
                if (this._cleanup === cleanup) this._cleanup = null;
                if (this._timer) { clearTimeout(this._timer); this._timer = null; }
            };
            this._cleanup = cleanup;
            if (typeof global.addEventListener === "function") {
                global.addEventListener("keydown", handleUndo, true);
            }
            this._timer = setTimeout(cleanup, this.undoMs);
            tCount("vfx.flash");
        }
        dispose() { if (this._cleanup) this._cleanup(); this.target = null; this.input = null; }
    }
    NS.VisualFeedback = VisualFeedback;

    // ══════════════════════════════════════════════════════════════════
    // §5 — SHISHotkeyManager (#5 SHIS)
    // Intercepts keydown in capture phase BEFORE engine listeners; allows
    // registering global hotkeys with modifiers, chording, and per-app
    // scoping. Conflicts are surfaced via a diagnostics map.
    // ══════════════════════════════════════════════════════════════════
    const MOD_ORDER = ["ctrl", "shift", "alt", "meta"];
    class SHISHotkeyManager {
        constructor(opts = {}) {
            this._getScope = typeof opts.getScope === "function" ? opts.getScope : null;
            this._bindings = new Map();      // "ctrl+shift+x" → { fn, scope, id }
            this._conflicts = [];
            this._abort = new AbortController();
            this._active = true;
            if (typeof global.addEventListener === "function") {
                global.addEventListener("keydown", (e) => this._onKey(e), {
                    signal: this._abort.signal, capture: true, passive: false
                });
            }
        }
        /**
         * @param {string} combo - "ctrl+shift+x", "meta+k", "alt+ArrowUp"
         * @param {Function} fn
         * @param {object} [opts] - { scope?: string, id?: string }
         * @returns {Function} unsubscribe
         */
        register(combo, fn, opts = {}) {
            const key = this._normalize(combo);
            if (!key) throw new Error("invalid combo: " + combo);
            if (this._bindings.has(key)) {
                const existing = this._bindings.get(key);
                this._conflicts.push({ combo: key, existing: existing.id, incoming: opts.id });
                tCount("shis.conflict");
            }
            const binding = { fn, scope: opts.scope || null, id: opts.id || null,
                allowInEditable: !!opts.allowInEditable,
                allowRepeat: !!opts.allowRepeat };
            this._bindings.set(key, binding);
            // Stale unsubscribe must not delete a newer binding.
            return () => {
                if (this._bindings.get(key) === binding) this._bindings.delete(key);
            };
        }
        unregister(combo) { return this._bindings.delete(this._normalize(combo)); }
        _normalize(combo) {
            const raw = String(combo || "").toLowerCase();
            const parts = raw.split("+").map(p => p.trim()).filter(Boolean);
            if (!parts.length) return null;
            const mods = new Set(), key = [];
            for (const p of parts) {
                if (p === "ctrl" || p === "control") mods.add("ctrl");
                else if (p === "shift") mods.add("shift");
                else if (p === "alt" || p === "option") mods.add("alt");
                else if (p === "meta" || p === "cmd" || p === "command") mods.add("meta");
                else if (p === "space" || p === "spacebar") key.push(" ");
                else if (p === "esc") key.push("escape");
                else if (p === "return") key.push("enter");
                else key.push(p);
            }
            if (key.length !== 1) return null;
            // Canonical order MUST match _onKey construction. The old
            // alphabetical sort broke every alt/meta combo.
            const ordered = MOD_ORDER.filter(m => mods.has(m));
            return ordered.concat(key).join("+");
        }
        _onKey(e) {
            if (!this._active) return;
            const parts = [];
            if (e.ctrlKey) parts.push("ctrl");
            if (e.shiftKey) parts.push("shift");
            if (e.altKey) parts.push("alt");
            if (e.metaKey) parts.push("meta");
            let k = String(e.key || "").toLowerCase();
            if (["control", "shift", "alt", "meta"].includes(k)) return;
            if (k === "spacebar") k = " ";
            if (k.length === 1 || ["arrowup","arrowdown","arrowleft","arrowright","tab","enter","escape","backspace","delete","home","end","pageup","pagedown"].includes(k)) parts.push(k);
            else if (/^f\d{1,2}$/.test(k)) parts.push(k);
            else return;
            const combo = parts.join("+");
            const binding = this._bindings.get(combo);
            if (!binding) return;
            if (e.repeat && !binding.allowRepeat) return;
            if (binding.scope && this._getScope &&
                    this._getScope() !== binding.scope) return;
            // Bare single-key bindings must not hijack typing.
            const hasMod = e.ctrlKey || e.metaKey || e.altKey;
            const target = e.target;
            const editable = target && (target.isContentEditable ||
                /^(input|textarea|select)$/i.test(target.tagName || ""));
            if (!hasMod && editable && !binding.allowInEditable) return;
            e.preventDefault(); e.stopPropagation();
            try { binding.fn(e); } catch (err) { log(1, "hotkey:", err); tCount("shis.error"); }
        }
        list() { return [...this._bindings.entries()].map(([k, v]) => ({ combo: k, scope: v.scope, id: v.id })); }
        conflicts() { return [...this._conflicts]; }
        enable() { this._active = true; }
        disable() { this._active = false; }
        dispose() {
            this._active = false;
            this._abort.abort();
            this._bindings.clear();
            this._conflicts = [];
        }
    }
    NS.SHISHotkeyManager = SHISHotkeyManager;

    // ══════════════════════════════════════════════════════════════════
    // §6 — AccessibilityProxy (#8 E8)
    // Returns real accessibility snapshot when platform supports it;
    // returns null otherwise, never fabricates data.
    // ══════════════════════════════════════════════════════════════════
    function accessibilityProxy() {
        // navigator.accessibility is non-standard and absent in
        // shipping browsers; requiring it made this always return
        // null. Report only what the platform actually exposes.
        try {
            const selection = typeof global.getSelection === "function"
                ? global.getSelection() : null;
            const activeElement = typeof document !== "undefined"
                ? document.activeElement : null;
            if (!selection && !activeElement) return null;
            const tag = activeElement && activeElement.tagName
                ? activeElement.tagName.toLowerCase() : null;
            return {
                selection: selection ? {
                    text: selection.toString().substring(0, 1024),
                    rangeCount: selection.rangeCount,
                    isCollapsed: selection.isCollapsed,
                } : null,
                activeElement: activeElement ? {
                    tagName: tag,
                    id: activeElement.id || null,
                    isInput: tag === "input" || tag === "textarea" ||
                        !!activeElement.isContentEditable,
                    ariaRole: activeElement.getAttribute
                        ? activeElement.getAttribute("role") : null,
                } : null,
                timestamp: typeof performance !== "undefined"
                    ? performance.now() : Date.now(),
            };
        } catch (e) {
            log(2, "accessibility-proxy: failed to capture snapshot", e);
            tCount("accessibility.snapshot_failed");
            return null;
        }
    }
    NS.accessibilityProxy = accessibilityProxy;

    // NS.hotkeys adapter: aether-ux registers
    // register(name, {key, ctrl, shift}, fn). Nothing created that
    // object before, so those hotkeys silently never existed.
    if (!NS.hotkeys) {
        const manager = new SHISHotkeyManager();
        NS.hotkeyManager = manager;
        NS.hotkeys = {
            manager,
            register(name, combo, fn) {
                if (typeof combo === "string") {
                    return manager.register(combo, fn, { id: name });
                }
                const parts = [];
                if (combo && combo.ctrl) parts.push("ctrl");
                if (combo && combo.shift) parts.push("shift");
                if (combo && combo.alt) parts.push("alt");
                if (combo && combo.meta) parts.push("meta");
                parts.push(combo && combo.key ? combo.key : "");
                return manager.register(parts.join("+"), fn, { id: name });
            },
            unregister(combo) { return manager.unregister(combo); },
        };
    }

    log(3, "ux loaded (SHIS + accessibility proxy)");
})(typeof window !== "undefined" ? window : self);
