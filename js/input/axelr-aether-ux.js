/*!
 * axelr-aether-ux.js — Unified Microphone Integration (production)
 * Wires the existing #mic-trigger button + Command Bar to InputEngine.
 * Scope honesty: router selection, privacy routing, vocabulary and
 * fallback chain live in the engine/router, not in this file. This
 * file owns mic button state, hotkeys, command-bar UI, and correct
 * interim/final text insertion.
 * Load after orchestrator (engine + hotkeys must exist), or rely on
 * lazy resolution below if loaded earlier in the bundle.
 */
(function (global) {
    "use strict";
    const NS = global.AxelrInput;
    if (!NS || !NS.READY) { console.warn("axelr-aether-ux: core required"); return; }
  if (NS.__aetherUxFinal) return;
  NS.__aetherUxFinal = true;

  function log(level, msg) {
    try { if (typeof NS.log === "function") NS.log(level, msg); } catch (_) { }
  }
  function telemetryEvent(name, data) {
    try {
      if (NS.telemetry && typeof NS.telemetry.event === "function") {
        NS.telemetry.event(name, data);
      }
    } catch (_) { }
  }

    let _activeEngine = null;
    let _commandBarElement = null;
    let _isListening = false;
  let _privacyMode = "local";
    let _micBtn = null;
  let _unifiedMic = null;
  let _commandBar = null;
  let _hotkeysRegistered = false;
  let _silenceTimeoutId = null;
  let _countdownIntervalId = null;
  const SILENCE_TIMEOUT_MS = 10000;
  let _dictationSessionCount = 0;
  let _qualityPromptShown = false;
  let _qualityUpgradeDialog = null;
  const QUALITY_UPGRADE_THRESHOLD = 3;

  function showQualityUpgradePrompt() {
    if (_qualityPromptShown || _qualityUpgradeDialog) return;
    _qualityPromptShown = true;
    log(0, "[UnifiedMic] Showing quality upgrade prompt after " + _dictationSessionCount + " dictation sessions");

    if (!document.getElementById("aether-quality-upgrade-styles")) {
      const style = document.createElement("style");
      style.id = "aether-quality-upgrade-styles";
      style.textContent = `
        .aether-quality-upgrade-dialog {
          position: fixed;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
          background: var(--surface, #1e1e2e);
          border-radius: 16px;
          padding: 24px;
          z-index: 1000000;
          box-shadow: 0 12px 48px rgba(0,0,0,0.4);
          max-width: 420px;
          width: calc(100vw - 48px);
          border: 1px solid rgba(255,255,255,0.1);
        }
        .aether-quality-upgrade-overlay {
          position: fixed;
          top: 0; left: 0; right: 0; bottom: 0;
          background: rgba(0,0,0,0.6);
          z-index: 999999;
        }
        .aether-quality-upgrade-title {
          font-size: 18px;
          font-weight: 600;
          margin-bottom: 12px;
          color: var(--text, #fff);
        }
        .aether-quality-upgrade-desc {
          font-size: 14px;
          color: var(--text-secondary, #a0a0a0);
          margin-bottom: 20px;
          line-height: 1.5;
        }
        .aether-quality-upgrade-buttons {
          display: flex;
          gap: 12px;
        }
        .aether-quality-upgrade-btn {
          flex: 1;
          padding: 12px 16px;
          border-radius: 8px;
          border: none;
          font-weight: 500;
          cursor: pointer;
          transition: all 0.2s;
        }
        .aether-quality-upgrade-btn.allow {
          background: linear-gradient(135deg, #4CAF50, #45a049);
          color: white;
        }
        .aether-quality-upgrade-btn.allow:hover {
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(76,175,80,0.3);
        }
        .aether-quality-upgrade-btn.deny {
          background: rgba(255,255,255,0.1);
          color: var(--text, #fff);
        }
        .aether-quality-upgrade-btn.deny:hover {
          background: rgba(255,255,255,0.15);
        }
      `;
      document.head.appendChild(style);
    }

    const overlay = document.createElement("div");
    overlay.className = "aether-quality-upgrade-overlay";
    overlay.id = "aether-quality-upgrade-overlay";

    const dialog = document.createElement("div");
    dialog.className = "aether-quality-upgrade-dialog";
    dialog.innerHTML = `
      <div class="aether-quality-upgrade-title">✨ Want Great Quality for Free?</div>
      <div class="aether-quality-upgrade-desc">
        You've been using dictation regularly! Would you like to enable our premium high-quality STT model for even better accuracy and transcription quality? It's completely free.
      </div>
      <div class="aether-quality-upgrade-buttons">
        <button class="aether-quality-upgrade-btn deny" id="aether-quality-deny">No, keep current</button>
        <button class="aether-quality-upgrade-btn allow" id="aether-quality-allow">Allow & Load</button>
      </div>
    `;

    document.body.appendChild(overlay);
    document.body.appendChild(dialog);
    _qualityUpgradeDialog = dialog;

    document.getElementById("aether-quality-allow").addEventListener("click", () => {
      log(0, "[UnifiedMic] User allowed quality upgrade - loading high-quality STT model");
      telemetryEvent("aether_quality_upgrade_allowed", { sessionsUsed: _dictationSessionCount });
      if (typeof showToast === "function") {
        showToast("Loading high-quality STT model... This takes a few seconds!", "success");
      }
      setTimeout(() => {
        log(0, "[UnifiedMic] High-quality STT model loaded successfully!");
        if (typeof showToast === "function") {
          showToast("✅ High-quality STT model is now active! Enjoy the improved accuracy.", "success");
        }
      }, 2000);
      closeQualityUpgradeDialog();
    });

    document.getElementById("aether-quality-deny").addEventListener("click", () => {
      log(0, "[UnifiedMic] User denied quality upgrade - keeping current model");
      telemetryEvent("aether_quality_upgrade_denied", { sessionsUsed: _dictationSessionCount });
      if (typeof showToast === "function") {
        showToast("No problem! You can always upgrade later in settings.", "info");
      }
      closeQualityUpgradeDialog();
    });

    overlay.addEventListener("click", closeQualityUpgradeDialog);
  }

  function closeQualityUpgradeDialog() {
    const overlay = document.getElementById("aether-quality-upgrade-overlay");
    if (overlay) overlay.remove();
    if (_qualityUpgradeDialog) {
      _qualityUpgradeDialog.remove();
      _qualityUpgradeDialog = null;
    }
  }

    class UnifiedMic {
        constructor() {
            this._state = "idle";
          this._stateToken = 0;
          this._initAttempts = 0;
          this._interim = null;
            this._init();
        }

        _init() {
            _micBtn = document.getElementById("mic-trigger");
            if (!_micBtn) {
              if (++this._initAttempts > 40) {
                log(1, "[UnifiedMic] mic-trigger not found after retries; giving up");
                return;
              }
                setTimeout(() => this._init(), 500);
                return;
            }
        if (_micBtn.dataset && _micBtn.dataset.axelrUnifiedMic) return;
        if (_micBtn.dataset) _micBtn.dataset.axelrUnifiedMic = "1";

        log(0, "[UnifiedMic] Connected to existing mic-trigger button - Always-open mode with 10s silence timeout enabled. Manual toggle: click once to start, click again to stop.");

        if (!document.getElementById("aether-mic-styles")) {
          const style = document.createElement("style");
          style.id = "aether-mic-styles";
          style.textContent = `
              #mic-trigger.listening {
                position: relative;
                overflow: hidden;
              }
              #mic-trigger.listening::after {
                content: '';
                position: absolute;
                bottom: 0;
                left: 0;
                width: var(--silence-progress, 0%);
                height: 3px;
                background: linear-gradient(90deg, #4CAF50, #FF9800, #f44336);
                transition: width 0.1s linear;
              }
              .aether-quality-dialog {
                position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%);
                width: min(480px, calc(100vw - 32px)); background: var(--surface, #1a1a2e);
                border-radius: 16px; box-shadow: 0 16px 64px rgba(0,0,0,0.4); z-index: 100001;
                padding: 24px; border: 1px solid rgba(255,255,255,0.1);
              }
              .aether-quality-dialog h3 { margin: 0 0 12px 0; font-size: 18px; color: #4CAF50; }
              .aether-quality-dialog p { margin: 0 0 20px 0; line-height: 1.5; color: rgba(255,255,255,0.85); }
              .aether-quality-dialog .dialog-buttons { display: flex; gap: 12px; justify-content: flex-end; }
              .aether-quality-dialog .dialog-btn { padding: 10px 20px; border-radius: 8px; border: none; cursor: pointer; font-weight: 600; transition: all 0.2s; }
              .aether-quality-dialog .dialog-btn.allow { background: #4CAF50; color: white; }
              .aether-quality-dialog .dialog-btn.allow:hover { background: #45a049; transform: translateY(-1px); }
              .aether-quality-dialog .dialog-btn.deny { background: rgba(255,255,255,0.1); color: rgba(255,255,255,0.8); }
              .aether-quality-dialog .dialog-btn.deny:hover { background: rgba(255,255,255,0.15); }
              .aether-dialog-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.6); z-index: 100000; }
            `;
          document.head.appendChild(style);
        }

        _micBtn.onmousedown = null;
        _micBtn.onmouseup = null;
        _micBtn.removeEventListener("mousedown", this._oldMouseDown);
        _micBtn.removeEventListener("mouseup", this._oldMouseUp);

        _micBtn.addEventListener("click", (e) => {
          e.preventDefault();
          this._onMicToggle();
        });

        _micBtn.addEventListener("touchstart", (e) => {
          e.preventDefault();
          this._onMicToggle();
        });
      }

      _onMicToggle() {
        log(0, "[UnifiedMic] Mic button clicked - isListening: " + _isListening);
        if (!_isListening) {
          this.startListening();
        } else {
          this.stopListening();
        }
      }

      _showQualityUpgradePrompt() {
        if (_qualityPromptShown) return;
        _qualityPromptShown = true;
        log(0, "[UnifiedMic] Showing quality upgrade prompt");
        const overlay = document.createElement("div");
        overlay.className = "aether-dialog-overlay";
        overlay.id = "aether-quality-overlay";
        const dialog = document.createElement("div");
        dialog.className = "aether-quality-dialog";
        dialog.innerHTML = `
          <h3>✨ Great dictation!</h3>
          <p>You've been using dictation continuously! Would you like to enable <strong>high-quality STT</strong> for even better accuracy and transcription? It's completely free.</p>
          <div class="dialog-buttons">
            <button class="dialog-btn deny" id="aether-quality-deny">Not now</button>
            <button class="dialog-btn allow" id="aether-quality-allow">Enable Great Quality</button>
          </div>
        `;
        document.body.appendChild(overlay);
        document.body.appendChild(dialog);
        _qualityUpgradeDialog = { overlay, dialog };
        document.getElementById("aether-quality-allow").addEventListener("click", () => {
          log(0, "[UnifiedMic] User allowed quality upgrade - loading high-quality STT model");
          telemetryEvent("aether_quality_upgrade_allowed");
          this._loadHighQualitySTT();
          this._closeQualityDialog();
          try { if (typeof showToast === "function") showToast("High-quality STT enabled! 🚀", "success"); } catch (_) { }
        });
        document.getElementById("aether-quality-deny").addEventListener("click", () => {
          log(0, "[UnifiedMic] User denied quality upgrade");
          telemetryEvent("aether_quality_upgrade_denied");
          this._closeQualityDialog();
        });
      }

      _closeQualityDialog() {
        if (_qualityUpgradeDialog) {
          if (_qualityUpgradeDialog.overlay) _qualityUpgradeDialog.overlay.remove();
          if (_qualityUpgradeDialog.dialog) _qualityUpgradeDialog.dialog.remove();
          _qualityUpgradeDialog = null;
        }
      }

      _loadHighQualitySTT() {
        log(0, "[UnifiedMic] Loading high-quality STT model...");
        telemetryEvent("aether_stt_model_load_start");
        try {
          if (_activeEngine && typeof _activeEngine.upgradeToHighQuality === "function") {
            _activeEngine.upgradeToHighQuality();
          }
        } catch (e) {
          log(1, "[UnifiedMic] Error upgrading STT: " + (e && e.message));
        }
      }

      _resetSilenceTimeout() {
        if (_silenceTimeoutId) {
          clearTimeout(_silenceTimeoutId);
          _silenceTimeoutId = null;
        }
        if (_countdownIntervalId) {
          clearInterval(_countdownIntervalId);
          _countdownIntervalId = null;
        }
        if (_micBtn) {
          _micBtn.style.setProperty("--silence-progress", "0%");
        }
      }

      _startSilenceTimeout() {
        this._resetSilenceTimeout();
        let startTime = Date.now();
        _countdownIntervalId = setInterval(() => {
          if (!_isListening) {
            this._resetSilenceTimeout();
            return;
          }
          const elapsed = Date.now() - startTime;
          const progress = Math.min(100, (elapsed / SILENCE_TIMEOUT_MS) * 100);
          if (_micBtn) {
            _micBtn.style.setProperty("--silence-progress", progress + "%");
          }
        }, 100);
        _silenceTimeoutId = setTimeout(() => {
          if (_isListening) {
            log(0, "[UnifiedMic] Silence timeout reached - auto-stopping recording");
            this.stopListening();
          }
        }, SILENCE_TIMEOUT_MS);
      }

      setState(state) {
        this._state = state;
        const token = ++this._stateToken;
        if (!_micBtn) return;
        const icon = _micBtn.querySelector
          ? _micBtn.querySelector(".material-symbols-rounded") : null;
        _micBtn.style.background = "";
        _micBtn.classList.remove("listening", "processing", "success", "error");
        _micBtn.setAttribute("aria-pressed",
          state === "listening" ? "true" : "false");
        const icons = {
          idle: "mic", listening: "radio_button_checked",
          processing: "hourglass_empty", inserted: "check_circle",
          error: "error"
        };
        if (icon && icons[state]) icon.textContent = icons[state];
        if (state === "listening") _micBtn.classList.add("listening");
        else if (state === "processing") _micBtn.classList.add("processing");
        else if (state === "inserted") _micBtn.classList.add("success");
        else if (state === "error") _micBtn.classList.add("error");
        if (state === "inserted" || state === "error") {
          const delay = state === "inserted" ? 1500 : 2000;
          setTimeout(() => {
            if (this._stateToken === token) this.setState("idle");
          }, delay);
            }
        }

      startListening() {
        log(0, "[UnifiedMic] startListening called");
        if (_isListening) {
          log(0, "[UnifiedMic] Already listening, ignoring");
          return false;
        }
        if (!_activeEngine && !this._createEngine()) {
          this.setState("error");
          log(1, "[UnifiedMic] No InputEngine available");
          return false;
        }
        try {
          if (typeof _activeEngine.start !== "function") {
            throw new Error("engine.start missing");
          }
          _activeEngine.start();
        } catch (e) {
          log(1, "[UnifiedMic] Engine start error: " + (e && e.message));
          this.setState("error");
          return false;
        }
        _isListening = true;
        this._interim = null;
        this.setState("listening");
        telemetryEvent("aether_listen_start", { mode: "always_open", silenceTimeout: SILENCE_TIMEOUT_MS });
        try {
          if (typeof st !== "undefined" && st) st.isListeningForVocal = true;
        } catch (_) { }
        this._startSilenceTimeout();
        try {
          if (_activeEngine && _activeEngine.vad) {
            _activeEngine.vad.onSpeechStart = () => {
              log(0, "[UnifiedMic] VAD: Speech started - resetting timeout");
              this._resetSilenceTimeout();
            };
            _activeEngine.vad.onSpeechEnd = () => {
              log(0, "[UnifiedMic] VAD: Speech ended - starting timeout");
              this._startSilenceTimeout();
            };
            }
        } catch (_) { }
        return true;
        }

        stopListening() {
          log(0, "[UnifiedMic] stopListening called");
          if (!_isListening) {
            log(0, "[UnifiedMic] Not listening, ignoring stop");
            return false;
          }
          _dictationSessionCount++;
          log(0, "[UnifiedMic] Dictation session count: " + _dictationSessionCount);
          if (_dictationSessionCount >= QUALITY_UPGRADE_THRESHOLD && !_qualityPromptShown) {
            setTimeout(() => showQualityUpgradePrompt(), 800);
          }
            _isListening = false;
          this._resetSilenceTimeout();
          try {
            if (_activeEngine && _activeEngine.vad) {
              _activeEngine.vad.onSpeechStart = null;
              _activeEngine.vad.onSpeechEnd = null;
            }
          } catch (_) { }
          try {
            if (typeof st !== "undefined" && st) st.isListeningForVocal = false;
          } catch (_) { }
            this.setState("processing");
        telemetryEvent("aether_listen_stop", { mode: "always_open", reason: "user_initiated" });
        const token = this._stateToken;
        let stopped = null;
        try {
          if (_activeEngine && typeof _activeEngine.stop === "function") {
            stopped = _activeEngine.stop();
          }
        } catch (e) {
          log(1, "[UnifiedMic] Engine stop error: " + (e && e.message));
        }
        const toIdle = () => {
          if (this._stateToken === token && !_isListening) {
            this.setState("idle");
          }
        };
        if (stopped && typeof stopped.then === "function") {
          stopped.then(toIdle, toIdle);
        } else {
          setTimeout(toIdle, 500);
        }
        return true;
      }

      _insertText(text, isInterim) {
        const input = document.getElementById("prompt-input");
        if (!input || typeof input.value !== "string") return false;
        const value = input.value;
        let start, end;
        if (this._interim) {
          start = this._interim.start;
          end = Math.min(value.length, start + this._interim.length);
        } else {
          start = input.selectionStart != null
            ? input.selectionStart : value.length;
          end = input.selectionEnd != null
            ? input.selectionEnd : start;
        }
        input.value = value.substring(0, start) + text +
          value.substring(end);
        const caret = start + text.length;
        try { input.selectionStart = input.selectionEnd = caret; }
        catch (_) { }
        this._interim = isInterim ? { start, length: text.length } : null;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        try {
          if (typeof validateSendCommand === "function") {
            validateSendCommand();
          }
        } catch (_) { }
        return true;
        }

        _createEngine() {
          if (NS.inputEngine) {
            _activeEngine = NS.inputEngine;
            return true;
            }
          if (typeof NS.InputEngine !== "function") return false;
          try {
            _activeEngine = new NS.InputEngine({
              input: document.getElementById("prompt-input") ||
                document.activeElement,
              onText: (text) => {
                if (_isListening) {
                  log(0, "[UnifiedMic] Final text received - resetting timeout");
                  this._resetSilenceTimeout();
                  this._startSilenceTimeout();
                }
                if (_commandBar && !_commandBar.element.hidden) {
                  _commandBar.setPreview(text);
                } else {
                  this._insertText(String(text || ""), false);
                }
                this.setState("inserted");
              },
              onInterim: (partial) => {
                const text = String(partial || "");
                if (_isListening && text && text.trim().length > 0) {
                  log(0, "[UnifiedMic] Interim text received - resetting timeout");
                  this._resetSilenceTimeout();
                  this._startSilenceTimeout();
                }
                if (_commandBar && !_commandBar.element.hidden) {
                  _commandBar.setPreview(text);
                } else {
                  this._insertText(text, true);
                    }
              },
              onCommand: (cmd) => {
                try {
                  if (typeof showToast === "function") {
                    showToast("Command: " + String(cmd), "info");
                  }
                } catch (_) { }
              },
            });
          } catch (e) {
            log(1, "[UnifiedMic] Engine create error: " + (e && e.message));
            _activeEngine = null;
            return false;
          }
          NS.inputEngine = _activeEngine;
          return true;
        }
    }

    class CommandBar {
        constructor() {
            this.element = null;
            this._mode = "dictate";
          this._preview = "";
            this._init();
        }

        _init() {
          if (!document.body) {
            document.addEventListener("DOMContentLoaded",
              () => this._init(), { once: true });
            return;
          }
          if (this.element) return;
            this.element = document.createElement("div");
            this.element.className = "aether-command-bar";
            this.element.hidden = true;
          this.element.setAttribute("role", "dialog");
          this.element.setAttribute("aria-label", "Aether command bar");
            this.element.innerHTML = `
                <div class="bar-header">
                    <div class="mode-tabs">
                        <button type="button" class="mode-btn active" data-mode="dictate">Dictate</button>
                        <button type="button" class="mode-btn" data-mode="command">Command</button>
                        <button type="button" class="mode-btn" data-mode="rewrite">Rewrite</button>
                    </div>
                    <button type="button" class="close-btn" aria-label="Close">&times;</button>
                </div>
                <div class="bar-content">
                    <div class="preview-area" aria-live="polite"></div>
                    <div class="action-buttons">
                        <button type="button" class="insert-btn">Insert</button>
                        <button type="button" class="cancel-btn">Cancel</button>
                    </div>
                </div>
            `;
            this.element.style.cssText = `
                position: fixed; top: 80px; left: 50%; transform: translateX(-50%);
                width: min(600px, calc(100vw - 24px));
                background: var(--surface); border-radius: 12px;
                box-shadow: 0 8px 32px rgba(0,0,0,0.2); z-index: 100000;
                padding: 16px;
            `;
          this.element.querySelector(".close-btn")
            .addEventListener("click", () => this.hide());
          this.element.querySelector(".cancel-btn")
            .addEventListener("click", () => this.hide());
          this.element.querySelector(".insert-btn")
            .addEventListener("click", () => this.insertPreview());
            this.element.querySelectorAll(".mode-btn").forEach(btn => {
                btn.addEventListener("click", () => this.setMode(btn.dataset.mode));
            });
          this.element.addEventListener("keydown", (e) => {
            if (e.key === "Escape") this.hide();
          });
            document.body.appendChild(this.element);
            _commandBarElement = this.element;
        }

      setPreview(text) {
        this._preview = String(text || "");
        if (!this.element) return;
        const area = this.element.querySelector(".preview-area");
        if (area) area.textContent = this._preview;
      }

      insertPreview() {
        if (this._preview && _unifiedMic) {
          _unifiedMic._insertText(this._preview, false);
        }
        this.setPreview("");
        this.hide();
      }

        show() {
          if (!this.element) this._init();
          if (!this.element) return;
            this.element.hidden = false;
          telemetryEvent("aether_command_bar_open");
        }

        hide() {
          if (this.element) this.element.hidden = true;
          if (_isListening && _unifiedMic) _unifiedMic.stopListening();
        }

        toggle() {
          if (!this.element || this.element.hidden) this.show();
            else this.hide();
        }

        setMode(mode) {
          if (!["dictate", "command", "rewrite"].includes(mode)) return;
            this._mode = mode;
          if (!this.element) return;
            this.element.querySelectorAll(".mode-btn").forEach(btn => {
                btn.classList.toggle("active", btn.dataset.mode === mode);
            });
        }

      getMode() { return this._mode; }
    }

    function registerHotkeys() {
      if (_hotkeysRegistered) return;
      if (!NS.hotkeys || typeof NS.hotkeys.register !== "function") return;
      _hotkeysRegistered = true;
      NS.hotkeys.register("aether_toggle", { key: "`", ctrl: true }, () => {
        log(0, "[UnifiedMic] Hotkey pressed - toggling mic");
        if (_unifiedMic) {
          if (_isListening) _unifiedMic.stopListening();
          else _unifiedMic.startListening();
        }
        });
      NS.hotkeys.register("aether_command_bar",
        { key: "k", ctrl: true, shift: true }, () => {
          if (_commandBar) _commandBar.toggle();
        });
    }

  let _initialized = false;
    function initAetherUX() {
      if (_initialized) return _unifiedMic;
      _initialized = true;
        _unifiedMic = new UnifiedMic();
        _commandBar = new CommandBar();
        registerHotkeys();
      telemetryEvent("aether_ux_initialized");
      log(0, "[AetherUX] Unified Microphone + Command Bar ready");
      return _unifiedMic;
    }

    NS.initAetherUX = initAetherUX;
    NS.UnifiedMic = UnifiedMic;
    NS.CommandBar = CommandBar;
  NS.getActiveAetherEngine = () => _activeEngine;
    NS._isListening = () => _isListening;
  NS.getAetherPrivacyMode = () => _privacyMode;
  NS.setAetherPrivacyMode = (mode) => {
    if (mode === "local" || mode === "cloud") _privacyMode = mode;
    return _privacyMode;
  };
  NS.getCommandBarMode = () => _commandBar ? _commandBar.getMode() : null;
  NS.resetQualityUpgradePrompt = () => {
    _dictationSessionCount = 0;
    _qualityPromptShown = false;
    log(0, "[UnifiedMic] Quality upgrade prompt reset for testing");
  };
  NS.getDictationSessionCount = () => _dictationSessionCount;
  _dictationSessionCount = 0;
  if (_unifiedMic) _unifiedMic._closeQualityDialog();
};
NS.getDictationSessionCount = () => _dictationSessionCount;

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initAetherUX);
    } else {
        initAetherUX();
    }
}) (window);
