// js/05-recovery.js
// AXELR AI — ELITE Emergency Fallback & Resilience System v3.0
(function () {
  'use strict';
  if (window.__axelr_recovery_elite) {
    return;
  }
  window.__axelr_recovery_elite = true;

  const RECOVERY_CONFIG = {
    PRIMARY_KEY: 'axelr_recovery_state_v3',
    FALLBACK_KEYS: ['axelr_recovery_state_v2', 'axelr_recovery_state'],
    MIRROR_KEY: 'axelr_recovery_mirror',
    CRASH_LOG_KEY: 'axelr_crash_log',
    HEARTBEAT_KEY: 'axelr_heartbeat',
    STATE_CAPTURE_INTERVAL: 1000,
    CRASH_DETECTION_THRESHOLD: 5000,
    MAX_RECOVERY_ATTEMPTS: 10,
    MAX_STATE_AGE: 7 * 24 * 60 * 60 * 1000,
    EMERGENCY_BACKUP_INTERVAL: 30000,
    HEALTH_CHECK_INTERVAL: 2000,
    MAX_CRASH_LOGS: 100,
    MEMORY_THRESHOLD: 400,
    NETWORK_TIMEOUT: 3000,
  };

  const RECOVERY_LEVELS = {
    NOMINAL: 'nominal',
    DEGRADED: 'degraded',
    FALLBACK: 'fallback',
    EMERGENCY: 'emergency',
    CRITICAL: 'critical'
  };

  const ERROR_PATTERNS = {
    OUT_OF_MEMORY: ['out of memory', 'heap limit', 'allocation failed'],
    NETWORK_FAILURE: ['network error', 'fetch failed', 'aborted', 'timeout'],
    RUNTIME_CRASH: ['uncaught exception', 'internal error', 'null reference'],
    UI_HANG: ['layout timeout', 'render blocked', 'long task'],
    AUTH_FAILURE: ['unauthorized', 'token expired', 'invalid session']
  };

  let state = {
    level: RECOVERY_LEVELS.NOMINAL,
    consecutiveFailures: 0,
    recoveryAttempts: 0,
    lastCrashTimestamp: 0,
    activeFallbackMode: null,
    systemHealth: 100,
    lastHeartbeat: Date.now(),
    recoveryTimer: null,
    healthTimer: null,
    backupTimer: null,
    networkStatus: navigator.onLine,
    memoryUsage: 0,
    uptime: performance.now(),
    crashHistory: [],
    fallbackStack: [],
    gracefulDegradation: true
  };

  const fallbackStrategies = {
    immediate: [],
    deferred: [],
    emergency: []
  };

  const { apiFetch, log, telemetry } = window.Axelr || {};
  const showToast = (...a) => { if (window.Axelr && window.Axelr.showToast) window.Axelr.showToast(...a); };
  const st = window.Axelr?.state || {};

  class EliteRecoverySystem {
    constructor() {
      this.memoryCache = new Map();
      this.stateBuffer = [];
      this.crashDetector = new CrashDetector();
      this.healthMonitor = new HealthMonitor();
      this.fallbackEngine = new FallbackEngine();
      this.stateValidator = new StateValidator();
      this.persistenceManager = new PersistenceManager();
    }

    async initialize() {
      try {
        await this.persistenceManager.init();
        await this.healthMonitor.start();
        await this.crashDetector.start();
        await this.loadHistoricalState();
        this.startContinuousCapture();
        this.startEmergencyBackup();
        this.registerGlobalHandlers();
        await this.attemptAutoRecovery();
        this.logSystemStatus('SYSTEM_INITIALIZED');
        return true;
      } catch (err) {
        return false;
      }
    }

    registerGlobalHandlers() {
      window.addEventListener('error', this.handleGlobalError.bind(this));
      window.addEventListener('unhandledrejection', this.handlePromiseRejection.bind(this));
      window.addEventListener('beforeunload', this.handleShutdown.bind(this));
      window.addEventListener('online', this.handleNetworkChange.bind(this, true));
      window.addEventListener('offline', this.handleNetworkChange.bind(this, false));
      window.addEventListener('visibilitychange', this.handleVisibilityChange.bind(this));
      window.addEventListener('freeze', this.handleFreeze.bind(this));
      window.addEventListener('resume', this.handleResume.bind(this));
    }

    async captureState() {
      try {
        const currentState = this.buildStateSnapshot();
        const validated = this.stateValidator.validate(currentState);
        if (!validated) return false;

        this.stateBuffer.push(currentState);
        if (this.stateBuffer.length > 10) this.stateBuffer.shift();

        await this.persistenceManager.save(currentState);
        this.updateHealthMetrics();
        return true;
      } catch (err) {
        state.consecutiveFailures++;
        return false;
      }
    }

    buildStateSnapshot() {
      return {
        id: crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(),
        timestamp: Date.now(),
        uptime: performance.now(),
        level: state.level,
        messages: st?.messages || [],
        currentLogId: st?.currentLogId,
        activeWorkspace: st?.activeWorkspace || 'core',
        context: st?.context || {},
        preferences: st?.preferences || {},
        uiState: this.captureUIState(),
        network: state.networkStatus,
        memory: state.memoryUsage,
        scrollPosition: window.scrollY,
        url: window.location.href,
        userActivity: this.getUserActivityMetrics(),
        systemLoad: this.getSystemMetrics()
      };
    }

    captureUIState() {
      return {
        activeTab: document.querySelector('.tab.active')?.dataset?.id,
        sidebarOpen: document.body.classList.contains('sidebar-open'),
        modalStack: Array.from(document.querySelectorAll('.modal')).map(m => m.dataset?.type),
        inputFocus: document.activeElement?.tagName === 'INPUT' ? document.activeElement.id : null,
        viewport: { width: window.innerWidth, height: window.innerHeight }
      };
    }

    getUserActivityMetrics() {
      return {
        lastKeystroke: window.__lastKeystroke || 0,
        lastMouseMove: window.__lastMouseMove || 0,
        sessionStart: window.__sessionStart || Date.now(),
        typingRate: window.__typingRate || 0
      };
    }

    getSystemMetrics() {
      return {
        memory: performance.memory ? {
          used: performance.memory.usedJSHeapSize,
          total: performance.memory.totalJSHeapSize,
          limit: performance.memory.jsHeapSizeLimit
        } : null,
        cpu: navigator.hardwareConcurrency || 4,
        connection: navigator.connection ? {
          type: navigator.connection.effectiveType,
          rtt: navigator.connection.rtt,
          downlink: navigator.connection.downlink
        } : null
      };
    }

    async attemptAutoRecovery() {
      try {
        return true;
      } catch (e) {
        return false;
      }
    }

    async attemptRecovery() {
      state.recoveryAttempts++;
      const savedStates = await this.persistenceManager.loadAll();

      for (const savedState of savedStates) {
        if (!this.stateValidator.isValid(savedState)) continue;
        if (this.stateValidator.isStale(savedState)) continue;

        const restored = await this.applyState(savedState);
        if (restored) {
          this.onRecoverySuccess(savedState);
          return true;
        }
      }

      await this.fallbackEngine.activateEmergencyMode();
      return false;
    }

    async applyState(savedState) {
      try {
        if (!st) return false;

        st.messages = savedState.messages || [];
        st.currentLogId = savedState.currentLogId;
        st.activeWorkspace = savedState.activeWorkspace || 'core';
        st.context = savedState.context || {};
        st.preferences = savedState.preferences || {};

        if (savedState.uiState) {
          await this.restoreUIState(savedState.uiState);
        }

        window.scrollTo(0, savedState.scrollPosition || 0);
        return true;
      } catch (err) {
        return false;
      }
    }

    async restoreUIState(uiState) {
      return new Promise(resolve => {
        setTimeout(() => {
          if (uiState.sidebarOpen) {
            document.body.classList.add('sidebar-open');
          }
          resolve(true);
        }, 50);
      });
    }

    handleGlobalError(event) {
      this.crashDetector.recordError({
        message: event.message,
        filename: event.filename,
        line: event.lineno,
        column: event.colno,
        stack: event.error?.stack,
        timestamp: Date.now()
      });

      this.escalateRecoveryLevel();
      this.captureState();
      this.fallbackEngine.deployImmediateFallback();
    }

    handlePromiseRejection(event) {
      this.crashDetector.recordRejection(event.reason);
      this.escalateRecoveryLevel();
    }

    handleNetworkChange(online) {
      state.networkStatus = online;
      if (!online) {
        this.fallbackEngine.activateOfflineMode();
      } else {
        this.fallbackEngine.deactivateOfflineMode();
      }
    }

    handleVisibilityChange() {
      if (!document.hidden) {
        this.healthMonitor.ping();
        this.attemptRecovery();
      } else {
        this.captureState();
      }
    }

    handleFreeze() {
      this.captureState();
      this.logSystemStatus('PAGE_FROZEN');
    }

    handleResume() {
      this.attemptRecovery();
      this.logSystemStatus('PAGE_RESUMED');
    }

    handleShutdown() {
      this.captureState();
      this.persistenceManager.flush();
    }

    escalateRecoveryLevel() {
      state.consecutiveFailures++;

      if (state.consecutiveFailures >= 8) {
        state.level = RECOVERY_LEVELS.CRITICAL;
      } else if (state.consecutiveFailures >= 5) {
        state.level = RECOVERY_LEVELS.EMERGENCY;
      } else if (state.consecutiveFailures >= 3) {
        state.level = RECOVERY_LEVELS.FALLBACK;
      } else if (state.consecutiveFailures >= 1) {
        state.level = RECOVERY_LEVELS.DEGRADED;
      }

      this.fallbackEngine.adaptToLevel(state.level);
    }

    deescalateRecoveryLevel() {
      state.consecutiveFailures = Math.max(0, state.consecutiveFailures - 1);

      if (state.consecutiveFailures === 0) {
        state.level = RECOVERY_LEVELS.NOMINAL;
      } else if (state.consecutiveFailures <= 2) {
        state.level = RECOVERY_LEVELS.DEGRADED;
      } else if (state.consecutiveFailures <= 4) {
        state.level = RECOVERY_LEVELS.FALLBACK;
      }

      this.fallbackEngine.adaptToLevel(state.level);
    }

    startContinuousCapture() {
      if (state.recoveryTimer) clearInterval(state.recoveryTimer);
      state.recoveryTimer = setInterval(() => {
        this.captureState();
        this.deescalateRecoveryLevel();
      }, RECOVERY_CONFIG.STATE_CAPTURE_INTERVAL);
    }

    startEmergencyBackup() {
      if (state.backupTimer) clearInterval(state.backupTimer);
      state.backupTimer = setInterval(() => {
        this.persistenceManager.createMirrorBackup();
      }, RECOVERY_CONFIG.EMERGENCY_BACKUP_INTERVAL);
    }

    updateHealthMetrics() {
      if (performance.memory) {
        state.memoryUsage = (performance.memory.usedJSHeapSize / 1048576).toFixed(2);
      }

      const healthScore = Math.max(0, 100 - (state.consecutiveFailures * 12.5));
      state.systemHealth = healthScore;
    }

    onRecoverySuccess(savedState) {
      state.consecutiveFailures = 0;
      state.recoveryAttempts = 0;
      state.level = RECOVERY_LEVELS.NOMINAL;

      this.logSystemStatus('RECOVERY_SUCCESS', savedState.id);
    }

    async loadHistoricalState() {
      const crashLogs = await this.persistenceManager.loadCrashLogs();
      state.crashHistory = crashLogs || [];
    }

    logSystemStatus(event, data = null) {
      const logEntry = {
        event,
        level: state.level,
        health: state.systemHealth,
        timestamp: Date.now(),
        data
      };

      if (telemetry?.log) {
        telemetry.log('recovery', logEntry);
      }
    }

    getStatus() {
      return {
        level: state.level,
        health: state.systemHealth,
        attempts: state.recoveryAttempts,
        failures: state.consecutiveFailures,
        network: state.networkStatus,
        memory: state.memoryUsage,
        uptime: performance.now()
      };
    }

    forceRecovery() {
      return this.attemptRecovery();
    }

    forceBackup() {
      return this.captureState();
    }

    clearAllState() {
      return this.persistenceManager.clearAll();
    }
  }

  class CrashDetector {
    constructor() {
      this.patterns = ERROR_PATTERNS;
      this.recentErrors = [];
    }

    start() {
      setInterval(() => this.analyzePatterns(), 1000);
      return true;
    }

    recordError(error) {
      this.recentErrors.push({
        ...error,
        categorized: this.categorizeError(error.message)
      });

      if (this.recentErrors.length > 50) this.recentErrors.shift();
      if (this.persistenceManager && typeof this.persistenceManager.saveCrashLog === 'function') {
        try {
          this.persistenceManager.saveCrashLog(error);
        } catch (e) {
        }
      }
    }

    recordRejection(reason) {
      this.recordError({
        message: String(reason),
        type: 'unhandled_rejection'
      });
    }

    categorizeError(message) {
      const lower = message.toLowerCase();
      for (const [category, patterns] of Object.entries(this.patterns)) {
        if (patterns.some(p => lower.includes(p))) {
          return category;
        }
      }
      return 'unknown';
    }

    analyzePatterns() {
      if (this.recentErrors.length >= 3) {
        const categories = this.recentErrors.slice(-3).map(e => e.categorized);
        if (categories.every(c => c === categories[0])) {
          eliteRecovery.escalateRecoveryLevel();
        }
      }
    }
  }

  class HealthMonitor {
    constructor() {
      this.lastPing = Date.now();
      this.latencySamples = [];
    }

    start() {
      if (state.healthTimer) clearInterval(state.healthTimer);
      state.healthTimer = setInterval(() => this.checkHealth(), RECOVERY_CONFIG.HEALTH_CHECK_INTERVAL);
      return true;
    }

    ping() {
      this.lastPing = Date.now();
    }

    checkHealth() {
      const now = Date.now();
      const timeSincePing = now - this.lastPing;

      if (timeSincePing > RECOVERY_CONFIG.CRASH_DETECTION_THRESHOLD) {
        eliteRecovery.escalateRecoveryLevel();
        eliteRecovery.captureState();
      }

      state.lastHeartbeat = now;
    }

    getLatency() {
      return this.latencySamples.length > 0
        ? this.latencySamples.reduce((a, b) => a + b, 0) / this.latencySamples.length
        : 0;
    }
  }

  class FallbackEngine {
    constructor() {
      this.activeMode = null;
      this.modeStack = [];
    }

    deployImmediateFallback() {
      if (!state.gracefulDegradation) return;

      if (st?.messages && st.messages.length > 0) {
        st._backupMessages = [...st.messages];
      }

      this.modeStack.push({
        mode: 'immediate_fallback',
        timestamp: Date.now()
      });
    }

    activateOfflineMode() {
      this.activeMode = 'offline';
      if (st) st.offlineMode = true;
    }

    deactivateOfflineMode() {
      this.activeMode = null;
      if (st) st.offlineMode = false;
    }

    activateEmergencyMode() {
      this.activeMode = 'emergency';
      state.level = RECOVERY_LEVELS.EMERGENCY;

      document.body.classList.add('emergency-mode');

      if (typeof showToast === 'function') {
        try {
        } catch (e) {
        }
      }
    }

    adaptToLevel(level) {
      switch (level) {
        case RECOVERY_LEVELS.CRITICAL:
          this.activateEmergencyMode();
          break;
        case RECOVERY_LEVELS.EMERGENCY:
          this.reduceUIComplexity();
          break;
        case RECOVERY_LEVELS.FALLBACK:
          this.disableNonCriticalFeatures();
          break;
        default:
          this.restoreFullFunctionality();
      }
    }

    reduceUIComplexity() {
      document.body.classList.add('reduced-motion');
      document.body.classList.add('simplified-ui');
    }

    disableNonCriticalFeatures() {
      document.body.classList.add('fallback-mode');
    }

    restoreFullFunctionality() {
      document.body.classList.remove('reduced-motion', 'simplified-ui', 'fallback-mode', 'emergency-mode');
    }
  }

  class StateValidator {
    validate(state) {
      if (!state || typeof state !== 'object') return false;
      if (!state.timestamp || !state.id) return false;
      if (!Array.isArray(state.messages)) return false;
      return true;
    }

    isValid(savedState) {
      return this.validate(savedState);
    }

    isStale(savedState) {
      const age = Date.now() - savedState.timestamp;
      return age > RECOVERY_CONFIG.MAX_STATE_AGE;
    }
  }

  class PersistenceManager {
    constructor() {
      this.storageQueue = [];
      this.pendingFlush = false;
    }

    async init() {
      return true;
    }

    async save(state) {
      try {
        localStorage.setItem(RECOVERY_CONFIG.PRIMARY_KEY, JSON.stringify(state));
        this.queueFlush();
        return true;
      } catch (err) {
        return false;
      }
    }

    async loadAll() {
      const states = [];

      for (const key of [RECOVERY_CONFIG.PRIMARY_KEY, ...RECOVERY_CONFIG.FALLBACK_KEYS, RECOVERY_CONFIG.MIRROR_KEY]) {
        try {
          const data = localStorage.getItem(key);
          if (data) {
            const parsed = JSON.parse(data);
            states.push(parsed);
          }
        } catch (err) { }
      }

      return states.sort((a, b) => b.timestamp - a.timestamp);
    }

    async createMirrorBackup() {
      try {
        const primary = localStorage.getItem(RECOVERY_CONFIG.PRIMARY_KEY);
        if (primary) {
          localStorage.setItem(RECOVERY_CONFIG.MIRROR_KEY, primary);
        }
      } catch (err) { }
    }

    async saveCrashLog(error) {
      try {
        const logs = JSON.parse(localStorage.getItem(RECOVERY_CONFIG.CRASH_LOG_KEY) || '[]');
        logs.push({ ...error, timestamp: Date.now() });
        if (logs.length > RECOVERY_CONFIG.MAX_CRASH_LOGS) {
          logs.splice(0, logs.length - RECOVERY_CONFIG.MAX_CRASH_LOGS);
        }
        localStorage.setItem(RECOVERY_CONFIG.CRASH_LOG_KEY, JSON.stringify(logs));
      } catch (err) { }
    }

    async loadCrashLogs() {
      try {
        return JSON.parse(localStorage.getItem(RECOVERY_CONFIG.CRASH_LOG_KEY) || '[]');
      } catch (err) {
        return [];
      }
    }

    queueFlush() {
      if (!this.pendingFlush) {
        this.pendingFlush = true;
        setTimeout(() => this.flush(), 100);
      }
    }

    flush() {
      this.pendingFlush = false;
      try {
        localStorage.setItem(RECOVERY_CONFIG.HEARTBEAT_KEY, Date.now().toString());
      } catch (err) { }
    }

    async clearAll() {
      localStorage.removeItem(RECOVERY_CONFIG.PRIMARY_KEY);
      localStorage.removeItem(RECOVERY_CONFIG.MIRROR_KEY);
      localStorage.removeItem(RECOVERY_CONFIG.CRASH_LOG_KEY);
      return true;
    }
  }

  const eliteRecovery = new EliteRecoverySystem();

  window.Axelr = window.Axelr || {};
  window.Axelr.recovery = {
    init: () => eliteRecovery.initialize(),
    capture: () => eliteRecovery.captureState(),
    restore: () => eliteRecovery.attemptRecovery(),
    force: () => eliteRecovery.forceRecovery(),
    backup: () => eliteRecovery.forceBackup(),
    clear: () => eliteRecovery.clearAllState(),
    status: () => eliteRecovery.getStatus(),
    getInstance: () => eliteRecovery
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => eliteRecovery.initialize());
  } else {
    eliteRecovery.initialize();
  }

  window.__lastKeystroke = Date.now();
  window.__lastMouseMove = Date.now();
  window.__sessionStart = Date.now();

  document.addEventListener('keydown', () => { window.__lastKeystroke = Date.now(); });
  document.addEventListener('mousemove', () => { window.__lastMouseMove = Date.now(); });
})();
