// js/enhancer-system.js — Axelr Prompt Enhancer (production)
// Order: backend API first (when reachable), then a real local rewrite.
// The local path restructures the prompt by intent; it never wraps the text
// in a giant template and never claims a local model ran when none did.
// Result shape matches the review modal in 70-features.js:
//   { success, enhanced, original, mode, intent, rationale,
//     scores: { original, enhanced, delta }, diff: { segments }, cache_key }
(function () {
  'use strict';
  if (window.AxelrEnhancer && window.AxelrEnhancer.__final) return;

  function apiBase() {
    return (window.Axelr && window.Axelr.API_BASE_URL) || '';
  }
  function doFetch(url, opts) {
    if (window.Axelr && typeof window.Axelr.apiFetch === 'function') {
      return window.Axelr.apiFetch(url, opts);
    }
    return fetch(url, opts);
  }

  // Scored intent detection (first-match regexes misrouted "write code" to
  // creative and "fix the design bug" to design; scoring fixes that).
  var INTENT_SIGNALS = {
    code:     [[/\b(code|function|class|api|component|bug|debug|error|implement|refactor|typescript|javascript|python|react|vue|html|css|sql)\b/gi, 2], [/\b(build|create|make)\b[^.]{0,40}\b(app|website|page|script|program)\b/gi, 2]],
    data:     [[/\b(data|dataset|csv|excel|statistics|analytics|chart|graph|plot|sql query|pivot)\b/gi, 2], [/\banaly[sz]e\b/gi, 1]],
    design:   [[/\b(design|ui|ux|interface|mockup|wireframe|layout|figma|landing page|logo|color palette)\b/gi, 2]],
    creative: [[/\b(story|poem|novel|script|blog|article|essay|song|lyrics|character)\b/gi, 2], [/\bwrite\b/gi, 1]],
    research: [[/\b(research|explain|overview|history|compare|difference between|how does|why does|what is)\b/gi, 2]],
    plan:     [[/\b(plan|roadmap|strategy|schedule|timeline|milestone|business plan|marketing)\b/gi, 2]],
    math:     [[/\b(calculate|equation|formula|solve|probability|integral|derivative)\b/gi, 2], [/\d+\s*[+\-*/^=]\s*\d+/g, 2]],
    write:    [[/\b(email|letter|resume|cv|cover letter|documentation|guide|tutorial|summary|summarize)\b/gi, 2]],
  };

  function detectIntent(text) {
    var best = 'core', bestScore = 0;
    Object.keys(INTENT_SIGNALS).forEach(function (intent) {
      var score = 0;
      INTENT_SIGNALS[intent].forEach(function (pair) {
        var m = String(text).match(pair[0]);
        if (m) score += m.length * pair[1];
      });
      if (score > bestScore) { bestScore = score; best = intent; }
    });
    return best;
  }

  var RECIPES = {
    code: {
      role: 'You are a senior software engineer.',
      requirements: [
        'Give complete, runnable code, not fragments or pseudocode.',
        'State assumptions briefly, then the code, then how to run or test it.',
        'Handle the obvious edge cases and errors; do not invent APIs that do not exist.',
      ],
      output: 'Output: short approach, code block(s) with language tags, then usage notes.',
    },
    data: {
      role: 'You are a data analyst.',
      requirements: [
        'Show the method and the numbers behind every claim; do not guess values.',
        'Call out data quality issues, missing values and outliers if present.',
        'End with the decision-relevant takeaways, ranked by impact.',
      ],
      output: 'Output: key findings first, supporting analysis, then recommended next steps.',
    },
    design: {
      role: 'You are a senior product designer.',
      requirements: [
        'Specify layout, hierarchy, spacing, type scale and color with exact values.',
        'Cover responsive behavior and accessibility (contrast, focus states, touch targets).',
        'Explain why each major choice serves the user goal.',
      ],
      output: 'Output: concept summary, detailed spec, then states and edge cases.',
    },
    creative: {
      role: 'You are a professional writer.',
      requirements: [
        'Match the requested tone and audience; show, do not summarize.',
        'Keep a consistent voice and point of view throughout.',
        'Avoid cliches and filler; every paragraph must move it forward.',
      ],
      output: 'Output: the piece itself, with no preamble about what you are about to write.',
    },
    research: {
      role: 'You are a research analyst.',
      requirements: [
        'Separate established facts from opinion and speculation, and say which is which.',
        'Give the strongest counterpoint or limitation, not only one side.',
        'Be specific: names, dates and numbers over generalities.',
      ],
      output: 'Output: direct answer first, evidence and nuance after, then open questions.',
    },
    plan: {
      role: 'You are an operations strategist.',
      requirements: [
        'Break it into phases with concrete deliverables and rough time estimates.',
        'Name dependencies, risks and the cheapest way to validate early.',
        'Prioritize ruthlessly: what to do first, what to skip.',
      ],
      output: 'Output: goal, phased plan as a checklist, risks, then first three actions.',
    },
    math: {
      role: 'You are a mathematics tutor.',
      requirements: [
        'Show each step and why it is valid; do not skip algebra.',
        'Check the final answer by substitution or estimation.',
      ],
      output: 'Output: step-by-step working, then the final answer clearly marked.',
    },
    write: {
      role: 'You are a professional editor and writer.',
      requirements: [
        'Lead with the point; cut anything that does not earn its place.',
        'Match the audience and purpose; keep sentences concrete.',
      ],
      output: 'Output: the finished text, ready to use as-is.',
    },
    core: {
      role: 'You are an expert assistant.',
      requirements: [
        'Answer the actual question directly before adding context.',
        'Be specific and practical; prefer examples over abstractions.',
        'Flag assumptions and anything you are unsure about.',
      ],
      output: 'Output: direct answer, supporting detail, then next steps if relevant.',
    },
  };

  function cleanTask(text) {
    // Preserve formatting: collapsing all whitespace destroyed code
    // blocks, lists and indentation in detailed prompts.
    var t = String(text).trim();
    if (!t) return t;
    if (!/\n/.test(t) && t.length <= 300) {
      t = t.charAt(0).toUpperCase() + t.slice(1);
      if (!/[.!?:]$/.test(t)) t += '.';
    }
    return t;
  }

  function enhanceLocally(text, intent) {
    var recipe = RECIPES[intent] || RECIPES.core;
    var words = text.trim().split(/\s+/).length;
    var rationale = [];
    var enhanced;
    if (words >= 45) {
      // Already detailed: polish lightly instead of burying it in scaffold.
      enhanced = cleanTask(text) + '\n\nRequirements:\n' +
        recipe.requirements.map(function (r) { return '- ' + r; }).join('\n') +
        '\n\n' + recipe.output;
      rationale.push('Kept your detailed wording intact and appended explicit requirements.');
    } else {
      enhanced = recipe.role + '\n\nTask: ' + cleanTask(text) +
        '\n\nRequirements:\n' +
        recipe.requirements.map(function (r) { return '- ' + r; }).join('\n') +
        '\n\n' + recipe.output;
      rationale.push('Added an expert role matched to the ' + intent + ' intent.');
      rationale.push('Turned the request into an explicit task statement.');
    }
    rationale.push('Added ' + recipe.requirements.length + ' concrete quality requirements.');
    rationale.push('Specified the output format so the answer is usable as-is.');
    return { enhanced: enhanced, rationale: rationale };
  }

  // Heuristic shape score for the review modal only — not a measured
  // quality gain. Scaffold keywords inflate the enhanced side.
  function scorePrompt(text) {
    var t = String(text || '');
    var words = t.trim() ? t.trim().split(/\s+/).length : 0;
    var specificity = Math.min(100,
      20 +
      (/\d/.test(t) ? 15 : 0) +
      (/\b(must|should|exactly|at least|maximum|minimum|format|steps?|example)\b/i.test(t) ? 20 : 0) +
      (words > 25 ? 20 : words > 10 ? 10 : 0) +
      (/[:\n-]/.test(t) ? 15 : 0) +
      (/\b(output|return|list|table|json|code)\b/i.test(t) ? 10 : 0));
    var clarity = Math.min(100,
      35 +
      (/[.!?]$/.test(t.trim()) ? 15 : 0) +
      (words >= 6 ? 20 : words >= 3 ? 10 : 0) +
      (/\b(please|help me|i want|can you)\b/i.test(t) ? -5 : 10) +
      (t.indexOf('\n') !== -1 ? 15 : 0));
    var density = Math.min(100, Math.round(30 + Math.min(50, words) + (/\d/.test(t) ? 10 : 0)));
    var overall = Math.round((specificity + clarity + density) / 3);
    return { overall: overall, clarity: clarity, specificity: specificity, density: density };
  }

  // Word-level diff for the review modal (LCS, capped for safety).
  function wordDiff(a, b) {
    var ta = String(a).split(/(\s+)/).filter(Boolean);
    var tb = String(b).split(/(\s+)/).filter(Boolean);
    if (ta.length > 350 || tb.length > 350) {
      return [{ op: 'remove', text: String(a) }, { op: 'add', text: String(b) }];
    }
    var dp = [];
    for (var i = 0; i <= ta.length; i++) dp.push(new Array(tb.length + 1).fill(0));
    for (var x = ta.length - 1; x >= 0; x--) {
      for (var y = tb.length - 1; y >= 0; y--) {
        dp[x][y] = ta[x] === tb[y] ? dp[x + 1][y + 1] + 1 : Math.max(dp[x + 1][y], dp[x][y + 1]);
      }
    }
    var segments = [];
    function push(op, text) {
      var last = segments[segments.length - 1];
      if (last && last.op === op) last.text += text;
      else segments.push({ op: op, text: text });
    }
    var i2 = 0, j2 = 0;
    while (i2 < ta.length && j2 < tb.length) {
      if (ta[i2] === tb[j2]) { push('equal', ta[i2]); i2++; j2++; }
      else if (dp[i2 + 1][j2] >= dp[i2][j2 + 1]) { push('remove', ta[i2]); i2++; }
      else { push('add', tb[j2]); j2++; }
    }
    while (i2 < ta.length) push('remove', ta[i2++]);
    while (j2 < tb.length) push('add', tb[j2++]);
    return segments;
  }

  function finalize(original, enhanced, mode, intent, rationale, extra) {
    var before = scorePrompt(original);
    var after = scorePrompt(enhanced);
    var result = {
      success: true,
      original: original,
      enhanced: enhanced,
      mode: mode,
      intent: intent,
      rationale: rationale || [],
      scores: { original: before, enhanced: after, delta: after.overall - before.overall },
      diff: { segments: wordDiff(original, enhanced) },
      cache_key: null,
    };
    if (extra) {
      if (extra.cache_key) result.cache_key = extra.cache_key;
      if (extra.scores) result.scores = extra.scores;
      if (extra.diff) result.diff = extra.diff;
      if (extra.rationale) result.rationale = extra.rationale;
    }
    return result;
  }

  var health = { at: 0, online: false, inflight: null };
  async function checkBackendHealth() {
    var base = apiBase();
    if (!base) return false;
    if (Date.now() - health.at < 30000) return health.online;
    if (health.inflight) return health.inflight; // no stale-false race
    health.inflight = (async function () {
      var timer = null;
      try {
        var controller = new AbortController();
        timer = setTimeout(function () { controller.abort(); }, 2500);
        var resp = await fetch(base + '/health', { method: 'GET', signal: controller.signal });
        health.online = resp.ok;
      } catch (_) {
        health.online = false;
      } finally {
        if (timer) clearTimeout(timer);
        health.at = Date.now();
        health.inflight = null;
      }
      return health.online;
    })();
    return health.inflight;
  }

  async function enhanceWithAPI(text, intent) {
    var workspace = 'core';
    try {
      if (window.Axelr && window.Axelr.getWorkspace) {
        workspace = window.Axelr.getWorkspace() || 'core';
      }
    } catch (_) {}
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 15000);
    var resp;
    try {
      resp = await doFetch(apiBase() + '/api/enhance-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ promptText: text, workspace: workspace }),
      });
    } finally {
      clearTimeout(timer);
    }
    if (!resp.ok) throw new Error('enhance API ' + resp.status);
    var data = await resp.json();
    if (!data || typeof data.enhanced !== 'string' || !data.enhanced.trim()) {
      throw new Error('enhance API returned no text');
    }
    return finalize(text, data.enhanced, 'api', data.intent || intent,
      data.rationale || ['Enhanced by the Axelr backend.'], data);
  }

  async function enhance(text) {
    var original = String(text || '').trim();
    if (!original) {
      return { success: false, error: 'Empty input', original: '',
        enhanced: '', mode: 'local', intent: 'core', rationale: [],
        scores: { original: scorePrompt(''), enhanced: scorePrompt(''), delta: 0 },
        diff: { segments: [] }, cache_key: null };
    }
    var intent = detectIntent(original);
    if (await checkBackendHealth()) {
      try {
        return await enhanceWithAPI(original, intent);
      } catch (e) {
        console.warn('[Axelr Enhancer] API failed, using local rewrite:', e && e.message);
        health.online = false;
      }
    }
    var local = enhanceLocally(original, intent);
    return finalize(original, local.enhanced, 'local', intent, local.rationale, null);
  }

  window.AxelrEnhancer = {
    __final: true,
    enhance: enhance,
    detectIntent: detectIntent,
    checkBackendHealth: checkBackendHealth,
    scorePrompt: scorePrompt,
  };
})();
