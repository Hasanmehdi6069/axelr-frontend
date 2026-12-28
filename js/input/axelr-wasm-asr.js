/*!
 * axelr-wasm-asr.js — whisper.cpp WASM loader (production)
 * Honest contract:
 *   * If the WASM module + model exist AND expose the expected
 *     binding (malloc/free/memory/whisper_init/whisper_transcribe)
 *     → real local ASR.
 *   * Otherwise init() returns false and transcribe returns [].
 *   * There is NO Web Speech fallback in this file: SpeechRecognition
 *     captures the mic itself and cannot transcribe PCM buffers.
 *     Fallback routing belongs to the ASR router.
 *   * Token confidence is null: this binding exposes none. Random or
 *     invented confidence values are not emitted.
 * Note: stock whisper.cpp WASM exports differ from this binding
 * shape; verify against your actual build before shipping.
 */
(function (global) {
    "use strict";
    const NS = global.AxelrInput;
    if (!NS || !NS.READY) { console.warn("axelr-wasm-asr: core required"); return; }
    if (NS.__wasmAsrFinal) return;
    NS.__wasmAsrFinal = true;
    const telemetry = NS.telemetry || { count() {} };
    const log = typeof NS.log === "function" ? NS.log : function () {};
    function tCount(name) {
        try { if (telemetry.count) telemetry.count(name); } catch (_) {}
    }

    const WASM_URL = "/models/whisper.wasm";
    const MODEL_URL = "/models/whisper-tiny.bin";
    const SAMPLE_RATE = 16000;
    const REQUIRED_EXPORTS = ["malloc", "free", "memory",
                              "whisper_init", "whisper_transcribe"];

    function tokensFromText(text) {
        return String(text || "").split(/\s+/).filter(Boolean)
            .map((w, i) => ({
                text: w,
                confidence: null,
                confidence_source: "unavailable",
                token_id: i + 1,
            }));
    }

    class WasmWhisper {
        constructor(opts = {}) {
            this.wasmURL = opts.wasmURL || WASM_URL;
            this.modelURL = opts.modelURL || MODEL_URL;
            this.fetchTimeoutMs = opts.fetchTimeoutMs || 120000;
            this.instance = null;
            this.ready = false;
            this._disposed = false;
            this._generation = 0;
            this._initPromise = null;
            this._modelPtr = 0;
        }

        async _fetchBuffer(url) {
            const controller = typeof AbortController !== "undefined"
                ? new AbortController() : null;
            const timer = controller
                ? setTimeout(() => controller.abort(), this.fetchTimeoutMs)
                : null;
            try {
                const resp = await fetch(url, controller
                    ? { signal: controller.signal } : undefined);
                if (!resp.ok) throw new Error("fetch " + url + " " + resp.status);
                return await resp.arrayBuffer();
            } finally {
                if (timer) clearTimeout(timer);
            }
        }

        async init() {
            if (this.ready) return true;
            if (this._initPromise) return this._initPromise;
            const generation = ++this._generation;
            this._disposed = false;
            this._initPromise = (async () => {
                try {
                    const [wasmBuf, modelBuf] = await Promise.all([
                        this._fetchBuffer(this.wasmURL),
                        this._fetchBuffer(this.modelURL),
                    ]);
                    const { instance } = await WebAssembly.instantiate(wasmBuf, {
                        env: {
                            memory: new WebAssembly.Memory(
                                { initial: 256, maximum: 1024 }),
                            abort: () => { throw new Error("wasm abort"); },
                        },
                        wasi_snapshot_preview1: {
                            fd_write: () => 0, fd_read: () => 0,
                            fd_close: () => 0,
                            proc_exit: () => { throw new Error("wasm exit"); },
                        },
                    });
                    const missing = REQUIRED_EXPORTS.filter(
                        name => !instance.exports[name]);
                    if (missing.length) {
                        throw new Error("wasm binding missing exports: " +
                            missing.join(", "));
                    }
                    if (generation !== this._generation || this._disposed) {
                        return false; // disposed while loading
                    }
                    const ex = instance.exports;
                    const modelPtr = ex.malloc(modelBuf.byteLength);
                    if (!modelPtr) throw new Error("wasm malloc failed for model");
                    // Fresh view after malloc: growth detaches old buffers.
                    new Uint8Array(ex.memory.buffer)
                        .set(new Uint8Array(modelBuf), modelPtr);
                    const ok = ex.whisper_init(modelPtr, modelBuf.byteLength);
                    if (!ok) {
                        try { ex.free(modelPtr); } catch (_) {}
                        throw new Error("whisper_init failed");
                    }
                    this.instance = instance;
                    this._modelPtr = modelPtr;
                    this.ready = true;
                    tCount("asr.wasm_ready");
                    log(3, "WASM ASR ready (" + modelBuf.byteLength + " bytes)");
                    return true;
                } catch (e) {
                    log(2, "WASM ASR init failed: " + (e && e.message));
                    tCount("asr.wasm_init_fail");
                    this.ready = false;
                    this.instance = null;
                    return false;
                } finally {
                    // Failure must be retryable; success is cached by ready.
                    if (!this.ready) this._initPromise = null;
                }
            })();
            return this._initPromise;
        }

        _transcribePcm(int16Pcm) {
            const ex = this.instance.exports;
            const pcmPtr = ex.malloc(int16Pcm.byteLength);
            if (!pcmPtr) throw new Error("wasm malloc failed for PCM");
            let textPtr = 0;
            try {
                // Respect byteOffset: subarrays must not copy the
                // whole underlying buffer.
                new Uint8Array(ex.memory.buffer).set(
                    new Uint8Array(int16Pcm.buffer, int16Pcm.byteOffset,
                                   int16Pcm.byteLength),
                    pcmPtr);
                textPtr = ex.whisper_transcribe(pcmPtr, int16Pcm.length);
                if (!textPtr) return "";
                // Reacquire view: transcribe may have grown memory,
                // detaching any earlier view (unbounded scan risk).
                const view = new Uint8Array(ex.memory.buffer);
                let end = textPtr;
                while (end < view.length && view[end] !== 0) end++;
                return new TextDecoder().decode(view.slice(textPtr, end));
            } finally {
                if (textPtr) { try { ex.free(textPtr); } catch (_) {} }
                try { ex.free(pcmPtr); } catch (_) {}
            }
        }

        async transcribeRaw(int16Pcm) {
            if (!this.ready || this._disposed || !this.instance) return [];
            if (!int16Pcm || typeof int16Pcm.length !== "number" ||
                    int16Pcm.length === 0) return [];
            try {
                return tokensFromText(this._transcribePcm(int16Pcm));
            } catch (e) {
                log(2, "wasm transcribe: " + (e && e.message));
                return [];
            }
        }

        async transcribeStream(int16Iterable, onChunk) {
            if (!this.ready || this._disposed || !this.instance) return [];
            const results = [];
            let accumulated = new Int16Array(0);
            const flush = (pcm) => {
                if (!pcm.length) return;
                const text = this._transcribePcm(pcm);
                let tokens = tokensFromText(text);
                // Overlap dedupe: drop leading tokens that repeat the
                // tail of what was already emitted.
                if (results.length && tokens.length) {
                    const tail = results.slice(-tokens.length)
                        .map(t => t.text.toLowerCase());
                    let drop = 0;
                    for (let k = Math.min(tail.length, tokens.length);
                            k > 0; k--) {
                        const head = tokens.slice(0, k)
                            .map(t => t.text.toLowerCase());
                        if (tail.slice(-k).join(" ") === head.join(" ")) {
                            drop = k; break;
                        }
                    }
                    tokens = tokens.slice(drop);
                }
                if (tokens.length) {
                    results.push(...tokens);
                    if (typeof onChunk === "function") {
                        try { onChunk(tokens); } catch (_) {}
                    }
                }
            };
            try {
                for await (const chunk of int16Iterable) {
                    if (this._disposed) break;
                    if (!chunk || typeof chunk.length !== "number") continue;
                    const next = new Int16Array(
                        accumulated.length + chunk.length);
                    next.set(accumulated, 0);
                    next.set(chunk, accumulated.length);
                    accumulated = next;
                    if (accumulated.length >= SAMPLE_RATE * 2) {
                        flush(accumulated);
                        // Copy the 1s overlap; subarray would retain
                        // the whole growing buffer.
                        accumulated = accumulated.slice(
                            Math.max(0, accumulated.length - SAMPLE_RATE));
                    }
                }
                // Tail flush: the final partial segment was previously
                // dropped, losing the end of every utterance.
                if (!this._disposed && accumulated.length > SAMPLE_RATE / 4) {
                    flush(accumulated);
                }
            } catch (e) {
                log(2, "wasm transcribeStream: " + (e && e.message));
            }
            return results;
        }

        dispose() {
            this._generation++;
            this._disposed = true;
            this.ready = false;
            this._initPromise = null;
            if (this.instance) {
                const ex = this.instance.exports;
                try {
                    if (typeof ex.whisper_free === "function") ex.whisper_free();
                } catch (_) {}
                if (this._modelPtr) {
                    try { ex.free(this._modelPtr); } catch (_) {}
                }
            }
            this._modelPtr = 0;
            this.instance = null;
        }
    }

    NS.WasmWhisper = WasmWhisper;
    log(3, "wasm-asr loaded");
})(typeof window !== "undefined" ? window : self);
