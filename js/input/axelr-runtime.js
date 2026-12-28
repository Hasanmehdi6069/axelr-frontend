/*!
 * axelr-runtime.js — Runtime resources + health (production)
 * Single replacement for axelr-resources.js + axelr-runtime-health.js.
 * Load at the old axelr-resources position (after core/ux, before
 * elite-v2). Health wiring references elite-v2 classes only at attach
 * time, so defining it earlier is safe and resolves the old order
 * contradiction (health header said before setup, build put it after).
 *
 * Owns: MemoryBudget, JSDegradationLadder (adapter, not a second
 * implementation), tier mapping, RuntimeHealth probes/monitors,
 * unified health snapshot including budget state.
 * Delete axelr-resources.js and axelr-runtime-health.js script/build
 * entries; add this file at the resources position only.
 */
(function (global) {
    "use strict";
    const NS = global.AxelrInput;
    if (!NS || !NS.READY) { console.warn("axelr-runtime: core required"); return; }
    if (NS.__runtimeFinal) return;
    NS.__runtimeFinal = true;
    const log = typeof NS.log === "function" ? NS.log : function () {};
    const telemetry = NS.telemetry || { count() {}, record() {} };
    const metrics = NS.metrics || { inc() {}, set() {}, observe() {} };
    function tCount(name) {
        try { if (telemetry.count) telemetry.count(name); } catch (_) {}
    }
    function tRecord(name, data) {
        try { if (telemetry.record) telemetry.record(name, data); } catch (_) {}
    }

    const TIERS = {
        low:      { heapCapMB: 15,  totalCapMB: 50,  wantWebGL: false, wantWasm: false },
        standard: { heapCapMB: 55,  totalCapMB: 115, wantWebGL: true,  wantWasm: true  },
        high:     { heapCapMB: 80,  totalCapMB: 150, wantWebGL: true,  wantWasm: true  },
        max:      { heapCapMB: 110, totalCapMB: 200, wantWebGL: true,  wantWasm: true  },
    };
    const HARD_CEILING_MB = 250;
    const RUNGS = ["streaming_rerank", "structured_repair",
                   "phonetic_ensemble", "cloud_fallback", "warmup"];

    function heapUsedBytes() {
        const mem = (typeof performance !== "undefined" && performance.memory);
        if (!mem || typeof mem.usedJSHeapSize !== "number") return 0;
        return mem.usedJSHeapSize;
    }

    /* ════════════════ Memory budget / degradation ════════════════
       performance.memory is Chromium-only. On other browsers used=0
       and no automatic shedding happens; stats say so via samples=0.
       EWMA is a lagging smoother, not a trend predictor. */
    class MemoryBudget {
        constructor(tierName = "standard", opts = {}) {
            this.tierName = TIERS[tierName] ? tierName : "standard";
            this.tier = TIERS[this.tierName];
            this._capBytes = opts.capBytes > 0
                ? opts.capBytes : this.tier.heapCapMB * 1024 * 1024;
            this.highMark = opts.highMark != null ? opts.highMark : 0.85;
            this.lowMark = opts.lowMark != null ? opts.lowMark : 0.65;
            if (!(this.lowMark >= 0 && this.lowMark < this.highMark)) {
                this.lowMark = 0.65; this.highMark = 0.85;
            }
            this.sustainMs = opts.sustainMs != null ? opts.sustainMs : 30000;
            this.sampleMs = opts.sampleMs > 0 ? opts.sampleMs : 500;
            this.shedCooldownMs = opts.shedCooldownMs != null
                ? opts.shedCooldownMs : 5000;
            this.ewmaAlpha = opts.ewmaAlpha != null ? opts.ewmaAlpha : 0.2;
            this._telemetryPrefix = opts.telemetryPrefix || "memory";
            this._shed = new Set();
            this._lowSince = 0;
            this._highSince = 0;
            this._lastShedAt = 0;
            this._hardCeilingLatched = false;
            this._timer = null;
            this._listeners = [];
            this._peakHeap = 0;
            this._samples = 0;
            this._ewma = 0;
            this._shedCount = {};
            this._reinstateCount = {};
            this._disposed = false;
        }
        get capBytes() { return this._capBytes; }
        get hardCeilingBytes() { return HARD_CEILING_MB * 1024 * 1024; }

        _sample() {
            const used = heapUsedBytes();
            if (!used) return 0;
            if (used > this._peakHeap) this._peakHeap = used;
            this._ewma = this._ewma === 0
                ? used
                : this.ewmaAlpha * used + (1 - this.ewmaAlpha) * this._ewma;
            this._samples++;
            return used;
        }

        _emit(name, active) {
            for (const cb of this._listeners.slice()) {
                try { cb(name, active); }
                catch (e) { log(2, "budget listener: " + (e && e.message)); }
            }
        }

        onChange(cb) {
            if (typeof cb !== "function") return function () {};
            this._listeners.push(cb);
            return () => {
                const i = this._listeners.indexOf(cb);
                if (i >= 0) this._listeners.splice(i, 1);
            };
        }

        start() {
            if (this._timer || this._disposed) return;
            this._timer = setInterval(() => this._tick(), this.sampleMs);
        }
        stop() {
            if (this._timer) { clearInterval(this._timer); this._timer = null; }
        }

        _tick() {
            if (this._disposed) return;
            if (typeof document !== "undefined" && document.hidden) return;
            const used = this._sample();
            if (used === 0) return;
            const now = Date.now();

            if (used > this.hardCeilingBytes) {
                if (!this._hardCeilingLatched) {
                    this._hardCeilingLatched = true;
                    tRecord("memory_hard_ceiling_hit",
                        { used, ceiling: this.hardCeilingBytes });
                    log(1, "memory: HARD CEILING " +
                        (used / 1048576).toFixed(1) + "MB");
                    this._shedAll();
                }
                return;
            }
            this._hardCeilingLatched = false;

            const ratio = Math.max(used, this._ewma) / this.capBytes;
            if (ratio >= this.highMark) {
                if (!this._highSince) this._highSince = now;
                // One rung per cooldown, not every 500ms tick.
                if (now - this._highSince > 2000 &&
                        now - this._lastShedAt >= this.shedCooldownMs) {
                    if (this.shedOne()) this._lastShedAt = now;
                }
                this._lowSince = 0;
            } else if (ratio <= this.lowMark && this._shed.size > 0) {
                this._highSince = 0;
                if (!this._lowSince) this._lowSince = now;
                else if (now - this._lowSince >= this.sustainMs) {
                    this._reinstateOne();
                    this._lowSince = 0;
                }
            } else {
                this._highSince = 0;
                this._lowSince = 0;
            }
        }

        shedOne() {
            for (const name of RUNGS) {
                if (!this._shed.has(name)) {
                    this._shed.add(name);
                    this._shedCount[name] = (this._shedCount[name] || 0) + 1;
                    tCount(this._telemetryPrefix + ".shed." + name);
                    log(3, "memory shed: " + name);
                    this._emit(name, false);
                    return true;
                }
            }
            return false;
        }

        _reinstateOne() {
            for (let i = RUNGS.length - 1; i >= 0; i--) {
                const name = RUNGS[i];
                if (this._shed.has(name)) {
                    this._shed.delete(name);
                    this._reinstateCount[name] =
                        (this._reinstateCount[name] || 0) + 1;
                    tCount(this._telemetryPrefix + ".reinstate." + name);
                    log(3, "memory reinstate: " + name);
                    this._emit(name, true);
                    return true;
                }
            }
            return false;
        }

        _shedAll() {
            for (const name of RUNGS) {
                if (!this._shed.has(name)) {
                    this._shed.add(name);
                    this._shedCount[name] = (this._shedCount[name] || 0) + 1;
                    tCount(this._telemetryPrefix + ".shed." + name);
                    this._emit(name, false);
                }
            }
        }

        forceShed(name) {
            if (!RUNGS.includes(name) || this._shed.has(name)) return false;
            this._shed.add(name);
            this._shedCount[name] = (this._shedCount[name] || 0) + 1;
            this._emit(name, false);
            return true;
        }

        forceReinstate(name) {
            if (!this._shed.has(name)) return false;
            // Manual reinstate must not fight a latched hard ceiling.
            if (this._hardCeilingLatched) return false;
            this._shed.delete(name);
            this._reinstateCount[name] =
                (this._reinstateCount[name] || 0) + 1;
            this._emit(name, true);
            return true;
        }

        isActive(rung) { return !this._shed.has(rung); }

        stats() {
            return {
                tier: this.tierName,
                capMB: +(this.capBytes / 1048576).toFixed(2),
                hardCeilingMB: HARD_CEILING_MB,
                heapSamplingAvailable: heapUsedBytes() > 0,
                peakHeapMB: +(this._peakHeap / 1048576).toFixed(2),
                ewmaMB: +(this._ewma / 1048576).toFixed(2),
                samples: this._samples,
                shed: [...this._shed],
                shed_count: this._shed.size,
                shed_history: { ...this._shedCount },
                reinstate_history: { ...this._reinstateCount },
            };
        }

        snapshot() {
            const used = heapUsedBytes();
            return {
                tier: this.tierName,
                usedMB: +(used / 1048576).toFixed(2),
                capMB: +(this.capBytes / 1048576).toFixed(2),
                ratio: used ? +(used / this.capBytes).toFixed(3) : 0,
                ewmaRatio: this._ewma
                    ? +(this._ewma / this.capBytes).toFixed(3) : 0,
                shed_count: this._shed.size,
                rungs: RUNGS.map(n => ({
                    name: n,
                    active: !this._shed.has(n),
                    shed_count: this._shedCount[n] || 0,
                })),
            };
        }

        dispose() {
            this._disposed = true;
            this.stop();
            // Notify reinstatement before dropping listeners, so
            // features do not stay shed forever after dispose.
            const shed = [...this._shed];
            this._shed.clear();
            for (const name of shed) this._emit(name, true);
            this._listeners.length = 0;
        }
    }

    /* JSDegradationLadder was a second copy of the same EWMA/shed
       logic with its own timer. It is now an adapter over
       MemoryBudget, preserving its constructor/API/telemetry names. */
    class JSDegradationLadder {
        constructor(budgetMB = 55) {
            this._budget = new MemoryBudget("standard", {
                capBytes: (budgetMB > 0 ? budgetMB : 55) * 1024 * 1024,
                telemetryPrefix: "js.degrade",
            });
            this.budgetBytes = this._budget.capBytes;
            this._onChange = null;
            this._unsubscribe = null;
        }
        onChange(cb) {
            this._onChange = typeof cb === "function" ? cb : null;
            if (this._unsubscribe) this._unsubscribe();
            this._unsubscribe = this._onChange
                ? this._budget.onChange(this._onChange) : null;
        }
        start() { this._budget.start(); }
        stop() { this._budget.stop(); }
        state() {
            const snap = this._budget.snapshot();
            return {
                shed_count: snap.shed_count,
                rungs: snap.rungs.map(r => ({ name: r.name, active: r.active })),
            };
        }
        dispose() {
            this._budget.dispose(); // emits reinstate to listener first
            if (this._unsubscribe) this._unsubscribe();
            this._onChange = null;
        }
    }

    function mapPythonTierToJS(pythonTier) {
        const mapping = { low_ram: "low", standard: "standard",
                          high_end: "high" };
        return mapping[String(pythonTier || "").toLowerCase()] || "standard";
    }
    function mapJSTierToPython(jsTier) {
        const mapping = { low: "low_ram", standard: "standard",
                          high: "high_end", max: "high_end" };
        return mapping[String(jsTier || "").toLowerCase()] || "standard";
    }

    NS.MemoryBudget = MemoryBudget;
    NS.JSDegradationLadder = JSDegradationLadder;
    NS.MEMORY_TIERS = Object.freeze(TIERS);
    NS.MEMORY_RUNGS = Object.freeze(RUNGS.slice());
    NS.MEMORY_HARD_CEILING_MB = HARD_CEILING_MB;
    NS.mapPythonTierToJS = mapPythonTierToJS;
    NS.mapJSTierToPython = mapJSTierToPython;

    if (!NS._budget) {
        NS._budget = new MemoryBudget("standard", {
            highMark: 0.85, lowMark: 0.65, sampleMs: 500,
        });
        NS._budget.start();
    }

    /* ════════════════ Runtime health wiring ════════════════ */
    function safeDispose(obj, method) {
        if (obj && typeof obj[method] === "function") {
            try { obj[method](); } catch (_) {}
        }
    }

    class RuntimeHealth {
        constructor() {
            this.workerProbe = null;
            this.glRecovery = null;
            this.storageGuard = null;
            this.tabCoordinator = null;
            this.memoryMonitor = null;
            this.latencyBudget = null;
            this._timer = null;
            this._disposed = false;
            this._workerTarget = null;
            this._canvasTarget = null;
            this._startedAt = 0;
            this._attachedEngine = null;
        }

        attachWorker(worker, opts = {}) {
            if (!NS.WorkerLivenessProbe) { log(2, "WorkerLivenessProbe missing"); return null; }
            if (!worker || typeof worker.postMessage !== "function") {
                log(2, "attachWorker: target is not a Worker");
                return null;
            }
            safeDispose(this.workerProbe, "dispose"); // re-attach must not leak
            this._workerTarget = worker;
            let deadFired = false;
            this.workerProbe = new NS.WorkerLivenessProbe(worker, {
                intervalMs: opts.intervalMs || 5000,
                timeoutMs: opts.timeoutMs || 2000,
                onDead: () => {
                    if (deadFired) return; // restart hook runs once
                    deadFired = true;
                    tCount("health.worker_dead");
                    try { metrics.inc("axelr_worker_dead_total"); } catch (_) {}
                    log(1, "worker died — calling restart hook");
                    safeDispose(this.workerProbe, "dispose");
                    this.workerProbe = null;
                    if (typeof opts.onDead === "function") {
                        try { opts.onDead(); } catch (_) {}
                    }
                },
            });
            log(3, "worker probe attached");
            return this.workerProbe;
        }

        attachGL(canvas, opts = {}) {
            if (!NS.GLContextRecovery) { log(2, "GLContextRecovery missing"); return null; }
            if (!canvas || typeof canvas.addEventListener !== "function") {
                log(2, "attachGL: target is not a canvas");
                return null;
            }
            safeDispose(this.glRecovery, "detach");
            this._canvasTarget = canvas;
            this.glRecovery = new NS.GLContextRecovery(canvas);
            this.glRecovery.attach(
                () => {
                    try { metrics.inc("axelr_gl_context_lost_total"); } catch (_) {}
                    if (typeof opts.onLost === "function") try { opts.onLost(); } catch (_) {}
                },
                () => {
                    try { metrics.inc("axelr_gl_context_restored_total"); } catch (_) {}
                    if (typeof opts.onRestored === "function") try { opts.onRestored(); } catch (_) {}
                }
            );
            log(3, "GL context recovery attached");
            return this.glRecovery;
        }

        attachStorage(storage) {
            if (!NS.StorageQuotaGuard) { log(2, "StorageQuotaGuard missing"); return null; }
            this.storageGuard = NS.StorageQuotaGuard;
            try {
                const usage = this.storageGuard.usage(storage) || {};
                const bytes = typeof usage.bytes === "number" ? usage.bytes : 0;
                const entries = typeof usage.entries === "number" ? usage.entries : 0;
                metrics.set("axelr_storage_bytes", bytes);
                metrics.set("axelr_storage_entries", entries);
                log(3, `storage attached: ${bytes}B / ${entries} entries`);
                return { bytes, entries };
            } catch (e) {
                log(2, "storage usage failed: " + (e && e.message));
                return null;
            }
        }

        attachCrossTab(channelName = "axelr-tabs") {
            if (!NS.CrossTabCoordinator) { log(2, "CrossTabCoordinator missing"); return null; }
            safeDispose(this.tabCoordinator, "dispose");
            this.tabCoordinator = new NS.CrossTabCoordinator(channelName);
            let isLeader = false;
            try { isLeader = !!this.tabCoordinator.tryBecomeLeader(); }
            catch (_) {}
            try { metrics.set("axelr_tab_leader", isLeader ? 1 : 0); } catch (_) {}
            log(3, `cross-tab: ${isLeader ? "leader" : "follower"}`);
            return this.tabCoordinator;
        }

        startMemoryMonitor(opts = {}) {
            if (!NS.MemoryGradientMonitor) { log(2, "MemoryGradientMonitor missing"); return null; }
            if (this._timer) { clearInterval(this._timer); this._timer = null; }
            this._disposed = false;
            this.memoryMonitor = new NS.MemoryGradientMonitor({
                thresholdMbPerMin: opts.thresholdMbPerMin || 2.0,
                sampleCount: opts.sampleCount || 20,
            });
            this._timer = setInterval(() => {
                if (this._disposed) return;
                const mem = (typeof performance !== "undefined" && performance.memory);
                if (!mem || typeof mem.usedJSHeapSize !== "number") return;
                const rssMb = mem.usedJSHeapSize / 1048576;
                let alarmed = false;
                try { alarmed = !!this.memoryMonitor.sample(rssMb); } catch (_) {}
                try {
                    metrics.set("axelr_heap_mb", rssMb);
                    if (mem.jsHeapSizeLimit > 0) {
                        metrics.set("axelr_heap_ratio",
                            mem.usedJSHeapSize / mem.jsHeapSizeLimit);
                    }
                } catch (_) {}
                if (alarmed) {
                    tCount("health.memory_gradient_alarm");
                    try { metrics.inc("axelr_memory_alarm_total"); } catch (_) {}
                    log(2, `memory gradient alarm: ${rssMb.toFixed(1)}MB`);
                    // Act directly on the budget, not only via callback.
                    if (NS._budget) NS._budget.shedOne();
                    if (typeof opts.onAlarm === "function") {
                        try { opts.onAlarm(rssMb); } catch (_) {}
                    }
                }
            }, opts.sampleMs || 5000);
            return this.memoryMonitor;
        }

        startLatencyBudget(budgets) {
            if (!NS.LatencyBudget) { log(2, "LatencyBudget missing"); return null; }
            this.latencyBudget = new NS.LatencyBudget(budgets || {
                asr_infer: 500, correct: 5, polish: 5, ipc_send: 100,
            });
            return this.latencyBudget;
        }
        recordLatency(op, ms) {
            if (typeof ms !== "number" || !isFinite(ms) || ms < 0) return;
            const safeOp = String(op || "unknown").replace(/[^a-z0-9_]/gi, "_");
            if (this.latencyBudget) {
                try { this.latencyBudget.record(safeOp, ms); } catch (_) {}
            }
            try { metrics.observe(`axelr_latency_${safeOp}_ms`, ms); } catch (_) {}
        }
        checkLatency() {
            if (!this.latencyBudget) return { backpressure: false };
            let r;
            try { r = this.latencyBudget.check() || { backpressure: false }; }
            catch (_) { return { backpressure: false }; }
            if (r.backpressure) {
                try { metrics.inc("axelr_latency_backpressure_total"); } catch (_) {}
            }
            return r;
        }

        snapshot() {
            let latency = null;
            if (this.latencyBudget) {
                try { latency = this.latencyBudget.check(); } catch (_) {}
            }
            let memory = null;
            if (this.memoryMonitor) {
                try { memory = this.memoryMonitor.stats(); } catch (_) {}
            }
            return {
                uptimeMs: this._startedAt ? (Date.now() - this._startedAt) : 0,
                workerAlive: this.workerProbe &&
                    typeof this.workerProbe.isAlive === "function"
                    ? this.workerProbe.isAlive() : null,
                glLost: this.glRecovery ? !!this.glRecovery.lost : null,
                tabLeader: this.tabCoordinator
                    ? !!this.tabCoordinator.isLeader : null,
                memory,
                budget: NS._budget ? NS._budget.snapshot() : null,
                latency,
            };
        }

        dispose() {
            this._disposed = true;
            this._attachedEngine = null;
            if (this._timer) { clearInterval(this._timer); this._timer = null; }
            safeDispose(this.workerProbe, "dispose"); this.workerProbe = null;
            safeDispose(this.glRecovery, "detach"); this.glRecovery = null;
            safeDispose(this.tabCoordinator, "dispose"); this.tabCoordinator = null;
            this.memoryMonitor = null;
            this.latencyBudget = null;
            this.storageGuard = null;
        }
    }

    const _health = new RuntimeHealth();
    NS.RuntimeHealth = RuntimeHealth;
    NS.health = _health;

    NS.attachHealthToEngine = (engine) => {
        if (!engine || engine._disposed) return false;
        if (_health._attachedEngine === engine && !_health._disposed) {
            return true; // idempotent: no duplicate probes/timers
        }
        _health._disposed = false; // bfcache restore re-arm
        _health._attachedEngine = engine;
        if (!_health._startedAt) _health._startedAt = Date.now();

        if (engine.cnn && engine.cnn.backend && engine.cnn.backend.canvas) {
            _health.attachGL(engine.cnn.backend.canvas, {
                onLost: () => {
                    if (engine.cnn && engine.cnn.backend) {
                        safeDispose(engine.cnn.backend, "dispose");
                        engine.cnn.backend = null;
                    }
                },
                onRestored: () => {
                    log(3, "GL restored; will recreate backend on next score");
                },
            });
        }
        const local = engine.asrRouter && engine.asrRouter._local;
        const worker = local && (local._worker || local.worker ||
            (local._workers && typeof local._workers.postMessage === "function"
                ? local._workers : null));
        if (worker) {
            _health.attachWorker(worker, {
                onDead: () => {
                    tCount("asr.worker_restart");
                    safeDispose(local, "dispose");
                    if (engine.asrRouter) engine.asrRouter._local = null;
                },
            });
        } else if (local && local._workers) {
            log(2, "local ASR workers target is not a single Worker; probe skipped");
        }
        _health.attachCrossTab("axelr-input-sync-v2");
        _health.startMemoryMonitor({
            onAlarm: () => {
                if (typeof engine.degrade === "function") {
                    try { engine.degrade("memory_gradient"); } catch (_) {}
                }
            },
        });
        _health.startLatencyBudget();
        log(3, "runtime health wired to engine");
        return true;
    };

    NS.getHealthSnapshot = () => {
        const base = _health.snapshot();
        const engine = NS._engine;
        let engineSnap = null;
        if (engine) {
            try {
                engineSnap = engine.snapshot
                    ? engine.snapshot() : { active: true };
            } catch (_) { engineSnap = { active: true, snapshot_error: true }; }
        }
        let metricsSnap = null;
        try {
            metricsSnap = NS.getMetricsSnapshot
                ? NS.getMetricsSnapshot() : null;
        } catch (_) {}
        return { ...base, engine: engineSnap, metrics: metricsSnap,
                 ready: !!NS.READY };
    };

    if (typeof global.addEventListener === "function") {
        global.addEventListener("pagehide", () => {
            try { _health.dispose(); } catch (_) {}
            if (NS._budget) NS._budget.stop();
        });
        // bfcache restore: pagehide disposed us, pageshow re-arms.
        global.addEventListener("pageshow", (e) => {
            if (e && e.persisted) {
                if (NS._budget) NS._budget.start();
                const engine = NS._engine;
                if (engine) {
                    _health._attachedEngine = null;
                    NS.attachHealthToEngine(engine);
                }
            }
        });
    }

    log(3, "runtime loaded (budget + health, ceiling " +
        HARD_CEILING_MB + "MB)");
})(typeof window !== "undefined" ? window : self);
