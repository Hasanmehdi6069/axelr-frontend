/*!
 * axelr-bridge.js — UnifiedIPCBridge · LeaderElection · BroadcastSync ·
 * RTCSync · BridgeCircuitBreaker · IdempotencyCache · EliteBridge
 * (production, merged: bridge + bridge-elite were one IPC owner)
 * Load order: after elite-v2, before setup.
 * Protocol: protocol.json v1.0.0. Init frame id is 0; request ids
 * start at 1. Only the leader tab owns the WebSocket.
 * Removed from bridge-elite: executeDeterministic/searchFirst/
 * runDataQuery/runSandboxCode/verifyWithAhe. Those are agent/worker
 * execution, not IPC, verifyWithAhe used a command absent from
 * protocol.json, and the worker path did not match the build output.
 */
(function (global) {
    "use strict";
    const NS = global.AxelrInput;
    if (!NS || !NS.READY) { console.warn("axelr-bridge: core required"); return; }
    if (NS.__bridgeFinal) return;
    NS.__bridgeFinal = true;
    const log = typeof NS.log === "function" ? NS.log : function () {};
    const telemetry = NS.telemetry || { count() {}, error() {} };
    const metrics = NS.metrics || { inc() {}, set() {}, observe() {} };
    const ERR = NS.ERR || {};
    function tCount(n) { try { telemetry.count(n); } catch (_) {} }
    function tError(c, m) { try { if (telemetry.error) telemetry.error(c, m); } catch (_) {} }
    function mInc(n) { try { metrics.inc(n); } catch (_) {} }
    function mSet(n, v) { try { metrics.set(n, v); } catch (_) {} }
    function mObserve(n, v) { try { metrics.observe(n, v); } catch (_) {} }

    const HAS_BC = typeof BroadcastChannel !== "undefined";
    const HAS_RTC = typeof RTCPeerConnection !== "undefined";

    class BroadcastSync {
        constructor(name, onMessage) {
            this.channel = null;
            this._onMessage = typeof onMessage === "function" ? onMessage : null;
            if (!HAS_BC) return;
            try {
                this.channel = new BroadcastChannel(name);
                this.channel.onmessage = (e) => {
                    if (this._onMessage) {
                        try { this._onMessage(e.data); } catch (_) {}
                    }
                };
            } catch (e) { log(2, "BC init:", e && e.message); }
        }
        send(msg) {
            if (!this.channel) return false;
            try { this.channel.postMessage(msg); return true; }
            catch (_) { return false; }
        }
        close() {
            this._onMessage = null;
            if (this.channel) {
                try { this.channel.close(); } catch (_) {}
                this.channel = null;
            }
        }
    }
    NS.BroadcastSync = BroadcastSync;

    class RTCSync {
        constructor(onMessage, opts = {}) {
            this.onMessage = typeof onMessage === "function" ? onMessage : null;
            // No external STUN by default: privacy-first local sync
            // must not leak to a third party unless caller opts in.
            this.iceServers = opts.iceServers || [];
            this.pc = null; this.dc = null;
        }
        _newPC() {
            this.close();
            const pc = new RTCPeerConnection({ iceServers: this.iceServers });
            this.pc = pc;
            return pc;
        }
        async offer() {
            if (!HAS_RTC) throw new Error("WebRTC unavailable");
            const pc = this._newPC();
            const dc = pc.createDataChannel("axelr-sync", { ordered: true });
            this._bindDC(dc);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            await this._waitIce(pc);
            return JSON.stringify(pc.localDescription);
        }
        async accept(offerSDP) {
            if (!HAS_RTC) throw new Error("WebRTC unavailable");
            const pc = this._newPC();
            pc.ondatachannel = (e) => this._bindDC(e.channel);
            await pc.setRemoteDescription(JSON.parse(offerSDP));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await this._waitIce(pc);
            return JSON.stringify(pc.localDescription);
        }
        async complete(answerSDP) {
            if (!this.pc) throw new Error("RTCSync: no peer connection");
            await this.pc.setRemoteDescription(JSON.parse(answerSDP));
        }
        _waitIce(pc) {
            return new Promise((resolve) => {
                if (pc.iceGatheringState === "complete") return resolve();
                let done = false;
                const finish = () => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    try {
                        pc.removeEventListener("icegatheringstatechange", check);
                    } catch (_) {}
                    resolve();
                };
                const check = () => {
                    if (pc.iceGatheringState === "complete") finish();
                };
                const timer = setTimeout(finish, 3000);
                pc.addEventListener("icegatheringstatechange", check);
            });
        }
        _bindDC(dc) {
            this.dc = dc;
            dc.onmessage = (e) => {
                if (!this.onMessage) return;
                try { this.onMessage(JSON.parse(e.data)); } catch (_) {}
            };
            dc.onclose = () => { if (this.dc === dc) this.dc = null; };
        }
        send(msg) {
            if (!this.dc || this.dc.readyState !== "open") return false;
            try { this.dc.send(JSON.stringify(msg)); return true; }
            catch (_) { return false; }
        }
        close() {
            if (this.dc) { try { this.dc.close(); } catch (_) {} this.dc = null; }
            if (this.pc) { try { this.pc.close(); } catch (_) {} this.pc = null; }
        }
    }
    NS.RTCSync = RTCSync;

    // ── LeaderElection ──────────────────────────────────────────────
    // Web Locks when available (polling ifAvailable so dispose and
    // takeover are clean), BroadcastChannel heartbeat fallback.
    // start()/run() resolve after the first attempt; they never hold
    // the caller hostage for the lifetime of the lock.
    class LeaderElection {
        constructor(lockName = "axelr-ipc-leader", opts = {}) {
            this._lockName = lockName;
            this._candidateId = (typeof crypto !== "undefined" && crypto.randomUUID)
                ? crypto.randomUUID()
                : Math.random().toString(36).slice(2) + Date.now().toString(36);
            this._leaseTimeoutMs = opts.leaseTimeoutMs || 6000;
            this._heartbeatMs = opts.heartbeatMs || 2000;
            this._electionWindowMs = opts.electionWindowMs || 300;
            this._onPromote = opts.onPromote || (() => {});
            this._onDemote = opts.onDemote || (() => {});
            this._isLeader = false;
            this._disposed = false;
            this._started = false;
            this._ready = null;
            this._readyResolve = null;
            this._bc = null;
            this._peers = new Map();
            this._leaderId = null;
            this._lastLeaderSeen = 0;
            this._heartbeatTimer = null;
            this._leaseTimer = null;
            this._electionTimer = null;
            this._lockRetryTimer = null;
            this._lockAttempting = false;
            this._releaseLock = null;
            this._attemptPromise = null;
            this._attemptResolve = null;
            if (HAS_BC) {
                try {
                    this._bc = new BroadcastChannel("axelr-leader-election");
                    this._bc.onmessage = (e) => this._handleBCMessage(e);
                } catch (_) { this._bc = null; }
            }
        }
        run() { return this.start(); }
        start() {
            if (this._ready) return this._ready;
            this._started = true;
            this._ready = new Promise(resolve => { this._readyResolve = resolve; });
            const locks = typeof navigator !== "undefined" ? navigator.locks : null;
            if (locks && typeof locks.request === "function") {
                this._tryLock();
            } else if (this._bc) {
                this._startElection();
                this._leaseTimer = setInterval(() => this._checkLease(), 1000);
            } else {
                // No cross-tab mechanism at all: assume sole tab.
                this._promote();
                this._signalReady();
            }
            return this._ready;
        }
        _signalReady() {
            if (this._readyResolve) {
                const resolve = this._readyResolve;
                this._readyResolve = null;
                resolve(this._isLeader);
            }
        }
        tryAcquire() {
            if (this._isLeader) return Promise.resolve(true);
            if (this._disposed) return Promise.resolve(false);
            const locks = typeof navigator !== "undefined" ? navigator.locks : null;
            if (locks && typeof locks.request === "function") {
                if (!this._attemptPromise) {
                    this._attemptPromise = new Promise(resolve => {
                        this._attemptResolve = resolve;
                    });
                    this._tryLock();
                }
                return this._attemptPromise;
            }
            if (this._bc && Date.now() - this._lastLeaderSeen > this._leaseTimeoutMs) {
                this._leaderId = null;
                this._startElection();
            }
            return Promise.resolve(this._isLeader);
        }
        _signalAttempt(value) {
            if (this._attemptResolve) {
                const resolve = this._attemptResolve;
                this._attemptResolve = null;
                this._attemptPromise = null;
                resolve(value);
            }
        }
        _tryLock() {
            if (this._disposed || this._lockAttempting || this._isLeader) {
                this._signalAttempt(this._isLeader);
                return;
            }
            this._lockAttempting = true;
            let firstCallback = true;
            navigator.locks.request(this._lockName,
                { mode: "exclusive", ifAvailable: true }, async (lock) => {
                    this._lockAttempting = false;
                    if (this._disposed) return;
                    if (!lock) {
                        this._signalReady();
                        this._signalAttempt(false);
                        this._lockRetryTimer = setTimeout(() => this._tryLock(), 1000);
                        return;
                    }
                    this._promote();
                    this._signalReady();
                    this._signalAttempt(true);
                    await new Promise(resolve => { this._releaseLock = resolve; });
                    this._releaseLock = null;
                }).catch((e) => {
                    this._lockAttempting = false;
                    if (this._disposed) return;
                    log(2, "leader-election: web locks failed, BC fallback", e);
                    if (this._bc) {
                        this._startElection();
                        if (!this._leaseTimer) {
                            this._leaseTimer = setInterval(
                                () => this._checkLease(), 1000);
                        }
                    } else {
                        this._promote();
                        this._signalReady();
                    }
                });
            void firstCallback;
        }
        _startElection() {
            if (this._disposed || !this._bc || this._electionTimer) return;
            this._peers.clear();
            try {
                this._bc.postMessage({ type: "candidate", id: this._candidateId });
            } catch (_) {}
            this._electionTimer = setTimeout(() => {
                this._electionTimer = null;
                if (this._disposed || this._isLeader) { this._signalReady(); return; }
                const leaderAlive = this._leaderId &&
                    Date.now() - this._lastLeaderSeen < this._leaseTimeoutMs;
                if (leaderAlive) { this._signalReady(); return; }
                let highest = this._candidateId;
                for (const id of this._peers.keys()) {
                    if (id > highest) highest = id;
                }
                if (highest === this._candidateId) this._promote();
                this._signalReady();
            }, this._electionWindowMs);
        }
        _checkLease() {
            if (this._disposed || this._isLeader) return;
            if (Date.now() - this._lastLeaderSeen > this._leaseTimeoutMs) {
                this._leaderId = null;
                this._startElection();
            }
        }
        _handleBCMessage(e) {
            const data = e && e.data;
            if (!data || data.id === this._candidateId) return;
            if (data.type === "candidate") {
                this._peers.set(data.id, Date.now());
                if (this._isLeader) {
                    if (data.id > this._candidateId) {
                        this._demote(true);
                    } else if (this._bc) {
                        try {
                            this._bc.postMessage(
                                { type: "heartbeat", id: this._candidateId });
                        } catch (_) {}
                    }
                }
            } else if (data.type === "heartbeat") {
                this._leaderId = data.id;
                this._lastLeaderSeen = Date.now();
                if (this._isLeader && data.id > this._candidateId) {
                    this._demote(true);
                }
            } else if (data.type === "resign") {
                if (this._leaderId === data.id) {
                    this._leaderId = null;
                    this._lastLeaderSeen = 0;
                    this._startElection();
                }
            }
        }
        _promote() {
            if (this._isLeader || this._disposed) return;
            this._isLeader = true;
            this._leaderId = this._candidateId;
            this._lastLeaderSeen = Date.now();
            tCount("leader.promoted");
            if (this._bc) {
                const beat = () => {
                    try {
                        this._bc.postMessage(
                            { type: "heartbeat", id: this._candidateId });
                    } catch (_) {}
                };
                beat();
                this._heartbeatTimer = setInterval(beat, this._heartbeatMs);
            }
            try { this._onPromote(); }
            catch (e) { log(2, "leader-election: onPromote failed", e); }
        }
        _demote(notify) {
            if (!this._isLeader) return;
            this._isLeader = false;
            if (this._heartbeatTimer) {
                clearInterval(this._heartbeatTimer);
                this._heartbeatTimer = null;
            }
            tCount("leader.demoted");
            if (notify) {
                try { this._onDemote(); }
                catch (e) { log(2, "leader-election: onDemote failed", e); }
            }
        }
        isLeader() { return this._isLeader; }
        dispose() {
            if (this._disposed) return;
            const wasLeader = this._isLeader;
            this._disposed = true;
            this._demote(false);
            if (this._releaseLock) { this._releaseLock(); this._releaseLock = null; }
            for (const key of ["_lockRetryTimer", "_electionTimer"]) {
                if (this[key]) { clearTimeout(this[key]); this[key] = null; }
            }
            if (this._leaseTimer) {
                clearInterval(this._leaseTimer);
                this._leaseTimer = null;
            }
            if (this._bc) {
                if (wasLeader) {
                    try {
                        this._bc.postMessage(
                            { type: "resign", id: this._candidateId });
                    } catch (_) {}
                }
                try { this._bc.close(); } catch (_) {}
                this._bc = null;
            }
            this._signalReady();
        }
    }
    NS.LeaderElection = LeaderElection;

    // ── UnifiedIPCBridge ────────────────────────────────────────────
    class UnifiedIPCBridge {
        constructor(opts = {}) {
            this.url = opts.url || "ws://127.0.0.1:8765/axelr/v1";
            this.ws = null;
            this.connected = false;
            this.pendingRequests = new Map();
            this.requestId = 0;
            this.sessionId = null;
            this.pythonCoreAvailable = false;
            this.protocolVersion = "1.0.0";
            this.role = "idle"; // idle | leader | follower
            this._reconnectAttempts = 0;
            this._maxReconnectAttempts = opts.maxReconnectAttempts == null
                ? Infinity : opts.maxReconnectAttempts;
            this._reconnectTimer = null;
            this._disposed = false;
            this._handshakeDone = false;
            this._offlineQueue = [];
            this._maxQueueSize = opts.maxQueueSize == null ? 64 : opts.maxQueueSize;
            this._queueTimeoutMs = opts.queueTimeoutMs || 10000;
            this._requestTimeoutMs = opts.requestTimeoutMs || 5000;
            this._connectTimeoutMs = opts.connectTimeoutMs || 2500;
            this._handshakeTimeoutMs = opts.handshakeTimeoutMs || 2000;
            this._useLeaderElection = opts.leaderElection !== false;
            this._leaderElection = null;
            this._wantConnect = false;
            this._connectPromise = null;
            this._listeners = new Map();
            this._intentionalClose = false;
        }
        on(eventType, handler) {
            if (!this._listeners.has(eventType)) {
                this._listeners.set(eventType, new Set());
            }
            this._listeners.get(eventType).add(handler);
            return () => {
                const set = this._listeners.get(eventType);
                if (set) set.delete(handler);
            };
        }
        _emit(type, payload, msg) {
            for (const key of [type, "*"]) {
                const set = this._listeners.get(key);
                if (set) for (const fn of [...set]) {
                    try { fn(payload, msg); } catch (_) {}
                }
            }
        }
        get isLeader() {
            return !this._useLeaderElection ||
                !!(this._leaderElection && this._leaderElection.isLeader());
        }
        async connect() {
            if (this._disposed) return false;
            this._wantConnect = true;
            if (this.connected) return true;
            if (this._connectPromise) return this._connectPromise;
            if (this._useLeaderElection) {
                if (!this._leaderElection) {
                    this._leaderElection = new LeaderElection(
                        "axelr-ipc-leader", {
                            onPromote: () => {
                                this.role = "leader";
                                if (this._wantConnect && !this.connected) {
                                    this._connectSocket();
                                }
                            },
                            onDemote: () => {
                                this.role = "follower";
                                this._closeSocket(true);
                            },
                        });
                }
                let leader = await this._leaderElection.start();
                if (!leader) leader = await this._leaderElection.tryAcquire();
                if (!leader) {
                    this.role = "follower";
                    return false;
                }
                this.role = "leader";
            } else {
                this.role = "leader";
            }
            return this._connectSocket();
        }
        _connectSocket() {
            if (this._disposed || this.connected) {
                return Promise.resolve(this.connected);
            }
            if (this._connectPromise) return this._connectPromise;
            this._connectPromise = this._connectSocketInner()
                .finally(() => { this._connectPromise = null; });
            return this._connectPromise;
        }
        _connectSocketInner() {
            return new Promise((resolve) => {
                let settled = false;
                const settle = (ok) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(connectTimer);
                    resolve(ok);
                };
                let ws;
                try {
                    ws = new WebSocket(this.url);
                } catch (e) {
                    tError(ERR.E_BRIDGE_WS, e && e.message);
                    this._scheduleReconnect();
                    settle(false);
                    return;
                }
                this.ws = ws;
                this._intentionalClose = false;
                const connectTimer = setTimeout(() => {
                    tError(ERR.E_BRIDGE_WS, "connect_timeout");
                    this._closeSocket(false);
                    settle(false);
                }, this._connectTimeoutMs);
                ws.onopen = () => {
                    if (this.ws !== ws) return;
                    clearTimeout(connectTimer);
                    this._handshake(ws).then((ok) => {
                        if (!ok) {
                            this._closeSocket(false);
                            settle(false);
                            return;
                        }
                        this.connected = true;
                        this.pythonCoreAvailable = true;
                        this._reconnectAttempts = 0;
                        tCount("bridge.connected");
                        this._flushQueue();
                        settle(true);
                    });
                };
                ws.onmessage = (event) => {
                    if (this.ws === ws) this._handleMessage(event);
                };
                ws.onerror = () => {
                    tError(ERR.E_BRIDGE_WS, "connect_failed");
                };
                ws.onclose = () => {
                    if (this.ws !== ws) return;
                    const wasConnected = this.connected;
                    this.ws = null;
                    this.connected = false;
                    this.pythonCoreAvailable = false;
                    this._handshakeDone = false;
                    this._resolveAllPending(null);
                    if (wasConnected) tError(ERR.E_BRIDGE_FALLBACK, "closed");
                    settle(false);
                    if (!this._intentionalClose) this._scheduleReconnect();
                    this._intentionalClose = false;
                };
            });
        }
        _handshake(ws) {
            return new Promise((resolve) => {
                let done = false;
                const finish = (env) => {
                    if (done) return;
                    done = true;
                    clearTimeout(timer);
                    ws.removeEventListener("message", handler);
                    if (!env || env.ok === false || !env.payload) {
                        tError(ERR.E_BRIDGE_WS, "handshake_failed");
                        resolve(false);
                        return;
                    }
                    this._handshakeDone = true;
                    this.sessionId = env.payload.session_id || null;
                    this.protocolVersion =
                        env.payload.protocol_version || this.protocolVersion;
                    resolve(true);
                };
                const timer = setTimeout(() => finish(null),
                    this._handshakeTimeoutMs);
                const handler = (evt) => {
                    try {
                        const env = JSON.parse(evt.data);
                        if (env.id === 0 && env.type === "ready") finish(env);
                    } catch (_) {}
                };
                ws.addEventListener("message", handler);
                try {
                    ws.send(JSON.stringify({
                        type: "init", id: 0,
                        payload: { client_version: "4.0.0", tier: "auto" },
                    }));
                } catch (_) { finish(null); }
            });
        }
        _scheduleReconnect() {
            if (this._disposed || !this._wantConnect) return;
            if (this._useLeaderElection && !this.isLeader) return;
            if (this._reconnectAttempts >= this._maxReconnectAttempts) return;
            if (this._reconnectTimer) return;
            this._reconnectAttempts++;
            const delay = Math.min(30000,
                1000 * Math.pow(2, Math.min(this._reconnectAttempts, 5))) +
                Math.floor(Math.random() * 250);
            this._reconnectTimer = setTimeout(() => {
                this._reconnectTimer = null;
                if (this._wantConnect && !this.connected) {
                    this._connectSocket();
                }
            }, delay);
        }
        send(type, payload = {}, opts = {}) {
            if (this._disposed) return Promise.resolve(null);
            const id = Number.isInteger(opts.id) && opts.id > 0
                ? opts.id : ++this.requestId;
            if (id > this.requestId) this.requestId = id;
            if (!this.connected || !this.ws || !this._handshakeDone) {
                if (opts.queue === false || type === "init") {
                    return Promise.resolve(null);
                }
                if (this._offlineQueue.length >= this._maxQueueSize) {
                    tCount("bridge.queue_overflow");
                    return Promise.resolve(null);
                }
                return new Promise((resolve) => {
                    const entry = { type, payload, id, resolve, timer: null };
                    entry.timer = setTimeout(() => {
                        const i = this._offlineQueue.indexOf(entry);
                        if (i !== -1) this._offlineQueue.splice(i, 1);
                        resolve(null);
                    }, this._queueTimeoutMs);
                    this._offlineQueue.push(entry);
                });
            }
            return this._sendNow(type, payload, id);
        }
        _sendNow(type, payload, id) {
            if (this.pendingRequests.has(id)) return Promise.resolve(null);
            return new Promise((resolve) => {
                const timer = setTimeout(() => {
                    this.pendingRequests.delete(id);
                    resolve(null);
                }, this._requestTimeoutMs);
                this.pendingRequests.set(id, { resolve, timer });
                try {
                    this.ws.send(JSON.stringify({ type, id, payload }));
                } catch (_) {
                    clearTimeout(timer);
                    this.pendingRequests.delete(id);
                    resolve(null);
                }
            });
        }
        _flushQueue() {
            if (!this.connected) return;
            const queued = this._offlineQueue.splice(0);
            for (const entry of queued) {
                clearTimeout(entry.timer);
                this._sendNow(entry.type, entry.payload, entry.id)
                    .then(entry.resolve);
            }
        }
        _resolveAllPending(value) {
            for (const entry of this.pendingRequests.values()) {
                clearTimeout(entry.timer);
                entry.resolve(value);
            }
            this.pendingRequests.clear();
        }
        _handleMessage(event) {
            let msg;
            try { msg = JSON.parse(event.data); } catch (_) { return; }
            if (!msg || typeof msg !== "object") return;
            if (typeof msg.type === "string") {
                this._emit(msg.type, msg.payload || {}, msg);
            }
            if (typeof msg.id === "number" && this.pendingRequests.has(msg.id)) {
                const entry = this.pendingRequests.get(msg.id);
                this.pendingRequests.delete(msg.id);
                clearTimeout(entry.timer);
                entry.resolve(msg.ok === false ? null : (msg.payload || {}));
            }
        }
        isConnected() { return this.connected; }
        stats() {
            return {
                connected: this.connected,
                role: this.role,
                queueLength: this._offlineQueue.length,
                pending: this.pendingRequests.size,
                reconnectAttempts: this._reconnectAttempts,
                sessionId: this.sessionId,
            };
        }
        _closeSocket(intentional) {
            this._intentionalClose = !!intentional;
            if (this._reconnectTimer) {
                clearTimeout(this._reconnectTimer);
                this._reconnectTimer = null;
            }
            if (this.ws) {
                const ws = this.ws;
                try { ws.close(); } catch (_) {}
                // Fake/odd sockets may not fire onclose synchronously.
                if (this.ws === ws && intentional) {
                    this.ws = null;
                    this.connected = false;
                    this.pythonCoreAvailable = false;
                    this._handshakeDone = false;
                    this._resolveAllPending(null);
                }
            }
        }
        dispose() {
            if (this._disposed) return;
            this._disposed = true;
            this._wantConnect = false;
            this._closeSocket(true);
            this._resolveAllPending(null);
            for (const entry of this._offlineQueue.splice(0)) {
                clearTimeout(entry.timer);
                entry.resolve(null);
            }
            if (this._leaderElection) {
                this._leaderElection.dispose();
                this._leaderElection = null;
            }
            this._listeners.clear();
            this.connected = false;
            this.pythonCoreAvailable = false;
            this._handshakeDone = false;
            this.role = "idle";
        }
    }
    NS.UnifiedIPCBridge = UnifiedIPCBridge;

    // ── Circuit breaker ─────────────────────────────────────────────
    class BridgeCircuitBreaker {
        constructor(opts = {}) {
            this.threshold = opts.threshold == null ? 5 : opts.threshold;
            this.recoveryMs = opts.recoveryMs == null ? 30000 : opts.recoveryMs;
            this.state = "closed";
            this._failures = 0;
            this._openedAt = 0;
            this._halfOpenStarted = 0;
            this._halfOpenTimeoutMs = opts.halfOpenTimeoutMs || 5000;
            this._probeInFlight = false;
        }
        allow() {
            const now = Date.now();
            if (this.state === "closed") return true;
            if (this.state === "open") {
                if (now - this._openedAt >= this.recoveryMs) {
                    this.state = "half_open";
                    this._halfOpenStarted = now;
                    this._probeInFlight = true;
                    tCount("bridge.circuit_half_open");
                    return true;
                }
                return false;
            }
            // half_open: exactly one probe at a time.
            if (this._probeInFlight) {
                if (now - this._halfOpenStarted > this._halfOpenTimeoutMs) {
                    this._open("half_open_timeout");
                }
                return false;
            }
            this._probeInFlight = true;
            this._halfOpenStarted = now;
            return true;
        }
        recordSuccess() {
            this._probeInFlight = false;
            if (this.state !== "closed") tCount("bridge.circuit_closed");
            this.state = "closed";
            this._failures = 0;
        }
        recordFailure() {
            this._probeInFlight = false;
            this._failures++;
            if (this.state === "half_open" ||
                    this._failures >= this.threshold) {
                this._open("failure_threshold");
            }
        }
        _open(reason) {
            this.state = "open";
            this._openedAt = Date.now();
            this._probeInFlight = false;
            tCount("bridge.circuit_open");
            mInc("axelr_circuit_open_total");
            log(2, "bridge circuit OPEN (" + reason + ")");
        }
        snapshot() {
            return {
                state: this.state, failures: this._failures,
                threshold: this.threshold, openedAt: this._openedAt,
            };
        }
    }
    NS.BridgeCircuitBreaker = BridgeCircuitBreaker;

    // ── Protocol validation (protocol.json v1.0.0) ──────────────────
    const VALID_TYPES = new Set([
        "init", "transcribe", "transcribe_pcm", "correct", "calibrate",
        "context", "drain", "ping", "shutdown", "resume",
        "degrade_status", "cancel", "config",
    ]);
    function validateEnvelope(env) {
        const issues = [];
        if (!env || typeof env !== "object" || Array.isArray(env)) {
            return { ok: false, issues: ["not an object"] };
        }
        for (const f of ["type", "id", "payload"]) {
            if (!(f in env)) issues.push("missing: " + f);
        }
        if (typeof env.type !== "string" || !VALID_TYPES.has(env.type)) {
            issues.push("unknown type: " + env.type);
        }
        if (!Number.isInteger(env.id) || env.id < 0) {
            issues.push("id must be a non-negative integer");
        }
        const payload = env.payload;
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
            issues.push("payload must be a plain object");
        }
        return { ok: issues.length === 0, issues };
    }
    NS.validateEnvelope = validateEnvelope;

    class IdempotencyCache {
        constructor(cap = 128, ttlMs = 60000) {
            this.cap = Math.max(1, Math.floor(cap) || 128);
            this.ttlMs = ttlMs;
            this._seen = new Map();
        }
        check(id) {
            const entry = this._seen.get(id);
            if (!entry) return null;
            if (Date.now() - entry.ts > this.ttlMs) {
                this._seen.delete(id);
                return null;
            }
            return entry.result;
        }
        record(id, result) {
            if (this._seen.has(id)) this._seen.delete(id);
            while (this._seen.size >= this.cap) {
                this._seen.delete(this._seen.keys().next().value);
            }
            this._seen.set(id, { ts: Date.now(), result });
        }
        stats() { return { size: this._seen.size, cap: this.cap }; }
    }
    NS.IdempotencyCache = IdempotencyCache;

    // ── EliteBridge wrapper ─────────────────────────────────────────
    class EliteBridge {
        constructor(opts = {}) {
            this.inner = new UnifiedIPCBridge(opts);
            this.circuit = new BridgeCircuitBreaker(opts.circuit || {});
            this.dedup = new IdempotencyCache(
                opts.dedupCap || 128, opts.dedupTtlMs || 60000);
            this._inflight = new Map();
            this._invalidDrops = 0;
            this._nextId = 0;
            this._disposed = false;
        }
        async connect() {
            if (this._disposed) return false;
            if (!this.circuit.allow()) {
                tCount("bridge.blocked_by_circuit");
                return false;
            }
            try {
                const ok = await this.inner.connect();
                mSet("axelr_bridge_connected", ok ? 1 : 0);
                if (ok) {
                    this.circuit.recordSuccess();
                } else if (this.inner.role === "follower") {
                    // Follower tab is correct behaviour, not a failure;
                    // counting it opened the circuit in every extra tab.
                    this.circuit.recordSuccess();
                } else {
                    this.circuit.recordFailure();
                }
                return ok;
            } catch (e) {
                this.circuit.recordFailure();
                tError(ERR.E_BRIDGE_WS, e && e.message);
                return false;
            }
        }
        async send(type, payload = {}, opts = {}) {
            if (this._disposed) return null;
            const id = opts.id != null ? opts.id : ++this._nextId;
            if (id > this._nextId) this._nextId = id;
            const envelope = { type, id, payload };
            const v = validateEnvelope(envelope);
            if (!v.ok) {
                this._invalidDrops++;
                mInc("axelr_bridge_invalid_total");
                tCount("bridge.invalid_envelope");
                log(2, "invalid envelope:", v.issues.join(", "));
                return null;
            }
            if (opts.idempotent) {
                const cached = this.dedup.check(id);
                if (cached !== null) {
                    mInc("axelr_bridge_dedup_total");
                    tCount("bridge.dedup_hit");
                    return cached;
                }
                const pending = this._inflight.get(id);
                if (pending) return pending;
            }
            if (!this.circuit.allow()) {
                tCount("bridge.send_blocked_circuit");
                return null;
            }
            const run = (async () => {
                const t0 = typeof performance !== "undefined"
                    ? performance.now() : Date.now();
                try {
                    mInc("axelr_bridge_sends_total");
                    // Same id on the wire as in dedup/validation.
                    const result = await this.inner.send(type, payload, { id });
                    const elapsed = (typeof performance !== "undefined"
                        ? performance.now() : Date.now()) - t0;
                    mObserve("axelr_ipc_roundtrip_ms", elapsed);
                    if (result === null) {
                        this.circuit.recordFailure();
                        tCount("bridge.send_null");
                    } else {
                        this.circuit.recordSuccess();
                        if (opts.idempotent) this.dedup.record(id, result);
                    }
                    return result;
                } catch (e) {
                    this.circuit.recordFailure();
                    mInc("axelr_bridge_errors_total");
                    tError(ERR.E_BRIDGE_WS, "send:" + (e && e.message));
                    return null;
                } finally {
                    this._inflight.delete(id);
                }
            })();
            if (opts.idempotent) this._inflight.set(id, run);
            return run;
        }
        on(eventType, handler) { return this.inner.on(eventType, handler); }
        isConnected() { return this.inner.isConnected(); }
        get sessionId() { return this.inner.sessionId; }
        get connected() { return this.inner.connected; }
        get role() { return this.inner.role; }
        stats() {
            return {
                connected: this.isConnected(),
                role: this.inner.role,
                circuit: this.circuit.snapshot(),
                dedup: this.dedup.stats(),
                invalidDrops: this._invalidDrops,
                inner: this.inner.stats(),
                sessionId: this.sessionId,
            };
        }
        dispose() {
            if (this._disposed) return;
            this._disposed = true;
            this._inflight.clear();
            try { this.inner.dispose(); } catch (_) {}
        }
    }
    NS.EliteBridge = EliteBridge;
    NS.createEliteBridge = (opts) => new EliteBridge(opts);

    log(3, "bridge loaded (BC=" + HAS_BC + " RTC=" + HAS_RTC +
        " leader_election=1 circuit=1)");
})(typeof window !== "undefined" ? window : self);
