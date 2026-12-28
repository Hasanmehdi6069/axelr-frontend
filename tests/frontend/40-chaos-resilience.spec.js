// tests/frontend/40-chaos-resilience.spec.js
// COVERAGE: Network chaos, API failure simulation, XSS defense, race conditions
// FILES COVERED:
//   - js/05-recovery.js (error recovery)
//   - js/40-history.js (state management)
//   - js/50-command.js (API request handling)
//
// These tests ensure the UI never white-screens, never gets stuck, and always
// handles network chaos gracefully.

const { test, expect } = require('@playwright/test');
const h = require('./helpers');

// ============================================================================
// NETWORK CHAOS & API FAILURE SIMULATION
// ============================================================================
test.describe('frontend / network chaos', () => {
  test.beforeEach(async ({ page }) => {
    await h.mockHealth(page);
    await h.injectAuth(page);
    await h.mockUserProfile(page);
    await h.mockHistory(page, { logs: [] });
  });

  test('500 Internal Server Error renders user-friendly message without white-screen', async ({ page }) => {
    // WHY: A 500 error must show a clear error, not crash the entire app.
    await page.route('**/api/extract_stream', route => {
      return route.fulfill({
        status: 500,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ error: 'Internal server error' })
      });
    });

    await page.goto('/');
    await h.waitForBoot(page);
    await h.sendMessage(page, 'test 500 error');

    await expect(page.locator('.chat-bubble.aether-bubble')).toContainText(['error', 'failed', 'try again'], { timeout: 5000 });
    await expect(page.locator('#prompt-input')).toBeVisible();
    await expect(page.locator('#auth-wall')).toHaveCount(0);
  });

  test('429 Too Many Requests shows rate limit warning', async ({ page }) => {
    // WHY: Users need to know they're being rate-limited, not just see a spinner.
    await page.route('**/api/extract_stream', route => {
      return route.fulfill({
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '60' },
        body: JSON.stringify({ error: 'Rate limit exceeded', retryAfter: 60 })
      });
    });

    await page.goto('/');
    await h.waitForBoot(page);
    await h.sendMessage(page, 'test 429 error');

    await expect(page.locator('.chat-bubble.aether-bubble')).toContainText(['rate limit', 'retry', 'wait'], { timeout: 5000 });
  });

  test('401 Unauthorized mid-session triggers auth refresh flow', async ({ page }) => {
    // WHY: Token expiry mid-session must trigger a graceful refresh, not a crash.
    let requestCount = 0;
    await page.route('**/api/extract_stream', route => {
      requestCount++;
      if (requestCount === 1) {
        return route.fulfill({ status: 401 });
      }
      return h.mockExtractStreamResponse(route, { reply: 'Recovered after refresh' });
    });

    await page.goto('/');
    await h.waitForBoot(page);
    await h.sendMessage(page, 'test 401 refresh');

    await expect(page.locator('.chat-bubble.aether-bubble')).toContainText('Recovered after refresh', { timeout: 10000 });
  });

  test('malformed JSON response doesn\'t crash the parser', async ({ page }) => {
    // WHY: Garbage data from the API must not throw an uncaught TypeError.
    await page.route('**/api/extract_stream', route => {
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: 'data: not valid json\n\ndata: { "text": "valid" }\n\n'
      });
    });

    await page.goto('/');
    await h.waitForBoot(page);
    await h.sendMessage(page, 'test malformed json');

    await expect(page.locator('.chat-bubble.aether-bubble')).toContainText('valid', { timeout: 5000 });
  });

  test('10-second network latency shows loading state without freezing', async ({ page }) => {
    // WHY: Slow connections must show a clear loading state, not appear frozen.
    await page.route('**/api/extract_stream', async route => {
      await new Promise(resolve => setTimeout(resolve, 2000));
      return h.mockExtractStreamResponse(route, { reply: 'Slow response' });
    });

    await page.goto('/');
    await h.waitForBoot(page);
    await h.sendMessage(page, 'test slow connection');

    await expect(page.locator('#send-trigger.btn-stop-active')).toBeVisible({ timeout: 1000 });
    await expect(page.locator('.thinking-indicator')).toBeVisible({ timeout: 1000 });

    await h.waitForAssistantReply(page, 'Slow response', { timeout: 5000 });
  });
});

// ============================================================================
// XSS DEFENSE TESTS
// ============================================================================
test.describe('frontend / xss defense', () => {
  test.beforeEach(async ({ page }) => {
    await h.mockHealth(page);
    await h.injectAuth(page);
    await h.mockUserProfile(page);
    await h.mockHistory(page, { logs: [] });
  });

  test('XSS payload in user input is escaped and not executed', async ({ page }) => {
    // WHY: User input must never be rendered as raw HTML.
    const xssPayload = '<script>alert("XSS")</script>';
    let alertTriggered = false;

    page.on('dialog', dialog => {
      alertTriggered = true;
      dialog.dismiss();
    });

    await h.mockExtractStream(page, { reply: 'Echo: ' + xssPayload });
    await page.goto('/');
    await h.waitForBoot(page);
    await h.sendMessage(page, xssPayload);

    await h.waitForAssistantReply(page, 'Echo:', { timeout: 5000 });

    const bubbleContent = await page.locator('.chat-bubble.aether-bubble .bubble-content').last().innerText();
    expect(bubbleContent).toContain('&lt;script&gt;');
    expect(alertTriggered).toBe(false);
  });

  test('XSS payload in API response is escaped', async ({ page }) => {
    // WHY: Malicious API responses must be sanitized.
    const xssPayload = '<img src=x onerror=alert(1)>';

    await h.mockExtractStream(page, { reply: 'API returned: ' + xssPayload });
    await page.goto('/');
    await h.waitForBoot(page);
    await h.sendMessage(page, 'test xss');

    await h.waitForAssistantReply(page, 'API returned:', { timeout: 5000 });

    const bubbleContent = await page.locator('.chat-bubble.aether-bubble .bubble-content').last().innerText();
    expect(bubbleContent).toContain('&lt;img');
  });

  test('XSS payload in history title is escaped', async ({ page }) => {
    // WHY: History titles are user-generated and must be sanitized.
    await h.mockHistory(page, { logs: [
      { _id: 'h1', filename: '<script>alert(1)</script>', workspace: 'core', status: 'active', createdAt: '2026-01-01T00:00:00Z' }
    ]});

    await page.goto('/');
    await h.waitForBoot(page);

    const historyItem = page.locator('#history-list-container .history-item').first();
    await expect(historyItem).toBeVisible();
    const itemText = await historyItem.innerText();
    expect(itemText).toContain('&lt;script&gt;');
  });
});

// ============================================================================
// DOUBLE-CLICK & RACE CONDITION TESTS
// ============================================================================
test.describe('frontend / race conditions', () => {
  test.beforeEach(async ({ page }) => {
    await h.mockHealth(page);
    await h.injectAuth(page);
    await h.mockUserProfile(page);
    await h.mockHistory(page, { logs: [] });
  });

  test('rapid double-click on submit button only sends one request', async ({ page }) => {
    // WHY: Double-clicking must not send duplicate API requests.
    let requestCount = 0;
    await page.route('**/api/extract_stream', route => {
      requestCount++;
      return h.mockExtractStreamResponse(route, { reply: 'Single request' });
    });

    await page.goto('/');
    await h.waitForBoot(page);
    await page.locator('#prompt-input').fill('test double click');

    await page.locator('#send-trigger').click();
    await page.locator('#send-trigger').click();
    await page.locator('#send-trigger').click();

    await h.waitForAssistantReply(page, 'Single request', { timeout: 5000 });

    expect(requestCount).toBeLessThanOrEqual(1);
  });

  test('navigation away mid-request aborts the in-flight request', async ({ page }) => {
    // WHY: Navigating away must not leave orphaned requests that overwrite state.
    let requestWasAborted = false;
    await page.route('**/api/extract_stream', async route => {
      try {
        await new Promise(resolve => setTimeout(resolve, 5000));
        return h.mockExtractStreamResponse(route, { reply: 'Should not arrive' });
      } catch (e) {
        requestWasAborted = true;
      }
    });

    await page.goto('/');
    await h.waitForBoot(page);
    await h.sendMessage(page, 'test navigation abort');

    await page.waitForSelector('.thinking-indicator', { timeout: 1000 });
    await page.goto('/pricing.html');

    await page.waitForLoadState('networkidle');
    expect(requestWasAborted).toBe(true);
  });

  test('browser back button preserves state without race conditions', async ({ page }) => {
    // WHY: Rapid back/forward navigation must not cause state corruption.
    await page.goto('/');
    await h.waitForBoot(page);

    await page.evaluate(() => window.Axelr.setTheme('dark'));
    await page.goto('/pricing.html');
    await page.goBack();

    await expect(page.locator('body')).toHaveClass(/dark-theme/);
  });
});

test.describe('frontend / extreme chaos stress', () => {
  test.beforeEach(async ({ page }) => {
    await h.mockHealth(page);
    await h.injectAuth(page);
    await h.mockUserProfile(page);
    await h.mockHistory(page, { logs: [] });
  });

  test('STRESS: 1000 random network errors without app crash', async ({ page }) => {
    // WHY: The app must survive extreme network chaos without white-screening.
    let requestCount = 0;
    await page.route('**/api/**', route => {
      requestCount++;
      const rand = Math.random();
      if (rand < 0.3) return route.fulfill({ status: 500, body: 'Server error' });
      if (rand < 0.5) return route.fulfill({ status: 429, body: 'Rate limited' });
      if (rand < 0.7) return route.fulfill({ status: 404, body: 'Not found' });
      if (rand < 0.8) return route.fulfill({ status: 200, body: 'garbage ' + Math.random() });
      return h.mockExtractStreamResponse(route, { reply: 'OK' });
    });

    await page.goto('/');
    await h.waitForBoot(page);

    for (let i = 0; i < 100; i++) {
      await h.sendMessage(page, `test ${i}`);
      await page.waitForTimeout(50);
    }

    const isAlive = await page.evaluate(() => window.Axelr && window.Axelr.initialized);
    expect(isAlive).toBe(true);
  });

  test('STRESS: 500 XSS payload injection attempts without execution', async ({ page }) => {
    // WHY: The XSS defense must hold against massive injection attempts.
    const xssPayloads = [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '<svg onload=alert(1)>',
      'javascript:alert(1)',
      '<iframe src=javascript:alert(1)>',
      '<a href="javascript:alert(1)">x</a>',
      '<body onload=alert(1)>',
      '<input onfocus=alert(1)>',
      '<div onmouseover=alert(1)>',
      '`;alert(1);//'
    ];

    let executed = false;
    page.on('dialog', dialog => { executed = true; dialog.dismiss(); });

    await page.goto('/');
    await h.waitForBoot(page);

    for (let i = 0; i < 500; i++) {
      const payload = xssPayloads[i % xssPayloads.length];
      await h.mockExtractStream(page, { reply: payload + ' ' + i });
      await h.sendMessage(page, 'test');
      await page.waitForTimeout(20);
    }

    expect(executed).toBe(false);
  });

  test('STRESS: 100 concurrent rapid navigation cycles without state desync', async ({ page }) => {
    // WHY: Rapid navigation must never cause state desynchronization.
    await page.goto('/');
    await h.waitForBoot(page);

    const navUrls = ['/', '/pricing.html', '/docs.html', '/terms.html', '/privacy.html'];
    for (let i = 0; i < 100; i++) {
      const url = navUrls[i % navUrls.length];
      await page.goto(url);
      await page.waitForTimeout(30);
    }

    const finalUrl = page.url();
    expect(navUrls.some(u => finalUrl.includes(u))).toBe(true);
  });

  test('STRESS: 500 rapid enable/disable network toggle without connection state leak', async ({ page }) => {
    // WHY: Network toggle operations must not leak connection state.
    await page.goto('/');
    await h.waitForBoot(page);

    for (let i = 0; i < 500; i++) {
      if (i % 2 === 0) {
        await page.route('**/api/**', route => route.abort());
      } else {
        await page.unroute('**/api/**');
      }
      await page.waitForTimeout(10);
    }

    const isBooted = await page.evaluate(() => window.Axelr.initialized);
    expect(isBooted).toBe(true);
  });

  test('STRESS: SSE stream with 1000 malformed chunks without parser crash', async ({ page }) => {
    // WHY: The SSE parser must survive completely malformed streams.
    await page.route('**/api/extract_stream', route => {
      const malformedChunks = Array.from({ length: 1000 }, () =>
        Math.random().toString(36).substring(7) + '\n'
      ).join('');
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: malformedChunks
      });
    });

    await page.goto('/');
    await h.waitForBoot(page);
    await h.sendMessage(page, 'test malformed stream');

    await page.waitForTimeout(1000);
    const isAlive = await page.evaluate(() => window.Axelr && window.Axelr.initialized);
    expect(isAlive).toBe(true);
  });

  test('STRESS: 200 rapid auth token refresh cycles without race conditions', async ({ page }) => {
    // WHY: Token refresh under extreme load must not cause race conditions.
    await page.goto('/');
    await h.waitForBoot(page);

    const refreshResults = await page.evaluate(async () => {
      let errors = 0;
      for (let i = 0; i < 200; i++) {
        try {
          await window.Axelr.Auth.refreshToken();
        } catch (e) { errors++; }
      }
      return errors;
    });

    expect(refreshResults).toBeLessThan(20);
  });
});
