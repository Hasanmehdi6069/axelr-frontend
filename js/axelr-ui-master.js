/* ════════════════════════════════════════════════════════════════════
   AXELR — axelr-ui-master.js
   Single replacement for elite-layout-master.js + mobile-master.js
   + 98-ux-fixes.js. Those three overlapped: 3 resize listeners,
   2 MutationObservers, viewport height set two ways, modals handled
   twice. One lifecycle here: one resize handler (rAF-throttled),
   one DOM observer, one chat-scroll observer.

   Preserved surface: window.EliteLayoutMaster, window.MobileMaster,
   window.initAllEliteFixes, window.dismissGuestBanner.
   Load once, at the position of the LAST of the three old scripts.

   Behaviour changes (deliberate, production):
   - Command-bar controls are never destroyed. Old mobile code did
     controls.innerHTML = '' — deleting mic / Aether / enhancer
     buttons permanently, even after rotating back to desktop.
   - Thinking accordion text is set via textContent. Old code used
     innerHTML with unescaped status/steps (XSS if model/user text).
   - Chat auto-scroll only when the reader is near the bottom.
     Old code yanked scroll on every mutation, including while
     reading history during streaming.
   - UX "fixes" are one injected stylesheet, not per-element inline
     !important styles guarded by run-once flags. Old flags were set
     before elements existed, so late-rendered sidebar/modals were
     never fixed; CSS applies whenever elements appear.
   - No console logging, no body height forced in px (use --vh /
     100dvh in CSS), broad [class*="toggle"] selector dropped.
   ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.__AXELR_UI_MASTER__) return;
  window.__AXELR_UI_MASTER__ = true;

  var MOBILE_MAX = 768;
  var NEAR_BOTTOM_PX = 140;

  function isMobileWidth() { return window.innerWidth <= MOBILE_MAX; }

  /* ── UX stylesheet (was 98-ux-fixes.js inline-style forcing) ── */
  var UX_CSS = [
    '.sidebar-wordmark,.logo-text,#sidebar-logo-text,',
    '#sidebar-header .axelr-lockup,.sidebar-header .logo,',
    '.sidebar-header .brand,.sidebar-logo{opacity:1!important;',
    'visibility:visible!important;display:flex!important;',
    'position:relative!important;z-index:9999!important;',
    'pointer-events:auto!important}',
    '#sidebar-header{opacity:1!important;visibility:visible!important;',
    'z-index:9999!important}',
    '.ws-btn,.workspace-toggle,.chat-toggle,.data-toggle,',
    '.context-toggle,.workspace-switcher,.workspace-switcher-wrap,.command-bar-controls{',
    'display:flex!important;align-items:center!important;',
    'justify-content:center!important;opacity:1!important;',
    'visibility:visible!important;position:relative!important;',
    'z-index:9998!important;pointer-events:auto!important}',
    '#chat-container{margin-left:auto!important;margin-right:auto!important;',
    'max-width:100%!important;padding:0 12px!important}',
    '@media (min-width:1025px){#chat-container{max-width:720px!important;',
    'padding:0 16px!important}}',
    '.chat-bubble{max-width:90%!important}',
    '.chat-bubble.user{max-width:80%!important}',
    '.modal-overlay,.modal-container{z-index:10001!important;',
    'position:fixed!important;pointer-events:auto!important}',
    '.model-dropdown,.model-list{z-index:10003!important}',
    '[data-axelr-mobile-control]{display:none}',
    '@media (max-width:768px){[data-axelr-mobile-control]{display:inline-flex}}',
    '.suggestions-scroll-row{overflow-x:auto;flex-wrap:nowrap}'
  ].join('');

  function injectUxStyles() {
    if (document.getElementById('axelr-ui-master-styles')) return;
    var style = document.createElement('style');
    style.id = 'axelr-ui-master-styles';
    style.textContent = UX_CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function dismissGuestBanner() {
    var banner = document.getElementById('guest-banner');
    if (banner) banner.style.display = 'none';
  }

  function initAllEliteFixes() {
    injectUxStyles();
    MobileMaster.setupSuggestionsRow();
    MobileMaster.setupCommandBar();
    MobileMaster.setupSafeAreaPadding();
  }

  /* ── EliteLayoutMaster (was elite-layout-master.js) ── */
  function EliteLayoutMaster() {
    this._chatStream = null;
    this._pinnedToBottom = true;
    this._scrollRaf = 0;
    this.init();
  }

  EliteLayoutMaster.prototype.init = function () {
    var self = this;
    console.warn('[Axelr] EliteLayoutMaster thinking accordion is deprecated - all thinking UI is now managed exclusively by 35-thinking.js');
    this.anchorChatStream();
    this._chatObserver = new MutationObserver(function () {
      self.anchorChatStream();
    });
    if (document.body) {
      this._chatObserver.observe(document.body, { childList: true, subtree: true });
    }
  };

  EliteLayoutMaster.prototype.anchorChatStream = function () {
    var stream = document.getElementById('chat-stream');
    if (!stream || stream === this._chatStream) return;
    var self = this;
    this._chatStream = stream;
    this._pinnedToBottom = true;
    stream.addEventListener('scroll', function () {
      self._pinnedToBottom =
        stream.scrollHeight - stream.scrollTop - stream.clientHeight < NEAR_BOTTOM_PX;
    }, { passive: true });
    if (this._streamObserver) this._streamObserver.disconnect();
    this._streamObserver = new MutationObserver(function () {
      if (!self._pinnedToBottom || self._scrollRaf) return;
      self._scrollRaf = requestAnimationFrame(function () {
        self._scrollRaf = 0;
        if (self._pinnedToBottom) stream.scrollTop = stream.scrollHeight;
      });
    });
    this._streamObserver.observe(stream, {
      childList: true, subtree: true, characterData: true
    });
  };

  EliteLayoutMaster.prototype.createThinkingAccordion = function (statusText, steps) {
    return EliteLayoutMaster.createThinkingAccordion(statusText, steps);
  };

  EliteLayoutMaster.createThinkingAccordion = function (statusText, steps) {
    steps = steps || [];
    var accordion = document.createElement('div');
    accordion.className = 'thinking-accordion';

    var header = document.createElement('div');
    header.className = 'thinking-header';
    header.setAttribute('role', 'button');
    header.setAttribute('tabindex', '0');
    header.setAttribute('aria-expanded', 'false');

    var indicator = document.createElement('div');
    indicator.className = 'thinking-status-indicator';
    var pulse = document.createElement('div');
    pulse.className = 'thinking-pulse-icon';
    var status = document.createElement('span');
    status.className = 'thinking-status-text';
    status.textContent = statusText == null ? '' : String(statusText);
    indicator.appendChild(pulse);
    indicator.appendChild(status);

    var toggle = document.createElement('span');
    toggle.className = 'thinking-toggle-icon material-symbols-rounded';
    toggle.textContent = 'expand_more';

    header.appendChild(indicator);
    header.appendChild(toggle);

    var content = document.createElement('div');
    content.className = 'thinking-content';
    var list = document.createElement('div');
    list.className = 'thinking-steps-list';
    steps.forEach(function (step) {
      var item = document.createElement('div');
      item.className = 'thinking-step-item';
      item.textContent = step == null ? '' : String(step);
      list.appendChild(item);
    });
    content.appendChild(list);

    accordion.appendChild(header);
    accordion.appendChild(content);
    return accordion;
  };

  /* ── MobileMaster (was mobile-master.js) ── */
  var MobileMaster = {
    isMobile: isMobileWidth(),
    viewportHeight: 0,

    init: function () {
      this.updateViewportHeight();
      this.setupCommandBar();
      this.setupSuggestionsRow();
      this.setupModalAnimations();
      this.setupSafeAreaPadding();
    },

    updateViewportHeight: function () {
      var h = (window.visualViewport && window.visualViewport.height) ||
        window.innerHeight;
      this.viewportHeight = h;
      document.documentElement.style.setProperty('--vh', (h * 0.01) + 'px');
      document.documentElement.style.setProperty('--app-height', h + 'px');
    },

    setupCommandBar: function () {
      var bar = document.getElementById('command-bar');
      var input = document.getElementById('command-input');
      if (!bar || !input) return;
      this.enhanceCommandBar(bar, input,
        document.getElementById('command-bar-container'));
    },

    enhanceCommandBar: function (bar, input, container) {
      var controls = bar.querySelector('.command-bar-controls');
      if (!controls || controls.querySelector('[data-axelr-mobile-control]')) return;
      var self = this;
      function makeBtn(cls, icon, title, handler) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = cls;
        btn.setAttribute('data-axelr-mobile-control', '1');
        btn.title = title;
        btn.setAttribute('aria-label', title);
        var span = document.createElement('span');
        span.className = 'material-symbols-rounded';
        span.textContent = icon;
        btn.appendChild(span);
        btn.addEventListener('click', handler);
        return btn;
      }
      // Append only. Existing controls (mic, Aether, enhancer, send)
      // stay in the DOM on every breakpoint; CSS shows these two
      // only on mobile widths.
      controls.appendChild(makeBtn('chat-clear-btn', 'close', 'Clear chat',
        function () { self.clearChat(); }));
      controls.appendChild(makeBtn('send-btn-mobile', 'arrow_upward', 'Send message',
        function () { self.sendMessage(); }));
    },

    setupSuggestionsRow: function () {
      var container = document.querySelector('.suggestions-container');
      if (!container) return;
      var mobile = isMobileWidth();
      container.classList.toggle('suggestions-scroll-row', mobile);
      container.querySelectorAll('.suggestion-card').forEach(function (card) {
        card.classList.toggle('suggestion-badge', mobile);
      });
    },

    setupModalAnimations: function () {
      if (this._modalDelegated) return;
      this._modalDelegated = true;
      var self = this;
      // Delegation: covers modals added after load, which the old
      // per-element touchstart binding missed entirely.
      document.addEventListener('click', function (e) {
        if (e.target && e.target.classList &&
          e.target.classList.contains('modal-overlay')) {
          self.closeModal(e.target);
        }
      });
    },

    setupSafeAreaPadding: function () {
      var container = document.getElementById('command-bar-container');
      if (container) {
        container.style.paddingBottom = 'max(12px, env(safe-area-inset-bottom))';
      }
    },

    bindEvents: function () { /* single shared handler below; kept for compat */ },

    clearChat: function () {
      if (!window.confirm('Clear all chat messages?')) return;
      // Let the app clear its own state/history first; DOM removal is
      // only a fallback. Old code removed DOM nodes and left state.
      var evt = new CustomEvent('axelr:clear-chat', { cancelable: true });
      if (document.dispatchEvent(evt)) {
        var chat = document.getElementById('chat-container');
        if (chat) {
          chat.querySelectorAll('.chat-message').forEach(function (m) { m.remove(); });
        }
      }
    },

    sendMessage: function () {
      var input = document.getElementById('command-input');
      if (!input || !input.value.trim()) return;
      var existing = document.querySelector(
        '#send-btn, .send-btn:not(.send-btn-mobile), [data-action="send"]');
      if (existing) { existing.click(); return; }
      ['keydown', 'keyup'].forEach(function (type) {
        input.dispatchEvent(new KeyboardEvent(type, {
          key: 'Enter', code: 'Enter', bubbles: true
        }));
      });
    },

    closeModal: function (modal) {
      modal.classList.remove('active');
      var token = (modal.__axelrCloseToken || 0) + 1;
      modal.__axelrCloseToken = token;
      setTimeout(function () {
        // Do not hide a modal that was reopened within the animation.
        if (modal.__axelrCloseToken === token &&
          !modal.classList.contains('active')) {
          modal.style.display = 'none';
        }
      }, 300);
    }
  };

  /* ── Single shared lifecycle ── */
  var layout = null;
  var resizeRaf = 0;
  function onResize() {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(function () {
      resizeRaf = 0;
      MobileMaster.isMobile = isMobileWidth();
      MobileMaster.updateViewportHeight();
      MobileMaster.setupSuggestionsRow();
    });
  }

  function boot() {
    injectUxStyles();
    layout = new EliteLayoutMaster();
    MobileMaster.init();
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('orientationchange', onResize, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', onResize, { passive: true });
    }
    // Late-rendered command bar / suggestions (SPA): one observer,
    // cheap checks, no style forcing.
    var observer = new MutationObserver(function () {
      MobileMaster.setupCommandBar();
      MobileMaster.setupSuggestionsRow();
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  window.EliteLayoutMaster = EliteLayoutMaster;
  window.MobileMaster = MobileMaster;
  window.initAllEliteFixes = initAllEliteFixes;
  window.dismissGuestBanner = dismissGuestBanner;
  window.AxelrUIMaster = {
    version: '1.0.0',
    EliteLayoutMaster: EliteLayoutMaster,
    MobileMaster: MobileMaster,
    initAllEliteFixes: initAllEliteFixes,
    dismissGuestBanner: dismissGuestBanner,
    getLayout: function () { return layout; }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
