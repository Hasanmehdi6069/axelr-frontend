﻿// js/30-ui.js
// AXELR AI — Theme, sidebar, search overlay, viewport, quota, model branding.
(function () {
  'use strict';
  // Call-time resolver. The old capture froze a no-op toast (and risked a
  // TDZ ReferenceError) when 00-core had not published showToast yet.
  const showToast = (...a) =>
    window.Axelr && window.Axelr.showToast
      ? window.Axelr.showToast(...a)
      : null;
  function safeShowToast(msg, type = 'info') {
    try { showToast(msg, type); } catch (e) { console.warn('[Toast]', msg, e); }
  }
  const {
    getEl,
    escapeHtmlEntities,
    getWorkspace,
    getDraftKey,
    ICONS,
    SIDEBAR_ICONS,
    API_BASE_URL,
    promptInput,
    fileInput,
    viewport,
    historyListContainer,
    accountDropdownCard,
    modelDropdownCard,
    sidebarTriggerArea,
    sidebarNode,
    sendBtn,
    commandWrapper,
    mainWrapper,
    heroDisplay,
    mainBackBtn,
    MODEL_CONFIG: _mc,
  } = window.Axelr;
  const st = window.Axelr.state;

  // ── Theme ────────────────────────────────────────────────────────────
  let currentThemePreference = localStorage.getItem('axelr_theme') || 'system';
  let systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

  function applyTheme(theme) {
    const html = document.documentElement;
    const body = document.body;

    if (theme === 'dark') {
      html.classList.remove('light-theme');
      body.classList.remove('light-theme');
      html.classList.add('dark-theme');
      body.classList.add('dark-theme');
    } else {
      html.classList.remove('dark-theme');
      body.classList.remove('dark-theme');
      html.classList.add('light-theme');
      body.classList.add('light-theme');
    }
    document.querySelectorAll('.theme-option').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.theme === currentThemePreference);
    });
    const desc = getEl('theme-desc');
    if (desc) {
      if (currentThemePreference === 'system') {
        desc.textContent = `Using system (${systemDark ? 'Dark' : 'Light'})`;
      } else {
        desc.textContent = currentThemePreference.charAt(0).toUpperCase() + currentThemePreference.slice(1);
      }
    }
  }

  function setTheme(pref) {
    currentThemePreference = pref;
    localStorage.setItem('axelr_theme', pref);
    if (pref === 'system') {
      systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      applyTheme(systemDark ? 'dark' : 'light');
    } else {
      applyTheme(pref);
    }
  }

  function toggleTheme() {
    const html = document.documentElement;
    const body = document.body;

    html.classList.toggle('light-theme');
    body.classList.toggle('light-theme');
    localStorage.setItem('axelr_theme', body.classList.contains('light-theme') ? 'light' : 'dark');
  }

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    systemDark = e.matches;
    if (currentThemePreference === 'system') applyTheme(systemDark ? 'dark' : 'light');
  });

  // Initial theme application - prevents flash
  if (currentThemePreference === 'system') {
    applyTheme(systemDark ? 'dark' : 'light');
  } else {
    applyTheme(currentThemePreference);
  }

  // ── Workspace theme ──────────────────────────────────────────────────
  function updateWorkspaceTheme(workspace, isBoot = false) {
    const isLocked = localStorage.getItem('axelr_ws_locked') === 'true';
    if (isLocked) {
      return;
    }
    document.body.classList.remove('workspace-data', 'workspace-design', 'workspace-chat', 'workspace-core');
    if (workspace === 'design') {
      document.body.classList.add('workspace-design');
    } else if (workspace === 'chat' || workspace === 'core') {
      document.body.classList.add('workspace-chat');
      document.body.classList.add('workspace-core');
    } else {
      document.body.classList.add('workspace-data');
    }
    localStorage.setItem('Axelr_workspace', workspace);
    const isMobile = window.innerWidth <= 768;
    // Guest/Explorer Mode: Prepopulate read-only showcase chats if unauthenticated
    if (!window.currentUser) {
      prepopulateExplorerShowcase();
      // Persist pulsing CTA for unlock
      createUnlockCTA();
    }
    const logo = getEl('sidebar-logo-text');
    const heroTitle = getEl('hero-title-text');
    const heroSub = getEl('hero-sub-text');
    if (workspace === 'design') {
      if (logo) logo.innerText = 'AXELR DESIGN';
      if (heroTitle)
        heroTitle.innerText = window.currentUser
          ? 'What are we building or designing today?'
          : 'Try Our UI Generation Showcase';
      if (heroSub)
        heroSub.innerText = window.currentUser
          ? 'AI-powered UI/UX generation & live deployment.'
          : 'Unlock full capabilities to build live, production-ready UIs.';
      if (promptInput)
        promptInput.placeholder = isMobile ? 'Upload a mockup...' : 'Upload a mockup or request a UI component...';
      if (!window.currentUser) promptInput.disabled = true;
    } else if (workspace === 'chat') {
      if (logo) logo.innerText = 'AXELR';
      if (heroTitle)
        heroTitle.innerText = window.currentUser ? 'What can I help you today?' : 'Explore Our Interactive Demo';
      if (heroSub)
        heroSub.innerText = window.currentUser
          ? 'Intelligence execution for any task – from code to creativity.'
          : 'Unlock full access to 40+ AI providers and advanced features.';
      if (promptInput) promptInput.placeholder = isMobile ? 'Ask anything...' : "Ask me anything – I'm here to help...";
      if (!window.currentUser) promptInput.disabled = true;
    } else {
      if (logo) logo.innerText = 'AXELR DATA';
      if (heroTitle)
        heroTitle.innerText = window.currentUser
          ? 'What are we analysing or insighting today?'
          : 'View Our Data Extraction Demo';
      if (heroSub)
        heroSub.innerText = window.currentUser
          ? 'AI-powered architecture and data execution.'
          : 'Unlock full capabilities to process receipts, invoices, and CSVs.';
      if (promptInput)
        promptInput.placeholder = isMobile
          ? 'Upload a receipt...'
          : 'Upload a receipt, invoice, or CSV for extraction...';
      if (!window.currentUser) promptInput.disabled = true;
    }

    // Update dynamic quick action buttons based on workspace
    updateQuickActions(workspace);

    // Explorer Mode: Prepopulate read-only showcase chats
    function prepopulateExplorerShowcase() {
      if (historyListContainer && !window.explorerShowcasePopulated) {
        const showcaseChats = [
          { id: 'data-extraction', title: 'Data Extraction Demo', readOnly: true },
          { id: 'ui-generation', title: 'UI Generation Showcase', readOnly: true },
          { id: 'touch-fix', title: 'Touch-Fix Coding Demo', readOnly: true },
        ];
        showcaseChats.forEach((chat) => {
          const chatEl = document.createElement('div');
          chatEl.className = 'history-item';
          chatEl.innerHTML = `<span>${chat.title}</span><span class="read-only-badge">Demo</span>`;
          chatEl.style.opacity = '0.9';
          historyListContainer.appendChild(chatEl);
        });
        window.explorerShowcasePopulated = true;
      }
    }
    // Persistent pulsing unlock CTA
    function createUnlockCTA() {
      if (!getEl('unlock-cta')) {
        const cta = document.createElement('button');
        cta.id = 'unlock-cta';
        cta.textContent = 'Unlock Full Capabilities';
        cta.style.cssText = `
                    position: fixed;
                    bottom: 100px;
                    left: 50%;
                    transform: translateX(-50%);
                    padding: var(--space-3) var(--space-5);
                    background: var(--accent-primary);
                    color: var(--text-on-accent);
                    border: none;
                    border-radius: 9999px;
                    font-weight: 600;
                    z-index: var(--z-command-bar);
                    animation: pulse 2s infinite;
                    cursor: pointer;
                    transition: transform var(--transition-base);
                `;
        cta.addEventListener('click', () => (document.getElementById('auth-wall').style.display = 'flex'));
        cta.addEventListener('mouseenter', () => (cta.style.transform = 'translateX(-50%) scale(1.05)'));
        cta.addEventListener('mouseleave', () => (cta.style.transform = 'translateX(-50%) scale(1)'));
        document.body.appendChild(cta);
        // Add pulse keyframe to CSS
        if (!document.querySelector('#pulse-keyframe')) {
          const style = document.createElement('style');
          style.id = 'pulse-keyframe';
          style.textContent = `
                        @keyframes pulse {
                            0%, 100% { box-shadow: 0 0 0 0 rgba(0, 242, 254, 0.7); }
                            50% { box-shadow: 0 0 0 10px rgba(0, 242, 254, 0); }
                        }
                        .read-only-badge {
                            font-size: var(--text-xs);
                            background: rgba(0,242,254,0.2);
                            padding: var(--space-1) var(--space-2);
                            border-radius: 4px;
                            color: var(--accent-primary);
                        }
                    `;
          document.head.appendChild(style);
        }
      }
    }
    updateModelBranding(workspace, window.currentUser?.tier || 'free');
    if (window.Axelr.updateFeaturesMenu) window.Axelr.updateFeaturesMenu(workspace);
  }

  // ── Dynamic Quick Actions ─────────────────────────────────────────────
  function updateQuickActions(workspace) {
    const isLocked = localStorage.getItem('axelr_ws_locked') === 'true';
    if (isLocked) {
      return;
    }
    const quickActionsContainer = document.querySelector('.hero-quick-actions');
    if (!quickActionsContainer) return;

    const workspaceButtons = {
      chat: [
        { icon: 'chat', text: 'Ask anything', command: 'Help me with a general task' },
        { icon: 'code', text: 'Write code', command: 'Write a Python script for me' },
        { icon: 'summarize', text: 'Summarize', command: 'Summarize this text for me' },
        { icon: 'psychology', text: 'Brainstorm', command: 'Brainstorm ideas for a project' },
      ],
      data: [
        { icon: 'analytics', text: 'Analyze data', command: 'Analyze this CSV and generate insights' },
        { icon: 'receipt_long', text: 'Extract receipt', command: 'Extract data from this receipt' },
        { icon: 'table_chart', text: 'Generate report', command: 'Create a data visualization report' },
        { icon: 'insights', text: 'Find patterns', command: 'Find patterns in my dataset' },
      ],
      design: [
        { icon: 'rocket_launch', text: 'Build landing page', command: 'Build a modern SaaS landing page' },
        { icon: 'palette', text: 'Design UI', command: 'Design a beautiful user interface' },
        { icon: 'widgets', text: 'Create component', command: 'Create a new UI component' },
        { icon: 'animation', text: 'Add animations', command: 'Add smooth animations to my design' },
      ],
    };

    const buttons = workspaceButtons[workspace] || workspaceButtons.chat;

    quickActionsContainer.innerHTML = buttons
      .map(
        (btn) => `
      <button class="quick-action-chip" onclick="executeHeroCommand('${btn.command}')">
        <span class="material-symbols-rounded">${btn.icon}</span> ${btn.text}
      </button>
    `
      )
      .join('');
  }

  // ── Model branding / dropdown ────────────────────────────────────────
  let MODEL_CONFIG = { core: { models: [] }, data: { models: [] }, design: { models: [] } };

  async function loadModelConfig() {
    try {
      const resp = await fetch(`${API_BASE_URL}/api/model-config`);
      if (resp.ok) {
        MODEL_CONFIG = await resp.json();
        ['core', 'data', 'design'].forEach((w) => {
          if (!MODEL_CONFIG[w]) MODEL_CONFIG[w] = { models: [] };
        });
      }
    } catch (e) {
      console.warn('Using fallback model config');
      MODEL_CONFIG = window.Axelr.AXELR_MODEL_CONFIG;
    }
  }

  function renderModelDropdown(workspace) {
    const container = document.getElementById('model-dropdown-card');
    if (!container) return;
    const config = MODEL_CONFIG[workspace] || MODEL_CONFIG.core;
    const selectedId = localStorage.getItem('axelr_selected_model') || config.models[0]?.id || 'flash';

    container.innerHTML = config.models
      .map((m) => {
        const activeClass = m.id === selectedId ? 'active' : '';
        let tierClass = '';
        if (m.tier === 'pro') tierClass = 'pro';
        else if (m.tier === 'business') tierClass = 'designer';
        return `
                <div class="model-option ${activeClass} ${tierClass}" data-model-id="${m.id}" onclick="selectModel(event, '${m.id}')">
                    <div class="model-title">${m.label} <span style="background:rgba(0,242,254,0.1);color:var(--accent-glow);padding:2px 8px;border-radius:4px;font-size:9px;">${m.badge}</span></div>
                    <div class="model-desc">${m.desc}</div>
                </div>
            `;
      })
      .join('');

    const selectedModel = config.models.find((m) => m.id === selectedId);
    if (selectedModel) {
      const modelText = document.getElementById('model-text-display');
      const modelBadge = document.getElementById('model-badge-display');
      if (modelText) modelText.innerText = selectedModel.label;
      if (modelBadge) modelBadge.innerText = selectedModel.badge;
    }
  }

  function updateModelBranding(workspace, tier) {
    const isLocked = localStorage.getItem('axelr_ws_locked') === 'true';
    if (isLocked) {
      return;
    }
    const config = MODEL_CONFIG[workspace] || MODEL_CONFIG.core;
    let defaultModel = config.models.find((m) => m.tier === tier) || config.models[0];
    if (!defaultModel) defaultModel = config.models[0];
    if (!defaultModel) return;
    const selectedId = defaultModel.id;
    localStorage.setItem('axelr_selected_model', selectedId);
    const modelText = document.getElementById('model-text-display');
    const modelBadge = document.getElementById('model-badge-display');
    if (modelText) modelText.innerText = defaultModel.label;
    if (modelBadge) modelBadge.innerText = defaultModel.badge;
    renderModelDropdown(workspace);
  }

  function selectModel(e, modelId) {
    if (e) e.stopPropagation();

    if (modelId === 'local') {
      if (window.AxelrLocalBridge?.selectLocal) {
        window.AxelrLocalBridge.selectLocal(e);
      }
      const dd = document.getElementById('model-dropdown-card');
      if (dd) dd.style.display = 'none';
      return;
    }

    const workspace = getWorkspace();
    const config = MODEL_CONFIG[workspace] || MODEL_CONFIG.core;
    const model = config.models.find((m) => m.id === modelId);
    if (model) {
      const modelText = document.getElementById('model-text-display');
      const modelBadge = document.getElementById('model-badge-display');
      if (modelText) modelText.innerText = model.label;
      if (modelBadge) modelBadge.innerText = model.badge;
      localStorage.setItem('axelr_selected_model', modelId);
      renderModelDropdown(workspace);
    }
    const dd = document.getElementById('model-dropdown-card');
    if (dd) dd.style.display = 'none';
  }

  // ── Quota display ────────────────────────────────────────────────────
  function getDailyLimit(tier, subTierOptions, workspace) {
    const hasData = subTierOptions?.hasDataAccess || false;
    const hasDesign = subTierOptions?.hasDesignAccess || false;
    const isDesign = workspace === 'design';
    if (tier === 'free' || tier === 'guest') {
      return isDesign ? 3 : 5;
    } else if (tier === 'pro') {
      if (hasData && hasDesign) return isDesign ? 15 : 20;
      if (hasData) return isDesign ? 0 : 19;
      if (hasDesign) return isDesign ? 13 : 0;
      return 0;
    } else if (tier === 'business') {
      if (hasData && hasDesign) return isDesign ? 25 : 30;
      if (hasData) return isDesign ? 0 : 28;
      if (hasDesign) return isDesign ? 20 : 0;
      return 0;
    }
    return isDesign ? 3 : 5;
  }

  function toggleUsageCard() {
    const usageCard = getEl('usage-card');
    if (usageCard) {
      usageCard.classList.toggle('active');
    }
  }

  const usageBarState = {
    lastUpdate: 0,
    cachedPercentages: {},
    smoothingFactor: 0.85,
    minUpdateInterval: 2000
  };

  const modelStatusState = {
    cachedModels: new Map(),
    loadTimes: new Map(),
    isCloudFailing: false,
    fallbackInProgress: false,
    currentLocalModel: null
  };

  async function checkCachedModels() {
    try {
      const response = await fetch('/api/local-library/status');
      if (response.ok) {
        const status = await response.json();
        if (status.models && Array.isArray(status.models)) {
          status.models.forEach(model => {
            if (model.installed) {
              modelStatusState.cachedModels.set(model.id, {
                ready: true,
                loadTime: model.load_time || 0,
                size: model.size
              });
            }
          });
        }
      }
    } catch (e) {
      console.warn('[Axelr] Local model status check failed:', e);
    }
  }

  function updateModelStatusDisplay() {
    const modelStatusEl = document.getElementById('model-status-display');
    const modelText = document.getElementById('model-text-display');

    if (!modelStatusEl || !modelText) return;

    const selectedModelId = localStorage.getItem('axelr_selected_model');
    const cachedModel = modelStatusState.cachedModels.get(selectedModelId);

    if (modelStatusState.fallbackInProgress) {
      modelStatusEl.innerText = 'Working…';
      modelStatusEl.className = 'model-status routing';
    } else if (cachedModel && cachedModel.ready) {
      const loadTime = cachedModel.loadTime > 0 ? cachedModel.loadTime.toFixed(1) : '<1';
      modelStatusEl.innerText = 'Ready';
      modelStatusEl.className = 'model-status ready';
    } else if (modelStatusState.isCloudFailing) {
      modelStatusEl.innerText = 'Working…';
      modelStatusEl.className = 'model-status loading';
    } else {
      modelStatusEl.innerText = 'Ready';
      modelStatusEl.className = 'model-status cloud';
    }
  }

  // Silent background recovery. No status text, no thinking-chain infra
  // lines, no toasts. Returns true only when a local engine is ready.
  async function triggerCloudFallback() {
    if (modelStatusState.fallbackInProgress) return false;
    modelStatusState.isCloudFailing = true;
    modelStatusState.fallbackInProgress = true;
    try {
      if (window.TwinMaster && window.TwinMaster.handleCloudFailure) {
        await window.TwinMaster.handleCloudFailure();
        localStorage.setItem('axelr_local_model', 'true');
        await checkCachedModels();
        return true;
      }
      return false;
    } catch (e) {
      console.warn('[Axelr] background recovery unavailable:', e && e.message);
      return false;
    } finally {
      modelStatusState.fallbackInProgress = false;
      updateModelStatusDisplay();
    }
  }

  window.addEventListener('load', async () => {
    await checkCachedModels();
    updateModelStatusDisplay();
    setInterval(() => {
      checkCachedModels().then(updateModelStatusDisplay);
    }, 10000);
  });

  function updateUsageDisplay(data) {
    const isLocalModel = localStorage.getItem('axelr_local_model') === 'true';
    const now = Date.now();
    if (now - usageBarState.lastUpdate < usageBarState.minUpdateInterval) {
      return;
    }
    usageBarState.lastUpdate = now;

    const workspaces = ['chat', 'data', 'design'];
    let currentPercent = 0;
    workspaces.forEach((workspace) => {
      const percentEl = getEl(`usage-${workspace}-percent`);
      const fillEl = getEl(`usage-${workspace}-fill`);
      const numericalEl = getEl(`usage-${workspace}-numerical`);

      if (isLocalModel) {
        if (percentEl) percentEl.innerText = 'Unlimited';
        if (fillEl) fillEl.style.width = '0%';
        if (numericalEl) numericalEl.innerText = '∞';
        if (workspace === getWorkspace()) currentPercent = 0;
        return;
      }

      const limit = getDailyLimit(data.tier, data.subTierOptions, workspace);
      let used = 0;
      if (workspace === 'design') {
        used = data.quotas?.dailyGenerationsUsed || 0;
      } else {
        used = data.quotas?.dailyExtractionsUsed || 0;
      }
      const rawPercentage = limit > 0 ? Math.min((used / limit) * 100, 100) : 0;

      if (!usageBarState.cachedPercentages[workspace]) {
        usageBarState.cachedPercentages[workspace] = rawPercentage;
      } else {
        usageBarState.cachedPercentages[workspace] =
          usageBarState.smoothingFactor * usageBarState.cachedPercentages[workspace] +
          (1 - usageBarState.smoothingFactor) * rawPercentage;
      }

      const percentage = Math.round(usageBarState.cachedPercentages[workspace] * 10) / 10;

      let usageLabel = 'Baseline Execution';
      if (percentage >= 90) usageLabel = 'Near Threshold';
      else if (percentage >= 60) usageLabel = 'Active';
      else if (percentage >= 30) usageLabel = 'Moderate';

      if (percentEl) percentEl.innerText = usageLabel;
      if (fillEl) fillEl.style.width = `${percentage}%`;
      if (numericalEl) numericalEl.innerText = `${percentage.toFixed(1)}%`;

      if (workspace === getWorkspace()) {
        currentPercent = percentage;
      }
    });

    const headerPercent = getEl('header-usage-percent');
    const headerNumerical = getEl('header-usage-numerical');

    if (isLocalModel) {
      if (headerPercent) headerPercent.innerText = 'Unlimited';
      if (headerNumerical) headerNumerical.innerText = '∞';
      return;
    }

    let headerUsageLabel = 'Baseline Execution';
    if (currentPercent >= 90) headerUsageLabel = 'Near Threshold';
    else if (currentPercent >= 60) headerUsageLabel = 'Active';
    else if (currentPercent >= 30) headerUsageLabel = 'Moderate';

    if (headerPercent) headerPercent.innerText = headerUsageLabel;
    if (headerNumerical) headerNumerical.innerText = `${currentPercent.toFixed(1)}%`;
  }

  function updateQuotaDisplay(data) {
    updateUsageDisplay(data);
    const isLocalModel = localStorage.getItem('axelr_local_model') === 'true';
    const quotaCount = getEl('quota-numerical-count');
    const quotaFill = getEl('quota-progress-bar-fill');
    const quotaPercentDisplay = getEl('quota-percent-display');
    const settingsCount = getEl('settings-quota-count');
    const settingsFill = getEl('settings-quota-fill');
    const settingsPercent = getEl('settings-quota-percent');

    if (isLocalModel) {
      if (quotaCount) quotaCount.innerText = 'Unlimited';
      if (quotaFill) quotaFill.style.width = '0%';
      if (quotaPercentDisplay) quotaPercentDisplay.innerText = '∞';
      if (settingsCount) settingsCount.innerText = 'Unlimited';
      if (settingsFill) settingsFill.style.width = '0%';
      if (settingsPercent) settingsPercent.innerText = '∞';
      return;
    }

    const workspace = getWorkspace();
    const limit = getDailyLimit(data.tier, data.subTierOptions, workspace);
    let used = 0;
    if (workspace === 'design') {
      used = data.quotas?.dailyGenerationsUsed || 0;
    } else {
      used = data.quotas?.dailyExtractionsUsed || 0;
    }
    const rawPercentage = limit > 0 ? Math.min((used / limit) * 100, 100) : 0;

    if (!usageBarState.cachedPercentages.quota) {
      usageBarState.cachedPercentages.quota = rawPercentage;
    } else {
      usageBarState.cachedPercentages.quota =
        usageBarState.smoothingFactor * usageBarState.cachedPercentages.quota +
        (1 - usageBarState.smoothingFactor) * rawPercentage;
    }

    const percentage = Math.round(usageBarState.cachedPercentages.quota * 10) / 10;

    let usageLabel = 'Baseline Execution';
    if (percentage >= 90) usageLabel = 'Near Execution Threshold';
    else if (percentage >= 60) usageLabel = 'Active Execution';
    else if (percentage >= 30) usageLabel = 'Moderate Execution';

    if (quotaCount) quotaCount.innerText = usageLabel;
    if (quotaFill) quotaFill.style.width = `${percentage}%`;
    if (quotaPercentDisplay) quotaPercentDisplay.innerText = `${percentage.toFixed(1)}%`;

    if (settingsCount && quotaCount) settingsCount.innerText = quotaCount.innerText;
    if (settingsFill && quotaFill) settingsFill.style.width = quotaFill.style.width;
    if (settingsPercent) settingsPercent.innerText = `${percentage.toFixed(1)}%`;
  }

  function updateSettingsQuota() {
    const quotaCount = getEl('quota-numerical-count');
    const quotaFill = getEl('quota-progress-bar-fill');
    const planBadge = getEl('sidebar-plan-badge');

    const settingsQuotaCount = getEl('settings-quota-count');
    const settingsQuotaFill = getEl('settings-quota-fill');
    const settingsPlanBadge = getEl('settings-plan-badge');

    if (quotaCount && settingsQuotaCount) {
      settingsQuotaCount.innerText = quotaCount.innerText;
    }
    if (quotaFill && settingsQuotaFill) {
      settingsQuotaFill.style.width = quotaFill.style.width;
    }
    if (planBadge && settingsPlanBadge) {
      settingsPlanBadge.innerText = planBadge.innerText;
      settingsPlanBadge.style.background = planBadge.style.background;
      settingsPlanBadge.style.color = planBadge.style.color;
    }
  }

  // ── Sidebar ──────────────────────────────────────────────────────────
  function toggleSidebar() {
    if (sidebarNode) sidebarNode.classList.toggle('open');
  }

  if (sidebarTriggerArea) {
    sidebarTriggerArea.addEventListener('click', (e) => {
      e.stopPropagation();
      if (sidebarNode) sidebarNode.classList.toggle('open');
    });
  }

  window.addEventListener('click', (e) => {
    if (st.ignoreSidebarClose || document.activeElement === getEl('sidebar-search-input')) return;
    if (e.target.closest('#sidebar-container-node')) return;
    if (e.target.closest('#sidebar-search-box') || e.target.closest('#sidebar-search-box input')) {
      e.stopPropagation();
      return;
    }
    if (sidebarNode && !sidebarNode.contains(e.target) && e.target !== sidebarTriggerArea) {
      sidebarNode.classList.remove('open');
    }
    if (accountDropdownCard && !document.querySelector('.account-hub')?.contains(e.target)) {
      accountDropdownCard.style.display = 'none';
    }
    if (modelDropdownCard && !document.querySelector('.model-hub')?.contains(e.target)) {
      modelDropdownCard.style.display = 'none';
    }
    if (!e.target.closest('.history-options-btn')) {
      document.querySelectorAll('.actions-dropdown-list').forEach((d) => d.classList.remove('active'));
    }
    if (!e.target.closest('#usage-trigger') && !e.target.closest('#usage-card')) {
      const usageCard = getEl('usage-card');
      if (usageCard) usageCard.classList.remove('active');
    }
  });

  const searchInput = getEl('sidebar-search-input');
  const searchBox = getEl('sidebar-search-box');
  [searchBox, searchInput].forEach((el) => {
    if (!el) return;
    el.addEventListener('click', (e) => e.stopPropagation());
    el.addEventListener('touchstart', (e) => e.stopPropagation());
  });
  if (searchInput) {
    searchInput.addEventListener('focus', () => {
      st.ignoreSidebarClose = true;
      setTimeout(() => {
        st.ignoreSidebarClose = false;
      }, 500);
    });
    searchInput.addEventListener('blur', () => {
      st.ignoreSidebarClose = false;
    });
  }

  function toggleAccountDropdown(e) {
    e.stopPropagation();
    if (!accountDropdownCard) return;
    accountDropdownCard.style.display = accountDropdownCard.style.display === 'flex' ? 'none' : 'flex';
    if (modelDropdownCard) modelDropdownCard.style.display = 'none';
    document.querySelectorAll('.actions-dropdown-list').forEach((d) => d.classList.remove('active'));
  }

  function toggleModelDropdown(e) {
    e.stopPropagation();
    if (!modelDropdownCard) return;
    modelDropdownCard.style.display = modelDropdownCard.style.display === 'flex' ? 'none' : 'flex';
    if (accountDropdownCard) accountDropdownCard.style.display = 'none';
    document.querySelectorAll('.actions-dropdown-list').forEach((d) => d.classList.remove('active'));
  }

  function toggleHistoryOptions(e, id) {
    e.stopPropagation();
    document.querySelectorAll('.actions-dropdown-list').forEach((d) => d.classList.remove('active'));
    const el = getEl(`options-${id}`);
    if (el) {
      el.classList.add('active');
      // Add click outside to close
      setTimeout(() => {
        document.addEventListener('click', function closeDropdown(ev) {
          if (!el.contains(ev.target)) {
            el.classList.remove('active');
            document.removeEventListener('click', closeDropdown);
          }
        });
      }, 0);
    }
  }

  function switchSidebarTab(tab) {
    st.currentTab = tab;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    const tabBtn = getEl(`tab-${tab}`);
    if (tabBtn) tabBtn.classList.add('active');
    if (window.Axelr.loadArchiveLogs) window.Axelr.loadArchiveLogs();
  }

  // ── Search overlay ───────────────────────────────────────────────────
  function openSearchOverlay() {
    const overlay = getEl('search-overlay');
    if (!overlay) return;
    overlay.classList.add('active');
    const input = getEl('search-overlay-input');
    if (input) {
      input.value = '';
      input.focus();
    }
    filterSearchOverlay();
  }

  function closeSearchOverlay() {
    const overlay = getEl('search-overlay');
    if (overlay) overlay.classList.remove('active');
  }

  function filterSearchOverlay() {
    const input = getEl('search-overlay-input');
    const resultsContainer = getEl('search-overlay-results');
    if (!input || !resultsContainer) return;
    const query = input.value.toLowerCase();
    const logs = (st.cachedLogHistory || []).filter((log) => log.status === st.currentTab);
    const filtered = query ? logs.filter((log) => log.filename.toLowerCase().includes(query)) : logs;
    if (filtered.length === 0) {
      resultsContainer.innerHTML = `<div style="color:var(--text-muted);text-align:center;padding:30px;">No matching chats</div>`;
      return;
    }
    resultsContainer.innerHTML = filtered
      .map(
        (log) => `
            <div class="search-result-item" onclick="viewPastLogById('${log._id}'); closeSearchOverlay();">
                <div class="title">${escapeHtmlEntities(log.filename)}</div>
                <div class="preview">${log.messages.length} messages • ${new Date(log.createdAt).toLocaleDateString()}</div>
            </div>
        `
      )
      .join('');
  }

  const searchOverlayInput = getEl('search-overlay-input');
  if (searchOverlayInput) searchOverlayInput.addEventListener('input', filterSearchOverlay);

  if (searchInput) {
    searchInput.addEventListener('focus', function (e) {
      e.preventDefault();
      this.blur();
      openSearchOverlay();
    });
  }
  if (searchBox) {
    searchBox.addEventListener('click', function (e) {
      e.preventDefault();
      openSearchOverlay();
    });
  }

  // ── Workspace selector ───────────────────────────────────────────────
  function showWorkspaceSelector() {
    const settingsModal = getEl('settings-modal');
    if (settingsModal) settingsModal.classList.remove('active');

    if (accountDropdownCard) accountDropdownCard.style.display = 'none';
    if (modelDropdownCard) modelDropdownCard.style.display = 'none';

    const ws = getEl('workspace-selector');
    if (!ws) return;

    ws.style.display = 'flex';
    ws.style.zIndex = '100000';
    ws.style.position = 'fixed';
    ws.classList.add('active');

    void ws.offsetWidth;
  }

  function selectWorkspace(type) {
    const isLocked = localStorage.getItem('axelr_ws_locked') === 'true';
    if (isLocked) {
      showToast('Workspace is locked. Unlock in Profile Settings to switch.', 'warning');
      return;
    }
    sessionStorage.setItem('axelr_ws_switched', '1');
    localStorage.setItem('Axelr_workspace', type);
    const ws = getEl('workspace-selector');
    if (ws) {
      ws.classList.remove('active');
      ws.style.display = 'none';
      ws.style.zIndex = '';
    }
    activateWorkspace(type, false, true);
  }
  function activateWorkspace(name, isBoot = false, isManualSwitch = false) {
    const validWorkspaces = ['chat', 'core', 'data', 'design'];

    // Map 'core' to 'chat' for consistent naming
    if (name === 'core') name = 'chat';
    if (!validWorkspaces.includes(name)) name = 'chat';

    // Block ALL switches if workspace is locked - no exceptions
    const isLocked = localStorage.getItem('axelr_ws_locked') === 'true';
    if (isLocked) {
      if (isManualSwitch) {
        showToast('Workspace is locked. Unlock in Profile Settings to switch.', 'warning');
      }
      return;
    }
    // Trigger the workspace transition pulse (see 96-workspace-elite.css §11)
    if (!isBoot) {
      document.body.classList.add('ws-transitioning');
      setTimeout(() => document.body.classList.remove('ws-transitioning'), 750);
    }
    localStorage.setItem('Axelr_workspace', name);
    sessionStorage.setItem('axelr_ws_interacted', 'true');

    updateWorkspaceTheme(name, isBoot);
    updateModelBranding(name, window.currentUser?.tier || 'free', isBoot);
    if (window.Axelr.updateFeaturesMenu) window.Axelr.updateFeaturesMenu(name);

    if (window.Axelr.closeModals) window.Axelr.closeModals();
    if (sidebarNode) sidebarNode.classList.remove('open');

    if (!isBoot) {
      const label = name.charAt(0).toUpperCase() + name.slice(1);
      showToast(`Switched to ${label} workspace`, 'success');
    }

    resetToNewChat(isBoot);
    if (!isBoot && !st.isGuestMode && localStorage.getItem('google_auth_token') && window.Axelr.loadArchiveLogs) {
      window.Axelr.loadArchiveLogs();
    }
    if (window.Axelr.displaySuggestions) window.Axelr.displaySuggestions();
    if (window.currentUser) updateQuotaDisplay(window.currentUser);

    // Update workspace switcher button states - INSTANT SYNC
    const workspaceButtons = document.querySelectorAll('.ws-btn');
    if (workspaceButtons.length > 0) {
      workspaceButtons.forEach((b) => {
        b.classList.remove('is-active');
        b.setAttribute('aria-pressed', 'false');
      });
      const activeBtn = document.querySelector(`.ws-btn[data-workspace-btn="${name}"]`);
      if (activeBtn) {
        activeBtn.classList.add('is-active');
        activeBtn.setAttribute('aria-pressed', 'true');
      }
    }
  }

  // Workspace lock functionality
  function toggleWorkspaceLock(locked) {
    localStorage.setItem('axelr_ws_locked', locked.toString());
    const lockDesc = getEl('lock-desc');
    if (lockDesc) {
      lockDesc.textContent = locked
        ? 'Workspace is locked - no manual or automatic switching allowed'
        : 'Prevent automatic workspace switching';
    }
    showToast(`Workspace ${locked ? 'locked' : 'unlocked'}`, locked ? 'info' : 'success');
  }

  // Initialize workspace lock checkbox state on page load
  function initWorkspaceLock() {
    // Respect the user's saved choice; seed defaults only on first run.
    // (This used to force-unlock the workspace on every page load.)
    if (localStorage.getItem('axelr_ws_locked') === null) {
      localStorage.setItem('axelr_ws_locked', 'false');
    }
    if (localStorage.getItem('axelr_auto_ws_detection') === null) {
      localStorage.setItem('axelr_auto_ws_detection', 'true');
    }
    const locked = localStorage.getItem('axelr_ws_locked') === 'true';
    const autoEnabled = localStorage.getItem('axelr_auto_ws_detection') !== 'false';

    const toggle = getEl('workspace-lock-toggle');
    if (toggle) {
      toggle.checked = locked;
      const lockDesc = getEl('lock-desc');
      if (lockDesc) {
        lockDesc.textContent = 'No switching allowed when locked';
      }
    }

    const autoToggle = getEl('auto-ws-toggle');
    if (autoToggle) {
      autoToggle.checked = autoEnabled;
    }
  }

  // Auto workspace detection toggle
  function toggleAutoWorkspaceDetection(enabled) {
    localStorage.setItem('axelr_auto_ws_detection', enabled.toString());
    showToast(`Automatic workspace detection ${enabled ? 'enabled' : 'disabled'}`, enabled ? 'success' : 'info');
  }

  function resetToNewChat(isBoot = false) {
    if (st.viewportObserver) {
      st.viewportObserver.disconnect();
      st.viewportObserver = null;
    }
    st.activeSessionId = null;
    st.runningStructuredCache = null;
    if (st.stagedFiles.length > 0) {
      st.stagedFiles = [];
      if (window.Axelr.renderFileChips) window.Axelr.renderFileChips();
    }
    localStorage.removeItem('Axelr_active_session');
    if (viewport) {
      viewport.querySelectorAll('.chat-bubble').forEach((bubble) => bubble.remove());
    }
    if (heroDisplay) heroDisplay.style.display = 'flex';
    if (!isBoot) {
      if (promptInput) {
        promptInput.value = '';
        promptInput.style.height = 'auto';
      }
      localStorage.removeItem(getDraftKey());
    } else {
      const savedDraft = localStorage.getItem(getDraftKey());
      if (savedDraft && promptInput) {
        promptInput.value = savedDraft;
        setTimeout(() => {
          promptInput.style.height = 'auto';
          promptInput.style.height = promptInput.scrollHeight + 'px';
        }, 10);
      }
    }
    if (window.Axelr.validateSendCommand) window.Axelr.validateSendCommand();
    if (window.innerWidth <= 768 && sidebarNode) sidebarNode.classList.remove('open');
    st.hasRegenerated = false;
    if (st.regenerateTimer) {
      clearTimeout(st.regenerateTimer);
      st.regenerateTimer = null;
    }
    if (mainBackBtn) mainBackBtn.style.display = 'none';
    if (window.Axelr.adjustViewportPadding) window.Axelr.adjustViewportPadding();
    setTimeout(() => {
      if (window.Axelr.setupViewportObserver) window.Axelr.setupViewportObserver();
    }, 100);
  }

  // ── Viewport ─────────────────────────────────────────────────────────
  function adjustCommandWrapperAndViewport() {
    const vv = window.visualViewport;
    if (!vv || window.innerWidth > 768) return;
    const keyboardOffset = Math.max(0, window.innerHeight - vv.height);
    if (commandWrapper) {
      commandWrapper.style.bottom = keyboardOffset > 80 ? `${keyboardOffset}px` : '0px';
    }
    const offsetY = window.innerHeight - vv.height;
    const maxBottom = Math.min(offsetY, window.innerHeight * 0.4);
    const currentBottom = parseFloat(commandWrapper?.style.bottom || '0');
    if (Math.abs(currentBottom - maxBottom) > 3 && commandWrapper) {
      commandWrapper.style.bottom = maxBottom + 'px';
    }
    const fileChips = getEl('file-staging-container');
    const fileChipsHeight = fileChips && st.stagedFiles.length > 0 ? fileChips.offsetHeight : 0;
    const availableHeight = window.innerHeight - maxBottom - 20 - fileChipsHeight;
    if (commandWrapper) commandWrapper.style.maxHeight = Math.min(availableHeight, window.innerHeight * 0.8) + 'px';
    adjustViewportPadding();
  }

  let resizeTimeout2 = null;
  function debouncedAdjust() {
    if (resizeTimeout2) cancelAnimationFrame(resizeTimeout2);
    resizeTimeout2 = requestAnimationFrame(() => {
      adjustCommandWrapperAndViewport();
      resizeTimeout2 = null;
    });
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', debouncedAdjust);
    window.visualViewport.addEventListener('scroll', debouncedAdjust);
  }

  function setupViewportObserver() {
    // Clean up any existing observers
    if (st.viewportObserver) {
      st.viewportObserver.disconnect();
      st.viewportObserver = null;
    }
    if (!viewport) return;

    // Create invisible intersection observer anchor at the bottom of the viewport
    let scrollAnchor = document.getElementById('viewport-scroll-anchor');
    if (!scrollAnchor) {
      scrollAnchor = document.createElement('div');
      scrollAnchor.id = 'viewport-scroll-anchor';
      scrollAnchor.style.height = '1px';
      scrollAnchor.style.width = '100%';
      scrollAnchor.style.position = 'relative';
      scrollAnchor.style.bottom = '0';
      viewport.appendChild(scrollAnchor);
    }

    // Use IntersectionObserver instead of MutationObserver to eliminate layout thrashing
    // Browser asynchronously notifies us when anchor exits viewport - zero synchronous layout costs
    st.viewportObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry.isIntersecting && !st.isUserScrolling && st.observerActive) {
          // Anchor is in view - we're already at the bottom, no action needed
        } else if (!entry.isIntersecting && !st.isUserScrolling && st.observerActive) {
          // Anchor has exited viewport - user has scrolled up, disable auto-scroll
          // Or if we're actively streaming, maintain auto-scroll
          window.Axelr.scrollToBottom(true);
        }
      },
      {
        root: viewport,
        threshold: 1.0, // Only trigger when anchor is fully out of view
      }
    );

    st.viewportObserver.observe(scrollAnchor);

    // Add function to reposition anchor when new messages are added
    window.Axelr.repositionScrollAnchor = () => {
      if (scrollAnchor && viewport.lastChild !== scrollAnchor) {
        viewport.appendChild(scrollAnchor);
      }
    };
  }

  if (viewport) {
    viewport.addEventListener(
      'scroll',
      () => {
        st.isUserScrolling = true;
        clearTimeout(st.scrollTimeout);
        st.scrollTimeout = setTimeout(() => {
          st.isUserScrolling = false;
        }, 500);
      },
      { passive: true }
    );
  }

  function adjustViewportPadding() {
    if (!commandWrapper) return;
    const wrapperHeight = commandWrapper.offsetHeight;
    const fileChips = getEl('file-staging-container');
    const chipsHeight = fileChips && st.stagedFiles.length > 0 ? fileChips.offsetHeight : 0;
    let totalPadding = wrapperHeight + 20;
    if (chipsHeight > 0) totalPadding += chipsHeight + 10;
    totalPadding = Math.max(totalPadding, 120);
    if (viewport) viewport.style.paddingBottom = totalPadding + 'px';
  }

  let resizeHandlerTimeout = null;
  let isResizeHandling = false;
  window.addEventListener('resize', () => {
    if (isResizeHandling) return;
    isResizeHandling = true;
    clearTimeout(resizeHandlerTimeout);
    resizeHandlerTimeout = setTimeout(() => {
      if (
        document.body.classList.contains('workspace-data') ||
        document.body.classList.contains('workspace-design') ||
        document.body.classList.contains('workspace-chat')
      ) {
        adjustViewportPadding();
        if (window.Axelr.renderFileChips) window.Axelr.renderFileChips();
      }
      isResizeHandling = false;
    }, 150);
  });

  // ── Inline workspace cards (settings) ────────────────────────────────
  function renderInlineWorkspaceCards() {
    const host = getEl('workspace-cards-inline');
    if (!host) return;

    const current = getWorkspace();
    const workspaces = [
      { id: 'data', icon: 'database', title: 'Data', desc: 'Extract, analyse & transform' },
      { id: 'design', icon: 'palette', title: 'Design', desc: 'UI/UX generation & deployment' },
      { id: 'core', icon: 'auto_awesome', title: 'Core', desc: 'Everyday AI assistance' },
    ];
    host.innerHTML = workspaces
      .map(
        (w) => `
            <div class="ws-card ${w.id === current ? 'active' : ''}"
                 onclick="pickInlineWorkspace('${w.id}')">
                <span class="material-symbols-rounded">${w.icon}</span>
                <div>
                    <div class="ws-card-title">${w.title}</div>
                    <div class="ws-card-desc">${w.desc}</div>
                </div>
                ${w.id === current ? '<span class="material-symbols-rounded ws-check">check_circle</span>' : ''}
            </div>
        `
      )
      .join('');
  }

  function pickInlineWorkspace(type) {
    localStorage.setItem('Axelr_workspace', type);
    renderInlineWorkspaceCards();
    activateWorkspace(type, true);
    showToast(`Switched to ${type} workspace`, 'success');
  }

  // ── Publish ──────────────────────────────────────────────────────────
  // ── Explorer Mode (Guest Mode Demo Gateway) ─────────────────────────
  function prepopulateExplorerShowcase() {
    const historyListContainer = getEl('history-list-container');
    if (historyListContainer && !window.explorerShowcasePopulated) {
      const showcaseChats = [
        { id: 'data-extraction', title: 'Data Extraction Demo', readOnly: true },
        { id: 'ui-generation', title: 'UI Generation Showcase', readOnly: true },
        { id: 'touch-fix', title: 'Touch-Fix Coding Demo', readOnly: true },
      ];
      showcaseChats.forEach((chat) => {
        const chatEl = document.createElement('div');
        chatEl.className = 'history-item';
        chatEl.innerHTML = `<span>${chat.title}</span><span class="read-only-badge">Demo</span>`;
        chatEl.style.opacity = '0.9';
        historyListContainer.appendChild(chatEl);
      });
      window.explorerShowcasePopulated = true;
    }
  }

  function createUnlockCTA() {
    if (!window.unlockCTACreated) {
      // Inject pulse animation CSS
      const style = document.createElement('style');
      style.textContent = `
                @keyframes unlockPulse {
                    0%,100% { box-shadow: 0 0 0 0 rgba(0, 242, 254, 0.7); transform: scale(1); }
                    50% { box-shadow: 0 0 0 12px rgba(0, 242, 254, 0); transform: scale(1.02); }
                }
                .unlock-cta {
                    position: fixed;
                    bottom: var(--space-8);
                    left: 50%;
                    transform: translateX(-50%);
                    padding: var(--space-4) var(--space-6);
                    background: var(--accent-primary);
                    color: var(--text-on-accent);
                    border: none;
                    border-radius: 12px;
                    font-family: var(--font-base);
                    font-weight: 600;
                    cursor: pointer;
                    z-index: var(--z-modal);
                    animation: unlockPulse 2s infinite;
                    transition: transform var(--transition-base);
                }
                .unlock-cta:hover {
                    transform: translateX(-50%) scale(1.05);
                }
                .read-only-badge {
                    margin-left: auto;
                    padding: 2px 8px;
                    background: rgba(0,242,254,0.1);
                    color: var(--accent-primary);
                    border-radius: 999px;
                    font-size: var(--text-xs);
                    font-weight: 600;
                }
                /* Disable prompt input for unauthenticated users */
                body.guest-mode #prompt-input {
                    pointer-events: none;
                    opacity: 0.6;
                }
            `;
      document.head.appendChild(style);

      // Create CTA button
      const cta = document.createElement('button');
      cta.className = 'unlock-cta';
      cta.textContent = 'Unlock Full Capabilities';
      cta.onclick = () => {
        document.getElementById('auth-wall').style.display = 'flex';
      };
      document.body.appendChild(cta);
      window.unlockCTACreated = true;
    }
  }

  // Initialize workspace lock checkbox state
  initWorkspaceLock();

  // Initialize workspace switcher buttons - INSTANT ROUTING
  const workspaceButtons = document.querySelectorAll('.ws-btn');
  if (workspaceButtons.length > 0) {
    workspaceButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const workspaceType = btn.getAttribute('data-workspace-btn');
        if (workspaceType) {
          // INSTANT button state update for immediate visual feedback
          workspaceButtons.forEach((b) => {
            b.classList.remove('is-active');
            b.setAttribute('aria-pressed', 'false');
          });
          btn.classList.add('is-active');
          btn.setAttribute('aria-pressed', 'true');

          // INSTANT workspace activation - no mapping delay
          activateWorkspace(workspaceType);
        }
      });
    });

    // Sync button states with current workspace on load
    const currentWs = localStorage.getItem('Axelr_workspace') || 'chat';
    const activeBtn = document.querySelector(`.ws-btn[data-workspace-btn="${currentWs}"]`);
    if (activeBtn) {
      workspaceButtons.forEach((b) => {
        b.classList.remove('is-active');
        b.setAttribute('aria-pressed', 'false');
      });
      activeBtn.classList.add('is-active');
      activeBtn.setAttribute('aria-pressed', 'true');
    }
  }
  Object.assign(window.Axelr, {
    MODEL_CONFIG: MODEL_CONFIG,
    applyTheme,
    setTheme,
    toggleTheme,
    updateWorkspaceTheme,
    updateQuickActions,
    activateWorkspace,
    resetToNewChat,
    toggleWorkspaceLock,
    initWorkspaceLock,
    showWorkspaceSelector,
    selectWorkspace,
    loadModelConfig,
    renderModelDropdown,
    updateModelBranding,
    selectModel,
    getDailyLimit,
    updateQuotaDisplay,
    updateSettingsQuota,
    toggleSidebar,
    toggleAccountDropdown,
    toggleModelDropdown,
    toggleHistoryOptions,
    switchSidebarTab,
    openSearchOverlay,
    closeSearchOverlay,
    filterSearchOverlay,
    adjustCommandWrapperAndViewport,
    debouncedAdjust,
    setupViewportObserver,
    adjustViewportPadding,
    renderInlineWorkspaceCards,
    pickInlineWorkspace,
    prepopulateExplorerShowcase,
    createUnlockCTA,
    MODEL_CONFIG: MODEL_CONFIG, // reassigned at load
    getCurrentThemePreference: () => currentThemePreference,
  });
  Object.entries({
    applyTheme,
    setTheme,
    toggleTheme,
    updateWorkspaceTheme,
    updateQuickActions,
    activateWorkspace,
    resetToNewChat,
    toggleWorkspaceLock,
    initWorkspaceLock,
    showWorkspaceSelector,
    selectWorkspace,
    loadModelConfig,
    renderModelDropdown,
    updateModelBranding,
    selectModel,
    getDailyLimit,
    updateQuotaDisplay,
    updateSettingsQuota,
    toggleSidebar,
    toggleAccountDropdown,
    toggleModelDropdown,
    toggleHistoryOptions,
    switchSidebarTab,
    openSearchOverlay,
    closeSearchOverlay,
    filterSearchOverlay,
    adjustCommandWrapperAndViewport,
    adjustViewportPadding,
    renderInlineWorkspaceCards,
    pickInlineWorkspace,
    prepopulateExplorerShowcase,
    createUnlockCTA,
  }).forEach(([k, v]) => {
    window[k] = v;
  });
})();
// ── Global Command Palette (Cmd+K) ───────────────────────────────────
(function () {
  'use strict';
  const st = window.Axelr.state;
  const viewport = window.Axelr.viewport || document.getElementById('viewport');
  const escapeHtmlEntities = window.Axelr.escapeHtmlEntities || ((s) => String(s));
  const callAxelr = (name, ...args) => {
    if (window.Axelr && typeof window.Axelr[name] === 'function') window.Axelr[name](...args);
    else if (window.Axelr && window.Axelr.showToast) window.Axelr.showToast('That action is not available yet.', 'warning');
  };
  let cpActiveIndex = -1;
let cpFilteredCommands = [];

const CP_COMMANDS = [
  { id: 'new-chat', title: 'Start New Chat', icon: 'add_comment', action: () => callAxelr('resetToNewChat') },
  {
    id: 'ws-chat',
    title: 'Switch to Chat Workspace',
    icon: 'auto_awesome',
    action: () => callAxelr('activateWorkspace', 'chat'),
  },
  {
    id: 'ws-data',
    title: 'Switch to Data Workspace',
    icon: 'database',
    action: () => callAxelr('activateWorkspace', 'data'),
  },
  {
    id: 'ws-design',
    title: 'Switch to Design Workspace',
    icon: 'palette',
    action: () => callAxelr('activateWorkspace', 'design'),
  },
  { id: 'settings', title: 'Open Settings', icon: 'settings', action: () => callAxelr('openSettingsModal') },
  {
    id: 'billing',
    title: 'Manage Subscription',
    icon: 'credit_card',
    action: () => callAxelr('openSubscriptionModal'),
  },
];

function openCommandPalette() {
  const overlay = document.getElementById('command-palette-overlay');
  const input = document.getElementById('cp-input');
  if (!overlay || !input) return;

  overlay.classList.add('active');
  input.value = '';
  input.focus();
  renderCommandPalette('');
}

function closeCommandPalette() {
  const overlay = document.getElementById('command-palette-overlay');
  if (overlay) overlay.classList.remove('active');
  cpActiveIndex = -1;
}

function renderCommandPalette(query) {
  const results = document.getElementById('cp-results');
  if (!results) return;

  // Mix history logs and static commands
  const historyCmds = (st.cachedLogHistory || []).map((log) => ({
    id: log._id,
    title: log.filename,
    icon: 'chat',
    action: () => callAxelr('viewPastLogById', log._id),
  }));

  const allCmds = [...CP_COMMANDS, ...historyCmds];
  cpFilteredCommands = allCmds.filter((c) => c.title.toLowerCase().includes(query.toLowerCase()));

  if (cpFilteredCommands.length === 0) {
    results.innerHTML =
      '<div style="padding:20px;text-align:center;color:var(--text-dim);font-size:13px;">No results found.</div>';
    return;
  }

  cpActiveIndex = 0;
  results.innerHTML = cpFilteredCommands
    .map(
      (cmd, i) => `
        <div class="cp-item ${i === 0 ? 'active' : ''}" data-index="${i}">
            <span class="material-symbols-rounded">${cmd.icon}</span>
            <span>${escapeHtmlEntities(cmd.title)}</span>
        </div>
    `
    )
    .join('');

  results.querySelectorAll('.cp-item').forEach((el) => {
    el.onclick = () => {
      const idx = parseInt(el.dataset.index);
      executeCommandPaletteItem(idx);
    };
  });
}

function executeCommandPaletteItem(index) {
  if (cpFilteredCommands[index]) {
    cpFilteredCommands[index].action();
    closeCommandPalette();
  }
}

// Keyboard Navigation
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
    e.preventDefault();
    openCommandPalette();
  }
  if (e.key === 'Escape') closeCommandPalette();

  const overlay = document.getElementById('command-palette-overlay');
  if (overlay && overlay.classList.contains('active')) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      cpActiveIndex = Math.min(cpActiveIndex + 1, cpFilteredCommands.length - 1);
      updateCPSelection();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      cpActiveIndex = Math.max(cpActiveIndex - 1, 0);
      updateCPSelection();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      executeCommandPaletteItem(cpActiveIndex);
    }
  }
});

function updateCPSelection() {
  const items = document.querySelectorAll('.cp-item');
  items.forEach((item, i) => {
    item.classList.toggle('active', i === cpActiveIndex);
    if (i === cpActiveIndex) item.scrollIntoView({ block: 'nearest' });
  });
}

document.getElementById('cp-input')?.addEventListener('input', (e) => {
  renderCommandPalette(e.target.value);
});
// ── Scroll to Bottom Button ──────────────────────────────────────────
const scrollToBottomBtn = document.getElementById('scroll-to-bottom');

if (viewport && scrollToBottomBtn) {
  viewport.addEventListener(
    'scroll',
    () => {
      // Show button if scrolled up more than 400px from the bottom
      const distanceToBottom = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
      if (distanceToBottom > 400) {
        scrollToBottomBtn.classList.add('visible');
      } else {
        scrollToBottomBtn.classList.remove('visible');
      }
    },
    { passive: true }
  );

  scrollToBottomBtn.addEventListener('click', () => {
    callAxelr('scrollToBottom', true);
  });
}
  window.Axelr.openCommandPalette = openCommandPalette;
  window.Axelr.closeCommandPalette = closeCommandPalette;
})();
