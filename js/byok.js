// js/byok.js — Bring Your Own Key (v5.1, production)
// IndexedDB vault · per-provider HKDF · zero-cost validation ·
// rate-limit awareness · relay nonce binding · dynamic catalogs.
(function () {
  'use strict';

  const DB_NAME     = 'axelr_byok_v5';
  const STORE_KEYS  = 'keys';
  const STORE_META  = 'meta';
  const ACTIVE_KEY  = 'axelr_byok_active';
  const BYOK_PAGE   = !!document.getElementById('byok-root');
  const PBKDF2_ITER = 600000;
  const PROXY_URL   = '/api/byok/proxy';


  // ── Icons: one inline SVG system, same as 00-core.js. No icon font. ──
  const AX_ICON_PATHS = {
    alert: '<path d="M12 3 2.5 20h19Z"/><path d="M12 10v4M12 17.5h.01"/>',
    checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8.4 12.3 2.5 2.5 4.7-5.1"/>',
    flask: '<path d="M10 3h4M10 3v6L4.6 18.8A2 2 0 0 0 6.4 21.7h11.2a2 2 0 0 0 1.8-2.9L14 9V3"/><path d="M7.6 15h8.8"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    key: '<circle cx="8" cy="16" r="4.5"/><path d="m11.2 12.8 8.3-8.3M17 6l3 3M14.5 8.5l2.5 2.5"/>',
    trash: '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/>'
  };
  const AX_ICON_NAMES = { check_circle: 'checkCircle', science: 'flask', delete: 'trash', error: 'alert' };
  function axIcon(name, size = 15) {
    const p = AX_ICON_PATHS[AX_ICON_NAMES[name] || name];
    if (!p) return '';
    return `<span class="ax-icon" aria-hidden="true" style="width:${size}px;height:${size}px"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${p}</svg></span>`;
  }
  function axSpin(size = 14) {
    return `<span class="ax-spin" aria-hidden="true" style="width:${size}px;height:${size}px"></span>`;
  }
  (function ensureAxIconCss() {
    if (document.getElementById('ax-byok-icon-css')) return;
    const s = document.createElement('style');
    s.id = 'ax-byok-icon-css';
    s.textContent = `.ax-icon{display:inline-flex;flex:none;align-items:center;justify-content:center;vertical-align:-3px}
      .ax-icon svg{width:100%;height:100%;display:block}
      .ax-spin{display:inline-block;flex:none;border-radius:50%;border:2px solid currentColor;
        border-top-color:transparent;opacity:.75;animation:ax-spin .7s linear infinite;vertical-align:-2px}
      @keyframes ax-spin{to{transform:rotate(360deg)}}
      .ax-thinking{display:inline-flex;align-items:center;gap:.55rem}
      .ax-shimmer{background:linear-gradient(90deg,currentColor 40%,transparent 50%,currentColor 60%);
        background-size:200% 100%;-webkit-background-clip:text;background-clip:text;
        -webkit-text-fill-color:transparent;animation:ax-shimmer 1.6s linear infinite}
      @keyframes ax-shimmer{to{background-position:-200% 0}}
      #local-status{display:flex;align-items:center;gap:.5rem}
      #local-status[hidden]{display:none!important}
      .builder-status{display:flex;align-items:center;gap:.5rem}
      .empty-state .ax-icon{opacity:.55}
      @media (prefers-reduced-motion:reduce){.ax-spin,.ax-shimmer{animation:none}
        .ax-shimmer{-webkit-text-fill-color:currentColor}}`;
    document.head.appendChild(s);
  })();

  function prov(id, name, url, models, opts = {}) {
    return {
      id, name,
      category: opts.category || 'major',
      cors: !!opts.cors,
      url,
      models,
      defaultModel: models[0]?.id || '',
      authType: opts.authType || 'bearer',
      helpUrl: opts.helpUrl || '',
      modelsUrl: opts.modelsUrl || '',
      modelsEndpoint: opts.modelsEndpoint || null,
      needsAccountId: !!opts.needsAccountId,
      dynamic: !!opts.dynamic,
      custom: !!opts.custom,
    };
  }

  // ── Catalogue (unchanged from v5, trimmed for length) ───────────────
  const PROVIDERS = [
    prov('openai', 'OpenAI', 'https://api.openai.com/v1/chat/completions', [
      { id: 'gpt-5', name: 'GPT-5' },
      { id: 'gpt-5-mini', name: 'GPT-5 mini' },
      { id: 'o3', name: 'o3' },
      { id: 'o1', name: 'o1' },
      { id: 'gpt-4o', name: 'GPT-4o' },
    ], { helpUrl: 'https://platform.openai.com/api-keys',
         modelsUrl: 'https://platform.openai.com/docs/models',
         modelsEndpoint: 'https://api.openai.com/v1/models' }),

    prov('anthropic', 'Anthropic', 'https://api.anthropic.com/v1/messages', [
      { id: 'claude-opus-4-6', name: 'Claude Opus 4.6' },
      { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6' },
      { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5' },
    ], { cors: true, authType: 'anthropic',
         helpUrl: 'https://console.anthropic.com/settings/keys',
         modelsUrl: 'https://docs.anthropic.com/en/docs/about-claude/models/overview',
         modelsEndpoint: 'https://api.anthropic.com/v1/models' }),

    prov('gemini', 'Google Gemini',
      'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent', [
        { id: 'gemini-4-carbon', name: 'Gemini Carbon' },
        { id: 'gemini-4-neon', name: 'Gemini Neon' },
        { id: 'gemini-helium', name: 'Gemini Helium' },
        { id: 'gemini-4-hydrogen', name: 'Gemini Hydrogen' },
        { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' },
        { id: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash' },
        { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite' },
        { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash-Lite' },
        { id: 'gemini-live-1', name: 'Gemini Live 1' },
        { id: 'gemini-live-duplex-1', name: 'Gemini Live Duplex 1' },
        { id: 'gemini-4-live', name: 'Gemini 4 Live' },
        { id: 'gemini-4-live-translate', name: 'Gemini 4 Live Translate' },
        { id: 'gemini-transcribe-1', name: 'Gemini Transcribe 1' },
        { id: 'gemini-transcribe-live-1', name: 'Gemini Transcribe Live 1' },
        { id: 'gemini-nano-banana-3', name: 'Nano Banana 3' },
        { id: 'gemini-nano-banana-2.1', name: 'Nano Banana 2.1' },
        { id: 'gemini-omni-1.2-flash', name: 'Gemini Omni Flash' },
        { id: 'genie-4', name: 'Genie 4' },
        { id: 'lyria-4', name: 'Lyria 4' },
    ], { cors: true, authType: 'gemini',
         helpUrl: 'https://aistudio.google.com/apikey',
         modelsUrl: 'https://ai.google.dev/gemini-api/docs/models',
         modelsEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models' }),

    prov('groq', 'Groq', 'https://api.groq.com/openai/v1/chat/completions', [
      { id: 'llama-3.1-8b-instant', name: 'Llama 3.1 8B Instant' },
      { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B Versatile' },
      { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B' },
      { id: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B' },
      { id: 'whisper-large-v3', name: 'Whisper Large V3' },
      { id: 'whisper-large-v3-turbo', name: 'Whisper Large V3 Turbo' },
      { id: 'canopylabs/orpheus-arabic-saudi', name: 'Canopy Labs Orpheus Arabic Saudi' },
      { id: 'canopylabs/orpheus-v1-english', name: 'Canopy Labs Orpheus V1 English' },
      { id: 'meta-llama/llama-prompt-guard-2-22m', name: 'Llama Prompt Guard 2 22M' },
      { id: 'meta-llama/llama-prompt-guard-2-86m', name: 'Prompt Guard 2 86M' },
      { id: 'meta-models/muse-spark-open', name: 'Muse Spark Open' },
      { id: 'minimaxai/minimax-m2.7', name: 'MiniMax M2.7' },
      { id: 'openai/gpt-oss-safeguard-20b', name: 'Safety GPT OSS 20B' },
      { id: 'qwen/qwen3.8-27b', name: 'Qwen 3.8 27B' },
    ], { cors: true, helpUrl: 'https://console.groq.com/keys',
         modelsUrl: 'https://console.groq.com/docs/models',
         modelsEndpoint: 'https://api.groq.com/openai/v1/models' }),

    prov('mistral', 'Mistral', 'https://api.mistral.ai/v1/chat/completions', [
      { id: 'mistral-large-latest', name: 'Mistral Large' },
      { id: 'mistral-medium-3', name: 'Mistral Medium 3' },
      { id: 'codestral-latest', name: 'Codestral' },
      { id: 'open-mistral-nemo', name: 'Mistral Nemo' },
    ], { cors: true, helpUrl: 'https://console.mistral.ai/api-keys/',
         modelsUrl: 'https://docs.mistral.ai/getting-started/models/models_overview/',
         modelsEndpoint: 'https://api.mistral.ai/v1/models' }),

    prov('openrouter', 'OpenRouter', 'https://openrouter.ai/api/v1/chat/completions', [
      { id: 'openai/gpt-5', name: 'OpenAI GPT-5' },
      { id: 'anthropic/claude-sonnet-4.6', name: 'Claude Sonnet 4.6' },
      { id: 'google/gemini-4-carbon', name: 'Gemini Carbon' },
    ], { cors: true, helpUrl: 'https://openrouter.ai/keys',
         modelsUrl: 'https://openrouter.ai/models',
         modelsEndpoint: 'https://openrouter.ai/api/v1/models', dynamic: true }),

    prov('xai', 'xAI (Grok)', 'https://api.x.ai/v1/chat/completions', [
      { id: 'grok-4.7', name: 'Grok 4.7' },
      { id: 'grok-4.6', name: 'Grok 4.6' },
    ], { helpUrl: 'https://console.x.ai',
         modelsUrl: 'https://docs.x.ai/docs/models',
         modelsEndpoint: 'https://api.x.ai/v1/models' }),

    prov('deepseek', 'DeepSeek', 'https://api.deepseek.com/chat/completions', [
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
      { id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash' },
    ], { helpUrl: 'https://platform.deepseek.com/api_keys',
         modelsUrl: 'https://api-docs.deepseek.com/quick_start/pricing',
         modelsEndpoint: 'https://api.deepseek.com/models' }),

    prov('cloudflare', 'Cloudflare Workers AI', null, [
      { id: '@cf/cloudflare/clef-2', name: 'Clef 2' },
      { id: '@cf/cloudflare/clef-omni', name: 'Clef Omni' },
      { id: '@cf/cloudflare/clef-flash', name: 'Clef Flash' },
      { id: '@cf/cloudflare/clairic', name: 'Clairic' },
      { id: '@cf/cloudflare/clairic-flash', name: 'Clairic Flash' },
      { id: '@cf/cloudflare/clef', name: 'Clef' },
      { id: '@cf/deepseek/deepseek-v4.1-flash-1214', name: 'DeepSeek V4.1 Flash 1214' },
      { id: '@cf/deepseek/deepseek-v4.1-flash-1017', name: 'DeepSeek V4.1 Flash 1017' },
      { id: '@cf/qwen/qwen3.8-27b', name: 'Qwen 3.8 27B' },
      { id: '@cf/z.ai/glm-5.3', name: 'GLM 5.3' },
      { id: '@cf/google/gemma-4-26b-a4b-it', name: 'Gemma 4 26B' },
      { id: '@cf/black-forest-labs/flux-2-klein-4b', name: 'FLUX 2 Klein 4B' },
      { id: '@cf/black-forest-labs/flux-2-klein-9b', name: 'FLUX 2 Klein 9B' },
      { id: '@cf/black-forest-labs/flux-2-dev', name: 'FLUX 2 Dev' },
      { id: '@cf/openai/gpt-oss-20b', name: 'GPT-OSS 20B' },
      { id: '@cf/openai/gpt-oss-120b', name: 'GPT-OSS 120B' },
      { id: '@cf/meta/llama-4-scout-17b-16e-instruct', name: 'Llama 4 Scout 17B' },
      { id: '@cf/mistral/mistral-small-3.1-24b-instruct', name: 'Mistral Small 3.1 24B' },
      { id: '@cf/qwen/qwen2.5-coder-32b-instruct', name: 'Qwen 2.5 Coder 32B' },
      { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', name: 'Llama 3.3 70B FP8 Fast' },
      { id: '@cf/meta/llama-3.2-11b-vision-instruct', name: 'Llama 3.2 11B Vision' },
      { id: '@cf/black-forest-labs/flux-1-schnell', name: 'FLUX 1 Schnell' },
      { id: '@cf/openai/whisper-large-v3-turbo', name: 'Whisper Large V3 Turbo' },
      { id: '@cf/bge/bge-reranker-base-v2', name: 'BGE Reranker Base V2' },
      { id: '@cf/bge/bge-m3', name: 'BGE M3' },
      { id: '@cf/bge/bge-large-en-v1.5', name: 'BGE Large EN V1.5' },
      { id: '@cf/bge/bge-small-en-v1.5', name: 'BGE Small EN V1.5' },
      { id: '@cf/bge/bge-base-en-v1.5', name: 'BGE Base EN V1.5' },
      { id: '@cf/meta/m2m100-1.2b', name: 'M2M100 1.2B' },
      { id: '@cf/meta/llama-guard-3-8b', name: 'Llama Guard 3 8B' },
    ], { needsAccountId: true,
         helpUrl: 'https://dash.cloudflare.com/profile/api-tokens',
         modelsUrl: 'https://developers.cloudflare.com/workers-ai/models/' }),

    prov('huggingface', 'HuggingFace', 'https://router.huggingface.co/v1/chat/completions', [
      { id: 'Qwen/Qwen3.8-27B', name: 'Qwen 3.8 27B' },
      { id: 'deepseek-ai/DeepSeek-V4-Pro', name: 'DeepSeek V4 Pro' },
      { id: 'meta-llama/Llama-4-Maverick-17B-128E-Instruct', name: 'Llama 4 Maverick' },
    ], { helpUrl: 'https://huggingface.co/settings/tokens',
         modelsUrl: 'https://huggingface.co/models?inference_provider=all',
         modelsEndpoint: 'https://router.huggingface.co/v1/models', dynamic: true }),

    prov('together', 'Together AI', 'https://api.together.xyz/v1/chat/completions', [
      { id: 'Qwen/Qwen4-Max', name: 'Qwen 4 Max' },
      { id: 'deepseek-ai/DeepSeek-V4-Pro', name: 'DeepSeek V4 Pro' },
    ], { category: 'extended', helpUrl: 'https://api.together.ai/settings/api-keys',
         modelsUrl: 'https://docs.together.ai/docs/serverless/models',
         modelsEndpoint: 'https://api.together.xyz/v1/models' }),

    prov('siliconflow', 'SiliconFlow', 'https://api.siliconflow.cn/v1/chat/completions', [
      { id: 'Qwen/Qwen3.8-27B', name: 'Qwen 3.8 27B' },
      { id: 'deepseek-ai/DeepSeek-V4-Pro', name: 'DeepSeek V4 Pro' },
    ], { category: 'extended', helpUrl: 'https://cloud.siliconflow.cn/account/ak',
         modelsUrl: 'https://cloud.siliconflow.cn/models',
         modelsEndpoint: 'https://api.siliconflow.cn/v1/models' }),

    prov('zhipu', 'Zhipu AI (GLM)', 'https://open.bigmodel.cn/api/paas/v4/chat/completions', [
      { id: 'glm-5', name: 'GLM 5' },
      { id: 'glm-4.7', name: 'GLM 4.7' },
    ], { category: 'extended', helpUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
         modelsUrl: 'https://docs.bigmodel.cn/cn/guide/models/overview',
         modelsEndpoint: 'https://open.bigmodel.cn/api/paas/v4/models' }),

    prov('custom', 'Custom (OpenAI-compatible)', '', [], {
      cors: false, category: 'extended', custom: true,
    }),
  ];

  // ── State ───────────────────────────────────────────────────────────
  let masterKey = null;
  let vault = null;
  const decryptedCache = {};
  const rateLimitState = {};
  let activeProviderId = sessionStorage.getItem(ACTIVE_KEY) || null;
  const pendingControllers = new Set();
  const changeListeners = new Set();
  const dynamicCache = {};

  const $ = (id) => document.getElementById(id);
  const b64 = {
    enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))),
    dec: (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  function notifyChange() {
    for (const fn of changeListeners) {
      try { fn(); } catch (e) { console.warn('[BYOK] listener error', e); }
    }
  }
  function findProvider(id) { return PROVIDERS.find(p => p.id === id); }

  // ── IndexedDB vault (same as v5) ────────────────────────────────────
  class Vault {
    constructor() { this.db = null; }
    async open() {
      if (this.db) return this.db;
      this.db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_KEYS)) db.createObjectStore(STORE_KEYS);
          if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return this.db;
    }
    async get(store, key) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    }
    async set(store, key, value) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
    async del(store, key) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
    async keys(store) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).getAllKeys();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    }
    async clear() {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_KEYS, STORE_META], 'readwrite');
        tx.objectStore(STORE_KEYS).clear();
        tx.objectStore(STORE_META).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  }

  // ── Crypto (same as v5) ─────────────────────────────────────────────
  async function deriveMasterKey(passphrase) {
    const enc = new TextEncoder();
    let salt = await vault.get(STORE_META, 'salt');
    if (!salt) {
      salt = crypto.getRandomValues(new Uint8Array(16));
      await vault.set(STORE_META, 'salt', salt);
    }
    const base = await crypto.subtle.importKey(
      'raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    );
  }

  async function deriveProviderKey(providerId) {
    const enc = new TextEncoder();
    const iv = new Uint8Array(12);
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv }, masterKey, enc.encode(`provider:${providerId}`)
    );
    const hkdfBase = await crypto.subtle.importKey('raw', ct, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'HKDF', salt: new Uint8Array(0), info: enc.encode(providerId), hash: 'SHA-256' },
      hkdfBase, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    );
  }

  async function encryptForProvider(providerId, payload) {
    const key = await deriveProviderKey(providerId);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(payload))
    );
    return { iv: b64.enc(iv), ct: b64.enc(ct), v: 5 };
  }

  async function decryptForProvider(providerId, record) {
    if (!record || record.v !== 5) return null;
    try {
      const key = await deriveProviderKey(providerId);
      const pt = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: b64.dec(record.iv) }, key, b64.dec(record.ct)
      );
      return JSON.parse(new TextDecoder().decode(pt));
    } catch { return null; }
  }

  async function storeProvider(providerId, key, accountId, model, baseUrl) {
    const payload = { key, accountId: accountId || null, model, baseUrl: baseUrl || null };
    await vault.set(STORE_KEYS, providerId, await encryptForProvider(providerId, payload));
    decryptedCache[providerId] = payload;
  }

  async function loadProvider(providerId) {
    if (decryptedCache[providerId]) return decryptedCache[providerId];
    const record = await vault.get(STORE_KEYS, providerId);
    if (!record) return null;
    const data = await decryptForProvider(providerId, record);
    if (data) decryptedCache[providerId] = data;
    return data;
  }

  async function removeProvider(providerId) {
    await vault.del(STORE_KEYS, providerId);
    delete decryptedCache[providerId];
    delete rateLimitState[providerId];
    if (activeProviderId === providerId) {
      activeProviderId = null;
      sessionStorage.removeItem(ACTIVE_KEY);
    }
    notifyChange();
  }

  async function purgeAll() {
    for (const c of pendingControllers) { try { c.abort(); } catch {} }
    pendingControllers.clear();
    await vault.clear();
    decryptedCache = {};
    rateLimitState = {};
    masterKey = null;
    activeProviderId = null;
    sessionStorage.removeItem(ACTIVE_KEY);
    notifyChange();
  }

  async function unlock(passphrase) {
    if (!window.isSecureContext) throw new Error('HTTPS is required for encryption.');
    if (!passphrase || passphrase.length < 8) throw new Error('Passphrase must be at least 8 characters.');
    vault = vault || new Vault();
    await vault.open();
    masterKey = await deriveMasterKey(passphrase);
    const ids = await vault.keys(STORE_KEYS);
    for (const id of ids) await loadProvider(id);
    notifyChange();
  }

  function lock() {
    masterKey = null;
    decryptedCache = {};
    for (const c of pendingControllers) { try { c.abort(); } catch {} }
    pendingControllers.clear();
    notifyChange();
  }

  // ── Request builders (same as v5) ───────────────────────────────────
  function buildHeaders(provider, apiKey) {
    if (provider.authType === 'anthropic') {
      return {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        'Content-Type': 'application/json',
      };
    }
    if (provider.authType === 'gemini') {
      return { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' };
    }
    return { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
  }

  function customChatUrl(baseUrl) {
    let b = (baseUrl || '').trim().replace(/\/+$/, '');
    if (!b) return null;
    if (/\/chat\/completions$/i.test(b)) return b;
    return b + '/chat/completions';
  }

  function getChatUrl(provider, accountId, model, baseUrl) {
    const m = model || provider.defaultModel;
    if (provider.custom) return customChatUrl(baseUrl);
    if (provider.id === 'cloudflare') {
      if (!accountId) return null;
      return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${m}`;
    }
    let url = provider.url;
    if (!url) return null;
    if (url.includes('{model}')) url = url.replace('{model}', encodeURIComponent(m));
    return url;
  }

  function buildChatBody(provider, messages, options = {}) {
    const maxTokens = options.maxTokens ?? 1024;
    const model = options.model || provider.defaultModel;
    if (provider.id === 'cloudflare') return { messages };
    if (provider.authType === 'anthropic') {
      const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
      const rest = messages.filter(m => m.role !== 'system');
      return {
        model, max_tokens: maxTokens,
        ...(system ? { system } : {}),
        messages: rest.map(m => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: m.content,
        })),
      };
    }
    if (provider.authType === 'gemini') {
      const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
      const rest = messages.filter(m => m.role !== 'system');
      return {
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents: rest.map(m => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
        generationConfig: { maxOutputTokens: maxTokens },
      };
    }
    return {
      model, messages, max_tokens: maxTokens,
      ...(options.temperature != null ? { temperature: options.temperature } : {}),
    };
  }

  async function fetchWithTimeout(url, init, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    pendingControllers.add(controller);
    try { return await fetch(url, { ...init, signal: controller.signal }); }
    finally { clearTimeout(timer); pendingControllers.delete(controller); }
  }

  // ── Rate-limit parser (same as v5) ─────────────────────────────────
  function parseRateLimit(resp) {
    const h = resp.headers;
    const out = {};
    if (h.get('retry-after')) out.retryAfter = Number(h.get('retry-after'));
    if (h.get('x-ratelimit-remaining-requests')) out.remainingRequests = Number(h.get('x-ratelimit-remaining-requests'));
    if (h.get('x-ratelimit-remaining-tokens')) out.remainingTokens = Number(h.get('x-ratelimit-remaining-tokens'));
    if (h.get('x-ratelimit-reset-requests')) out.resetRequests = h.get('x-ratelimit-reset-requests');
    if (h.get('x-ratelimit-reset-tokens')) out.resetTokens = h.get('x-ratelimit-reset-tokens');
    return Object.keys(out).length ? out : null;
  }

  // ═══════════════════════════════════════════════════════════════════
  // v5.1 — RELAY WITH NONCE BINDING
  // ═══════════════════════════════════════════════════════════════════
  async function relayRequest(provider, url, headers, body) {
    const nonce = (crypto.randomUUID && crypto.randomUUID()) ||
      Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

    const resp = await fetchWithTimeout(PROXY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BYOK-Nonce': nonce,
      },
      body: JSON.stringify({ providerId: provider.id, url, headers, body }),
    }, 60000);

    // Integrity: the proxy MUST echo the nonce. A mismatch means
    // response substitution on the wire or a misbehaving proxy.
    const echoed = resp.headers.get('X-BYOK-Nonce');
    if (echoed !== nonce) {
      throw new Error(
        'Relay integrity check failed: response nonce did not match the request. ' +
        'The proxy may be misconfigured or the connection was tampered with.'
      );
    }
    return resp;
  }

  // ═══════════════════════════════════════════════════════════════════
  // VALIDATION
  // ═══════════════════════════════════════════════════════════════════
  async function validateViaModelsEndpoint(provider, key) {
    if (!provider.modelsEndpoint) return null;
    try {
      const resp = await fetchWithTimeout(provider.modelsEndpoint, {
        method: 'GET', headers: buildHeaders(provider, key),
      }, 10000);
      const rl = parseRateLimit(resp);
      if (rl) rateLimitState[provider.id] = { ...(rateLimitState[provider.id] || {}), ...rl, at: Date.now() };
      if (resp.ok) return { ok: true, kind: 'valid', message: 'Connected. The key works.' };
      if (resp.status === 401 || resp.status === 403) {
        return { ok: false, kind: 'invalid', message: plainError(resp.status, provider.name).message };
      }
      return null; // fall back to chat
    } catch { return null; }
  }

  async function testConnection(provider, key, accountId, model, baseUrl) {
    const modelCheck = await validateViaModelsEndpoint(provider, key);
    if (modelCheck) return modelCheck;

    const url = getChatUrl(provider, accountId, model, baseUrl);
    if (!url) {
      return {
        ok: false, kind: 'invalid',
        message: provider.needsAccountId
          ? 'Cloudflare needs an Account ID.'
          : provider.custom
            ? 'Enter the base URL, e.g. https://api.example.com/v1.'
            : 'This provider has no usable URL.',
      };
    }
    const headers = buildHeaders(provider, key);
    const body = buildChatBody(provider, [{ role: 'user', content: '.' }], { maxTokens: 1, model });

    // Direct first when CORS permits — avoids relay latency.
    if (provider.cors) {
      try {
        const resp = await fetchWithTimeout(url, { method: 'POST', headers, body: JSON.stringify(body) });
        return await interpretResponse(resp, provider.name);
      } catch (e) {
        console.warn('[BYOK] direct failed, relay fallback:', e.message);
      }
    }

    // Relay path.
    try {
      const resp = await relayRequest(provider, url, headers, body);
      return await interpretResponse(resp, provider.name);
    } catch (e) {
      if (e.message && e.message.includes('nonce')) {
        return { ok: false, kind: 'proxy_integrity', message: e.message };
      }
      return {
        ok: false, kind: 'unreachable',
        message: `Could not reach ${provider.name}. Check your connection; the relay also failed.`,
      };
    }
  }

  function plainError(status, providerName) {
    const p = providerName || 'The provider';
    switch (status) {
      case 401: return { kind: 'invalid', message: `${p} did not accept this key. Check the full key and that it is not revoked.` };
      case 403: return { kind: 'permission', message: `${p} accepted the key but this account/model is not permitted. Check billing or key permissions.` };
      case 429: return { kind: 'rate_limited', message: `${p} says the key is valid but has hit a rate limit. Wait and retry, or pick another model.` };
      case 404: return { kind: 'model_unavailable', message: `${p} accepted the key but the model was not found. Pick a different model.` };
      case 400: return { kind: 'model_unavailable', message: `${p} rejected the model or its settings. The key itself was accepted.` };
      case 402: return { kind: 'permission', message: `${p} says billing is not set up or credit is exhausted.` };
    }
    if (status >= 500) return { kind: 'provider_error', message: `${p} is having a server problem. Try again later.` };
    return { kind: 'unknown', message: `${p} returned an unexpected response.` };
  }

  async function interpretResponse(resp, providerName) {
    const rl = parseRateLimit(resp);
    if (rl && providerName) {
      const id = providerName.toLowerCase().replace(/\s+/g, '');
      rateLimitState[id] = { ...(rateLimitState[id] || {}), ...rl, at: Date.now() };
    }
    if (resp.ok) return { ok: true, kind: 'valid', message: 'Connected. The key works with this model.' };
    try { await resp.text(); } catch {}
    return { ok: false, ...plainError(resp.status, providerName) };
  }

  // ═══════════════════════════════════════════════════════════════════
  // DYNAMIC MODELS
  // ═══════════════════════════════════════════════════════════════════
  async function fetchDynamicModels(provider) {
    if (dynamicCache[provider.id]) return dynamicCache[provider.id];
    if (!provider.modelsEndpoint) return provider.models;
    try {
      const key = decryptedCache[provider.id]?.key || '';
      const headers = provider.authType === 'bearer'
        ? { 'Authorization': `Bearer ${key}` }
        : buildHeaders(provider, key);
      const resp = await fetchWithTimeout(provider.modelsEndpoint, { headers }, 8000);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const raw = data.data || data.models || data || [];
      const list = raw.map(m => ({
        id: m.id || m.name, name: m.name || m.display_name || m.id || m.name,
      })).filter(m => m.id);
      if (list.length) {
        dynamicCache[provider.id] = list;
        provider.models = list;
        return list;
      }
    } catch (e) {
      console.warn(`[BYOK] dynamic models failed for ${provider.id}:`, e.message);
    }
    return provider.models;
  }

  // ═══════════════════════════════════════════════════════════════════
  // RUNTIME API
  // ═══════════════════════════════════════════════════════════════════
  function isEnabled() { return !!masterKey && !!activeProviderId; }
  function isUnlocked() { return !!masterKey; }

  async function getConnected() {
    const ids = await vault.keys(STORE_KEYS);
    const out = [];
    for (const id of ids) {
      const p = findProvider(id);
      if (!p) continue;
      const data = await loadProvider(id);
      if (!data) continue;
      const model = data.model || p.defaultModel;
      out.push({
        providerId: p.id, name: p.name, model,
        modelName: (p.models.find(m => m.id === model) || {}).name || model,
        category: p.category, active: activeProviderId === p.id,
        connected: true, custom: p.custom,
        rateLimit: rateLimitState[p.id] || null,
      });
    }
    return out;
  }

  function setActive(providerId) {
    activeProviderId = providerId || null;
    if (providerId) sessionStorage.setItem(ACTIVE_KEY, providerId);
    else sessionStorage.removeItem(ACTIVE_KEY);
    notifyChange();
  }

  async function getActive() {
    if (!isEnabled()) return null;
    const provider = findProvider(activeProviderId);
    if (!provider) return null;
    const data = await loadProvider(activeProviderId);
    if (!data) return null;
    const url = getChatUrl(provider, data.accountId, data.model, data.baseUrl);
    if (!url) return null;
    return {
      providerId: activeProviderId, provider, key: data.key,
      accountId: data.accountId, baseUrl: data.baseUrl,
      model: data.model || provider.defaultModel, url,
      headers: buildHeaders(provider, data.key),
      cors: provider.cors,
      rateLimit: rateLimitState[activeProviderId] || null,
    };
  }

  async function connect(providerId, key, accountId, model, baseUrl) {
    const provider = findProvider(providerId);
    if (!provider) return { ok: false, kind: 'invalid', message: 'Unknown provider.' };
    if (!key || key.length < 4) return { ok: false, kind: 'invalid', message: 'Paste an API key first.' };
    if (provider.needsAccountId && !accountId) return { ok: false, kind: 'invalid', message: 'Cloudflare needs an Account ID.' };
    if (provider.custom && !baseUrl) return { ok: false, kind: 'invalid', message: 'Enter the provider base URL.' };
    const chosenModel = (model || '').trim() || provider.defaultModel;
    if (!chosenModel) return { ok: false, kind: 'invalid', message: 'Choose or type a model.' };
    if (!masterKey) return { ok: false, kind: 'locked', message: 'Unlock your passphrase first.' };
    if (baseUrl && !/^https:\/\//i.test(baseUrl)) {
      return { ok: false, kind: 'invalid', message: 'Base URL must use HTTPS.' };
    }

    const result = await testConnection(provider, key, accountId, chosenModel, baseUrl);
    const storeKinds = ['valid', 'rate_limited', 'permission', 'model_unavailable'];
    if (storeKinds.includes(result.kind)) {
      await storeProvider(providerId, key, accountId, chosenModel, baseUrl);
      if (!activeProviderId && result.kind === 'valid') setActive(providerId);
    }
    notifyChange();
    return result;
  }

  async function updateModel(providerId, model) {
    const data = await loadProvider(providerId);
    if (!data || !model) return;
    await storeProvider(providerId, data.key, data.accountId, model, data.baseUrl);
    notifyChange();
  }

  // ═══════════════════════════════════════════════════════════════════
  // UI (BYOK page only) — unchanged from v5 except renderConnected
  // ═══════════════════════════════════════════════════════════════════
  function renderProviderSelect() {
    const sel = $('byok-provider');
    if (!sel) return;
    const groups = { major: [], extended: [] };
    for (const p of PROVIDERS) groups[p.category].push(p);
    const opt = (p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`;
    sel.innerHTML = `
      <optgroup label="Major providers">${groups.major.map(opt).join('')}</optgroup>
      <optgroup label="Extended providers">${groups.extended.map(opt).join('')}</optgroup>
    `;
    updateBuilderUI();
  }

  function renderModelSelect(provider, selectedId) {
    const sel = $('byok-model');
    if (!sel) return;
    if (provider.custom) { sel.innerHTML = ''; return; }
    const models = provider.models || [];
    const opts = models.map(m =>
      `<option value="${esc(m.id)}"${m.id === selectedId ? ' selected' : ''}>${esc(m.name)} · ${esc(m.id)}</option>`
    ).join('');
    sel.innerHTML = opts + `<option value="__custom__">Custom model ID…</option>`;
    if (!selectedId && models[0]) sel.value = models[0].id;
  }

  function updateBuilderUI() {
    const sel = $('byok-provider');
    if (!sel) return;
    const provider = findProvider(sel.value);
    if (!provider) return;

    const modelField = $('byok-model-field');
    const customModelField = $('byok-custom-model-field');
    const baseField = $('byok-base-url-field');
    const acctField = $('byok-account-field');
    const help = $('byok-help');
    const modelsLink = $('byok-models-link');

    if (modelField) modelField.hidden = provider.custom;
    if (baseField) baseField.hidden = !provider.custom;
    if (acctField) acctField.hidden = !provider.needsAccountId;
    if (help) { if (provider.helpUrl) { help.href = provider.helpUrl; help.hidden = false; } else help.hidden = true; }
    if (modelsLink) { if (provider.modelsUrl) { modelsLink.href = provider.modelsUrl; modelsLink.hidden = false; } else modelsLink.hidden = true; }

    if (provider.custom) { if (customModelField) customModelField.hidden = false; return; }

    renderModelSelect(provider, provider.defaultModel);
    const selModel = $('byok-model');
    const customWrap = $('byok-custom-model-field');
    if (customWrap) customWrap.hidden = true;

    const onChange = () => { if (customWrap) customWrap.hidden = selModel.value !== '__custom__'; };
    selModel.onchange = onChange;
    onChange();

    if (provider.modelsEndpoint) {
      selModel.innerHTML = `<option value="">Loading live models…</option>`;
      fetchDynamicModels(provider).then(list => {
        if (sel.value !== provider.id) return;
        renderModelSelect(provider, provider.defaultModel);
        selModel.onchange = onChange;
        onChange();
        if (!list.length) {
          const note = $('byok-model-note');
          if (note) note.textContent = 'Live list unavailable — use “Custom model ID”.';
        }
      });
    }
  }

  function selectedModel(provider) {
    if (provider.custom) return ($('byok-custom-model')?.value || '').trim();
    const sel = $('byok-model');
    if (sel && sel.value === '__custom__') return ($('byok-custom-model')?.value || '').trim();
    return sel ? sel.value : provider.defaultModel;
  }

  async function renderConnected() {
    const wrap = $('byok-connected-list');
    if (!wrap) return;
    const list = await getConnected();
    if (!list.length) {
      wrap.innerHTML = `<div class="connected-empty">${axIcon('key', 16)} No keys yet. Add one above and it is usable immediately.</div>`;
      return;
    }
    wrap.innerHTML = list.map(item => {
      const provider = findProvider(item.providerId);
      const rl = item.rateLimit;
      const pill = `<span class="connected-pill untested">Connected</span>`;
      const rate = rl
        ? `<span class="rate-limit-pill">${rl.remainingRequests != null ? `${rl.remainingRequests} req left` : ''}${rl.retryAfter ? ` · retry in ${rl.retryAfter}s` : ''}</span>`
        : '';
      let modelControl;
      if (provider.custom) {
        modelControl = `<input class="connected-model-input" data-model-input value="${esc(item.model)}" placeholder="model id" />`;
      } else {
        const models = provider.models || [];
        const hasCurrent = models.some(m => m.id === item.model);
        const options = models.map(m =>
          `<option value="${esc(m.id)}"${m.id === item.model ? ' selected' : ''}>${esc(m.name)}</option>`
        ).join('');
        const extra = hasCurrent ? '' : `<option value="${esc(item.model)}" selected>${esc(item.model)}</option>`;
        modelControl = `<select class="connected-model-select" data-model-select>${extra}${options}</select>`;
      }
      return `
        <div class="connected-item${item.active ? ' is-active' : ''}" data-provider="${esc(item.providerId)}">
          <div class="connected-main">
            <div class="connected-name">${esc(item.name)}${item.active ? ' <span class="active-tag">Active</span>' : ''}</div>
            <div class="connected-model-row">${modelControl}</div>
          </div>
          ${pill}${rate}
          <div class="connected-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-activate ${item.active ? 'disabled' : ''}>
              ${item.active ? axIcon('check_circle', 15) + ' Active' : 'Use'}
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-retest title="Re-test this key" aria-label="Re-test this key">
              ${axIcon('science', 16)}
            </button>
            <button type="button" class="btn btn-danger btn-sm" data-remove title="Remove this key" aria-label="Remove this key">
              ${axIcon('delete', 16)}
            </button>
          </div>
        </div>`;
    }).join('');
    wrap.querySelectorAll('.connected-item').forEach(wireConnectedItem);
  }

  function wireConnectedItem(el) {
    const id = el.dataset.provider;
    el.querySelector('[data-activate]')?.addEventListener('click', () => { setActive(id); renderConnected(); });
    el.querySelector('[data-remove]')?.addEventListener('click', async () => { await removeProvider(id); renderConnected(); });
    const sel = el.querySelector('[data-model-select]');
    if (sel) sel.addEventListener('change', async (e) => { await updateModel(id, e.target.value); await renderConnected(); });
    const inp = el.querySelector('[data-model-input]');
    if (inp) inp.addEventListener('change', async (e) => {
      const v = e.target.value.trim();
      if (v) { await updateModel(id, v); await renderConnected(); }
    });
    el.querySelector('[data-retest]')?.addEventListener('click', async () => {
      const pill = el.querySelector('.connected-pill');
      if (pill) { pill.className = 'connected-pill untested'; pill.innerHTML = axSpin(11) + ' Testing'; }
      const provider = findProvider(id);
      const data = await loadProvider(id);
      if (provider && data) {
        const r = await testConnection(provider, data.key, data.accountId, data.model, data.baseUrl);
        rateLimitState[id] = { ...(rateLimitState[id] || {}), kind: r.kind, at: Date.now() };
      }
      await renderConnected();
    });
  }

  function setBuilderStatus(kind, message) {
    const el = $('byok-builder-status');
    if (!el) return;
    el.className = 'builder-status' + (kind ? ' ' + kind : '');
    if (!message) { el.innerHTML = ''; return; }
    const busy = !kind && /testing/i.test(message);
    const icon = busy ? axSpin(13)
      : kind === 'valid' ? axIcon('check_circle', 16)
      : kind ? axIcon('error', 16) : axIcon('info', 16);
    el.innerHTML = icon + '<span>' + esc(message) + '</span>';
  }

  function bindBuilder() {
    const sel = $('byok-provider');
    if (!sel) return;
    sel.addEventListener('change', updateBuilderUI);

    $('byok-connect').addEventListener('click', async () => {
      if (!masterKey) { setBuilderStatus('invalid', 'Unlock your passphrase first.'); return; }
      const providerId = sel.value;
      const provider = findProvider(providerId);
      const model = selectedModel(provider);
      const key = $('byok-key').value.trim();
      const accountId = $('byok-account')?.value.trim() || null;
      const baseUrl = $('byok-base-url')?.value.trim() || null;
      setBuilderStatus('', 'Testing the key');
      const result = await connect(providerId, key, accountId, model, baseUrl);
      if (result.ok) {
        setBuilderStatus('valid', `Connected to ${provider.name} · ${model}`);
        $('byok-key').value = '';
        if ($('byok-account')) $('byok-account').value = '';
        if ($('byok-custom-model')) $('byok-custom-model').value = '';
      } else {
        setBuilderStatus(result.kind, result.message);
      }
      await renderConnected();
    });

    $('byok-test-only').addEventListener('click', async () => {
      const provider = findProvider(sel.value);
      const model = selectedModel(provider);
      const key = $('byok-key').value.trim();
      const accountId = $('byok-account')?.value.trim() || null;
      const baseUrl = $('byok-base-url')?.value.trim() || null;
      if (!key) { setBuilderStatus('invalid', 'Paste a key to test.'); return; }
      if (!model) { setBuilderStatus('invalid', 'Choose or type a model to test.'); return; }
      setBuilderStatus('', 'Testing');
      const result = await testConnection(provider, key, accountId, model, baseUrl);
      setBuilderStatus(result.kind, result.message);
    });
  }

  function bindPassphraseUI() {
    const btn = $('passphrase-unlock');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const pp = $('passphrase-input').value;
      try {
        await unlock(pp);
        $('passphrase-input').value = '';
        $('lock-state').textContent = 'Unlocked';
        $('lock-state').classList.add('unlocked');
        $('passphrase-status').textContent = 'Keys in this tab are readable until you lock or leave.';
        await renderConnected();
      } catch (e) {
        $('passphrase-status').textContent = e.message;
      }
    });

    $('purge-all').addEventListener('click', async () => {
      await purgeAll();
      $('passphrase-status').textContent = 'All keys removed.';
      $('lock-state').textContent = 'Locked';
      $('lock-state').classList.remove('unlocked');
      await renderConnected();
    });
  }

  // ═══════════════════════════════════════════════════════════════════
  // BOOT
  // ═══════════════════════════════════════════════════════════════════
  window.AxelrBYOK = {
    version: '5.1.0',
    isEnabled, isUnlocked, unlock, lock,
    getActive, getConnected, setActive,
    connect, disconnect: removeProvider, updateModel, purgeAll,
    buildChatBody,
    getRateLimits: () => rateLimitState,
    onChange: (fn) => { changeListeners.add(fn); return () => changeListeners.delete(fn); },
  };

  if (BYOK_PAGE) {
    document.addEventListener('DOMContentLoaded', async () => {
      vault = new Vault();
      await vault.open();
      renderProviderSelect();
      bindBuilder();
      bindPassphraseUI();
      await renderConnected();
    });
  }

  window.addEventListener('pagehide', () => {
    decryptedCache = {};
    masterKey = null;
    for (const c of pendingControllers) { try { c.abort(); } catch {} }
    pendingControllers.clear();
  });
})();
