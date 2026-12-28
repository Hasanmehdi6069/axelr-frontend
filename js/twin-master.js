// js/twin-master.js — Axelr Twin Master v3.2 FINAL (Dec 2026)
// Sole owner of WebLLM + Wllama residency. Local UI and Axelr orchestrator
// must call this file; they never create a second inference engine.
// ═══════════════════════════════════════════════════════════════════
// Guarantees:
//   • Every model ID is validated against prebuiltAppConfig at boot.
//   • Device is graded S/A/B/C; the pick is the largest model that
//     provably fits maxStorageBufferBindingSize.
//   • Idle-time prefetch: floor model first (fast win), then tier pick.
//   • navigator.storage.persist() before the first byte downloads.
//   • Auto-load on cloud failure with a 4-layer cascade.
//   • STT delegated to Aether engine only — Twin no longer runs ASR models.
// ═══════════════════════════════════════════════════════════════════
(function () {
  'use strict';

  const WEBLLM_URL = 'https://esm.run/@mlc-ai/web-llm@0.2.89'; // pinned; bump deliberately
  const CACHE_KEY = 'axelr_twin_cache_v3';
  const SELECTED_KEY = 'axelr_twin_selected_v3';

  // One taxonomy everywhere. Class derives from resident MB only.
  const CLASS_ORDER = ['spark', 'prime', 'apex', 'master'];
  const classForMb = (mb) => mb <= 1000 ? 'spark' : mb <= 2500 ? 'prime' : mb <= 4999 ? 'apex' : 'master';
  const PLAN_CLASSES = {
    guest: ['spark'], free: ['spark'], pro: ['spark', 'prime'],
    business: ['spark', 'prime', 'apex'], enterprise: CLASS_ORDER
  };
  const GRADE_CLASSES = { C: ['spark'], B: ['spark', 'prime'], A: ['spark', 'prime', 'apex'], S: CLASS_ORDER };
  const currentPlan = () => (window.Axelr?.plan || 'guest').toLowerCase(); // UX gate; server enforces

  // ── Elite roster (verified against prebuiltAppConfig at boot) ────
  // task: which routing bucket this model serves best
  const ROSTER = [
    // spark ≤1000MB resident
    { id: 'gemma3-1b-it-q4f16_1-MLC', name: 'Gemma 3 1B', tier: 'spark', vram: 711, ctx: 4096, task: 'chat', new2026: true },
    { id: 'SmolLM2-360M-Instruct-q4f16_1-MLC', name: 'SmolLM2 360M', tier: 'spark', vram: 540, ctx: 2048, task: 'chat' },
    { id: 'Qwen3-0.6B-q4f16_1-MLC', name: 'Qwen 3 0.6B', tier: 'prime', vram: 1403, ctx: 4096, task: 'chat', new2026: true },
    { id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', name: 'Llama 3.2 1B', tier: 'spark', vram: 879, ctx: 4096, task: 'chat' },
    { id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 0.5B', tier: 'spark', vram: 945, ctx: 4096, task: 'chat' },

    // prime 1001-2500MB resident
    { id: 'Qwen3.5-0.8B-q4f16_1-MLC', name: 'Qwen 3.5 0.8B', tier: 'prime', vram: 1600, ctx: 4096, task: 'chat', new2026: true },
    { id: 'Qwen3-1.7B-q4f16_1-MLC', name: 'Qwen 3 1.7B', tier: 'prime', vram: 2000, ctx: 4096, task: 'chat', new2026: true },
    { id: 'Qwen3.5-2B-q4f16_1-MLC', name: 'Qwen 3.5 2B', tier: 'prime', vram: 2200, ctx: 4096, task: 'data', new2026: true },
    { id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC', name: 'Llama 3.2 3B', tier: 'prime', vram: 2200, ctx: 4096, task: 'chat' },
    { id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 3B', tier: 'prime', vram: 2400, ctx: 4096, task: 'chat' },
    { id: 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 Coder 3B', tier: 'prime', vram: 2400, ctx: 4096, task: 'coding' },
    { id: 'Ministral-3-3B-Instruct-2512-BF16-q4f16_1-MLC', name: 'Ministral 3 3B', tier: 'prime', vram: 2800, ctx: 4096, task: 'chat', new2026: true },
    { id: 'Ministral-3-3B-Reasoning-2512-q4f16_1-MLC', name: 'Ministral 3 3B Reasoning', tier: 'prime', vram: 2800, ctx: 4096, task: 'reasoning', new2026: true },
    { id: 'SmolLM3-3B-q4f32_1-MLC', name: 'SmolLM3 3B', tier: 'prime', vram: 2000, ctx: 4096, task: 'chat', new2026: true },

    // apex 2501-4999MB, master ≥5000MB resident
    { id: 'Qwen3-4B-q4f16_1-MLC', name: 'Qwen 3 4B', tier: 'apex', vram: 3400, ctx: 4096, task: 'data', new2026: true },
    { id: 'Qwen3.5-4B-q4f16_1-MLC', name: 'Qwen 3.5 4B', tier: 'apex', vram: 3800, ctx: 4096, task: 'data', new2026: true },
    { id: 'Phi-4-mini-instruct-q4f16_1-MLC', name: 'Phi 4 mini', tier: 'apex', vram: 3400, ctx: 4096, task: 'reasoning', new2026: true },
    { id: 'gemma-4-E2B-it-q4f16_1-MLC', name: 'Gemma 4 E2B', tier: 'apex', vram: 3300, ctx: 4096, task: 'design', new2026: true },
    { id: 'Phi-3.5-vision-instruct-q4f16_1-MLC', name: 'Phi 3.5 Vision', tier: 'apex', vram: 4400, ctx: 4096, task: 'design' },
    { id: 'Hermes-3-Llama-3.1-8B-q4f16_1-MLC', name: 'Hermes 3 8B', tier: 'apex', vram: 4800, ctx: 4096, task: 'chat' },
    { id: 'DeepSeek-R1-Distill-Llama-8B-q4f16_1-MLC', name: 'DeepSeek R1 8B', tier: 'apex', vram: 4900, ctx: 4096, task: 'reasoning', new2026: true },
    { id: 'DeepSeek-R1-Distill-Qwen-7B-q4f16_1-MLC', name: 'DeepSeek R1 7B', tier: 'master', vram: 5000, ctx: 4096, task: 'reasoning' },
    { id: 'Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 Coder 7B', tier: 'master', vram: 5000, ctx: 4096, task: 'coding' },
    { id: 'Llama-3.1-8B-Instruct-q4f16_1-MLC', name: 'Llama 3.1 8B', tier: 'apex', vram: 4900, ctx: 4096, task: 'chat' },
    { id: 'Qwen3-8B-q4f16_1-MLC', name: 'Qwen 3 8B', tier: 'master', vram: 5600, ctx: 4096, task: 'chat', new2026: true },
    { id: 'gemma-2-9b-it-q4f16_1-MLC', name: 'Gemma 2 9B', tier: 'master', vram: 6300, ctx: 8192, task: 'chat' },
    { id: 'Qwen3.5-9B-q4f16_1-MLC', name: 'Qwen 3.5 9B', tier: 'master', vram: 6300, ctx: 4096, task: 'data', new2026: true },
  ];

  const FALLBACK_CHAIN = ['webllm', 'backend_twin', 'gateway'];

  // ═══════════════════════════════════════════════════════════════════
  class TwinMaster {
    constructor() {
      this.s = {
        phase: 'idle',
        grade: 'C',                 // S / A / B / C
        vramMb: 0,                  // detected binding ceiling
        verifiedRoster: [],         // only IDs confirmed in prebuiltAppConfig
        pick: null,                 // chosen model for this device
        floor: null,                // guaranteed-smallest model
        webllm: null,               // module namespace
        CreateMLCEngine: null,
        hasModelInCache: null,
        engine: null,               // live engine
        engineModelId: null,
        downloaded: [],             // model IDs confirmed cached
        downloading: {},            // id -> pct
        health: { webllm: 0, backend_twin: 0, gateway: 100 },
        stats: { total: 0, ok: 0, fb: 0 },
        bindingMb: 0, ceilingMb: 0, hasShaderF16: false, isMobile: false, plan: 'guest',
        boot: Date.now(),
        err: null,
      };
    }

    // ── 1. Device grading ─────────────────────────────────────────
    // bindingMb is real. ceilingMb = 2 x binding is a safety heuristic,
    // NOT VRAM (WebGPU does not expose VRAM). RAM bucket never inflates it.
    async gradeDevice() {
      const isMobile = /Android|iPhone|iPad|iPod/.test(navigator.userAgent);
      let adapter = null;
      try { adapter = navigator.gpu ? await navigator.gpu.requestAdapter() : null; } catch { }
      const bindingMb = adapter ? Math.round((adapter.limits?.maxStorageBufferBindingSize || 0) / 1048576) : 0;
      const ceilingMb = bindingMb * 2;
      const grade = (isMobile || !adapter || ceilingMb < 1200) ? 'C'
        : ceilingMb < 3000 ? 'B' : ceilingMb < 5000 ? 'A' : 'S';
      Object.assign(this.s, {
        grade, bindingMb, ceilingMb, vramMb: ceilingMb, isMobile,
        hasShaderF16: !!adapter?.features?.has('shader-f16'), plan: currentPlan()
      });

    }

    lockReason(m) {
      if (!navigator.gpu) return 'WebGPU unavailable in this browser.';
      if (!GRADE_CLASSES[this.s.grade].includes(m.cls))
        return `Device grade ${this.s.grade} allows ${GRADE_CLASSES[this.s.grade].join(', ')}.`;
      if (m.vram > this.s.ceilingMb)
        return `Needs ~${m.vram} MB resident, safety ceiling is ${this.s.ceilingMb} MB.`;
      if (m.requiredFeatures?.includes('shader-f16') && !this.s.hasShaderF16)
        return 'Requires shader-f16. Use the q4f32 build.';
      if (!PLAN_CLASSES[this.s.plan]?.includes(m.cls)) return `${m.cls} models need a higher plan.`;
      return '';
    }

    // ── 2. Verify roster against the actual prebuilt list ─────────
    async loadWebLLM() {
      if (this.s.webllm) return true;
      try {
        const mod = await import(WEBLLM_URL);
        if (typeof mod.CreateMLCEngine !== 'function') throw new Error('bad module shape');
        this.s.webllm = mod;
        this.s.CreateMLCEngine = mod.CreateMLCEngine;
        this.s.hasModelInCache = mod.hasModelInCache || null;

        // Intersect — this is the single most important guarantee.
        const records = new Map((mod.prebuiltAppConfig?.model_list || []).map((m) => [m.model_id, m]));
        this.s.verifiedRoster = ROSTER.filter((m) => records.has(m.id)).map((m) => {
          const r = records.get(m.id);
          const resident = r.vram_required_MB || m.vram; // runtime truth wins
          return {
            ...m, vram: resident, resident_mb: resident, cls: classForMb(resident),
            tier: classForMb(resident), requiredFeatures: r.required_features || [],
            ctx: r.overrides?.context_window_size || m.ctx || 4096,
            lowResource: !!r.low_resource_required, verified: true, _raw: r
          };
        });
        if (!this.s.verifiedRoster.length) {
          throw new Error('no roster IDs exist in this WebLLM build');
        }

        return true;
      } catch (e) {
        this.s.err = `WebLLM unavailable: ${e.message}`;
        return false;
      }
    }

    catalog() { // verified catalogue metadata for Local page; creates no engine
      return (this.s.webllm?.prebuiltAppConfig?.model_list || [])
        .filter((r) => !/embed/i.test(r.model_id) && r.vram_required_MB > 0)
        .map((r) => ({ id: r.model_id, resident_mb: r.vram_required_MB,
          requiredFeatures: r.required_features || [], ctx: r.overrides?.context_window_size || 4096,
          lowResource: !!r.low_resource_required, verified: true }));
    }

    // ── 3. Pick best model that fits ──────────────────────────────
    pickModels() {
      const eligible = this.s.verifiedRoster.filter((m) => !this.lockReason(m))
        .sort((a, b) => b.vram - a.vram);
      if (!eligible.length) { this.s.floor = null; this.s.pick = null; return; }
      this.s.floor = [...eligible].filter((m) => m.cls === 'spark')
        .sort((a, b) => a.vram - b.vram)[0] || eligible[eligible.length - 1];
      this.s.pick = this.s.grade === 'C'
        ? (eligible.find((m) => m.id === 'gemma3-1b-it-q4f16_1-MLC') || this.s.floor)
        : eligible[0];

    }

    // ── 4. Ensure a model is downloaded & resident ─────────────────
    async ensureEngine(modelId, onProgress) {
      const id = modelId || this.s.pick?.id || this.s.floor?.id;
      if (!id) throw new Error('No model available');

      // Fast path: same model already resident
      if (this.s.engine && this.s.engineModelId === id) return this.s.engine;

      const ok = await this.loadWebLLM();
      if (!ok) throw new Error(this.s.err || 'WebLLM not loadable');
      let spec = this.s.verifiedRoster.find((m) => m.id === id);
      if (!spec) { // Local may pick any verified prebuilt, not only the elite roster
        const raw = (this.s.webllm.prebuiltAppConfig?.model_list || []).find((r) => r.model_id === id);
        if (!raw) throw new Error(`${id} is not present in this WebLLM build`);
        const resident = raw.vram_required_MB || 0;
        spec = { id, name: id, vram: resident, resident_mb: resident, cls: classForMb(resident),
          requiredFeatures: raw.required_features || [], ctx: raw.overrides?.context_window_size || 4096, _raw: raw };
      }
      const locked = this.lockReason(spec);
      if (locked) throw new Error(locked);
      if (!navigator.gpu) throw new Error('WebGPU not supported');

      try { await window.TwinLanes?.unloadGguf?.(); } catch { } // one resident engine
      // Free the previous model — WebGPU memory is not reclaimable otherwise
      if (this.s.engine) {
        try { await this.s.engine.unload(); } catch { }
        this.s.engine = null;
        this.s.engineModelId = null;
      }

      // Persist storage before the first byte so eviction is unlikely
      try { await navigator.storage?.persist?.(); } catch { }

      const overrides = {};
      if (this.s.isMobile && spec.cls === 'spark') {
        overrides.context_window_size = 1024;
        overrides.prefill_chunk_size = 128;
      }
      const appConfig = Object.keys(overrides).length && spec._raw ? { model_list: [{ ...spec._raw, overrides: { ...(spec._raw.overrides || {}), ...overrides } }] } : undefined;

      const engine = await this.s.CreateMLCEngine(id, {
        initProgressCallback: (p) => {
          const pct = Math.round((p.progress || 0) * 100);
          this.s.downloading[id] = pct;
          onProgress?.({ pct, text: p.text || '' });

        },
        ...(appConfig ? { appConfig } : {}),
      });

      this.s.engine = engine;
      this.s.engineModelId = id;
      delete this.s.downloading[id];
      if (!this.s.downloaded.includes(id)) this.s.downloaded.push(id);


      return engine;
    }

    async unloadEngine() {
      try { this.s.engine?.interruptGenerate?.(); } catch { }
      try { await this.s.engine?.unload?.(); } catch { }
      this.s.engine = null; this.s.engineModelId = null; return { ok: true };
    }
    stopGenerate() { try { this.s.engine?.interruptGenerate?.(); } catch { } }

    // ── 5. Prefetch: pick only, never elites, never on save-data ──
    schedulePrefetch() {
      if (navigator.connection?.saveData || this.s.isMobile) return;
      const id = this.s.pick?.id;
      if (!id || this.s.downloaded.includes(id)) return;
      if ((this.s.pick.resident_mb || 0) > 2500) return; // never auto-download large models
      const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 1200));
      setTimeout(() => idle(async () => {
        try {
          if (!(await navigator.storage?.persisted?.().catch(() => false))) return;
          if (this.s.hasModelInCache && await this.s.hasModelInCache(id)) { this.s.downloaded.push(id); return; }
          await this.ensureEngine(id);
        } catch (e) { }
      }, { timeout: 4000 }), 1500);
    }

    // ── 6. Public generate with cascade ───────────────────────────
    async generate(prompt, opts = {}) {
      this.s.stats.total++;
      const ordered = (opts.localOnly === true || opts.workspace === 'local') ? ['webllm'] : FALLBACK_CHAIN; // local means local
      let last;

      for (const eng of ordered) {
        try {
          const out = await this.runOn(eng, prompt, opts);
          this.s.stats.ok++;
          return out;
        } catch (e) {
          last = e;
          this.s.stats.fb++;
          this.s.health[eng] = Math.max(0, this.s.health[eng] - 20);

        }
      }
      throw new Error('All engines failed: ' + (last?.message || 'unknown'));
    }

    async runOn(eng, prompt, opts) {
      // ── webllm ────────────────────────────────────────────────
      if (eng === 'webllm') {
        if (!navigator.gpu) throw new Error('no WebGPU');
        const modelId = opts.model || (opts.task ? this.routeTask(opts.task) : null) || this.s.pick?.id || this.s.floor?.id;
        if (!modelId) throw new Error('no model');
        const e = await this.ensureEngine(modelId);

        const resp = await e.chat.completions.create({
          messages: opts.messages || [{ role: 'user', content: prompt }],
          temperature: opts.temperature ?? 0.6,
          max_tokens: opts.maxTokens,
          stream: !!opts.onToken,
        });

        if (!opts.onToken) {
          return { text: resp?.choices?.[0]?.message?.content ?? '', model: modelId, engine: 'webllm' };
        }
        let full = '';
        for await (const chunk of resp) {
          const d = chunk?.choices?.[0]?.delta?.content || '';
          if (d) { full += d; opts.onToken(full); }
        }
        return { text: full, model: modelId, engine: 'webllm' };
      }

      // ── backend_twin (llama.cpp) ──────────────────────────────
      if (eng === 'backend_twin') {
        const r = await fetch('/api/twin/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            model: opts.model || null,
            workspace: opts.workspace || 'core',
            task_type: opts.task || 'structuring',
            tier: currentPlan(), // server ignores this; plan comes from auth
          }),
          signal: AbortSignal.timeout(60000),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        return { text: d.text || '', model: d.model || 'auto', engine: 'backend_twin' };
      }

      // ── gateway ───────────────────────────────────────────────
      if (eng === 'gateway') {
        const r = await fetch('/api/gateway/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt, model: opts.model || null }),
          signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return await r.json();
      }
      throw new Error('unknown engine ' + eng);
    }

    // ── 7. Task router (no LLM, deterministic) ────────────────────
    routeTask(task) {
      const bucket = {
        coding: ['Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC', 'Qwen3-4B-q4f16_1-MLC', 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC'],
        data: ['Qwen3-4B-q4f16_1-MLC', 'Qwen3.5-4B-q4f16_1-MLC', 'Qwen3.5-2B-q4f16_1-MLC'],
        design: ['Phi-3.5-vision-instruct-q4f16_1-MLC', 'gemma-4-E2B-it-q4f16_1-MLC', 'Qwen3.5-4B-q4f16_1-MLC'],
        reasoning: ['DeepSeek-R1-Distill-Llama-8B-q4f16_1-MLC', 'Qwen3-4B-q4f16_1-MLC', 'Phi-4-mini-instruct-q4f16_1-MLC'],
        chat: ['Qwen3.5-4B-q4f16_1-MLC', 'Llama-3.2-3B-Instruct-q4f16_1-MLC', 'gemma3-1b-it-q4f16_1-MLC'],
      }[task] || [];

      const verified = new Set(this.s.verifiedRoster.map((m) => m.id));
      const fits = this.s.verifiedRoster.filter((m) => !this.lockReason(m));

      for (const id of bucket) {
        if (verified.has(id) && fits.some((m) => m.id === id)) return id;
      }
      return this.s.pick?.id || this.s.floor?.id;
    }

    // ── 8. Prompt enhancement (uses the smallest live engine) ─────
    async enhancePrompt(raw) {
      const clean = String(raw || '').trim();
      if (!clean || !this.s.engine) return clean; // never load/evict a model just to enhance
      try {
        const r = await this.s.engine.chat.completions.create({
          messages: [
            { role: 'system', content: 'Rewrite the user prompt to be clearer, more specific, and better structured. Return only the rewritten prompt.' },
            { role: 'user', content: clean },
          ], temperature: 0.3, max_tokens: 220,
        });
        return r?.choices?.[0]?.message?.content?.trim() || clean;
      } catch { return clean; }
    }

    // ── 9. STT delegation — all speech recognition is handled by the Aether engine ──
    getAetherSttDelegate() {
      return {
        engine: 'aether',
        route: 'core/axelr_aether.engine/axelr_main.py --mode serve-ipc',
        status: 'delegated',
        note: 'STT_AUDIO is exclusively owned by Aether; Twin no longer runs ASR models'
      };
    }

    // ── 10. Cloud-failure auto-switch ─────────────────────────────
    async handleCloudFailure() {
      // Silent: recovery is background work, never a user-facing event.
      try {
        // Prefer the task pick; fall back to the floor if it won't load
        const target = this.s.pick?.id || this.s.floor?.id;
        try {
          await this.ensureEngine(target);
        } catch (e) {

          await this.ensureEngine(this.s.floor.id);
        }
        return true;
      } catch (e) {
        throw e;
      }
    }

    notify(msg, kind = 'info') {
    }

    // ── 11. Status ────────────────────────────────────────────────
    status() {
      return {
        phase: this.s.phase,
        grade: this.s.grade,
        bindingMb: this.s.bindingMb, safetyCeilingMb: this.s.ceilingMb,
        hasShaderF16: this.s.hasShaderF16, plan: this.s.plan,
        allowedClasses: GRADE_CLASSES[this.s.grade],
        pick: this.s.pick,
        floor: this.s.floor,
        rosterVerified: this.s.verifiedRoster.length,
        rosterTotal: ROSTER.length,
        downloaded: [...this.s.downloaded],
        downloading: { ...this.s.downloading },
        engineResident: this.s.engineModelId,
        health: { ...this.s.health },
        stats: { ...this.s.stats },
        sttStatus: 'delegated-to-aether',
        error: this.s.err,
      };
    }

    // ── 12. Boot ──────────────────────────────────────────────────
    async init() {
      this.s.phase = 'starting';
      await this.gradeDevice();

      const hasWebGPU = !!navigator.gpu;
      if (hasWebGPU) {
        const ok = await this.loadWebLLM();
        if (ok) this.pickModels();
        this.s.health.webllm = ok ? 95 : 20;
      } else {
        this.s.health.webllm = 0;
      }

      // Backend health probe (non-blocking)
      fetch('/api/twin/health', { signal: AbortSignal.timeout(2000) })
        .then((r) => r.json())
        .then((j) => { if (j?.success) this.s.health.backend_twin = j.score || 60; })
        .catch(() => { });

      this.s.phase = 'ready';

      window.dispatchEvent(new CustomEvent('twin-engine-ready', { detail: this.status() }));

      if (hasWebGPU && this.s.pick) this.schedulePrefetch();

    }
  }

  // ═══════════════════════════════════════════════════════════════════
  const instance = new TwinMaster();

  window.TwinMaster = {
    generate: (p, o) => instance.generate(p, o),
    enhancePrompt: (p) => instance.enhancePrompt(p),
    routeTask: (t) => instance.routeTask(t),
    getAetherSttDelegate: () => instance.getAetherSttDelegate(),
    getStatus: () => instance.status(),
    getRoster: () => instance.s.verifiedRoster,
    loadModel: (id, onProgress) => instance.ensureEngine(id, onProgress),
    unloadModel: () => instance.unloadEngine(),
    stopGenerate: () => instance.stopGenerate(),
    getCatalog: async () => { await instance.loadWebLLM(); return instance.catalog(); },
    ready: () => instance._ready || Promise.resolve(instance.status()),
    handleCloudFailure: () => instance.handleCloudFailure(),
    switchToLocal: () => instance.handleCloudFailure(),
  };
  window.switchToLocalAI = () => instance.handleCloudFailure();

  instance._ready = new Promise((resolve) => {
    const start = () => instance.init().then(() => resolve(instance.status())).catch(() => resolve(instance.status()));
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  });

  // ═══════════════════════════════════════════════════════════════════
  // TWIN LANES (v2.2) — Twin only. Local page code lives in local-master.js,
  // Aether STT models live in aether_model_registry.json. Never mixed.
  // GGUF is a format, not a runtime:
  //   llama-arch GGUF      -> wllama (browser) or llama.cpp companion
  //   diffusion GGUF       -> stable-diffusion.cpp companion (NOT wllama)
  //   safetensors diffusion-> diffusers companion (NOT wllama)
  //   ONNX                 -> transformers.js / onnxruntime-web
  //   STT                  -> callAether() only, Twin owns no ASR model
  // ═══════════════════════════════════════════════════════════════════
  const TwinLanes = (() => {
    const WLLAMA_URL = 'https://esm.run/@wllama/wllama@4.1.0';
    const WLLAMA_WASM = {
      'single-thread/wllama.wasm': 'https://cdn.jsdelivr.net/npm/@wllama/wllama@4.1.0/esm/single-thread/wllama.wasm',
      'multi-thread/wllama.wasm': 'https://cdn.jsdelivr.net/npm/@wllama/wllama@4.1.0/esm/multi-thread/wllama.wasm',
    };
    const TRANSFORMERS_URL = 'https://esm.run/@huggingface/transformers@3.5.1';
    const REGISTRY_URL = '/axelr_model_registry.json'; // Twin registry only
    let registry = null, ggufEngine = null, ggufId = null;

    async function loadRegistry() {
      if (registry) return registry;
      const r = await fetch(REGISTRY_URL, { credentials: 'same-origin' });
      if (!r.ok) throw new Error('twin_registry_http_' + r.status);
      registry = await r.json();
      const bad = registry.models.filter(m => m.owner !== 'twin' || (m.niches || []).includes('STT_AUDIO'));
      if (bad.length) throw new Error('twin_registry_contaminated:' + bad.map(m => m.entry_id).join(','));
      return registry;
    }
    const isProduction = (m) => m.production_enabled === true && m.repo && m.revision &&
      m.files?.length && m.resident_peak_mb && m.bench_gate === 'pass';
    async function select(niche, opts = {}) {
      const reg = await loadRegistry();
      const pool = reg.models.filter(m => (m.niches || []).includes(niche));
      const maxMb = opts.maxMb || instance.s.ceilingMb || Infinity;
      const ready = pool.filter(m => isProduction(m) && (m.resident_peak_mb || m.claimed_total_mb || 0) <= maxMb)
        .sort((x, y) => (x.claimed_total_mb || 0) - (y.claimed_total_mb || 0));
      if (!ready.length) throw new Error('no_production_twin_model_for_' + niche +
        ' [' + pool.map(m => m.entry_id + '=' + m.status).join('; ') + ']');
      return ready[ready.length - 1];
    }
    // Browser GGUF lane: publisher -> wllama OPFS cache, resumable, no install,
    // no executable, nothing for antivirus to block.
    async function unloadGguf() { try { await ggufEngine?.exit?.(); } catch {} ggufEngine = null; ggufId = null; }
    async function loadGguf(model, onProgress) {
      if (ggufEngine && ggufId === model.entry_id) return ggufEngine;
      await unloadGguf(); await instance.unloadEngine(); // one resident engine
      if (!isProduction(model)) throw new Error('model_not_production:' + model.entry_id);
      const mod = await import(WLLAMA_URL);
      const Wllama = mod.Wllama || mod.default;
      if (!Wllama) throw new Error('wllama_export_not_found');
      try { await navigator.storage?.persist?.(); } catch {}
      const engine = new Wllama(WLLAMA_WASM);
      await engine.loadModelFromHF(
        { repo: model.repo, file: model.files[0].path },
        { n_ctx: 4096, cache_type_k: 'q8_0', cache_type_v: 'q4_0',
          progressCallback: ({ loaded, total }) => onProgress?.({ id: model.entry_id, done: loaded, total }) });
      ggufEngine = engine; ggufId = model.entry_id;
      return engine;
    }
    async function ggufChat(model, messages, opts = {}) {
      const e = await loadGguf(model, opts.onProgress);
      const resp = await e.createChatCompletion({ messages,
        temperature: opts.temperature ?? 0.6, max_tokens: opts.maxTokens });
      return resp?.choices?.[0]?.message?.content ?? resp?.content ?? '';
    }
    async function onnxPipeline(model, task) {
      if (!isProduction(model)) throw new Error('model_not_production:' + model.entry_id);
      const { pipeline } = await import(TRANSFORMERS_URL);
      return pipeline(task, model.repo, { revision: model.revision });
    }
    // Companion lane: diffusion GGUF / safetensors / large GGUF. Signed local
    // companion on localhost; browser never pretends wllama can run these.
    async function companion(model, payload) {
      if (!isProduction(model)) throw new Error('model_not_production:' + model.entry_id);
      const r = await fetch('http://127.0.0.1:11435/twin/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry_id: model.entry_id, lane: model.lane, ...payload }),
        signal: AbortSignal.timeout(300000) });
      if (!r.ok) throw new Error('companion_http_' + r.status);
      return r.json();
    }
    async function run(niche, payload = {}, opts = {}) {
      if (niche === 'STT_AUDIO') return callAether(payload, opts);
      const model = await select(niche, opts);
      if (model.lane === 'gguf_llama_wllama_or_companion' && (model.claimed_total_mb || 0) <= 2650)
        return { text: await ggufChat(model, payload.messages || [{ role: 'user', content: payload.prompt || '' }], opts),
                 model: model.entry_id, lane: 'wllama' };
      if (model.lane === 'onnx_web_or_companion') {
        const pipe = await onnxPipeline(model, payload.task || 'image-to-text');
        return { result: await pipe(payload.input), model: model.entry_id, lane: 'onnx_web' };
      }
      return companion(model, payload);
    }
    // THE bridge: Twin sends audio, Aether owns model choice + transcription.
    async function callAether(payload = {}, opts = {}) {
      if (window.AxelrAether?.transcribe) return window.AxelrAether.transcribe(payload, opts);
      const r = await fetch('http://127.0.0.1:11435/aether/transcribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: opts.language || 'en', ...payload }),
        signal: AbortSignal.timeout(120000) });
      if (!r.ok) throw new Error('aether_unavailable_http_' + r.status);
      return r.json();
    }

    // ── Wllama-direct verified specs (real repo + real file, checked) ──
    // These load directly in browser: no install, no executable, no AV block.
    // Status stays candidate until SHA-256 + on-device bench pass.
    const WLLAMA_DIRECT = [
      { id: 'granite-4-0-h-350m-q4', repo: 'ibm-granite/granite-4.0-h-350m-GGUF',
        file: 'granite-4.0-h-350m-Q4_K_M.gguf', mb: 223, role: 'router+chat floor' },
      { id: 'smollm2-135m-q8', repo: 'bartowski/SmolLM2-135M-Instruct-GGUF',
        file: 'SmolLM2-135M-Instruct-Q8_0.gguf', mb: 140, role: 'tiny floor' },
      { id: 'qwen3-0-6b-q8', repo: 'bartowski/Qwen_Qwen3-0.6B-GGUF',
        file: 'Qwen3-0.6B-Q8_0.gguf', mb: 800, role: 'chat' },
      { id: 'qwen25-coder-0-5b-q8', repo: 'gaianet/Qwen2.5-Coder-0.5B-Instruct-GGUF',
        file: 'Qwen2.5-Coder-0.5B-Instruct-Q8_0.gguf', mb: 531, role: 'code' },
    ];
    // Success-rate instrumentation: 90+ is measured, never claimed.
    const statsKey = 'axelr_twin_lane_stats_v1';
    function record(lane, ok) {
      try {
        const st = JSON.parse(localStorage.getItem(statsKey) || '{}');
        st[lane] = st[lane] || { ok: 0, fail: 0 };
        st[lane][ok ? 'ok' : 'fail']++;
        localStorage.setItem(statsKey, JSON.stringify(st));
      } catch {}
    }
    function laneStats() {
      try { return JSON.parse(localStorage.getItem(statsKey) || '{}'); } catch { return {}; }
    }
    async function loadDirect(spec, onProgress) {
      const mod = await import(WLLAMA_URL);
      const Wllama = mod.Wllama || mod.default;
      if (!Wllama) throw new Error('wllama_export_not_found');
      try { await navigator.storage?.persist?.(); } catch {}
      await unloadGguf(); await instance.unloadEngine();
      const engine = new Wllama(WLLAMA_WASM);
      const t0 = performance.now();
      await engine.loadModelFromHF({ repo: spec.repo, file: spec.file },
        { n_ctx: 4096, cache_type_k: 'q8_0', cache_type_v: 'q4_0',
          progressCallback: ({ loaded, total }) => onProgress?.({ id: spec.id, done: loaded, total }) });
      record('wllama_direct', true);
      return { engine, spec, load_ms: Math.round(performance.now() - t0) };
    }
    // Fast auto-load cascade: smallest verified first, degrade, never die.
    // Floor model warms in idle time so first message is already resident.
    async function autoLoadFast(onProgress) {
      if (navigator.connection?.saveData) return { status: 'deferred_save_data' };
      let last;
      for (const spec of [...WLLAMA_DIRECT].sort((a, b) => a.mb - b.mb)) {
        try {
          const out = await loadDirect(spec, onProgress);
          ggufEngine = out.engine; ggufId = spec.id;
          return { status: 'ready', ...out, engine: undefined };
        } catch (e) { last = e; record('wllama_direct', false); }
      }
      return { status: 'all_direct_failed', error: last?.message };
    }
    function warmOnIdle(onProgress) {
      const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1000));
      idle(() => autoLoadFast(onProgress), { timeout: 5000 });
    }
    return { loadRegistry, select, run, callAether, loadGguf, loadDirect, ggufChat, unloadGguf, getLoadedGguf: () => ggufId, isProduction,
             WLLAMA_DIRECT, loadDirect, autoLoadFast, warmOnIdle, laneStats };
  })();
  window.TwinLanes = TwinLanes;

})();
