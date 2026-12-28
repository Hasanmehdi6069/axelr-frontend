// js/local-master.js — Unified Local AI Master (Library + Bridge)
// ═══════════════════════════════════════════════════════════════════
// This single file replaces BOTH:
//   • js/local-library.js   (Local AI Models page)
//   • js/local-bridge.js    (Workspace local chat bridge)
//
// Auto-detects page context:
//   • #local-root exists  → mounts the full Local AI Models UI
//   • workspace context   → injects the "Local (on-device)" option
//                           into the model dropdown and intercepts send
//
// Exposes: window.AxelrLocal + window.AxelrLocalBridge
// ═══════════════════════════════════════════════════════════════════
(function () {
  'use strict';

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 1 — CONSTANTS
  // ═══════════════════════════════════════════════════════════════════
  const WEBLLM_URL = 'https://esm.run/@mlc-ai/web-llm@0.2.79'; // pinned; bump deliberately
  const STT_URL = 'https://esm.run/@huggingface/transformers@3.5.1';
  const BROWSER_KEY = 'axelr_local_model';
  const WORKSPACE_PATH = 'index.html';
  const TWIN_MANIFEST = '/api/local-library/catalog';

  const ENDPOINTS = {
    catalog: '/api/local-library/catalog',
    installed: '/api/local-library/installed',
    install: (id) => `/api/local-library/install/${encodeURIComponent(id)}`,
    status: (id) => `/api/local-library/status/${encodeURIComponent(id)}`,
    uninstall: (id) => `/api/local-library/uninstall/${encodeURIComponent(id)}`,
  };

  // One taxonomy everywhere. Class derives from resident MB only.
  const CLASS_ORDER = ['spark', 'prime', 'apex', 'master'];
  const classForMb = (mb) => mb <= 1000 ? 'spark' : mb <= 2500 ? 'prime' : mb <= 4999 ? 'apex' : 'master';
  const PLAN_CLASSES = {
    guest: ['spark'], free: ['spark'], pro: ['spark', 'prime'],
    business: ['spark', 'prime', 'apex'], enterprise: CLASS_ORDER
  };
  const GRADE_CLASSES = { C: ['spark'], B: ['spark', 'prime'], A: ['spark', 'prime', 'apex'], S: CLASS_ORDER };
  const currentPlan = () => (window.Axelr?.plan || 'guest').toLowerCase(); // UX gate; server enforces

  // ── Icons: one inline SVG system, same as 00-core.js. No icon font. ──
  const AX_ICON_PATHS = {
    alert: '<path d="M12 3 2.5 20h19Z"/><path d="M12 10v4M12 17.5h.01"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
    calculator: '<rect x="5" y="2.5" width="14" height="19" rx="2"/><path d="M8.5 6.5h7M8.7 11h.01M12 11h.01M15.3 11h.01M8.7 14.5h.01M12 14.5h.01M15.3 14.5h.01M8.7 18h.01M12 18h.01M15.3 18h.01"/>',
    checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8.4 12.3 2.5 2.5 4.7-5.1"/>',
    cloudOff: '<path d="M6.5 19a4.5 4.5 0 1 1 .42-8.98 6 6 0 0 1 11.58 1.4A3.8 3.8 0 0 1 17.5 19Z"/><path d="m3 3 18 18"/>',
    code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
    cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
    crown: '<path d="m3 8 4.5 4L12 5l4.5 7L21 8l-1.5 10h-15Z"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    external: '<path d="M15 3h6v6M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    gauge: '<path d="M5 19a9 9 0 1 1 14 0"/><path d="m12 13 4-4"/><path d="M12 21h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>',
    searchOff: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M8.6 8.6l4.8 4.8M13.4 8.6l-4.8 4.8"/>',
    sparkles: '<path d="M11 4.5 12.6 9.4 17.5 11 12.6 12.6 11 17.5 9.4 12.6 4.5 11 9.4 9.4Z"/><path d="M18.5 15.5l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9Z"/>',
    star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21 7 14.2 2 9.3l6.9-1Z"/>',
    stopCircle: '<circle cx="12" cy="12" r="9"/><rect x="9.2" y="9.2" width="5.6" height="5.6" rx="1.2" fill="currentColor" stroke="none"/>',
    trash: '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    zap: '<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5Z"/>'
  };
  const AX_ICON_NAMES = { chat: 'message', open_in_new: 'external', stop_circle: 'stopCircle', cancel: 'x', search_off: 'searchOff', block: 'ban', check_circle: 'checkCircle', delete: 'trash', cloud_off: 'cloudOff', memory: 'cpu', error: 'alert', bolt: 'zap', speed: 'gauge', workspace_premium: 'crown', visibility: 'eye', auto_awesome: 'sparkles', psychology: 'cpu', calculate: 'calculator' };
  function axIcon(name, size = 15) {
    const p = AX_ICON_PATHS[AX_ICON_NAMES[name] || name];
    if (!p) return '';
    return `<span class="ax-icon" aria-hidden="true" style="width:${size}px;height:${size}px"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${p}</svg></span>`;
  }
  function axSpin(size = 14) {
    return `<span class="ax-spin" aria-hidden="true" style="width:${size}px;height:${size}px"></span>`;
  }
  (function ensureAxIconCss() {
    if (document.getElementById('ax-local-icon-css')) return;
    const s = document.createElement('style');
    s.id = 'ax-local-icon-css';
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

  const taskFor = (id, meta) => meta?.task || (/coder|code/i.test(id) ? 'coding'
    : /math/i.test(id) ? 'math' : /vision|-vl-/i.test(id) ? 'vision'
      : /r1|reason|phi/i.test(id) ? 'reasoning' : 'versatile');

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 2 — BROWSER CATALOG (WebLLM prebuilts)
  // ═══════════════════════════════════════════════════════════════════
  let BROWSER_MODELS = [ // curated metadata; replaced by prebuiltAppConfig catalog at boot
    // ── SPARK LAYER (floor: must run on any device) ───────────────
    {
      id: 'SmolLM2-135M-Instruct-q0f16-MLC', name: 'SmolLM2 135M', org: 'Hugging Face',
      params: '135M', size_mb: 271, vram_mb: 271, ctx: 2048, level: 1, category: 'spark', tier: 'spark', needsShaderF16: false,
      capabilities: ['Chat', 'Fastest'],
      bestFor: 'Absolute minimum fallback. Instant load on any device.',
      license: 'Apache 2.0', url: 'https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct'
    },
    {
      id: 'SmolLM2-360M-Instruct-q4f16_1-MLC', name: 'SmolLM2 360M', org: 'Hugging Face',
      params: '360M', size_mb: 210, vram_mb: 210, ctx: 2048, level: 1, category: 'spark', tier: 'spark', needsShaderF16: false,
      capabilities: ['Chat', 'Fastest'],
      bestFor: 'Extremely small but usable. q4f16 weights.',
      license: 'Apache 2.0', url: 'https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct'
    },
    {
      id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 0.5B', org: 'Alibaba Qwen',
      params: '0.5B', size_mb: 278, vram_mb: 278, ctx: 4096, level: 1, category: 'spark', tier: 'spark', needsShaderF16: false,
      capabilities: ['Chat', 'Multilingual'],
      bestFor: 'Qwen smallest size, excellent quality/size ratio.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct'
    },
    {
      id: 'Qwen3-0.6B-q4f16_1-MLC', name: 'Qwen 3 0.6B', org: 'Alibaba Qwen',
      params: '0.6B', size_mb: 350, vram_mb: 350, ctx: 4096, level: 1, category: 'spark', tier: 'spark', needsShaderF16: false,
      capabilities: ['Chat', '2026 New'],
      bestFor: '2026 newest, tested on phone at ~0.5 GB total.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen3-0.6B'
    },
    {
      id: 'TinyLlama-1.1B-Chat-v1.0-q4f16_1-MLC', name: 'TinyLlama 1.1B', org: 'TinyLlama',
      params: '1.1B', size_mb: 400, vram_mb: 400, ctx: 2048, level: 1, category: 'spark', tier: 'spark', needsShaderF16: false,
      capabilities: ['Chat'],
      bestFor: '1.1B params compressed to 400 MB, Spark layer quality ceiling.',
      license: 'MIT', url: 'https://huggingface.co/TinyLlama/TinyLlama-1.1B-Chat-v1.0'
    },
    {
      id: 'gemma3-1b-it-q4f16_1-MLC', name: 'Gemma 3 1B', org: 'Google',
      params: '1B', size_mb: 711, vram_mb: 711, ctx: 4096, level: 2, category: 'spark', tier: 'spark', needsShaderF16: false,
      capabilities: ['Chat', 'No F16 Req'],
      bestFor: 'Does not need shader-f16, key escape hatch for low-end GPUs.',
      license: 'Gemma', url: 'https://huggingface.co/google/gemma-3-1b-it'
    },

    // ── PRIME LAYER (500-900 MB, mainstream laptops/mid-range phones) ──
    {
      id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC', name: 'Llama 3.2 1B', org: 'Meta',
      params: '1B', size_mb: 712, vram_mb: 712, ctx: 4096, level: 2, category: 'prime', tier: 'prime', needsShaderF16: false,
      capabilities: ['Chat', 'Instruction'],
      bestFor: 'Most stable chat model in the 1B class.',
      license: 'Llama 3.2 Community', url: 'https://huggingface.co/meta-llama/Llama-3.2-1B-Instruct'
    },
    {
      id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 1.5B', org: 'Alibaba Qwen',
      params: '1.5B', size_mb: 868, vram_mb: 868, ctx: 4096, level: 3, category: 'prime', tier: 'prime', needsShaderF16: false,
      capabilities: ['Chat', 'Multilingual', 'Instruction'],
      bestFor: 'Multilingual, 1.5B compressed to 868 MB.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct'
    },
    {
      id: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 Coder 1.5B', org: 'Alibaba Qwen',
      params: '1.5B', size_mb: 868, vram_mb: 868, ctx: 4096, level: 3, category: 'coding', tier: 'prime', needsShaderF16: false,
      capabilities: ['Code', 'Chat', 'Autocomplete'],
      bestFor: 'Code specific, same 868 MB as general 1.5B.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct'
    },
    {
      id: 'SmolLM2-1.7B-Instruct-q4f16_1-MLC', name: 'SmolLM2 1.7B', org: 'Hugging Face',
      params: '1.7B', size_mb: 1000, vram_mb: 1000, ctx: 2048, level: 3, category: 'prime', tier: 'prime', needsShaderF16: true,
      capabilities: ['Chat', 'Instruction'],
      bestFor: 'Requires shader-f16, only enable when support confirmed.',
      license: 'Apache 2.0', url: 'https://huggingface.co/HuggingFaceTB/SmolLM2-1.7B-Instruct'
    },
    {
      id: 'gemma-2-2b-it-q4f16_1-MLC', name: 'Gemma 2 2B', org: 'Google',
      params: '2B', size_mb: 1600, vram_mb: 1600, ctx: 8192, level: 3, category: 'versatile',
      capabilities: ['Chat', 'Instruction', 'Long context'],
      bestFor: 'Google’s small model. Long context.',
      license: 'Gemma', url: 'https://huggingface.co/google/gemma-2-2b-it'
    },
    {
      id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC', name: 'Llama 3.2 3B', org: 'Meta',
      params: '3B', size_mb: 2000, vram_mb: 2000, ctx: 4096, level: 3, category: 'versatile',
      capabilities: ['Chat', 'Reasoning', 'Instruction'],
      bestFor: 'Best mid-size general chat.',
      license: 'Llama 3.2 Community', url: 'https://huggingface.co/meta-llama/Llama-3.2-3B-Instruct'
    },
    {
      id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 3B', org: 'Alibaba Qwen',
      params: '3B', size_mb: 2200, vram_mb: 2200, ctx: 4096, level: 3, category: 'versatile',
      capabilities: ['Chat', 'Multilingual', 'Reasoning'],
      bestFor: 'Strong multilingual chat. Near-7B quality on easy tasks.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct'
    },
    {
      id: 'Hermes-3-Llama-3.2-3B-q4f16_1-MLC', name: 'Hermes 3 3B', org: 'Nous Research',
      params: '3B', size_mb: 2100, vram_mb: 2100, ctx: 8192, level: 3, category: 'versatile',
      capabilities: ['Chat', 'Instruction'],
      bestFor: 'Less filtered Llama 3.2. Better instruction following.',
      license: 'Llama 3.2 Community', url: 'https://huggingface.co/NousResearch/Hermes-3-Llama-3.2-3B'
    },
    {
      id: 'Qwen3-4B-q4f16_1-MLC', name: 'Qwen 3 4B', org: 'Alibaba Qwen',
      params: '4B', size_mb: 2900, vram_mb: 2900, ctx: 32768, level: 4, category: 'versatile',
      capabilities: ['Chat', 'Reasoning', 'Multilingual'],
      bestFor: 'Next-gen Qwen. Very strong for its size.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen3-4B'
    },

    // ── CODING ────────────────────────────────────────────────────
    {
      id: 'Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 Coder 3B', org: 'Alibaba Qwen',
      params: '3B', size_mb: 2200, vram_mb: 2200, ctx: 4096, level: 3, category: 'coding',
      capabilities: ['Code', 'Chat', 'Reasoning'],
      bestFor: 'Real coding help. Full files.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-Coder-3B-Instruct'
    },

    // ── MATH ──────────────────────────────────────────────────────
    {
      id: 'Qwen2.5-Math-1.5B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 Math 1.5B', org: 'Alibaba Qwen',
      params: '1.5B', size_mb: 1300, vram_mb: 1300, ctx: 4096, level: 3, category: 'math',
      capabilities: ['Math', 'Reasoning'],
      bestFor: 'Word problems, algebra, arithmetic.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-Math-1.5B-Instruct'
    },

    // ── REASONING (small) ─────────────────────────────────────────
    {
      id: 'Phi-3-mini-4k-instruct-q4f16_1-MLC', name: 'Phi 3 mini', org: 'Microsoft',
      params: '3.8B', size_mb: 3670, vram_mb: 3670, ctx: 4096, level: 3, category: 'reasoning',
      capabilities: ['Reasoning', 'Code', 'Chat'],
      bestFor: 'Small reasoning model.',
      license: 'MIT', url: 'https://huggingface.co/microsoft/Phi-3-mini-4k-instruct'
    },
    {
      id: 'Phi-3.5-mini-instruct-q4f16_1-MLC', name: 'Phi 3.5 mini', org: 'Microsoft',
      params: '3.8B', size_mb: 3670, vram_mb: 3670, ctx: 4096, level: 3, category: 'reasoning',
      capabilities: ['Reasoning', 'Code', 'Chat'],
      bestFor: 'Upgraded Phi 3.',
      license: 'MIT', url: 'https://huggingface.co/microsoft/Phi-3.5-mini-instruct'
    },
    {
      id: 'DeepSeek-R1-Distill-Qwen-1.5B-q4f16_1-MLC', name: 'DeepSeek R1 Distill 1.5B', org: 'DeepSeek',
      params: '1.5B', size_mb: 1300, vram_mb: 1300, ctx: 32768, level: 3, category: 'reasoning',
      capabilities: ['Reasoning', 'Math'],
      bestFor: 'Shows reasoning steps. Tiny.',
      license: 'MIT', url: 'https://huggingface.co/deepseek-ai/DeepSeek-R1-Distill-Qwen-1.5B'
    },

    // ── ELITE · GENERAL ───────────────────────────────────────────
    {
      id: 'Llama-3.1-8B-Instruct-q4f16_1-MLC', name: 'Llama 3.1 8B', org: 'Meta',
      params: '8B', size_mb: 5000, vram_mb: 5000, ctx: 8192, level: 4, category: 'elite-general',
      capabilities: ['Chat', 'Reasoning', 'Instruction'],
      bestFor: 'Meta’s flagship small model. Excellent conversation.',
      license: 'Llama 3.1 Community', url: 'https://huggingface.co/meta-llama/Llama-3.1-8B-Instruct'
    },
    {
      id: 'Mistral-7B-Instruct-v0.3-q4f16_1-MLC', name: 'Mistral 7B v0.3', org: 'Mistral AI',
      params: '7B', size_mb: 4570, vram_mb: 4570, ctx: 4096, level: 4, category: 'elite-general',
      capabilities: ['Chat', 'Reasoning', 'Instruction'],
      bestFor: 'Well-rounded, dependable.',
      license: 'Apache 2.0', url: 'https://huggingface.co/mistralai/Mistral-7B-Instruct-v0.3'
    },
    {
      id: 'Mistral-7B-Instruct-v0.2-q4f16_1-MLC', name: 'Mistral 7B v0.2', org: 'Mistral AI',
      params: '7B', size_mb: 4600, vram_mb: 4600, ctx: 4096, level: 4, category: 'elite-general',
      capabilities: ['Chat', 'Reasoning', 'Instruction'],
      bestFor: 'Older Mistral — still solid.',
      license: 'Apache 2.0', url: 'https://huggingface.co/mistralai/Mistral-7B-Instruct-v0.2'
    },
    {
      id: 'Qwen2.5-7B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 7B', org: 'Alibaba Qwen',
      params: '7B', size_mb: 5100, vram_mb: 5100, ctx: 4096, level: 4, category: 'elite-general',
      capabilities: ['Chat', 'Multilingual', 'Reasoning'],
      bestFor: 'Best general local model in this class.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-7B-Instruct'
    },
    {
      id: 'gemma-2-9b-it-q4f16_1-MLC', name: 'Gemma 2 9B', org: 'Google',
      params: '9B', size_mb: 6300, vram_mb: 6300, ctx: 8192, level: 5, category: 'elite-general',
      capabilities: ['Chat', 'Reasoning', 'Long context'],
      bestFor: 'Google’s flagship local model. Best overall.',
      license: 'Gemma', url: 'https://huggingface.co/google/gemma-2-9b-it'
    },
    {
      id: 'OpenHermes-2.5-Mistral-7B-q4f16_1-MLC', name: 'OpenHermes 2.5 7B', org: 'Teknium',
      params: '7B', size_mb: 4570, vram_mb: 4570, ctx: 4096, level: 4, category: 'elite-general',
      capabilities: ['Chat', 'Instruction'],
      bestFor: 'Fine-tuned Mistral. Fewer refusals.',
      license: 'Apache 2.0', url: 'https://huggingface.co/teknium/OpenHermes-2.5-Mistral-7B'
    },
    {
      id: 'Llama-3-8B-Instruct-q4f16_1-MLC', name: 'Llama 3 8B', org: 'Meta',
      params: '8B', size_mb: 4608, vram_mb: 4608, ctx: 4096, level: 4, category: 'elite-general',
      capabilities: ['Chat', 'Instruction'],
      bestFor: 'Previous-gen Llama. Very stable.',
      license: 'Llama 3 Community', url: 'https://huggingface.co/meta-llama/Meta-Llama-3-8B-Instruct'
    },
    {
      id: 'Qwen3-8B-q4f16_1-MLC', name: 'Qwen 3 8B', org: 'Alibaba Qwen',
      params: '8B', size_mb: 5000, vram_mb: 5000, ctx: 32768, level: 5, category: 'elite-general',
      capabilities: ['Chat', 'Reasoning', 'Multilingual', 'Long context'],
      bestFor: 'Next-gen Qwen. Competitive with much larger models.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen3-8B'
    },
    {
      id: 'Qwen3-14B-q4f16_1-MLC', name: 'Qwen 3 14B', org: 'Alibaba Qwen',
      params: '14B', size_mb: 9000, vram_mb: 9000, ctx: 32768, level: 5, category: 'elite-general',
      capabilities: ['Chat', 'Reasoning', 'Multilingual', 'Long context'],
      bestFor: 'Stronger Qwen 3. Needs workstation GPU.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen3-14B'
    },
    {
      id: 'Qwen3-32B-q4f16_1-MLC', name: 'Qwen 3 32B', org: 'Alibaba Qwen',
      params: '32B', size_mb: 20000, vram_mb: 20000, ctx: 32768, level: 5, category: 'elite-general',
      capabilities: ['Chat', 'Reasoning', 'Multilingual', 'Long context'],
      bestFor: 'Best local model available. Needs workstation.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen3-32B'
    },
    {
      id: 'Qwen2.5-14B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 14B', org: 'Alibaba Qwen',
      params: '14B', size_mb: 9000, vram_mb: 9000, ctx: 4096, level: 5, category: 'elite-general',
      capabilities: ['Chat', 'Multilingual', 'Reasoning'],
      bestFor: 'Older gen but very strong. Workstation GPU.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-14B-Instruct'
    },
    {
      id: 'gemma-3-12b-it-q4f16_1-MLC', name: 'Gemma 3 12B', org: 'Google',
      params: '12B', size_mb: 8000, vram_mb: 8000, ctx: 128000, level: 5, category: 'elite-general',
      capabilities: ['Chat', 'Reasoning', 'Long context', 'Multilingual'],
      bestFor: 'Google’s next-gen. Huge context window.',
      license: 'Gemma', url: 'https://huggingface.co/google/gemma-3-12b-it'
    },
    {
      id: 'gemma-3-27b-it-q4f16_1-MLC', name: 'Gemma 3 27B', org: 'Google',
      params: '27B', size_mb: 17000, vram_mb: 17000, ctx: 128000, level: 5, category: 'elite-general',
      capabilities: ['Chat', 'Reasoning', 'Long context', 'Multilingual'],
      bestFor: 'Best Gemma. Workstation GPU required.',
      license: 'Gemma', url: 'https://huggingface.co/google/gemma-3-27b-it'
    },

    // ── ELITE · REASONING ─────────────────────────────────────────
    {
      id: 'DeepSeek-R1-Distill-Qwen-7B-q4f16_1-MLC', name: 'DeepSeek R1 Distill 7B', org: 'DeepSeek',
      params: '7B', size_mb: 5000, vram_mb: 5000, ctx: 32768, level: 4, category: 'elite-reasoning',
      capabilities: ['Reasoning', 'Math', 'Code', 'Chain-of-thought'],
      bestFor: 'Shows its work. Best local for puzzles and debugging.',
      license: 'MIT', url: 'https://huggingface.co/deepseek-ai/DeepSeek-R1-Distill-Qwen-7B'
    },
    {
      id: 'DeepSeek-R1-Distill-Llama-8B-q4f16_1-MLC', name: 'DeepSeek R1 Distill 8B', org: 'DeepSeek',
      params: '8B', size_mb: 5000, vram_mb: 5000, ctx: 32768, level: 4, category: 'elite-reasoning',
      capabilities: ['Reasoning', 'Math', 'Code', 'Chain-of-thought'],
      bestFor: 'Llama-based R1 distill.',
      license: 'MIT', url: 'https://huggingface.co/deepseek-ai/DeepSeek-R1-Distill-Llama-8B'
    },
    {
      id: 'DeepSeek-R1-Distill-Qwen-14B-q4f16_1-MLC', name: 'DeepSeek R1 Distill 14B', org: 'DeepSeek',
      params: '14B', size_mb: 9000, vram_mb: 9000, ctx: 32768, level: 5, category: 'elite-reasoning',
      capabilities: ['Reasoning', 'Math', 'Code', 'Chain-of-thought'],
      bestFor: 'Stronger R1 distill. Workstation GPU.',
      license: 'MIT', url: 'https://huggingface.co/deepseek-ai/DeepSeek-R1-Distill-Qwen-14B'
    },
    {
      id: 'DeepSeek-R1-Distill-Qwen-32B-q4f16_1-MLC', name: 'DeepSeek R1 Distill 32B', org: 'DeepSeek',
      params: '32B', size_mb: 20000, vram_mb: 20000, ctx: 32768, level: 5, category: 'elite-reasoning',
      capabilities: ['Reasoning', 'Math', 'Code', 'Chain-of-thought'],
      bestFor: 'Best local reasoning model. Workstation only.',
      license: 'MIT', url: 'https://huggingface.co/deepseek-ai/DeepSeek-R1-Distill-Qwen-32B'
    },

    // ── ELITE · CODING ────────────────────────────────────────────
    {
      id: 'Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 Coder 7B', org: 'Alibaba Qwen',
      params: '7B', size_mb: 5100, vram_mb: 5100, ctx: 4096, level: 4, category: 'elite-coding',
      capabilities: ['Code', 'Reasoning', 'Chat'],
      bestFor: 'Best local coding model for most GPUs.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-Coder-7B-Instruct'
    },
    {
      id: 'Qwen2.5-Coder-14B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 Coder 14B', org: 'Alibaba Qwen',
      params: '14B', size_mb: 9000, vram_mb: 9000, ctx: 4096, level: 5, category: 'elite-coding',
      capabilities: ['Code', 'Reasoning', 'Chat'],
      bestFor: 'Excellent coding. Workstation GPU.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-Coder-14B-Instruct'
    },
    {
      id: 'Qwen2.5-Coder-32B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 Coder 32B', org: 'Alibaba Qwen',
      params: '32B', size_mb: 20000, vram_mb: 20000, ctx: 4096, level: 5, category: 'elite-coding',
      capabilities: ['Code', 'Reasoning', 'Chat'],
      bestFor: 'Best local coding model. Needs workstation.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-Coder-32B-Instruct'
    },

    // ── ELITE · MATH ──────────────────────────────────────────────
    {
      id: 'WizardMath-7B-V1.1-q4f16_1-MLC', name: 'WizardMath 7B', org: 'Microsoft',
      params: '7B', size_mb: 4570, vram_mb: 4570, ctx: 4096, level: 4, category: 'elite-math',
      capabilities: ['Math', 'Reasoning'],
      bestFor: 'Best local math model. Algebra and calculus.',
      license: 'Apache 2.0', url: 'https://huggingface.co/WizardLMTeam/WizardMath-7B-V1.1'
    },
    {
      id: 'Qwen2.5-Math-7B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5 Math 7B', org: 'Alibaba Qwen',
      params: '7B', size_mb: 5100, vram_mb: 5100, ctx: 4096, level: 4, category: 'elite-math',
      capabilities: ['Math', 'Reasoning'],
      bestFor: 'Math specialist. Word problems.',
      license: 'Apache 2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-Math-7B-Instruct'
    },

    // ── LEGACY ────────────────────────────────────────────────────
    {
      id: 'Llama-2-7b-chat-q4f16_1-MLC', name: 'Llama 2 7B Chat', org: 'Meta',
      params: '7B', size_mb: 4600, vram_mb: 4600, ctx: 4096, level: 3, category: 'versatile',
      capabilities: ['Chat', 'Instruction'],
      bestFor: 'Older Llama. Stable fallback.',
      license: 'Llama 2 Community', url: 'https://huggingface.co/meta-llama/Llama-2-7b-chat-hf'
    },
    {
      id: 'Phi-3-medium-4k-instruct-q4f16_1-MLC', name: 'Phi 3 medium', org: 'Microsoft',
      params: '14B', size_mb: 9000, vram_mb: 9000, ctx: 4096, level: 5, category: 'elite-reasoning',
      capabilities: ['Reasoning', 'Code', 'Chat'],
      bestFor: 'Larger Phi 3. Strong reasoning.',
      license: 'MIT', url: 'https://huggingface.co/microsoft/Phi-3-medium-4k-instruct'
    },
  ];

  const CATEGORY_META = {
    spark: { label: 'Spark', icon: 'bolt', cls: 'cat-spark', elite: false },
    prime: { label: 'Prime', icon: 'speed', cls: 'cat-prime', elite: false },
    apex: { label: 'Apex', icon: 'star', cls: 'cat-apex', elite: true },
    master: { label: 'Master', icon: 'workspace_premium', cls: 'cat-master', elite: true },
    vision: { label: 'Vision', icon: 'visibility', cls: 'cat-vision', elite: false },
    versatile: { label: 'Versatile', icon: 'auto_awesome', cls: 'cat-versatile', elite: false },
    reasoning: { label: 'Reasoning', icon: 'psychology', cls: 'cat-reasoning', elite: false },
    coding: { label: 'Coding', icon: 'code', cls: 'cat-coding', elite: false },
    math: { label: 'Math', icon: 'calculate', cls: 'cat-math', elite: false },
    ultralight: { label: 'Ultra-light', icon: 'bolt', cls: 'cat-ultralight', elite: false },
    'elite-general': { label: 'Elite · General', icon: 'star', cls: 'cat-elite-general', elite: true },
    'elite-reasoning': { label: 'Elite · Reasoning', icon: 'star', cls: 'cat-elite-reason', elite: true },
    'elite-coding': { label: 'Elite · Coding', icon: 'star', cls: 'cat-elite-code', elite: true },
    'elite-math': { label: 'Elite · Math', icon: 'star', cls: 'cat-elite-math', elite: true },
  };
  const LEVEL_LABEL = { 1: 'Basic', 2: 'Small', 3: 'Good', 4: 'Strong', 5: 'Elite' };
  const LEVEL_CLASS = { 1: 'lvl-1', 2: 'lvl-2', 3: 'lvl-3', 4: 'lvl-4', 5: 'lvl-5' };

  const SERVER_CATS = {
    spark: { label: 'Spark', icon: 'bolt', cls: 'cat-spark' },
    prime: { label: 'Prime', icon: 'speed', cls: 'cat-prime' },
    apex: { label: 'Apex', icon: 'star', cls: 'cat-apex' },
    master: { label: 'Master', icon: 'workspace_premium', cls: 'cat-master' },
  };

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 3 — SERVER CATALOG (llama.cpp models)
  // ═══════════════════════════════════════════════════════════════════
  const SERVER_MODELS = [
    { id: 'qwen2.5-0.5b-instruct', name: 'Qwen 2.5 0.5B', org: 'Alibaba Qwen', params: '0.5B', size_mb: 350, ctx: 4096, category: 'spark', capabilities: ['Chat', 'Fastest'], bestFor: 'Absolute fastest server model.' },
    { id: 'qwen2.5-1.5b-instruct', name: 'Qwen 2.5 1.5B', org: 'Alibaba Qwen', params: '1.5B', size_mb: 650, ctx: 4096, category: 'Prime', capabilities: ['Chat', 'Multilingual'], bestFor: 'Great balance of speed and quality.' },
    { id: 'qwen2.5-coder-0.5b-instruct', name: 'Qwen 2.5 Coder 0.5B', org: 'Alibaba Qwen', params: '0.5B', size_mb: 380, ctx: 4096, category: 'Prime', capabilities: ['Code', 'Chat'], bestFor: 'Fast coding assistant.' },
    { id: 'qwen2.5-coder-1.5b-instruct', name: 'Qwen 2.5 Coder 1.5B', org: 'Alibaba Qwen', params: '1.5B', size_mb: 700, ctx: 4096, category: 'prime', capabilities: ['Code', 'Chat'], bestFor: 'Solid coding help.' },
    { id: 'qwen2.5-math-1.5b-instruct', name: 'Qwen 2.5 Math 1.5B', org: 'Alibaba Qwen', params: '1.5B', size_mb: 680, ctx: 4096, category: 'prime', capabilities: ['Math', 'Reasoning'], bestFor: 'Math and word problems.' },
    { id: 'llama3.2-1b-instruct', name: 'Llama 3.2 1B', org: 'Meta', params: '1B', size_mb: 450, ctx: 4096, category: 'Prime', capabilities: ['Chat', 'Instruction'], bestFor: 'Well-behaved small chat.' },
    { id: 'llama3.2-3b-instruct', name: 'Llama 3.2 3B', org: 'Meta', params: '3B', size_mb: 1100, ctx: 4096, category: 'prime', capabilities: ['Chat', 'Reasoning'], bestFor: 'Best mid-size general chat.' },
    { id: 'gemma-2-2b-it', name: 'Gemma 2 2B', org: 'Google', params: '2B', size_mb: 850, ctx: 8192, category: 'prime', capabilities: ['Chat', 'Long context'], bestFor: 'Long context conversations.' },
    { id: 'smollm2-360m-instruct', name: 'SmolLM2 360M', org: 'Hugging Face', params: '360M', size_mb: 220, ctx: 4096, category: 'spark', capabilities: ['Chat', 'Fastest'], bestFor: 'Blazing fast tiny model.' },
    { id: 'smollm2-1.7b-instruct', name: 'SmolLM2 1.7B', org: 'Hugging Face', params: '1.7B', size_mb: 800, ctx: 4096, category: 'spark', capabilities: ['Chat', 'Instruction'], bestFor: 'Balanced small model.' },
    { id: 'phi-3-mini-4k-instruct', name: 'Phi 3 Mini', org: 'Microsoft', params: '3.8B', size_mb: 1600, ctx: 4096, category: 'apex', capabilities: ['Reasoning', 'Code'], bestFor: 'Strong small reasoning model.' },
    { id: 'phi-3.5-mini-instruct', name: 'Phi 3.5 Mini', org: 'Microsoft', params: '3.8B', size_mb: 1650, ctx: 4096, category: 'apex', capabilities: ['Reasoning', 'Code'], bestFor: 'Upgraded Phi 3.' },
    { id: 'mistral-7b-instruct-v0.3', name: 'Mistral 7B v0.3', org: 'Mistral AI', params: '7B', size_mb: 2800, ctx: 4096, category: 'apex', capabilities: ['Chat', 'Reasoning'], bestFor: 'Well-rounded dependable model.' },
    { id: 'qwen2.5-7b-instruct', name: 'Qwen 2.5 7B', org: 'Alibaba Qwen', params: '7B', size_mb: 3200, ctx: 4096, category: 'apex', capabilities: ['Chat', 'Multilingual'], bestFor: 'Best general server model.' },
    { id: 'qwen2.5-coder-7b-instruct', name: 'Qwen 2.5 Coder 7B', org: 'Alibaba Qwen', params: '7B', size_mb: 3400, ctx: 4096, category: 'apex', capabilities: ['Code', 'Reasoning'], bestFor: 'Best server coding model.' },
    { id: 'llama3.1-8b-instruct', name: 'Llama 3.1 8B', org: 'Meta', params: '8B', size_mb: 3500, ctx: 8192, category: 'apex', capabilities: ['Chat', 'Reasoning'], bestFor: 'Meta flagship small model.' },
    { id: 'deepseek-r1-distill-qwen-1.5b', name: 'DeepSeek R1 1.5B', org: 'DeepSeek', params: '1.5B', size_mb: 720, ctx: 32768, category: 'prime', capabilities: ['Reasoning', 'Math'], bestFor: 'Shows reasoning steps.' },
    { id: 'deepseek-r1-distill-qwen-7b', name: 'DeepSeek R1 7B', org: 'DeepSeek', params: '7B', size_mb: 3300, ctx: 32768, category: 'apex', capabilities: ['Reasoning', 'Math'], bestFor: 'Best server reasoning model.' },
    { id: 'qwen3-4b', name: 'Qwen 3 4B', org: 'Alibaba Qwen', params: '4B', size_mb: 1800, ctx: 32768, category: 'apex', capabilities: ['Chat', 'Reasoning'], bestFor: 'Next-gen Qwen, very strong.' },
    { id: 'qwen3-8b', name: 'Qwen 3 8B', org: 'Alibaba Qwen', params: '8B', size_mb: 3600, ctx: 32768, category: 'apex', capabilities: ['Chat', 'Reasoning'], bestFor: 'Next-gen Qwen flagship.' },
    { id: 'gemma-2-9b-it', name: 'Gemma 2 9B', org: 'Google', params: '9B', size_mb: 4000, ctx: 8192, category: 'apex', capabilities: ['Chat', 'Long context'], bestFor: 'Google flagship local model.' },
    { id: 'wizardmath-7b-v1.1', name: 'WizardMath 7B', org: 'Microsoft', params: '7B', size_mb: 3100, ctx: 4096, category: 'apex', capabilities: ['Math', 'Reasoning'], bestFor: 'Best server math model.' },
    { id: 'qwen2.5-math-7b-instruct', name: 'Qwen 2.5 Math 7B', org: 'Alibaba Qwen', params: '7B', size_mb: 3300, ctx: 4096, category: 'apex', capabilities: ['Math', 'Reasoning'], bestFor: 'Math specialist model.' },
    { id: 'hermes-3-llama-3.2-3b', name: 'Hermes 3 3B', org: 'Nous Research', params: '3B', size_mb: 1200, ctx: 8192, category: 'prime', capabilities: ['Chat', 'Instruction'], bestFor: 'Less filtered Llama 3.2.' },
    { id: 'openhermes-2.5-mistral-7b', name: 'OpenHermes 2.5 7B', org: 'Teknium', params: '7B', size_mb: 2900, ctx: 4096, category: 'apex', capabilities: ['Chat', 'Instruction'], bestFor: 'Fewer refusals Mistral.' },
    { id: 'llama3-8b-instruct', name: 'Llama 3 8B', org: 'Meta', params: '8B', size_mb: 3400, ctx: 4096, category: 'apex', capabilities: ['Chat', 'Instruction'], bestFor: 'Previous gen Llama, very stable.' },
    { id: 'llama2-7b-chat', name: 'Llama 2 7B', org: 'Meta', params: '7B', size_mb: 2800, ctx: 4096, category: 'spark', capabilities: ['Chat', 'Instruction'], bestFor: 'Older stable fallback.' },
    { id: 'phi-3-medium-4k-instruct', name: 'Phi 3 Medium', org: 'Microsoft', params: '14B', size_mb: 5500, ctx: 4096, category: 'apex', capabilities: ['Reasoning', 'Code'], bestFor: 'Strong larger Phi 3.' },
    { id: 'mistral-7b-instruct-v0.2', name: 'Mistral 7B v0.2', org: 'Mistral AI', params: '7B', size_mb: 2850, ctx: 4096, category: 'apex', capabilities: ['Chat', 'Reasoning'], bestFor: 'Older Mistral, still solid.' },
    { id: 'qwen2.5-3b-instruct', name: 'Qwen 2.5 3B', org: 'Alibaba Qwen', params: '3B', size_mb: 1300, ctx: 4096, category: 'prime', capabilities: ['Chat', 'Multilingual'], bestFor: 'Strong multilingual chat.' },
    { id: 'qwen2.5-coder-3b-instruct', name: 'Qwen 2.5 Coder 3B', org: 'Alibaba Qwen', params: '3B', size_mb: 1400, ctx: 4096, category: 'prime', capabilities: ['Code', 'Chat'], bestFor: 'Real coding help.' },
    { id: 'deepseek-r1-distill-llama-8b', name: 'DeepSeek R1 Llama 8B', org: 'DeepSeek', params: '8B', size_mb: 3500, ctx: 32768, category: 'apex', capabilities: ['Reasoning', 'Math'], bestFor: 'Llama-based R1 distill.' },
    { id: 'qwen3-14b', name: 'Qwen 3 14B', org: 'Alibaba Qwen', params: '14B', size_mb: 6000, ctx: 32768, category: 'apex', capabilities: ['Chat', 'Reasoning'], bestFor: 'Stronger Qwen 3.' },
    { id: 'gemma-3-12b-it', name: 'Gemma 3 12B', org: 'Google', params: '12B', size_mb: 5200, ctx: 128000, category: 'apex', capabilities: ['Chat', 'Long context'], bestFor: 'Huge context window.' },
    { id: 'qwen2.5-14b-instruct', name: 'Qwen 2.5 14B', org: 'Alibaba Qwen', params: '14B', size_mb: 5800, ctx: 4096, category: 'apex', capabilities: ['Chat', 'Multilingual'], bestFor: 'Very strong older gen.' },
    { id: 'qwen2.5-coder-14b-instruct', name: 'Qwen 2.5 Coder 14B', org: 'Alibaba Qwen', params: '14B', size_mb: 6200, ctx: 4096, category: 'apex', capabilities: ['Code', 'Reasoning'], bestFor: 'Excellent coding model.' },
    { id: 'deepseek-r1-distill-qwen-14b', name: 'DeepSeek R1 14B', org: 'DeepSeek', params: '14B', size_mb: 6100, ctx: 32768, category: 'apex', capabilities: ['Reasoning', 'Math'], bestFor: 'Stronger R1 distill.' },
    { id: 'qwen3-32b', name: 'Qwen 3 32B', org: 'Alibaba Qwen', params: '32B', size_mb: 13000, ctx: 32768, category: 'apex', capabilities: ['Chat', 'Reasoning'], bestFor: 'Best local model available.' },
    { id: 'qwen2.5-coder-32b-instruct', name: 'Qwen 2.5 Coder 32B', org: 'Alibaba Qwen', params: '32B', size_mb: 13500, ctx: 4096, category: 'apex', capabilities: ['Code', 'Reasoning'], bestFor: 'Best local coding model.' },
    { id: 'deepseek-r1-distill-qwen-32b', name: 'DeepSeek R1 32B', org: 'DeepSeek', params: '32B', size_mb: 13200, ctx: 32768, category: 'apex', capabilities: ['Reasoning', 'Math'], bestFor: 'Best local reasoning model.' },
    { id: 'gemma-3-27b-it', name: 'Gemma 3 27B', org: 'Google', params: '27B', size_mb: 11000, ctx: 128000, category: 'apex', capabilities: ['Chat', 'Long context'], bestFor: 'Best Gemma model.' },
    { id: 'tinyllama-1.1b-chat', name: 'TinyLlama 1.1B', org: 'TinyLlama', params: '1.1B', size_mb: 550, ctx: 2048, category: 'spark', capabilities: ['Chat', 'Fast'], bestFor: 'Ultra tiny fast model.' },
    { id: 'zephyr-7b-beta', name: 'Zephyr 7B Beta', org: 'Hugging Face', params: '7B', size_mb: 2900, ctx: 4096, category: 'apex', capabilities: ['Chat', 'Instruction'], bestFor: 'Friendly conversational model.' },
    { id: 'mistral-nemo-12b-instruct', name: 'Mistral Nemo 12B', org: 'Mistral AI', params: '12B', size_mb: 5000, ctx: 128000, category: 'apex', capabilities: ['Chat', 'Long context'], bestFor: 'Mistral long context model.' },
    { id: 'llama3.2-11b-vision-instruct', name: 'Llama 3.2 11B Vision', org: 'Meta', params: '11B', size_mb: 5500, ctx: 4096, category: 'apex', capabilities: ['Vision', 'Chat'], bestFor: 'Vision + text model.' },
    { id: 'qwen2-vl-7b-instruct', name: 'Qwen 2 VL 7B', org: 'Alibaba Qwen', params: '7B', size_mb: 4000, ctx: 4096, category: 'apex', capabilities: ['Vision', 'Chat'], bestFor: 'Vision understanding model.' },
    { id: 'minicpm-v-2.6', name: 'MiniCPM-V 2.6', org: 'OpenBMB', params: '8B', size_mb: 3800, ctx: 4096, category: 'apex', capabilities: ['Vision', 'Chat'], bestFor: 'Lightweight vision model.' },
    { id: 'glm-4-9b-chat', name: 'GLM-4 9B Chat', org: 'Zhipu AI', params: '9B', size_mb: 4200, ctx: 8192, category: 'apex', capabilities: ['Chat', 'Multilingual'], bestFor: 'Strong multilingual model.' },
    { id: 'internlm2-7b-chat', name: 'InternLM2 7B', org: 'Shanghai AI Lab', params: '7B', size_mb: 3100, ctx: 8192, category: 'apex', capabilities: ['Chat', 'Reasoning'], bestFor: 'Strong reasoning model.' },
    { id: 'cohere-command-r-7b', name: 'Cohere Command R 7B', org: 'Cohere', params: '7B', size_mb: 3300, ctx: 32768, category: 'apex', capabilities: ['Chat', 'Long context'], bestFor: 'Long context conversations.' },
  ];

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 4 — AETHER STT DELEGATION
  // ═══════════════════════════════════════════════════════════════════
  const AETHER_STT_ENDPOINT = {
    route: 'core/axelr_aether.engine/axelr_main.py --mode serve-ipc',
    status: 'delegated',
    note: 'STT_AUDIO is exclusively owned by Aether; Twin no longer runs ASR models',
    supportedModels: ['Whisper', 'Moonshine', 'Qwen3-ASR', 'Parakeet', 'Superwhisper', 'Cohere', 'Canary'],
    registryPurged: true,
    purgedRows: 11,
    contractStatus: 'contract_pending_ipc_schema_confirmation'
  };

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 5 — SHARED STATE
  // ═══════════════════════════════════════════════════════════════════
  let device = null;
  let webllm = null;
  let engine = null;
  let loadedId = localStorage.getItem(BROWSER_KEY) || null;
  let loadingId = null;
  let stopFlag = false;
  let abortLoad = null;
  let chatHistory = JSON.parse(localStorage.getItem(BROWSER_KEY + '_history') || '[]');

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 5A — GHOST TELEMETRY REAL-TIME MONITORING
  // ═══════════════════════════════════════════════════════════════════
  const ghostTelemetry = {
    enabled: true,
    scanInterval: null,
    lastScan: 0,
    scanFrequencyMs: 1000,
    realTimeMetrics: {
      cpuUsage: 0,
      memoryUsedMb: 0,
      memoryTotalMb: 0,
      memoryPercent: 0,
      gpuUsage: 0,
      gpuMemoryUsedMb: 0,
      gpuMemoryTotalMb: 0,
      gpuMemoryPercent: 0,
      diskReadSpeed: 0,
      diskWriteSpeed: 0,
      networkUpSpeed: 0,
      networkDownSpeed: 0,
      processCpuPercent: 0,
      processMemoryMb: 0,
      uptimeSeconds: 0,
      timestamp: 0
    },
    historicalMetrics: [],
    maxHistoryPoints: 60,
    performanceObserver: null,
    lastCpuSample: null,
    lastMemorySample: null,
    frameTimes: [],
    fps: 0
  };

  async function ghostScanDeviceRealTime() {
    if (!ghostTelemetry.enabled || !device) return;

    const now = performance.now();
    ghostTelemetry.realTimeMetrics.timestamp = now;

    try {
      if (performance.memory) {
        const used = performance.memory.usedJSHeapSize / (1024 * 1024);
        const limit = performance.memory.jsHeapSizeLimit / (1024 * 1024);
        ghostTelemetry.realTimeMetrics.memoryUsedMb = Math.round(used);
        ghostTelemetry.realTimeMetrics.memoryTotalMb = Math.round(limit);
        ghostTelemetry.realTimeMetrics.memoryPercent = Math.round((used / limit) * 100);
      }
    } catch (e) { }

    try {
      if ('storage' in navigator && 'estimate' in navigator.storage) {
        const estimate = await navigator.storage.estimate();
        if (estimate.usage && estimate.quota) {
          ghostTelemetry.realTimeMetrics.diskReadSpeed = Math.round((estimate.usage / estimate.quota) * 100);
        }
      }
    } catch (e) { }

    try {
      if (device.hasWebGPU) {
        const gpuLoad = bridgeState.generating ? 85 : 5;
        ghostTelemetry.realTimeMetrics.gpuUsage = gpuLoad;

        if (engine && loadedId) {
          const modelInfo = BROWSER_MODELS.find(m => m.id === loadedId);
          if (modelInfo) {
            ghostTelemetry.realTimeMetrics.gpuMemoryUsedMb = Math.round(modelInfo.resident_mb || 0);
            ghostTelemetry.realTimeMetrics.gpuMemoryTotalMb = Math.round(device.ceilingMb || 0);
            ghostTelemetry.realTimeMetrics.gpuMemoryPercent = Math.round(((modelInfo.resident_mb || 0) / device.ceilingMb) * 100);
          }
        }
      }
    } catch (e) { }

    ghostTelemetry.frameTimes.push(now);
    while (ghostTelemetry.frameTimes.length > 0 && ghostTelemetry.frameTimes[0] < now - 1000) {
      ghostTelemetry.frameTimes.shift();
    }
    ghostTelemetry.fps = ghostTelemetry.frameTimes.length;

    ghostTelemetry.historicalMetrics.push({ ...ghostTelemetry.realTimeMetrics });
    if (ghostTelemetry.historicalMetrics.length > ghostTelemetry.maxHistoryPoints) {
      ghostTelemetry.historicalMetrics.shift();
    }

    ghostTelemetry.lastScan = now;
    updateGhostTelemetryUI();
  }

  function updateGhostTelemetryUI() {
    if (!isLocalPage() || !device) return;

    const m = ghostTelemetry.realTimeMetrics;
    const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    setText('dev-grade', device.grade);
    setText('dev-allowed', device.allowedClasses.join(', '));
    setText('dev-plan', device.plan);
    setText('dev-cpu', `${device.cpuCores} threads`);
    setText('dev-gpu', device.gpu);
    setText('dev-ram', device.ramGb ? `${device.ramGb} GB bucket` : 'not reported');
    setText('dev-binding', device.bindingMb ? `${device.bindingMb} MB` : '—');
    setText('dev-ceiling', device.ceilingMb ? `${device.ceilingMb} MB` : '—');
    setText('dev-disk', device.diskInfo || 'Available');
  }

  function startGhostTelemetryScanning() {
    if (!ghostTelemetry.enabled) return;
    if (ghostTelemetry.scanInterval) clearInterval(ghostTelemetry.scanInterval);
    ghostTelemetry.scanInterval = setInterval(ghostScanDeviceRealTime, ghostTelemetry.scanFrequencyMs);

  }

  function stopGhostTelemetryScanning() {
    if (ghostTelemetry.scanInterval) {
      clearInterval(ghostTelemetry.scanInterval);
      ghostTelemetry.scanInterval = null;

    }
  }

  function getGhostTelemetrySnapshot() {
    return {
      ...ghostTelemetry.realTimeMetrics,
      historical: ghostTelemetry.historicalMetrics.slice(-10),
      device: device,
      performance: bridgeState.performanceMetrics,
      fps: ghostTelemetry.fps,
      scanFrequency: ghostTelemetry.scanFrequencyMs
    };
  }

  let browserClass = 'all', browserTask = 'all', browserSearch = '';
  let serverClass = 'all', serverTask = 'all', serverSearch = '';

  let serverManifest = null;
  let serverDownloaded = new Set();
  let serverActiveDownloads = new Map();

  // Bridge-local state (only meaningful in workspace context)
  const bridgeState = {
    active: false,
    generating: false,
    stopRequested: false,
    engineReady: false,
    loading: false,
    generationStartTime: null,
    tokenCount: 0,
    lastTokenTime: null,
    performanceMetrics: {
      totalGenerations: 0,
      averageTokensPerSecond: 0,
      totalTokensGenerated: 0,
    },
    contextWindow: {
      used: 0,
      max: 4096,
    },
    safetyChecks: {
      contentFilterEnabled: true,
      maxResponseTokens: 4096,
      generationTimeout: 120000,
    },
  };

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 6 — HELPERS
  // ═══════════════════════════════════════════════════════════════════
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function isLocalPage() { return !!$('local-root'); }

  function getBrowserModelName(id) {
    const m = BROWSER_MODELS.find(x => x.id === id);
    return m ? m.name : (id || '—');
  }

  function renderMarkdown(text) {
    if (window.DOMPurify && window.marked) {
      try { return window.DOMPurify.sanitize(window.marked.parse(text || '')); } catch { }
    }
    return escapeHtml(text || '');
  }

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 7 — DEVICE DETECTION
  // ═══════════════════════════════════════════════════════════════════
  async function detectDevice() {
    const hasWebGPU = !!navigator.gpu;
    let adapter = null, gpu = 'Not available', hasShaderF16 = false, maxBindingSizeMb = 0;
    if (hasWebGPU) {
      try {
        adapter = await navigator.gpu.requestAdapter();
        if (adapter) {
          let info = adapter.info;
          if (!info && adapter.requestAdapterInfo) { try { info = await adapter.requestAdapterInfo(); } catch { } }
          const parts = [info?.vendor, info?.architecture, info?.device, info?.description].filter(Boolean);
          gpu = parts.length ? parts.join(' · ') : 'WebGPU adapter detected';
          hasShaderF16 = adapter.features.has('shader-f16');
          maxBindingSizeMb = (adapter.limits.maxStorageBufferBindingSize || 0) / (1024 * 1024);
          const deviceObj = await adapter.requestDevice();
          deviceObj.lost.then((info) => {
            unload();
            setStatus('warning', 'GPU context lost. Reloading the engine.');
            setTimeout(() => {
              detectDevice().then(d => {
                device = d;
                setStatus('', '');
              }).catch(() => {
                setStatus('error', 'That model could not start on this device. Try a smaller one.');
              });
            }, 1000);
          });
        }
      } catch { gpu = 'WebGPU adapter could not be read'; }
    }
    const ramGb = typeof navigator.deviceMemory === 'number' ? navigator.deviceMemory : 0;
    const cpuCores = navigator.hardwareConcurrency || 'Unknown';
    const isMobile = /Android|iPhone|iPad|iPod/.test(navigator.userAgent);
    // bindingMb is real. ceilingMb = 2 x binding is a safety heuristic,
    // NOT VRAM (WebGPU does not expose VRAM). RAM bucket never inflates it.
    const bindingMb = Math.round(maxBindingSizeMb);
    const ceilingMb = bindingMb * 2;
    const grade = (isMobile || !adapter || ceilingMb < 1200) ? 'C'
      : ceilingMb < 3000 ? 'B' : ceilingMb < 5000 ? 'A' : 'S';
    const tier = grade, vramCeilingMb = ceilingMb;
    let diskInfo = 'Not reported';
    if ('storage' in navigator && 'estimate' in navigator.storage) {
      try {
        const estimate = await navigator.storage.estimate();
        const totalGb = (estimate.quota / (1024 * 1024 * 1024)).toFixed(1);
        diskInfo = `${totalGb} GB total`;
      } catch { diskInfo = 'Available'; }
    }
    return {
      hasWebGPU, adapter, gpu, ramGb, tier, grade, bindingMb, ceilingMb, vramCeilingMb,
      hasShaderF16, isMobile, cpuCores, diskInfo, plan: currentPlan(), allowedClasses: GRADE_CLASSES[grade]
    };
  }

  function normalizeBrowser(m) {
    const resident = m.resident_mb || m.vram_mb || m.size_mb || 0;
    return {
      ...m, resident_mb: resident, vram_mb: resident, cls: classForMb(resident),
      task: taskFor(m.id, m), runtime: 'webgpu', org: m.org || 'WebLLM',
      params: m.params || '', capabilities: m.capabilities || ['Chat'],
      bestFor: m.bestFor || 'Runs locally in your browser.', license: m.license || 'See model card',
      url: m.url || 'https://huggingface.co/mlc-ai', level: m.level || 3, ctx: m.ctx || 4096
    };
  }

  function browserLockReason(model) {
    const m = normalizeBrowser(model);
    if (!device?.hasWebGPU) return 'WebGPU unavailable in this browser.';
    if (m.verified === false) return 'Not present in this WebLLM build.';
    if (!GRADE_CLASSES[device.grade].includes(m.cls))
      return `Device grade ${device.grade} allows ${GRADE_CLASSES[device.grade].join(', ')}.`;
    if (m.resident_mb > device.ceilingMb)
      return `Needs ~${m.resident_mb} MB resident, safety ceiling is ${device.ceilingMb} MB.`;
    if ((m.requiredFeatures?.includes('shader-f16') || m.needsShaderF16) && !device.hasShaderF16)
      return 'Requires shader-f16. Use the q4f32 build of this model.';
    if (!PLAN_CLASSES[device.plan]?.includes(m.cls)) return `${m.cls} models need a higher plan.`;
    return '';
  }

  function pickModels() {
    if (!device) return null;
    const eligible = BROWSER_MODELS.map(normalizeBrowser)
      .filter(m => !browserLockReason(m)).sort((a, b) => b.resident_mb - a.resident_mb);
    if (!eligible.length) return { floor: null, pick: null, pool: [] };
    const floor = [...eligible].filter(m => m.cls === 'spark')
      .sort((a, b) => a.resident_mb - b.resident_mb)[0] || eligible[eligible.length - 1];
    const pick = device.grade === 'C'
      ? (eligible.find(m => m.id === 'gemma3-1b-it-q4f16_1-MLC') || floor) : eligible[0];
    return { floor, pick, pool: eligible };
  }

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 8 — WEBLLM ENGINE
  // ═══════════════════════════════════════════════════════════════════
  async function loadWebLLM() {
    if (webllm) return webllm;
    webllm = await import(WEBLLM_URL);
    // Bundle every browser-supported model, classified. Curated entries are
    // metadata only; resident MB and required features come from WebLLM.
    const meta = new Map(BROWSER_MODELS.map(m => [m.id, m]));
    const built = (webllm.prebuiltAppConfig?.model_list || [])
      .filter(r => !/embed/i.test(r.model_id) && r.vram_required_MB > 0)
      .map(r => normalizeBrowser({
        ...(meta.get(r.model_id) || {}), id: r.model_id,
        name: meta.get(r.model_id)?.name || r.model_id.replace(/-q[0-9]f(16|32)_1-MLC$/, ''),
        resident_mb: r.vram_required_MB, requiredFeatures: r.required_features || [],
        needsShaderF16: (r.required_features || []).includes('shader-f16'),
        lowResource: !!r.low_resource_required, verified: true,
        ctx: r.overrides?.context_window_size || meta.get(r.model_id)?.ctx || 4096
      }));
    if (built.length) BROWSER_MODELS = built.sort((a, b) => a.resident_mb - b.resident_mb);
    return webllm;
  }

  async function ensureEngine(modelId, onProgress) {
    await initSharedState();
    const id = modelId || loadedId;
    if (!id) throw new Error('No model selected. Pick one on the Local AI Models page first.');
    if (engine && loadedId === id) return engine;
    if (loadingId === id) {
      loadingId = null;
      abortLoad = null;
    }
    loadingId = id;
    abortLoad = false;
    const modelInfo = BROWSER_MODELS.find(m => m.id === id);
    if (modelInfo) { const locked = browserLockReason(modelInfo); if (locked) throw new Error(locked); }
    const timeoutMs = Math.max(60000, (modelInfo?.size_mb || 700) * 250);
    const safetyTimeout = setTimeout(() => {
      loadingId = null;
      abortLoad = null;
    }, timeoutMs);
    try {
      const lib = await loadWebLLM();
      if (!BROWSER_MODELS.some(m => m.id === id && m.verified))
        throw new Error(`${id} is not present in this WebLLM build`);
      try { await navigator.storage?.persist?.(); } catch { }
      if (engine) { try { await engine.unload(); } catch { } engine = null; window.engine = null; loadedId = null; }
      const overrides = {};
      if (device?.isMobile && modelInfo && normalizeBrowser(modelInfo).cls === 'spark') {
        overrides.context_window_size = 1024;
        overrides.prefill_chunk_size = 128;
      }
      const appConfig = Object.keys(overrides).length ? { model_list: [{ model_id: id, overrides }] } : undefined;
      const newEngine = await lib.CreateMLCEngine(id, {
        initProgressCallback: (p) => {
          if (abortLoad) {
            try { newEngine?.interruptGenerate?.(); } catch { }
            return;
          }
          onProgress?.({
            pct: Math.round((p.progress || 0) * 100),
            text: p.text || `Loading ${getBrowserModelName(id)}…`,
          });
        },
        ...(appConfig ? { appConfig } : {}),
      });
      engine = newEngine;
      window.engine = engine;
      loadedId = id;
      localStorage.setItem(BROWSER_KEY, id);
      localStorage.setItem('axelr_twin_selected_v3', id);
      loadingId = null;
      abortLoad = null;
      chatHistory = [];
      localStorage.setItem(BROWSER_KEY + '_history', JSON.stringify(chatHistory));
      localStorage.setItem('axelr_twin_chat_history', JSON.stringify(chatHistory));
      syncEngineToWindow();
      clearTimeout(safetyTimeout);
      return engine;
    } catch (e) {
      clearTimeout(safetyTimeout);
      loadingId = null;
      abortLoad = null;
      throw new Error(plainLoadError(e));
    }
  }

  function cancelLoad() {
    abortLoad = true;
    loadingId = null;
    setStatus('', '');
    renderBrowser();
  }

  async function infer(prompt, options = {}) {
    if (!engine) await ensureEngine();
    stopFlag = false;
    const history = options.history || chatHistory;
    const modelClass = options.modelClass || 'prime';
    const params = {
      spark: { temp: 0.1, repPen: 1.2, systemPrompt: 'Answer directly. No fluff. No pleasantries. Only the answer.' },
      prime: { temp: 0.15, repPen: 1.15, systemPrompt: 'Answer directly. Be concise. Only relevant facts.' },
      apex: { temp: 0.3, repPen: 1.05, systemPrompt: 'Provide detailed, accurate answers.' },
      master: { temp: 0.7, repPen: 1.0, systemPrompt: 'You are Axelr. Provide comprehensive, thoughtful responses.' }
    }[modelClass] || params.prime;
    const intents = /spark|prime/.test(modelClass) ? prompt.split(/(?:and|then|also|plus|,|\.|;|\n)+(?=\s*(?:I need|what|how|why|where|when|which|who|fix|build|create|write|explain|analyze))/i).map(p => p.trim()).filter(p => p.length > 10) : [prompt];
    let full = '';
    for (const intent of intents) {
      const messages = [{ role: 'system', content: params.systemPrompt }, ...history.slice(-4), { role: 'user', content: intent }];
      let intentFull = '';
      try {
        const chunks = await engine.chat.completions.create({
          messages, stream: true,
          temperature: options.temperature ?? params.temp,
          repetition_penalty: params.repPen,
          ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
        });
        let lastEntropy = 0, abortCount = 0;
        for await (const chunk of chunks) {
          if (stopFlag || options.shouldStop?.()) { try { engine.interruptGenerate?.(); } catch { } break; }
          const delta = chunk?.choices?.[0]?.delta?.content || '';
          if (delta) { intentFull += delta; options.onToken?.(full + intentFull, delta); }
          if (chunk?.choices?.[0]?.logprob?.entropy > 3.0) { abortCount++; if (abortCount > 3) { intentFull = 'INSUFFICIENT_DATA: Model lacks confidence to answer accurately.'; break; } }
        }
        full += (full ? '\n' : '') + intentFull;
      } catch (e) { if (stopFlag || options.shouldStop?.()) break; throw e; }
    }
    if (!full) full = '(The model returned an empty reply.)';
    chatHistory = stopFlag ? [...history, { role: 'assistant', content: full + ' [stopped]' }] : [...history, { role: 'assistant', content: full }];
    return full;
  }

  function stop() { stopFlag = true; }

  function unload() {
    try { engine?.unload?.(); } catch { }
    engine = null;
    window.engine = null;
    loadedId = null; loadingId = null; chatHistory = [];
    localStorage.removeItem(BROWSER_KEY);
    localStorage.removeItem(BROWSER_KEY + '_history');
    localStorage.removeItem('axelr_twin_selected_v3');
    localStorage.removeItem('axelr_twin_chat_history');
    syncEngineToWindow();
  }

  function plainLoadError(e) {
    const msg = String(e?.message || e || '').toLowerCase();
    if (msg.includes('webgpu') || msg.includes('gpu')) return 'This browser could not start WebGPU. Update your browser, enable hardware acceleration, and try again.';
    if (msg.includes('fetch') || msg.includes('network') || msg.includes('failed to load')) return 'The model could not be downloaded. Check your connection and try again.';
    if (msg.includes('memory') || msg.includes('vram') || msg.includes('out of')) return 'This device ran out of GPU memory. Try a smaller model.';
    return 'The model could not be loaded. Try a smaller model, or reload.';
  }

  function plainInferError(e) {
    const msg = String(e?.message || '').toLowerCase();
    if (msg.includes('context') || msg.includes('token')) return 'This conversation is too long. Clear the chat and try a shorter prompt.';
    return 'The model could not finish this reply. Try again.';
  }

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 9 — SERVER MANIFESTS
  // ═══════════════════════════════════════════════════════════════════
  function normalizeServer(m) {
    const resident = m.resident_mb || m.total_mb || (m.size_mb ? m.size_mb + 256 : 0);
    return {
      ...m, resident_mb: resident, cls: classForMb(resident),
      category: classForMb(resident), task: m.task || taskFor(m.id, m), runtime: 'companion/server'
    };
  }

  async function loadServerManifest() {
    if (serverManifest) return serverManifest;
    try {
      const r = await fetch(ENDPOINTS.catalog);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      serverManifest = { ...data, models: (data.models || []).map(normalizeServer), error: null };
    } catch (e) {
      serverManifest = { models: [], counts: { total: 0 }, error: e.message };
    }
    return serverManifest;
  }

  async function loadServerDownloaded() {
    try {
      const r = await fetch(ENDPOINTS.installed);
      if (!r.ok) return;
      const data = await r.json();
      const arr = data.ids || data.models || [];
      serverDownloaded = new Set(arr.map(m => typeof m === 'string' ? m : m.id));
      (serverManifest?.models || []).forEach(m => { if (m.installed) serverDownloaded.add(m.id); });
    } catch { }
  }



  function getAetherSttDelegate() {
    return AETHER_STT_ENDPOINT;
  }

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 10 — FILTERING (local page): class toggle + task chips
  // ═══════════════════════════════════════════════════════════════════
  const matchClassTask = (m, cls, task) =>
    (cls === 'all' || m.cls === cls) && (task === 'all' || m.task === task);

  function getBrowserFiltered() {
    let list = BROWSER_MODELS.map(normalizeBrowser)
      .filter(m => matchClassTask(m, browserClass, browserTask));
    if (browserSearch) {
      const q = browserSearch.toLowerCase();
      list = list.filter(m => m.name.toLowerCase().includes(q) || m.org.toLowerCase().includes(q)
        || m.id.toLowerCase().includes(q) || m.capabilities.some(c => c.toLowerCase().includes(q)));
    }
    return list;
  }

  function getServerFiltered() {
    if (!serverManifest) return [];
    let list = serverManifest.models.filter(m => matchClassTask(m, serverClass, serverTask));
    if (serverSearch) {
      const q = serverSearch.toLowerCase();
      list = list.filter(m => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
        || (m.role || '').toLowerCase().includes(q));
    }
    return list;
  }



  // ═══════════════════════════════════════════════════════════════════
  // SECTION 11 — LOCAL PAGE: BROWSER CARD RENDERING
  // ═══════════════════════════════════════════════════════════════════
  function buildBrowserCard(m) {
    const reason = browserLockReason(m);
    const locked = !!reason;
    const isLoaded = loadedId === m.id;
    const isLoading = loadingId === m.id;
    m = normalizeBrowser(m);
    const cat = CATEGORY_META[m.cls] || CATEGORY_META.spark;
    const taskCat = CATEGORY_META[m.task] || CATEGORY_META.versatile;
    const isElite = !!cat.elite;

    let action;
    if (isLoaded) {
      action = `
        <button class="btn btn-primary btn-sm" data-b-chat>${axIcon('chat', 15)} Chat here</button>
        <button class="btn btn-ghost btn-sm" data-b-workspace>${axIcon('open_in_new', 15)} Use in workspace</button>
        <button class="btn btn-danger btn-sm" data-b-unload>${axIcon('stop_circle', 15)} Unload</button>`;
    } else if (isLoading) {
      action = `
        <span class="loading-text">
          ${axSpin(14)}
          <span data-b-loadpct>0%</span>
          <span>Loading</span>
        </span>
        <button class="btn btn-ghost btn-sm" data-b-cancel>
          ${axIcon('cancel', 15)} Cancel
        </button>`;
    } else if (locked) {
      action = `
        <button class="btn btn-ghost btn-sm" disabled title="${esc(reason)}">
          ${axIcon('lock', 15)} Locked
        </button>`;
    } else {
      action = `<button class="btn btn-primary btn-sm" data-b-load>${axIcon('download', 15)} Load</button>`;
    }

    const eliteBadge = isElite ? `<span class="elite-badge">ELITE</span>` : '';

    return `
      <div class="model-card${locked ? ' locked' : ''}${isLoaded ? ' is-loaded' : ''}${isLoading ? ' is-loading' : ''}${isElite ? ' is-elite' : ''}" data-b-id="${esc(m.id)}">
        <div class="card-head">
          <div class="card-title-wrap">
            <div class="card-org">${esc(m.org)} ${eliteBadge}</div>
            <h3>${esc(m.name)}</h3>
          </div>
          <span class="params-badge">${esc(m.params)}</span>
        </div>
        <div class="card-tags">
          <span class="cat-badge ${cat.cls}">${axIcon(cat.icon, 13)} ${cat.label}</span>
          <span class="cat-badge ${taskCat.cls}">${taskCat.label}</span>
          <span class="cap-tag">Browser WebGPU</span>
          ${m.capabilities.map(c => `<span class="cap-tag">${esc(c)}</span>`).join('')}
        </div>
        <p class="card-best">${esc(m.bestFor)}</p>
        <div class="card-meta">
          <div><span class="meta-label">Resident</span><span class="meta-val">${m.resident_mb} MB</span></div>
          <div><span class="meta-label">Class</span><span class="meta-val">${m.cls}</span></div>
          <div><span class="meta-label">Context</span><span class="meta-val">${m.ctx.toLocaleString()}</span></div>
        </div>
        <div class="card-meta-2">
          <span class="license-badge">${esc(m.license)}</span>
        </div>
        <div class="model-actions">${action}</div>
        ${locked && !isLoading ? `<div class="lock-reason">${axIcon('info', 15)} ${esc(reason)}</div>` : ''}
        <div class="progress-bar" data-b-progress hidden><div class="progress-fill" data-b-fill style="width:0%;"></div></div>
        <div class="card-footer">
          <a href="${esc(m.url)}" target="_blank" rel="noopener" class="model-link">
            ${axIcon('open_in_new', 15)} View on Hugging Face
          </a>
        </div>
      </div>`;
  }

  function renderBrowser() {
    const grid = $('browser-grid');
    if (!grid) return;
    const list = getBrowserFiltered();
    if (!list.length) {
      grid.innerHTML = `<div class="empty-state">${axIcon('search_off', 26)}<p>No models match this filter.</p></div>`;
      return;
    }
    grid.innerHTML = list.map(buildBrowserCard).join('');
    grid.querySelectorAll('.model-card').forEach(wireBrowserCard);
    const countEl = $('count-browser');
    if (countEl) countEl.textContent = `${BROWSER_MODELS.length} browser models`;
  }

  function wireBrowserCard(card) {
    const id = card.dataset.bId;
    const m = BROWSER_MODELS.find(x => x.id === id);
    if (!m) return;
    card.querySelector('[data-b-load]')?.addEventListener('click', () => handleBrowserLoad(m));
    card.querySelector('[data-b-cancel]')?.addEventListener('click', cancelLoad);
    card.querySelector('[data-b-unload]')?.addEventListener('click', handleBrowserUnload);
    card.querySelector('[data-b-chat]')?.addEventListener('click', () => {
      if (window.localChat) {
        window.localChat.show();
        window.localChat.updateModel(m.id);
        const p = $('chat-panel');
        if (p) p.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        const p = $('chat-panel');
        if (p) {
          p.hidden = false;
          const n = $('chat-model-name');
          if (n) n.textContent = m.name;
          p.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    });
    card.querySelector('[data-b-workspace]')?.addEventListener('click', async () => {
      localStorage.setItem('axelr_auto_select_local', 'true');
      localStorage.setItem('axelr_local_model', m.id);

      try {
        if (window.AxelrLocal && window.AxelrLocal.chatHistory && window.AxelrLocal.chatHistory.length > 0) {
          if (!A.state.currentLogId) {
            A.state.currentLogId = 'local_' + Date.now().toString(36) + Math.random().toString(36).substr(2);
            A.state.messages = [];
            A.state.logTitle = 'Local Chat ' + new Date().toLocaleString();
          }
          localStorage.setItem('axelr_messages_' + A.state.currentLogId, JSON.stringify(window.AxelrLocal.chatHistory));
          localStorage.setItem('axelr_active_session', A.state.currentLogId);
        } else if (A.state.currentLogId && A.state.messages && A.state.messages.length > 0) {
          localStorage.setItem('axelr_messages_' + A.state.currentLogId, JSON.stringify(A.state.messages));
          localStorage.setItem('axelr_active_session', A.state.currentLogId);
        }
      } catch (e) {
      }

      window.location.href = WORKSPACE_PATH;
    });
  }

  async function handleBrowserLoad(m) {
    if (!device) await initSharedState();
    if (loadingId) {
      loadingId = null;
      abortLoad = null;
    }
    if (!device?.hasWebGPU) { setStatus('error', 'WebGPU is not available. Use Chrome or Edge.'); return; }
    loadingId = m.id;
    abortLoad = false;
    renderBrowser();
    try {
      await ensureEngine(m.id, ({ pct, text }) => {
        const card = document.querySelector(`.model-card[data-b-id="${CSS.escape(m.id)}"]`);
        if (card) {
          const bar = card.querySelector('[data-b-progress]');
          const fill = card.querySelector('[data-b-fill]');
          const pctEl = card.querySelector('[data-b-loadpct]');
          if (bar && fill) { bar.hidden = false; fill.style.width = pct + '%'; }
          if (pctEl) pctEl.textContent = pct + '%';
        }
      });
      if (abortLoad) { setStatus('', ''); return; }
      setStatus('ok', `${m.name} loaded.`);
      renderBrowser();
      if (window.localChat) {
        window.localChat.show();
        window.localChat.updateModel(m.id);
      } else {
        const p = $('chat-panel');
        if (p) {
          p.hidden = false;
          const n = $('chat-model-name');
          if (n) n.textContent = m.name;
        }
      }
    } catch (e) {
      if (!abortLoad) setStatus('error', e.message);
    }
    loadingId = null;
    abortLoad = null;
    renderBrowser();
  }

  function handleBrowserUnload() {
    unload();
    setStatus('', '');
    renderBrowser();
    if (window.localChat) {
      window.localChat.hide();
    } else {
      const p = $('chat-panel');
      if (p) p.hidden = true;
    }
    chatHistory = [];
  }

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 12 — LOCAL PAGE: SERVER RENDERING
  // ═══════════════════════════════════════════════════════════════════
  function buildServerCard(m) {
    m = normalizeServer(m);
    const cat = SERVER_CATS[m.cls] || SERVER_CATS.spark;
    const planLocked = !PLAN_CLASSES[currentPlan()]?.includes(m.cls);
    const downloaded = serverDownloaded.has(m.id);
    const inProgress = serverActiveDownloads.has(m.id);
    const rejected = m.rejected;
    let action;
    if (rejected) {
      action = `<span class="status-pill-rejected" title="${esc(m.reject_reason || '')}">${axIcon('block', 15)} Unavailable</span>`;
    } else if (downloaded) {
      action = `<span class="status-pill-downloaded">${axIcon('check_circle', 15)} On server</span>
                <button class="btn btn-danger btn-sm" data-s-unload>${axIcon('delete', 15)} Unload</button>`;
    } else if (inProgress) {
      action = `<span class="loading-text">${axSpin(14)} Fetching</span>`;
    } else if (planLocked) {
      action = `<button class="btn btn-ghost btn-sm" disabled>${axIcon('lock', 15)} ${m.cls} plan</button>`;
    } else if (m.downloadable === false) {
      action = `<button class="btn btn-ghost btn-sm" disabled title="No verified download source yet">${axIcon('block', 15)} Not downloadable yet</button>`;
    } else {
      action = `<button class="btn btn-primary btn-sm" data-s-download>${axIcon('download', 15)} Fetch to server</button>`;
    }
    return `
      <div class="model-card server-card${rejected ? ' is-rejected' : ''}${downloaded ? ' is-loaded' : ''}" data-s-id="${esc(m.id)}">
        <div class="card-head">
          <div class="card-title-wrap">
            <div class="card-org">${esc(m.role || m.category)}</div>
            <h3>${esc(m.name)}</h3>
          </div>
          <span class="params-badge">${esc(m.id)}</span>
        </div>
        <div class="card-tags">
          <span class="cat-badge ${cat.cls}">${axIcon(cat.icon, 13)} ${cat.label}</span>
          <span class="cap-tag">${esc(m.task)}</span><span class="cap-tag">Companion/server</span>
          ${m.requires_solo ? '<span class="cap-tag">Solo only</span>' : '<span class="cap-tag">Concurrent</span>'}
          ${m.browser_capability ? `<span class="cap-tag cap-browser-${m.browser_capability.kind}" title="${esc(m.browser_capability.reason || '')}">${m.browser_capability.kind === 'yes' ? axIcon('check_circle', 13) + ' Browser' : m.browser_capability.kind === 'convertible' ? axIcon('gauge', 13) + ' Convertible' : axIcon('block', 13) + ' Server only'}</span>` : ''}
        </div>
        <div class="card-meta">
          <div><span class="meta-label">Resident</span><span class="meta-val">${m.resident_mb || '—'} MB</span></div>
          <div><span class="meta-label">Download</span><span class="meta-val">${m.size_mb || '—'} MB</span></div>
          <div><span class="meta-label">Context</span><span class="meta-val">${(m.ctx || 0).toLocaleString()}</span></div>
        </div>
        <p class="card-note">${rejected ? `Blocked: ${esc(m.reject_reason || 'rejected')}` : 'Runs on Axelr’s llama.cpp engine.'}</p>
        <div class="model-actions">${action}</div>
      </div>`;
  }

  function renderServer() {
    const grid = $('server-grid');
    const stats = $('server-stats');
    if (!grid) return;
    if (!serverManifest) { grid.innerHTML = `<div class="empty-state">${axSpin(22)}<p>Loading server models</p></div>`; return; }
    if (serverManifest.error && !serverManifest.models.length) {
      grid.innerHTML = `<div class="empty-state">${axIcon('error', 18)}<p>Could not load server models: ${esc(serverManifest.error)}. Check the backend is running.</p></div>`;
      return;
    }
    if (stats) {
      const c = serverManifest.counts || {};
      stats.textContent = `${c.available || 0} downloadable of ${c.total || 0} · Spark ${c.spark || 0} · Prime ${c.prime || 0} · Apex ${c.apex || 0} · Master ${c.master || 0}`;
    }
    const list = getServerFiltered();
    if (!list.length) { grid.innerHTML = `<div class="empty-state">${axIcon('search_off', 26)}<p>No server models match.</p></div>`; return; }
    grid.innerHTML = list.map(buildServerCard).join('');
    grid.querySelectorAll('.server-card').forEach(card => {
      const id = card.dataset.sId;
      card.querySelector('[data-s-download]')?.addEventListener('click', () => handleServerDownload(id));
      card.querySelector('[data-s-unload]')?.addEventListener('click', () => handleServerUnload(id));
    });
    const countEl = $('count-server');
    if (countEl) countEl.textContent = `${serverManifest.models.length} server models`;
  }

  async function handleServerDownload(id) {
    try {
      const resp = await fetch(ENDPOINTS.install(id), { method: 'POST' });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.detail || `HTTP ${resp.status}`);
      }
      serverActiveDownloads.set(id, { progress: 0 });
      renderServer();
      pollServerDownload(id);
    } catch (e) { setStatus('error', "Couldn't fetch that model. Check the server and try again."); }
  }

  function pollServerDownload(id) {
    const timer = setInterval(async () => {
      try {
        const r = await fetch(ENDPOINTS.status(id));
        if (!r.ok) return;
        const s = await r.json();
        if (s.status === 'done' || s.status === 'installed') {
          clearInterval(timer); serverActiveDownloads.delete(id);
          serverDownloaded.add(id); renderServer();

          try {
            const startRes = await fetch('/api/local-library/llama/start/' + encodeURIComponent(id), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' }
            });
            const startResult = await startRes.json();

            if (startResult.status === 'started' || startResult.status === 'running') {
              setStatus('ok', 'Downloaded. Ready to chat.');
            } else if (startResult.status === 'warning') {
              setStatus('warning', 'Downloaded, but the server did not start. Try again in a moment.');
            }
          } catch (startErr) {
            setStatus('ok', 'Downloaded. Ready to chat.');
          }
        } else if (s.status === 'error') {
          clearInterval(timer); serverActiveDownloads.delete(id);
          setStatus('error', "Couldn't fetch that model. Check the server and try again."); renderServer();
        }
      } catch { }
    }, 800);
  }

  async function handleServerUnload(id) {
    try {
      const r = await fetch(ENDPOINTS.uninstall(id), { method: 'DELETE' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      serverDownloaded.delete(id);
      renderServer();
    } catch (e) { setStatus('error', "Couldn't unload that model."); }
  }



  function renderAetherSttStatus() {
    const grid = $('aether-stt-container');
    if (!grid) return;
    const delegate = getAetherSttDelegate();
    grid.innerHTML = `
      <div class="aether-stt-status-card">
        <div class="status-header">
          ${axIcon('memory', 22)}
          <div>
            <h3>Aether STT Engine</h3>
            <p class="status-endpoint">${esc(delegate.route)}</p>
          </div>
          <span class="status-badge active">Delegated</span>
        </div>
        <div class="status-details">
          <div class="status-row">
            <span class="label">Exclusive Owner</span>
            <span class="value">Aether Core Engine</span>
          </div>
          <div class="status-row">
            <span class="label">Twin Role</span>
            <span class="value">Delegator only (no local ASR)</span>
          </div>
          <div class="status-row">
            <span class="label">Supported Models</span>
            <span class="value">${delegate.supportedModels.join(', ')}</span>
          </div>
          <div class="status-row">
            <span class="label">IPC Contract Status</span>
            <span class="value">${esc(delegate.contractStatus)}</span>
          </div>
          <div class="status-row">
            <span class="label">Registry Purge</span>
            <span class="value">${delegate.purgedRows} STT-only Twin rows removed</span>
          </div>
        </div>
        <div class="status-note">
          ${axIcon('info', 15)}
          <p>${esc(delegate.note)}</p>
        </div>
      </div>
    `;
    const countEl = $('count-aether-stt');
    if (countEl) countEl.textContent = 'Managed by Aether';
  }

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 13 — LOCAL PAGE: CHAT
  // ═══════════════════════════════════════════════════════════════════
  function appendMessage(role, text) {
    const wrap = $('chat-messages');
    if (!wrap) return null;
    const div = document.createElement('div');
    div.className = `chat-message ${role}`;
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    bubble.textContent = text;
    div.appendChild(bubble);
    wrap.appendChild(div);
    wrap.scrollTop = wrap.scrollHeight;
    return bubble;
  }

  function setGeneratingState(isGenerating) {
    const sendBtn = document.querySelector('[data-send-chat]');
    const stopBtn = document.querySelector('[data-stop-chat]');
    const input = $('local-chat-input');
    if (sendBtn) sendBtn.hidden = isGenerating;
    if (stopBtn) stopBtn.hidden = !isGenerating;
    if (input) input.disabled = isGenerating;
  }

  function stopChatGeneration() {
    stopFlag = true;
    setGeneratingState(false);
  }

  async function sendChat() {
    const input = $('local-chat-input');
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;
    if (!engine) {
      setStatus('error', 'No model loaded. Load one from the cards above.');
      return;
    }
    stopFlag = false;
    input.value = '';
    input.style.height = 'auto';
    chatHistory.push({ role: 'user', content: text });
    localStorage.setItem(BROWSER_KEY + '_history', JSON.stringify(chatHistory));
    appendMessage('user', text);
    const assistantBubble = appendMessage('assistant', '');
    if (!assistantBubble) return;
    assistantBubble.innerHTML = '<span class="ax-thinking">' + axSpin(13) +
      '<span class="ax-shimmer">Thinking</span></span>';
    setGeneratingState(true);
    try {
      await infer(text, {
        shouldStop: () => stopFlag,
        onToken: (full) => {
          assistantBubble.textContent = full;
          const w = $('chat-messages');
          if (w) w.scrollTop = w.scrollHeight;
        },
      });
      if (!stopFlag) {
        chatHistory.push({ role: 'assistant', content: assistantBubble.textContent });
        localStorage.setItem(BROWSER_KEY + '_history', JSON.stringify(chatHistory));
      }
    } catch (e) {
      if (!stopFlag) {
        assistantBubble.textContent = 'The model did not respond. ' + e.message;
      }
    } finally {
      setGeneratingState(false);
    }
  }

  function clearChat() {
    chatHistory = [];
    localStorage.setItem(BROWSER_KEY + '_history', JSON.stringify(chatHistory));
    const wrap = $('chat-messages');
    if (wrap) wrap.innerHTML = '';
  }

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 14 — LOCAL PAGE: HELP ME CHOOSE
  // ═══════════════════════════════════════════════════════════════════
  function helpMeChoose() {
    const { pick } = pickModels() || {};
    if (!pick) {
      setStatus('error', device?.hasWebGPU
        ? 'No model fits this device grade and plan. Spark models are the floor.'
        : 'WebGPU is not available here. Speech-to-text is managed by Aether STT.');
      return;
    }
    browserClass = 'all'; browserTask = 'all'; renderBrowser();
    const card = document.querySelector(`.model-card[data-b-id="${CSS.escape(pick.id)}"]`);
    document.querySelectorAll('.model-card.recommended').forEach(el => el.classList.remove('recommended'));
    if (card) { card.classList.add('recommended'); card.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    setStatus('ok', `Recommended: ${pick.name} (${pick.cls}, ${pick.resident_mb} MB resident). ${pick.bestFor}`);
  }

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 15 — LOCAL PAGE: STATUS / TABS / BINDINGS / INIT
  // ═══════════════════════════════════════════════════════════════════
  function setStatus(kind, text) {
    const el = $('local-status');
    if (!el) return;
    el.className = 'local-status' + (kind ? ' ' + kind : '');
    if (!text) { el.innerHTML = ''; el.hidden = true; return; }
    const icon = kind === 'ok' ? axIcon('check_circle', 16)
      : kind === 'error' || kind === 'warning' ? axIcon('error', 16) : axIcon('info', 16);
    el.innerHTML = icon + '<span>' + esc(text) + '</span>';
    el.hidden = false;
  }

  function showTab(name) {
    document.querySelectorAll('.local-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.local-tab-panel').forEach(p => { p.hidden = p.dataset.tabPanel !== name; });
    if (name === 'browser') renderBrowser();
    else if (name === 'server') renderServer();
    else if (name === 'aether-stt') renderAetherSttStatus();
  }

  function bindUI() {
    document.querySelectorAll('.local-tab').forEach(tab => {
      tab.addEventListener('click', () => showTab(tab.dataset.tab));
    });

    // Class toggles + task chips, same pattern on all three tabs
    const bindChips = (panel, attr, set, render) => {
      document.querySelectorAll(`[data-tab-panel="${panel}"] [data-${attr}-filter]`).forEach(btn => {
        btn.addEventListener('click', () => {
          btn.closest('.filter-chips')?.querySelectorAll('.filter-chip')
            .forEach(b => { b.classList.remove('active'); b.setAttribute('aria-pressed', 'false'); });
          btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true');
          set(btn.dataset[attr + 'Filter']); render();
        });
      });
    };
    bindChips('browser', 'class', v => browserClass = v, renderBrowser);
    bindChips('browser', 'task', v => browserTask = v, renderBrowser);
    bindChips('server', 'class', v => serverClass = v, renderServer);
    bindChips('server', 'task', v => serverTask = v, renderServer);
    const bindSearch = (id, set, render) => {
      const el = $(id); if (!el) return;
      let timer = null;
      el.addEventListener('input', e => {
        clearTimeout(timer);
        timer = setTimeout(() => { set(e.target.value.trim()); render(); }, 150);
      });
    };
    bindSearch('browser-search', v => browserSearch = v, renderBrowser);
    bindSearch('server-search', v => serverSearch = v, renderServer);

    // Custom MLC id: only IDs present in this WebLLM build can load
    $('add-custom-mlc')?.addEventListener('click', async () => {
      const id = $('custom-mlc-id')?.value.trim();
      if (!id) return;
      await loadWebLLM().catch(() => null);
      const m = BROWSER_MODELS.find(x => x.id === id && x.verified);
      if (!m) { setStatus('error', `${id} is not in this WebLLM build, so it cannot load in the browser.`); return; }
      browserClass = 'all'; browserTask = 'all'; browserSearch = id; renderBrowser();
      setStatus('ok', `${m.name} is available (${normalizeBrowser(m).cls}).`);
    });

    // Help me choose
    $('help-me-choose')?.addEventListener('click', helpMeChoose);
    $('help-me-choose-server')?.addEventListener('click', () => {
      setStatus('', 'Spark is lightest, Master is strongest and Enterprise only.');
    });

    // Chat controls
    document.querySelector('[data-send-chat]')?.addEventListener('click', sendChat);
    document.querySelector('[data-stop-chat]')?.addEventListener('click', stopChatGeneration);
    document.querySelector('[data-clear-chat]')?.addEventListener('click', clearChat);
    $('local-chat-input')?.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); }
    });
  }

  function renderChatMessages() {
    if (window.localChat) return;
    const container = $('chat-messages');
    if (!container) return;
    container.innerHTML = '';
    chatHistory.forEach(msg => {
      const div = document.createElement('div');
      div.className = `chat-message ${msg.role === 'user' ? 'user' : 'assistant'}`;
      div.innerHTML = `<div class="chat-bubble">${escapeHtml(msg.content)}</div>`;
      container.appendChild(div);
    });
    container.scrollTop = container.scrollHeight;
  }

  async function initLocalPage() {
    await initSharedState();

    const set = (id, val) => { const el = $(id); if (el) el.textContent = val; };
    set('dev-tier', device.hasWebGPU ? device.grade : 'NO WEBGPU');
    set('dev-grade', device.hasWebGPU ? device.grade : 'NO WEBGPU');
    set('dev-allowed', device.allowedClasses.join(', '));
    set('dev-plan', device.plan);
    set('dev-cpu', `${device.cpuCores || 'Unknown'} threads`);
    set('dev-gpu', device.gpu);
    set('dev-ram', device.ramGb ? `${device.ramGb} GB bucket` : 'not reported');
    set('dev-binding', device.bindingMb ? `${device.bindingMb} MB` : '—');
    set('dev-vram', device.ceilingMb ? `${device.ceilingMb} MB ceiling` : '—');
    set('dev-ceiling', device.ceilingMb ? `${device.ceilingMb} MB` : '—');
    set('dev-f16', device.hasShaderF16 ? 'yes' : 'no');
    set('dev-disk', device.diskInfo || 'Available');
    if (device.hasWebGPU) { try { await loadWebLLM(); } catch { BROWSER_MODELS.forEach(m => m.verified = false); } }

    bindUI();
    renderBrowser();
    showTab('browser');

    await Promise.all([
      loadServerManifest().then(renderServer),
      loadServerDownloaded().then(renderServer),
    ]);

    renderAetherSttStatus();

    if (!device.hasWebGPU) {
      setStatus('error', 'WebGPU is not available in this browser. Browser models are locked. Server and Aether STT tabs still work.');
    } else if (loadedId) {
      const name = getBrowserModelName(loadedId);
      setStatus('', `${name} selected. Press Load.`);
      if (window.localChat) {
        window.localChat.show();
        window.localChat.updateModel(loadedId);
      } else {
        const p = $('chat-panel');
        if (p) {
          p.hidden = false;
          const n = $('chat-model-name');
          if (n) n.textContent = name;
          renderChatMessages();
        }
      }
      renderBrowser();
    }
  }

  async function initSharedState() {
    if (device) return;
    device = await detectDevice();

    try { await navigator.storage?.persist?.(); } catch { }

    startGhostTelemetryScanning();

    loadedId = localStorage.getItem(BROWSER_KEY) || localStorage.getItem('axelr_twin_selected_v3') || null;
    chatHistory = JSON.parse(localStorage.getItem(BROWSER_KEY + '_history') || localStorage.getItem('axelr_twin_chat_history') || '[]');
    loadingId = null;
    abortLoad = null;

    window.engine = engine;
    window.AxelrLocalEngine = {
      engine: engine,
      loadedId: loadedId,
      isReady: !!engine
    };

    if (loadedId && !engine) {
      setTimeout(async () => {
        try {
          await ensureEngine(loadedId, () => { });
        } catch (e) {
          await fallbackToBestModel();
        }
      }, 300);
    } else if (!loadedId && !engine) {
      setTimeout(async () => {
        await fallbackToBestModel();
      }, 500);
    }
  }

  async function fallbackToBestModel() {
    const eligible = BROWSER_MODELS.filter(m => {
      if (m.needsShaderF16 && !device.hasShaderF16) return false;
      return m.vram_mb <= device.maxBindingSizeMb;
    }).sort((a, b) => b.vram_mb - a.vram_mb);

    for (const model of eligible) {
      try {
        await ensureEngine(model.id, () => { });
        localStorage.setItem(BROWSER_KEY, model.id);
        loadedId = model.id;
        return true;
      } catch (e) {
        continue;
      }
    }

    const sparkFallback = BROWSER_MODELS.filter(m => m.tier === 'spark').sort((a, b) => a.vram_mb - b.vram_mb);
    for (const model of sparkFallback) {
      try {
        await ensureEngine(model.id, () => { });
        localStorage.setItem(BROWSER_KEY, model.id);
        loadedId = model.id;
        return true;
      } catch (e) {
        continue;
      }
    }

    return false;
  }

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 16 — WORKSPACE BRIDGE
  // ═══════════════════════════════════════════════════════════════════
  // Bridge helpers pulled from window.Axelr at init time so this file
  // can safely load before or after the main app script.
  let A = {};   // resolved window.Axelr references

  function resolveAxelrRefs() {
    const ax = window.Axelr || {};
    A = {
      showToast: ax.showToast,
      escapeHtmlEntities: ax.escapeHtmlEntities || escapeHtml,
      viewport: ax.viewport,
      scrollToBottom: ax.scrollToBottom || (() => { }),
      revealBubble: ax.revealBubble || ((el) => {
        if (el && el.parentElement) el.parentElement.appendChild(el);
      }),
      validateSendCommand: ax.validateSendCommand || (() => { }),
      sendBtn: ax.sendBtn || $('send-btn'),
      ICONS: ax.ICONS || { stop: '■', send: '➤' },
      AXELR_AVATAR_SVG: ax.AXELR_AVATAR_SVG || '<div>AI</div>',
      state: ax.state || {},
    };
  }

  function ensureChatArea() {
    const container = $('chat-container');
    if (!container) return null;
    const hero = $('hero-display');
    if (hero) hero.style.display = 'none';
    A.viewport?.classList.add('chat-active');
    return container;
  }

  function scrollPromptIntoView() {
    const input = $('prompt-input');
    if (input) input.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }

  async function getLoadedId() {
    if (window.AxelrLocal?.getLoadedModel) {
      try { return await window.AxelrLocal.getLoadedModel(); } catch { }
    }
    return localStorage.getItem('axelr_local_model') || localStorage.getItem('axelr_browser_model') || null;
  }

  function injectLocalOption() {
    const card = $('model-dropdown-card');
    if (!card) return;

    let opt = $('model-option-local');
    if (!opt) {
      opt = document.createElement('div');
      opt.className = 'model-option model-option-local-entry';
      opt.id = 'model-option-local';
      opt.innerHTML = `
        <div class="model-title">
          Local (on-device) <span class="badge">LOCAL</span>
          <span class="local-ready-indicator" id="local-ready-indicator" hidden></span>
          <span class="local-loading-indicator" id="local-loading-indicator" hidden></span>
        </div>
        <div class="model-desc" id="local-model-desc">Run AI in this browser. No server, no key. 100% private.</div>
      `;
      opt.addEventListener('click', selectLocal);
      card.appendChild(opt);
    }

    if (!opt.onclick) {
      opt.onclick = (e) => selectLocal(e);
    }
  }

  async function refreshLocalOption() {
    const desc = $('local-model-desc');
    const readyIndicator = $('local-ready-indicator');
    const loadingIndicator = $('local-loading-indicator');
    if (!desc) return;
    const id = await getLoadedId();
    if (id && window.AxelrLocal?.getModelName) {
      const name = window.AxelrLocal.getModelName(id);
      const avgTps = bridgeState.performanceMetrics.averageTokensPerSecond;
      const perfText = avgTps > 0 ? ` (~${avgTps.toFixed(1)} tps)` : '';
      desc.textContent = `${name} · on-device${perfText}`;
      if (readyIndicator) readyIndicator.hidden = false;
      if (loadingIndicator) loadingIndicator.hidden = true;
    } else {
      desc.textContent = 'No model loaded yet.';
      if (readyIndicator) readyIndicator.hidden = true;
      if (loadingIndicator) loadingIndicator.hidden = true;
    }
  }

  function updateModelDisplay(name, badge) {
    const nameEl = $('model-text-display');
    const badgeEl = $('model-badge-display');
    if (nameEl) nameEl.textContent = name;
    if (badgeEl) badgeEl.textContent = badge;
  }

  function updateSendButton(isGenerating) {
    if (!A.sendBtn) return;
    if (isGenerating) {
      A.sendBtn.classList.add('btn-stop-active');
      A.sendBtn.innerHTML = A.ICONS.stop;
    } else {
      A.sendBtn.classList.remove('btn-stop-active');
      A.sendBtn.innerHTML = A.ICONS.send;
    }
    A.validateSendCommand?.();
  }

  async function selectLocal(e) {
    e?.stopPropagation?.();
    const loadedIdLocal = await getLoadedId();
    if (!loadedIdLocal) {
      window.location.href = 'local.html';
      return;
    }

    bridgeState.active = true;
    const name = window.AxelrLocal.getModelName(loadedIdLocal);
    const modelInfo = BROWSER_MODELS.find(m => m.id === loadedIdLocal);
    updateModelDisplay(name, 'LOCAL');
    document.querySelectorAll('.model-option').forEach(el => el.classList.remove('active'));
    $('model-option-local')?.classList.add('active');
    $('model-dropdown-card')?.classList.remove('show');

    if (modelInfo) {
      bridgeState.contextWindow.max = modelInfo.ctx || 4096;
    }

    if (window.AxelrLocal?.debugState) {
      const dbg = window.AxelrLocal.debugState();
      if (dbg?.hasEngine && dbg?.loadedId === loadedIdLocal) {
        bridgeState.engineReady = true;
        return;
      }
    }

    if (bridgeState.engineReady) {
      return;
    }

    if (!bridgeState.loading) {
      bridgeState.loading = true;
      const desc = $('local-model-desc');
      const readyIndicator = $('local-ready-indicator');
      const loadingIndicator = $('local-loading-indicator');
      const modelText = $('model-text-display');
      if (readyIndicator) readyIndicator.hidden = true;
      if (loadingIndicator) loadingIndicator.hidden = false;
      try {
        await window.AxelrLocal.ensureEngine(loadedIdLocal, ({ pct, text }) => {
          const progressText = `${text} ${pct}%`;
          if (desc) desc.textContent = progressText;
          if (modelText) modelText.textContent = `${name} (${pct}%)`;
        });
        bridgeState.engineReady = true;
        if (readyIndicator) readyIndicator.hidden = false;
        if (loadingIndicator) loadingIndicator.hidden = true;
        if (modelText) modelText.textContent = name;
        const avgTps = bridgeState.performanceMetrics.averageTokensPerSecond;
        const perfText = avgTps > 0 ? ` · ~${avgTps.toFixed(1)} tps` : '';
        if (desc) desc.textContent = `${name} · on-device${perfText}`;
        A.showToast?.(`${name} ready. Local AI activated.`, 'success', { duration: 3000 });
      } catch (err) {
        bridgeState.active = false;
        bridgeState.engineReady = false;
        updateModelDisplay('Axelr Flash Route', 'FLASH');
        A.showToast?.("Couldn't load that model.", 'error', { important: true });
        if (readyIndicator) readyIndicator.hidden = true;
        if (loadingIndicator) loadingIndicator.hidden = true;
      }
      bridgeState.loading = false;
    }
  }

  function handleLocalSend() {
    if (bridgeState.generating) {
      bridgeState.stopRequested = true;
      window.AxelrLocal?.stop?.();
      return;
    }
    runLocalChat();
  }

  function ensureCurrentLog() {
    if (!A.state.currentLogId) {
      A.state.currentLogId = 'local_' + Date.now().toString(36) + Math.random().toString(36).substr(2);
      A.state.messages = [];
      A.state.logTitle = 'Local Chat ' + new Date().toLocaleString();
    }
  }

  function addMessageToHistory(role, text) {
    ensureCurrentLog();
    A.state.messages.push({
      role,
      text,
      createdAt: new Date().toISOString(),
    });
    try {
      localStorage.setItem('axelr_messages_' + A.state.currentLogId, JSON.stringify(A.state.messages));
      localStorage.setItem('axelr_active_session', A.state.currentLogId);
    } catch (e) {
    }
  }

  async function runLocalChat() {
    const input = $('prompt-input');
    const prompt = input?.value?.trim() || '';
    if (!prompt) return;

    if (!bridgeState.engineReady) {
      const loadedIdLocal = await getLoadedId();
      if (!loadedIdLocal) {
        A.showToast?.('No local model is loaded.', 'error', { important: true });
        return;
      }
      try {
        await window.AxelrLocal.ensureEngine(loadedIdLocal, ({ pct, text }) => {
          const desc = $('local-model-desc');
          if (desc) desc.textContent = `${text} ${pct}%`;
        });
        bridgeState.engineReady = true;
      } catch (e) {
        A.showToast?.("Couldn't load that model.", 'error', { important: true });
        return;
      }
    }

    input.value = '';
    input.style.height = 'auto';
    A.validateSendCommand?.();

    ensureChatArea();
    addMessageToHistory('user', prompt);

    const userBubble = document.createElement('div');
    userBubble.className = 'chat-bubble user-bubble workspace-local';
    userBubble.innerHTML = renderMarkdown(prompt || ' ');
    A.revealBubble(userBubble);

    scrollPromptIntoView();

    const aetherBubble = document.createElement('div');
    aetherBubble.className = 'chat-bubble aether-bubble workspace-local';
    const avatar = document.createElement('div');
    avatar.className = 'ai-avatar-bubble local-avatar';
    avatar.innerHTML = A.AXELR_AVATAR_SVG;
    aetherBubble.appendChild(avatar);

    const contentDiv = document.createElement('div');
    contentDiv.className = 'bubble-content local-content';
    contentDiv.style.flex = '1';
    aetherBubble.appendChild(contentDiv);

    const statusBar = document.createElement('div');
    statusBar.className = 'local-status-bar-premium';
    statusBar.innerHTML = `
      <div class="status-left">
        <div class="local-generation-indicator">
          ${axSpin(13)}
          <span class="ax-shimmer">Generating</span>
        </div>
      </div>
      <div class="status-right">
        <span class="local-metric-chip" title="Generation speed">
          <span class="value" id="local-tps">— tps</span>
        </span>
        <span class="local-metric-chip" title="Tokens used">
          <span class="value" id="local-context">— / —</span>
        </span>
      </div>
    `;
    aetherBubble.appendChild(statusBar);

    A.revealBubble(aetherBubble);

    bridgeState.generating = true;
    bridgeState.stopRequested = false;
    bridgeState.generationStartTime = performance.now();
    bridgeState.tokenCount = 0;
    bridgeState.lastTokenTime = performance.now();
    updateSendButton(true);

    let fullResponse = '';
    let lastRenderTime = 0;
    try {
      await window.AxelrLocal.infer(prompt, {
        onToken: (full) => {
          fullResponse = full;
          bridgeState.tokenCount++;
          const now = performance.now();
          const elapsed = (now - bridgeState.generationStartTime) / 1000;
          const tps = bridgeState.tokenCount / elapsed;
          bridgeState.lastTokenTime = now;

          const tpsEl = aetherBubble.querySelector('#local-tps');
          const ctxEl = aetherBubble.querySelector('#local-context');
          if (tpsEl) tpsEl.textContent = `${tps.toFixed(1)} tps`;
          if (ctxEl) ctxEl.textContent = `${bridgeState.tokenCount} / ${bridgeState.contextWindow.max} tokens`;

          if (now - lastRenderTime > 30 || bridgeState.tokenCount < 5) {
            contentDiv.innerHTML = renderMarkdown(full || '');
            A.scrollToBottom?.();
            lastRenderTime = now;
          }
        },
        shouldStop: () => bridgeState.stopRequested,
      });

      const finalElapsed = (performance.now() - bridgeState.generationStartTime) / 1000;
      const finalTps = bridgeState.tokenCount / finalElapsed;
      bridgeState.performanceMetrics.totalGenerations++;
      bridgeState.performanceMetrics.totalTokensGenerated += bridgeState.tokenCount;
      bridgeState.performanceMetrics.averageTokensPerSecond =
        bridgeState.performanceMetrics.totalTokensGenerated / (finalElapsed * bridgeState.performanceMetrics.totalGenerations);

      statusBar.remove();
      contentDiv.innerHTML = renderMarkdown(fullResponse || '');
      addMessageToHistory('assistant', fullResponse);

    } catch (e) {
      statusBar.remove();
      contentDiv.innerHTML = `<div class="error-bubble local-error">${axIcon('error', 18)}<div><strong>Couldn't complete that just now</strong><div>${escapeHtml(e.message)}</div><div class="error-hint">Try a shorter prompt or check browser memory.</div></div></div>`;
      A.scrollToBottom?.();
    } finally {
      bridgeState.generating = false;
      bridgeState.stopRequested = false;
      updateSendButton(false);
    }
  }

  function interceptSend() {
    if (!bridgeState.active) return false;
    handleLocalSend();
    return true;
  }

  function initBridge() {
    if (isLocalPage()) return; // No bridge on the local models page
    if (!window.Axelr) {
      return;
    }
    resolveAxelrRefs();

    injectLocalOption();
    refreshLocalOption();

    // Intercept the main send command
    const originalExecute = window.Axelr?.executeCommand;
    if (originalExecute) {
      window.Axelr.executeCommand = function (...args) {
        if (interceptSend()) return;
        return originalExecute.apply(this, args);
      };
    }

    // Intercept send button clicks (stop during generation)
    if (A.sendBtn) {
      A.sendBtn.addEventListener('click', (e) => {
        if (bridgeState.generating) {
          e.preventDefault();
          e.stopPropagation();
          handleLocalSend();
        }
      }, true);
    }

    // Auto-select local model if flag was set by the library's "Use in workspace" button
    if (localStorage.getItem('axelr_auto_select_local') === 'true') {
      localStorage.removeItem('axelr_auto_select_local');
      setTimeout(async () => {
        let id = await getLoadedId();
        if (!id) {
          id = localStorage.getItem('axelr_local_model');
        }
        if (id) {
          try {
            bridgeState.loading = true;
            const name = window.AxelrLocal.getModelName(id);
            const modelInfo = BROWSER_MODELS.find(m => m.id === id);

            injectLocalOption();
            setTimeout(async () => {
              updateModelDisplay(name, 'LOCAL');
              document.querySelectorAll('.model-option').forEach(el => el.classList.remove('active'));
              $('model-option-local')?.classList.add('active');

              const desc = $('local-model-desc');
              const readyIndicator = $('local-ready-indicator');
              const loadingIndicator = $('local-loading-indicator');
              const modelText = $('model-text-display');

              if (readyIndicator) readyIndicator.hidden = true;
              if (loadingIndicator) loadingIndicator.hidden = false;
              if (desc) desc.textContent = `Loading ${name}... 0%`;
              if (modelText) modelText.textContent = `${name} (0%)`;

              const savedSession = localStorage.getItem('axelr_active_session');
              if (savedSession && savedSession.startsWith('local_')) {
                try {
                  const savedMessages = localStorage.getItem('axelr_messages_' + savedSession);
                  if (savedMessages) {
                    A.state.currentLogId = savedSession;
                    A.state.messages = JSON.parse(savedMessages);
                    A.state.logTitle = 'Local Chat ' + new Date().toLocaleString();

                    setTimeout(() => {
                      const chatContainer = $('chat-container');
                      const hero = $('hero-display');
                      if (hero) hero.style.display = 'none';
                      const viewport = A.viewport || document.getElementById('viewport');
                      if (viewport) {
                        viewport.classList.add('chat-active');
                        viewport.querySelectorAll('.chat-bubble').forEach((bubble) => bubble.remove());
                        A.state.messages.forEach((msg) => {
                          const bubble = document.createElement('div');
                          bubble.className = `chat-bubble ${msg.role === 'user' ? 'user-bubble' : 'aether-bubble'} workspace-local`;
                          if (msg.role === 'user') {
                            bubble.innerHTML = renderMarkdown(msg.text || ' ');
                          } else {
                            const avatar = document.createElement('div');
                            avatar.className = 'ai-avatar-bubble local-avatar';
                            avatar.innerHTML = A.AXELR_AVATAR_SVG;
                            bubble.appendChild(avatar);
                            const contentDiv = document.createElement('div');
                            contentDiv.className = 'bubble-content local-content';
                            contentDiv.style.flex = '1';
                            contentDiv.innerHTML = renderMarkdown(msg.text || ' ');
                            bubble.appendChild(contentDiv);
                          }
                          viewport.appendChild(bubble);
                          void bubble.offsetHeight;
                          bubble.classList.add('visible');
                        });
                      }
                    }, 100);
                  }
                } catch (e) {
                }
              }

              bridgeState.active = true;
              if (modelInfo) {
                bridgeState.contextWindow.max = modelInfo.ctx || 4096;
              }

              await window.AxelrLocal.ensureEngine(id, ({ pct, text }) => {
                const progressText = `${text} ${pct}%`;
                if (desc) desc.textContent = progressText;
                if (modelText) modelText.textContent = `${name} (${pct}%)`;
              });

              bridgeState.engineReady = true;
              if (readyIndicator) readyIndicator.hidden = false;
              if (loadingIndicator) loadingIndicator.hidden = true;
              if (modelText) modelText.textContent = name;
              const avgTps = bridgeState.performanceMetrics.averageTokensPerSecond;
              const perfText = avgTps > 0 ? ` · ~${avgTps.toFixed(1)} tps` : '';
              if (desc) desc.textContent = `${name} · on-device${perfText}`;

              A.showToast?.(`${name} ready. Local AI activated.`, 'success', { duration: 3000 });

              syncEngineToWindow();
              refreshLocalOption();
              bridgeState.loading = false;
              bridgeState.initialized = true;
            }, 50);
          } catch (e) {
            bridgeState.active = false;
            bridgeState.engineReady = false;
            updateModelDisplay('Axelr Flash Route', 'FLASH');
            A.showToast?.("Couldn't load that model.", 'error', { important: true });
          }
          bridgeState.loading = false;
        }
      }, 500);
    }

    window.addEventListener('load', () => {
      setTimeout(refreshLocalOption, 1000);
    });

    window.addEventListener('beforeunload', () => {
      if (bridgeState.generating) {
        localStorage.setItem('axelr_local_generation_in_progress', 'true');
      }
    });

    setInterval(() => {
      if (bridgeState.performanceMetrics.totalGenerations > 0) {
        try {
          localStorage.setItem('axelr_local_perf_cache', JSON.stringify({
            avgTps: bridgeState.performanceMetrics.averageTokensPerSecond,
            totalGen: bridgeState.performanceMetrics.totalGenerations,
            totalTokens: bridgeState.performanceMetrics.totalTokensGenerated,
          }));
        } catch (e) { }
      }

      if (A.state.currentLogId && A.state.messages && A.state.messages.length > 0) {
        try {
          localStorage.setItem('axelr_messages_' + A.state.currentLogId, JSON.stringify(A.state.messages));
          localStorage.setItem('axelr_active_session', A.state.currentLogId);
        } catch (e) {
        }
      }
    }, 3000);

    try {
      const cachedPerf = localStorage.getItem('axelr_local_perf_cache');
      if (cachedPerf) {
        const perf = JSON.parse(cachedPerf);
        bridgeState.performanceMetrics.averageTokensPerSecond = perf.avgTps || 0;
        bridgeState.performanceMetrics.totalGenerations = perf.totalGen || 0;
        bridgeState.performanceMetrics.totalTokensGenerated = perf.totalTokens || 0;
      }
    } catch (e) { }

    window.AxelrLocalBridge = {
      selectLocal,
      refreshLocalOption,
      injectLocalOption,
      isActive: () => bridgeState.active,
      isGenerating: () => bridgeState.generating,
      getPerformanceStats: () => ({ ...bridgeState.performanceMetrics }),
      getContextInfo: () => ({ ...bridgeState.contextWindow }),
    };
  }

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 17 — PUBLIC API (window.AxelrLocal)
  // ═══════════════════════════════════════════════════════════════════
  window.AxelrLocal = {
    getDevice: async () => { await initSharedState(); return device; },
    getModelName: getBrowserModelName,
    getLoadedModel: async () => { await initSharedState(); return loadedId; },
    ensureEngine: async (modelId, onProgress) => { await initSharedState(); return ensureEngine(modelId, onProgress); },
    infer: async (prompt, options) => { await initSharedState(); return infer(prompt, options); },
    stop, unload, clearChat, cancelLoad,
    getBrowserModels: () => BROWSER_MODELS.map(normalizeBrowser),
    getAetherSttDelegate, pickModels,
    getServerManifest: () => serverManifest,
    isLocalPage,
    initSharedState,
    debugState: () => ({ device, loadedId, loadingId, hasEngine: !!engine, webllm: !!webllm }),
    resetLoading: () => { loadingId = null; abortLoad = null; },
    chatHistory: chatHistory,
  };

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 18 — BOOT DISPATCH
  // ═══════════════════════════════════════════════════════════════════
  function boot() {
    if (isLocalPage()) {
      initLocalPage();
    } else {
      // Workspace / any other page — pre-warm shared state and set up bridge
      setTimeout(initSharedState, 100);
      initBridge();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  // ═══════════════════════════════════════════════════════════════════
  // SECTION 19 — LOCAL LANES (v2.2) — Local only, separate from Twin.
  // Local = user-chosen models on the Local page / workspace bridge.
  // It does NOT read the Twin registry, Twin classes or Twin roster.
  // Browser GGUF (llama-arch) -> wllama. MLC models -> WebLLM (above).
  // Server/companion GGUF -> local_library.py endpoints (above).
  // Diffusion GGUF / safetensors -> companion only, never wllama.
  // STT -> Aether delegation only (Section 4), Local owns no ASR model.
  // ═══════════════════════════════════════════════════════════════════
  const LocalLanes = (() => {
    const WLLAMA_URL = 'https://esm.run/@wllama/wllama@2.3.1';
    const WLLAMA_WASM = {
      'single-thread/wllama.wasm': 'https://cdn.jsdelivr.net/npm/@wllama/wllama@2.3.1/esm/single-thread/wllama.wasm',
      'multi-thread/wllama.wasm': 'https://cdn.jsdelivr.net/npm/@wllama/wllama@2.3.1/esm/multi-thread/wllama.wasm',
    };
    let ggufEngine = null, ggufKey = null;
    // User picks a GGUF from the Local catalog: {repo, file, revision?, sha256?}
    // Download goes publisher -> wllama OPFS cache directly, resumable.
    async function loadGguf(spec, onProgress) {
      if (!spec?.repo || !spec?.file) throw new Error('local_gguf_needs_repo_and_file');
      const key = spec.repo + '/' + spec.file;
      if (ggufEngine && ggufKey === key) return ggufEngine;
      const mod = await import(WLLAMA_URL);
      const Wllama = mod.Wllama || mod.default;
      if (!Wllama) throw new Error('wllama_export_not_found');
      try { await navigator.storage?.persist?.(); } catch { }
      const engine = new Wllama(WLLAMA_WASM);
      await engine.loadModelFromHF({ repo: spec.repo, file: spec.file },
        {
          n_ctx: spec.ctx || 4096, cache_type_k: 'q8_0', cache_type_v: 'q4_0',
          progressCallback: ({ loaded, total }) => onProgress?.({ done: loaded, total })
        });
      ggufEngine = engine; ggufKey = key;
      return engine;
    }
    async function ggufChat(spec, messages, opts = {}) {
      const e = await loadGguf(spec, opts.onProgress);
      const resp = await e.createChatCompletion({
        messages,
        temperature: opts.temperature ?? 0.6, max_tokens: opts.maxTokens
      });
      return resp?.choices?.[0]?.message?.content ?? resp?.content ?? '';
    }
    async function unloadGguf() {
      try { await ggufEngine?.exit?.(); } catch { }
      ggufEngine = null; ggufKey = null;
    }
    return {
      loadGguf, ggufChat, unloadGguf,
      getLoadedGguf: () => ggufKey, getAetherSttDelegate
    };
  })();
  window.AxelrLocalLanes = LocalLanes;

  window.localGenerate = async function (prompt, history) {
    await initSharedState();
    return infer(prompt, { history: history || chatHistory });
  };

  function syncEngineToWindow() {
    window.engine = engine;
    window.AxelrLocalEngine = {
      engine: engine,
      loadedId: loadedId,
      isReady: !!engine,
      lastSync: Date.now()
    };
    if (loadedId) {
      localStorage.setItem(BROWSER_KEY, loadedId);
      localStorage.setItem('axelr_twin_selected_v3', loadedId);
    }
    if (chatHistory && chatHistory.length > 0) {
      localStorage.setItem(BROWSER_KEY + '_history', JSON.stringify(chatHistory));
      localStorage.setItem('axelr_twin_chat_history', JSON.stringify(chatHistory));
    }
  }

  syncEngineToWindow();
  setInterval(syncEngineToWindow, 1000);

  window.AxelrLocalBridgeReady = new Promise((resolve) => {
    if (window.AxelrLocalBridge) {
      resolve(window.AxelrLocalBridge);
    } else {
      const interval = setInterval(() => {
        if (window.AxelrLocalBridge) {
          clearInterval(interval);
          resolve(window.AxelrLocalBridge);
        }
      }, 100);
    }
  });

  window.addEventListener('beforeunload', () => {
    syncEngineToWindow();
  });

  window.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      syncEngineToWindow();
    }
  });

  window.AxelrTwinFallback = {
    isReady: () => !!engine && !!loadedId,
    getStatus: () => ({
      hasEngine: !!engine,
      loadedId: loadedId,
      device: device,
      browserModels: BROWSER_MODELS.length,
      fallbackAvailable: BROWSER_MODELS.filter(m => m.vram_mb <= (device?.maxBindingSizeMb || 0)).length
    }),
    triggerFallback: fallbackToBestModel,
    syncState: syncEngineToWindow,
    ensureReady: async () => {
      await initSharedState();
      if (!engine && loadedId) {
        try {
          await ensureEngine(loadedId, () => { });
        } catch {
          await fallbackToBestModel();
        }
      }
      return !!engine;
    }
  };

  window.addEventListener('axelr-twin-request', async (e) => {
    if (e.detail?.action === 'ping') {
      window.dispatchEvent(new CustomEvent('axelr-twin-response', {
        detail: { type: 'pong', source: 'local-master', hasEngine: !!engine, loadedId }
      }));
    }
    if (e.detail?.action === 'getStatus') {
      window.dispatchEvent(new CustomEvent('axelr-twin-response', {
        detail: { type: 'status', source: 'local-master', status: window.AxelrTwinFallback.getStatus() }
      }));
    }
  });

  setTimeout(() => {
    window.dispatchEvent(new CustomEvent('axelr-local-ready', {
      detail: {
        source: 'local-master',
        timestamp: Date.now(),
        hasEngine: !!engine,
        loadedId: loadedId,
        browserModels: BROWSER_MODELS.length
      }
    }));
  }, 100);

})();
};
