/*!
 * permanent-storage-prompt.js — Permanent storage permission UI
 * Codename: HALO-PROMPT
 * Depends on AxelrInput core (log, metrics, executionWaterfall).
 * Shows on 'axelr:permanent-storage-prompt'. Choice persistence and
 * re-prompt policy belong to the core that fires the event.
 */
(function (global) {
    "use strict";
    const NS = global.AxelrInput;

  if (!NS) { return; }
    if (NS.permanentStoragePrompt) return; // double-load guard

    function log(level, msg) {
        try { if (typeof NS.log === "function") NS.log(level, msg); } catch (_) {}
    }
    function metric(name) {
        try {
            if (NS.metrics && typeof NS.metrics.inc === "function") {
                NS.metrics.inc(name);
            }
        } catch (_) {}
    }

    class PermanentStoragePrompt {
        constructor() {
            this.container = null;
            this.overlay = null;
            this._isVisible = false;
            this._busy = false;
            this._hideToken = 0;
            this._previouslyFocused = null;
            this._boundHandler = this._handlePromptEvent.bind(this);
            this._boundKeydown = this._onKeydown.bind(this);
            window.addEventListener('axelr:permanent-storage-prompt', this._boundHandler);
        }

        _handlePromptEvent() {
            if (this._isVisible) return;
            this.show();
        }

        _onKeydown(e) {
            if (e.key === 'Escape' && this._isVisible && !this._busy) {
                this._onDecline();
            }
        }

        show() {
            if (this._isVisible || !document.body) return;
            this._isVisible = true;
            this._hideToken++; // invalidate any pending hide removal
            this._previouslyFocused = document.activeElement || null;

            this.overlay = document.createElement('div');
            this.overlay.style.cssText = `
                position: fixed; top: 0; left: 0; right: 0; bottom: 0;
                background: rgba(0,0,0,0.6); z-index: 99999;
                display: flex; align-items: center; justify-content: center;
                animation: axelrFadeIn 0.3s ease;
            `;

            this.container = document.createElement('div');
            this.container.setAttribute('role', 'dialog');
            this.container.setAttribute('aria-modal', 'true');
            this.container.setAttribute('aria-labelledby', 'axelr-permanent-title');
            this.container.style.cssText = `
                background: #1a1a2e; border-radius: 16px; padding: 28px;
                max-width: 420px; width: 90%; box-shadow: 0 20px 60px rgba(0,0,0,0.4);
                border: 1px solid rgba(100, 200, 255, 0.2);
                animation: axelrSlideUp 0.4s ease;
            `;

            // Static markup only; no user/model text enters innerHTML.
            this.container.innerHTML = `
                <div style="text-align: center; margin-bottom: 20px;">
                    <div style="font-size: 48px; margin-bottom: 12px;">⚡</div>
                    <h3 id="axelr-permanent-title" style="color: #fff; font-size: 20px; margin: 0 0 8px 0;">Great! You've got your response</h3>
                    <p style="color: #a0a0c0; font-size: 14px; line-height: 1.5; margin: 0;">
                        Axelr can keep the local model in permanent device storage,
                        so it does not need to download again on your next visit.
                        You can change this later.
                    </p>
                </div>
                <div style="display: flex; gap: 12px; margin-top: 24px;">
                    <button id="axelr-permanent-enable" style="
                        flex: 1; padding: 14px 20px; border-radius: 10px; border: none;
                        background: linear-gradient(135deg, #4facfe 0%, #00f2fe 100%);
                        color: #0a0a1a; font-weight: 600; font-size: 15px; cursor: pointer;
                        transition: transform 0.2s, box-shadow 0.2s;
                    ">Enable Permanent Speed Boost</button>
                    <button id="axelr-permanent-decline" style="
                        flex: 1; padding: 14px 20px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.1);
                        background: transparent; color: #a0a0c0; font-weight: 500; font-size: 15px; cursor: pointer;
                        transition: all 0.2s;
                    ">Temporary Session Only</button>
                </div>
                <style>
                    @keyframes axelrFadeIn { from { opacity: 0; } to { opacity: 1; } }
                    @keyframes axelrSlideUp { from { transform: translateY(20px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
                    #axelr-permanent-enable:hover { transform: translateY(-2px); box-shadow: 0 8px 24px rgba(79, 172, 254, 0.4); }
                    #axelr-permanent-decline:hover { border-color: rgba(255,255,255,0.3); color: #fff; }
                </style>
            `;

            this.overlay.appendChild(this.container);
            document.body.appendChild(this.overlay);
            document.addEventListener('keydown', this._boundKeydown);

            const enableBtn = this.container.querySelector('#axelr-permanent-enable');
            const declineBtn = this.container.querySelector('#axelr-permanent-decline');
            enableBtn.onclick = () => this._onEnable();
            declineBtn.onclick = () => this._onDecline();
            if (enableBtn.focus) enableBtn.focus();

            log(3, "[PermanentStoragePrompt] UI displayed after first local success");
            metric("axelr_permanent_prompt_shown_total");
        }

        _setBusy(busy) {
            this._busy = busy;
            if (!this.container) return;
            this.container.querySelectorAll('button').forEach((b) => {
                b.disabled = busy;
            });
        }

        async _onEnable() {
            if (this._busy) return;
            this._setBusy(true);
            try {
                if (NS.executionWaterfall &&
                        typeof NS.executionWaterfall.enablePermanentMode === 'function') {
                    await NS.executionWaterfall.enablePermanentMode();
                }
                // Count success only after it actually succeeded.
                log(3, "[PermanentStoragePrompt] User enabled permanent mode");
                metric("axelr_permanent_enabled_total");
                this.hide();
            } catch (err) {
                log(1, "[PermanentStoragePrompt] enable failed: " +
                    (err && err.message ? err.message : err));
                metric("axelr_permanent_enable_failed_total");
                this._setBusy(false); // stay open so the user can retry/decline
            }
        }

        _onDecline() {
            if (this._busy) return;
            log(3, "[PermanentStoragePrompt] User declined permanent mode");
            metric("axelr_permanent_declined_total");
            this.hide();
        }

        hide() {
            if (!this._isVisible) return;
            this._isVisible = false;
            this._busy = false;
            document.removeEventListener('keydown', this._boundKeydown);
            const overlay = this.overlay; // capture: a later show()
            const token = ++this._hideToken; // must not be removed by us
            if (overlay && overlay.parentNode) {
                overlay.style.opacity = '0';
                setTimeout(() => {
                    if (overlay.parentNode) {
                        overlay.parentNode.removeChild(overlay);
                    }
                    if (this._hideToken === token && !this._isVisible) {
                        this.overlay = null;
                        this.container = null;
                    }
                }, 300);
            }
            if (this._previouslyFocused &&
                    typeof this._previouslyFocused.focus === 'function') {
                try { this._previouslyFocused.focus(); } catch (_) {}
            }
            this._previouslyFocused = null;
        }

        destroy() {
            this.hide();
            window.removeEventListener('axelr:permanent-storage-prompt', this._boundHandler);
            document.removeEventListener('keydown', this._boundKeydown);
        }
    }

    NS.permanentStoragePrompt = new PermanentStoragePrompt();
    NS.PermanentStoragePrompt = PermanentStoragePrompt;
    log(3, "permanent-storage-prompt.js loaded — Permanent Speed-Boost UI active");
})(typeof window !== "undefined" ? window : self);
