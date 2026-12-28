/*!
 * axelr-worklet.js — AudioWorkletProcessor (production, isolated scope)
 * Mic (context rate, usually 48kHz) → resample to target rate
 * (default 16kHz) → Int16 → SAB ring + inline VAD.
 * This file runs in AudioWorkletGlobalScope. It cannot be merged
 * into the main bundle. Copy/deploy separately.
 * Ring contract: 16-byte header, Int32 head at [0], tail at [1],
 * Int16 data after; data capacity MUST be a power of two.
 * Writer advances head only (SPSC); drops new samples on overflow
 * and counts them in ring-health.
 */
class AxelrAudioWorklet extends AudioWorkletProcessor {
    constructor(options) {
        super();
        const o = (options && options.processorOptions) || {};
        this.ringSAB = o.ringSAB || null;
        this.targetRate = o.targetSampleRate || o.sampleRate || 16000;
        // Global sampleRate is the AudioContext rate. The old code
        // treated 48kHz frames as 16kHz audio and 10ms frames;
        // both were wrong (3x slow audio, wrong VAD timing).
        this.inputRate = (typeof sampleRate === "number" && sampleRate > 0)
            ? sampleRate : this.targetRate;
        this.silenceMs = o.silenceMs != null ? o.silenceMs : 300;
        this.minSpeechMs = o.minSpeechMs != null ? o.minSpeechMs : 150;
        this.zcrMin = o.zcrMin != null ? o.zcrMin : 0.02;
        this.zcrMax = o.zcrMax != null ? o.zcrMax : 0.35;
        this.header = null; this.data = null; this.cap = 0; this.mask = 0;
        this.ringError = null;
        if (this.ringSAB) {
            const headerBytes = 16;
            const dataBytes = this.ringSAB.byteLength - headerBytes;
            const cap = Math.floor(dataBytes / 2);
            if (cap < 1024 || (cap & (cap - 1)) !== 0) {
                this.ringError = "ring capacity must be a power of two >= 1024";
            } else {
                this.header = new Int32Array(this.ringSAB, 0, 4);
                this.data = new Int16Array(this.ringSAB, headerBytes, cap);
                this.cap = cap;
                this.mask = cap - 1;
            }
        }
        this._mono = new Float32Array(4096);
        this._int16Buf = new Int16Array(4096);
        this._resamplePhase = 0;
        this._ratio = this.inputRate / this.targetRate;
        this.vadState = "idle";
        this.speechMs = 0;
        this.silenceMsAccum = 0;
        this.envelope = 0;
        this.noiseMean = 0.01;
        this.noiseSamples = 0;
        this.droppedSamples = 0;
        this._healthMs = 0;
        this._stopped = false;
        this.port.onmessage = (e) => {
            if (e && e.data && e.data.type === "stop") this._stopped = true;
        };
        this.port.postMessage({
            type: "ready",
            inputRate: this.inputRate,
            targetRate: this.targetRate,
            ringError: this.ringError,
        });
    }

    _emitRingHealth() {
        if (!this.header) return;
        const head = Atomics.load(this.header, 0);
        const tail = Atomics.load(this.header, 1);
        const used = head - tail;
        this.port.postMessage({
            type: "ring-health",
            used,
            cap: this.cap,
            utilization: this.cap ? used / this.cap : 0,
            dropped: this.droppedSamples,
            state: this.vadState,
        });
    }

    _writeRing(samples) {
        if (!this.header) return;
        const n = samples.length;
        if (n === 0) return;
        const head = Atomics.load(this.header, 0);
        const tail = Atomics.load(this.header, 1);
        const free = this.cap - (head - tail);
        if (free <= 0) { this.droppedSamples += n; return; }
        const write = Math.min(n, free);
        if (write < n) this.droppedSamples += n - write;
        const start = head & this.mask;
        const first = Math.min(write, this.cap - start);
        this.data.set(samples.subarray(0, first), start);
        if (first < write) this.data.set(samples.subarray(first, write), 0);
        Atomics.store(this.header, 0, head + write);
        Atomics.notify(this.header, 0);
    }

    process(inputs) {
        if (this._stopped) return false;
        const input = inputs[0];
        if (!input || !input[0] || input[0].length === 0) return true;
        const n = input[0].length;
        const channels = input.length;
        if (this._mono.length < n) this._mono = new Float32Array(n * 2);
        const mono = this._mono;
        let sumSq = 0, peak = 0, zc = 0, lastSign = 0;
        for (let i = 0; i < n; i++) {
            let v = 0;
            for (let c = 0; c < channels; c++) v += input[c][i] || 0;
            v /= channels;
            const clamped = v < -1 ? -1 : v > 1 ? 1 : v;
            mono[i] = clamped;
            const abs = clamped < 0 ? -clamped : clamped;
            if (abs > peak) peak = abs;
            sumSq += clamped * clamped;
            const sign = clamped >= 0 ? 1 : -1;
            if (lastSign !== 0 && sign !== lastSign) zc++;
            lastSign = sign;
        }

        // Resample mono → target rate (linear, phase carried).
        const outEstimate = Math.ceil(n / this._ratio) + 2;
        if (this._int16Buf.length < outEstimate) {
            this._int16Buf = new Int16Array(outEstimate * 2);
        }
        const buf = this._int16Buf;
        let outCount = 0;
        let pos = this._resamplePhase;
        while (pos < n) {
            const i = Math.floor(pos);
            const frac = pos - i;
            const a = mono[i];
            const b = i + 1 < n ? mono[i + 1] : a;
            const v = a + (b - a) * frac;
            buf[outCount++] = (v * 32767) | 0;
            pos += this._ratio;
        }
        this._resamplePhase = pos - n;
        this._writeRing(buf.subarray(0, outCount));

        // VAD with real frame duration.
        const frameMs = (n / this.inputRate) * 1000;
        const rms = Math.sqrt(sumSq / n);
        const zcr = zc / n;
        const attack = 0.5, release = 0.05;
        if (rms > this.envelope) {
            this.envelope = attack * rms + (1 - attack) * this.envelope;
        } else {
            this.envelope = release * rms + (1 - release) * this.envelope;
        }
        const threshold = Math.max(0.005, this.noiseMean * 3);
        // Adapt noise floor only on non-speech, otherwise long
        // speech raises its own threshold and VAD cuts it off.
        if (rms <= threshold) {
            this.noiseSamples++;
            const alpha = Math.min(0.001, 1 / this.noiseSamples);
            this.noiseMean = (1 - alpha) * this.noiseMean + alpha * rms;
        }
        const isSpeech = this.envelope > threshold && peak > 0.05 &&
            zcr >= this.zcrMin && zcr <= this.zcrMax;
        const nowMs = (typeof currentTime === "number" ? currentTime : 0) * 1000;
        if (isSpeech) {
            this.speechMs += frameMs;
            this.silenceMsAccum = 0;
            if (this.vadState === "idle" && this.speechMs >= 30) {
                this.vadState = "active";
                this.port.postMessage({ type: "speech-start", ts: nowMs });
            }
        } else if (this.vadState === "active") {
            this.silenceMsAccum += frameMs;
            if (this.silenceMsAccum >= this.silenceMs) {
                this.vadState = "idle";
                if (this.speechMs >= this.minSpeechMs) {
                    this.port.postMessage({
                        type: "speech-end",
                        ts: nowMs,
                        speechMs: Math.round(this.speechMs),
                    });
                }
                this.speechMs = 0;
                this.silenceMsAccum = 0;
            }
        } else {
            this.speechMs = 0;
        }

        this._healthMs += frameMs;
        if (this._healthMs >= 1000) {
            this._emitRingHealth();
            this._healthMs = 0;
        }
        return true;
    }
}
registerProcessor("axelr-audio-worklet", AxelrAudioWorklet);
