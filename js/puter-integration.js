// js/puter-integration.js — Axelr + Puter (production, opt-in)
// Real behavior only:
// - Puter is OFF by default. The SDK (https://js.puter.com/v2/) is loaded
//   lazily, only after the user turns the toggle on. Nothing loads, and no
//   action bar appears, while it is off.
// - Toggle elements bound automatically: #puter-toggle, #puter-mode-toggle,
//   [data-puter-toggle] (checkbox, switch or button). State persists in
//   localStorage 'axelr_puter_enabled' and every toggle stays in sync.
// - Actions use only real Puter v2 APIs: puter.fs.write(),
//   puter.hosting.create(), puter.ai.chat(). Failures toast honestly;
//   success is never claimed for a call that did not complete.
// - Bars attach to real assistant bubbles (.chat-bubble.aether-bubble)
//   after streaming settles, and read the message text at click time.
(function () {
  'use strict';
  if (window.__axelrPuterFinal) return;
  window.__axelrPuterFinal = true;

  var STORAGE_KEY = 'axelr_puter_enabled';
  var SDK_URL = 'https://js.puter.com/v2/';
  var enabled = false;
  var sdkPromise = null;
  var observer = null;
  var scanTimer = null;
  var generation = 0; // invalidates in-flight setEnabled calls
  var sdkScript = null;
  var uidCounter = 0;
  function uid() { return Date.now().toString(36) + (++uidCounter).toString(36); }
  try { enabled = localStorage.getItem(STORAGE_KEY) === 'true'; } catch (_) { }

  function toast(msg, type) {
    var fn = (window.Axelr && window.Axelr.showToast) || window.showToast;
    if (typeof fn === 'function') { try { fn(msg, type); return; } catch (_) { } }
  }

  function isPuterAvailable() {
    return typeof window.puter !== 'undefined' && !!window.puter;
  }

  function loadSdk() {
    if (isPuterAvailable()) return Promise.resolve(true);
    if (sdkPromise) return sdkPromise;
    sdkPromise = new Promise(function (resolve) {
      // Reuse one script element: a timed-out load may still complete,
      // and appending a second SDK script on retry is wasteful/confusing.
      if (!sdkScript) {
        sdkScript = document.createElement('script');
        sdkScript.src = SDK_URL;
        sdkScript.async = true;
        document.head.appendChild(sdkScript);
      }
      var done = false;
      var timer = setTimeout(function () { finish(isPuterAvailable()); }, 12000);
      var finish = function (ok) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!ok) sdkPromise = null; // allow retry after a failed load
        resolve(ok);
      };
      sdkScript.onload = function () { finish(isPuterAvailable()); };
      sdkScript.onerror = function () { sdkScript = null; finish(false); };
    });
    return sdkPromise;
  }

  function toggleElements() {
    return Array.prototype.slice.call(
      document.querySelectorAll('#puter-toggle, #puter-mode-toggle, [data-puter-toggle]')
    );
  }

  function syncToggles() {
    toggleElements().forEach(function (el) {
      if (el.type === 'checkbox' || el.type === 'radio') el.checked = enabled;
      else el.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      el.classList.toggle('active', enabled);
      el.classList.toggle('on', enabled);
    });
    // Update description text
    var desc = document.getElementById('puter-desc');
    if (desc) {
      desc.innerText = enabled ? 'Puter enabled' : 'Enable Puter integration (advanced)';
    }
  }

  function removeBars() {
    document.querySelectorAll('[data-axelr-puter-bar]').forEach(function (b) { b.remove(); });
    document.querySelectorAll('[data-axelr-puter-attached]').forEach(function (el) {
      delete el.dataset.axelrPuterAttached;
    });
  }

  async function setEnabled(on, opts) {
    var silent = !!(opts && opts.silent);
    var gen = ++generation;
    if (!on) {
      enabled = false;
      try { localStorage.setItem(STORAGE_KEY, 'false'); } catch (_) { }
      removeBars();
      syncToggles();
      if (!silent) toast('Puter off. Action bars removed; the SDK stays unloaded next visit.', 'info');
      return false;
    }
    if (!silent) toast('Connecting to Puter…', 'info');
    var ok = await loadSdk();
    if (gen !== generation) return enabled; // user toggled again meanwhile
    if (!ok) {
      enabled = false;
      try { localStorage.setItem(STORAGE_KEY, 'false'); } catch (_) { }
      syncToggles();
      toast('Could not load the Puter SDK (offline or blocked). Puter stays off.', 'error');
      return false;
    }
    enabled = true;
    try { localStorage.setItem(STORAGE_KEY, 'true'); } catch (_) { }
    syncToggles();
    scan();
    if (!silent) toast('Puter on. Save, publish and Ask Puter AI now appear under answers.', 'success');
    return true;
  }

  function bindToggles() {
    toggleElements().forEach(function (el) {
      if (el.dataset.axPuterBound === '1') return;
      el.dataset.axPuterBound = '1';
      var eventName = (el.type === 'checkbox' || el.type === 'radio') ? 'change' : 'click';
      el.addEventListener(eventName, function () {
        var next = (el.type === 'checkbox' || el.type === 'radio') ? !!el.checked : !enabled;
        setEnabled(next);
      });
    });
    syncToggles();
  }

  function safeFilename(name, ext) {
    var base = String(name || 'axelr_output')
      .replace(/[^a-z0-9_-]/gi, '_').toLowerCase().replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '').slice(0, 80) || 'axelr_output';
    return base + ext;
  }

  function detectOutputType(content) {
    var text = String(content || '').slice(0, 200000);
    var lower = text.toLowerCase();
    var scores = { drive: 1, hosting: 0, ai_llm: 0 }; // drive is always safe
    if (/<!doctype html|<html[\s>]/i.test(text)) scores.hosting += 5;
    if (text.indexOf('|') !== -1 && text.indexOf('---') !== -1) scores.drive += 3;
    if (/\b(contract|invoice|resume|report)\b/.test(lower)) scores.drive += 2;
    if (text.length > 200) scores.ai_llm += 1;
    return Object.keys(scores)
      .filter(function (k) { return scores[k] > 0; })
      .sort(function (a, b) { return scores[b] - scores[a]; });
  }

  function generatePuterActions(content, suggestedFilename) {
    var map = {
      drive: { action: 'save_puter_drive', label: 'Save to Puter Drive', service: 'drive', ext: '.md' },
      hosting: { action: 'deploy_puter_hosting', label: 'Publish live URL (Puter)', service: 'hosting', ext: '.html' },
      ai_llm: { action: 'ask_puter_ai', label: 'Ask Puter AI about this', service: 'ai_llm', ext: '.md' },
    };
    return detectOutputType(content).map(function (t) {
      var a = map[t];
      return {
        action: a.action, label: a.label, service: a.service,
        suggested_filename: safeFilename(suggestedFilename, a.ext)
      };
    });
  }

  function messageText(el) {
    var clone = el.cloneNode(true);
    clone.querySelectorAll('[data-axelr-puter-bar], .bubble-action-bar, .reasoning-host')
      .forEach(function (n) { n.remove(); });
    return (clone.textContent || '').trim();
  }

  function extractHtml(content) {
    var m = String(content).match(/<!DOCTYPE html[\s\S]*<\/html>/i) ||
      String(content).match(/<html[\s\S]*<\/html>/i);
    return m ? m[0] : String(content);
  }

  async function executePuterAction(action, content) {
    if (!enabled) { toast('Puter is off. Turn the Puter toggle on first.', 'warning'); return { ok: false, reason: 'disabled' }; }
    if (!isPuterAvailable()) {
      var ok = await loadSdk();
      if (!ok) { toast('Puter SDK could not load. Nothing was saved or published.', 'error'); return { ok: false, reason: 'sdk-load-failed' }; }
    }
    try {
      if (action.service === 'drive') {
        // Unique name: fs.write overwrites, and every bubble suggests
        // the same axelr_output.md — silent overwrite of prior saves.
        var unique = action.suggested_filename.replace(
          /(\.[^.]+)$/, '-' + uid() + '$1');
        await window.puter.fs.write(unique, String(content || ''));
        toast('Saved to Puter Drive as ' + unique, 'success');
      } else if (action.service === 'hosting') {
        if (!window.puter.hosting || typeof window.puter.hosting.create !== 'function') {
          throw new Error('puter.hosting.create is not available in this Puter version');
        }
        // Real API: hosting.create(subdomain, dirPath). The HTML must
        // first be written as index.html inside a directory. Passing
        // (filename, htmlString) created a broken site.
        var stamp = uid();
        var dir = 'axelr-site-' + stamp;
        var subdomain = 'axelr-' + stamp;
        await window.puter.fs.write(dir + '/index.html', extractHtml(content),
          { createMissingParents: true });
        var site = await window.puter.hosting.create(subdomain, dir);
        var sub = (site && site.subdomain) || subdomain;
        toast('Published: https://' + sub + '.puter.site', 'success');
      } else if (action.service === 'ai_llm') {
        if (!window.puter.ai || typeof window.puter.ai.chat !== 'function') {
          throw new Error('puter.ai.chat is not available in this Puter version');
        }
        var resp = await window.puter.ai.chat(
          'Summarize this in 3 short bullets:\n' + String(content || '').slice(0, 8000)
        );
        var text = typeof resp === 'string' ? resp
          : (resp && resp.message && resp.message.content) || (resp && resp.text) || '';
        text = String(text || '').trim();
        if (!text) throw new Error('Puter AI returned an empty response');
        if (window.Axelr && typeof window.Axelr.createAetherBubble === 'function' && window.Axelr.viewport) {
          var bubble = window.Axelr.createAetherBubble('**Puter AI summary**\n\n' + text);
          window.Axelr.viewport.appendChild(bubble);
          if (window.Axelr.scrollToBottom) window.Axelr.scrollToBottom();
        } else {
          toast(text.slice(0, 240), 'success');
        }
      } else {
        throw new Error('Unknown Puter service: ' + action.service);
      }
      return { ok: true };
    } catch (err) {
      toast('Puter failed: ' + (err && err.message ? err.message : 'unknown error'), 'error');
      return { ok: false, reason: String((err && err.message) || err) };
    }
  }

  function renderPuterActionBar(actions, messageElement) {
    if (!actions.length || !messageElement) return;
    if (messageElement.querySelector('[data-axelr-puter-bar]')) return;
    var bar = document.createElement('div');
    bar.setAttribute('data-axelr-puter-bar', '1');
    bar.className = 'puter-action-bar';
    bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;';
    actions.forEach(function (action) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'puter-action-btn';
      btn.textContent = action.label;
      btn.style.cssText = 'font-size:12.5px;padding:6px 12px;border-radius:999px;' +
        'border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.04);' +
        'color:inherit;cursor:pointer;';
      btn.addEventListener('click', function () {
        if (btn.disabled) return; // double-click must not publish twice
        btn.disabled = true;
        executePuterAction(action, messageText(messageElement))
          .finally(function () { btn.disabled = false; });
      });
      bar.appendChild(btn);
    });
    messageElement.appendChild(bar);
  }

  function attachToMessage(el) {
    if (!enabled || !el) return;
    var rawLen = (el.textContent || '').length;
    if (el.dataset.axelrPuterAttached && el._axelrPuterLen === rawLen) return;
    var content = messageText(el);
    if (content.length < 20) return; // still streaming; a later scan retries
    // Content changed since attach (streaming continued): regenerate
    // the action set instead of keeping a stale partial-content bar.
    var old = el.querySelector('[data-axelr-puter-bar]');
    if (old) old.remove();
    el.dataset.axelrPuterAttached = '1';
    el._axelrPuterLen = rawLen;
    renderPuterActionBar(generatePuterActions(content, 'axelr_output'), el);
  }

  function scan() {
    bindToggles(); // toggles rendered after init (SPA) get bound too
    if (!enabled) return;
    document.querySelectorAll('.chat-bubble.aether-bubble').forEach(attachToMessage);
  }

  function scheduleScan() {
    if (!enabled) return;
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, 800); // let streaming settle first
  }

  function init() {
    window.Axelr = window.Axelr || {};
    window.Axelr.puter = {
      isAvailable: isPuterAvailable,
      isEnabled: function () { return enabled; },
      setEnabled: setEnabled,
      toggle: function () { return setEnabled(!enabled); },
      detectOutputType: detectOutputType,
      generateActions: generatePuterActions,
      executeAction: executePuterAction,
      attachToMessage: attachToMessage,
      scan: scan,
    };
    bindToggles();
    var viewport = document.getElementById('viewport') || document.body;
    if (viewport && typeof MutationObserver !== 'undefined' && !observer) {
      observer = new MutationObserver(scheduleScan);
      observer.observe(viewport, { childList: true, subtree: true });
    }
    if (enabled) setEnabled(true, { silent: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
