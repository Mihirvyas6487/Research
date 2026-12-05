import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';

const SCREENSHOT_DIR = path.resolve(process.cwd(), '../../docs/screenshots/after');

interface MockState {
  loginPayloads: Array<Record<string, unknown>>;
  runClusterCalls: number;
  dryRunPayloads: Array<Record<string, unknown>>;
  reviewPayloads: Array<Record<string, unknown>>;
  importPayloads: Array<Record<string, unknown>>;
  runSourceCalls: string[];
  killLog: Array<Record<string, unknown>>;
  briefStatus: string;
}

function createInitialState(): MockState {
  return {
    loginPayloads: [],
    runClusterCalls: 0,
    dryRunPayloads: [],
    reviewPayloads: [],
    importPayloads: [],
    runSourceCalls: [],
    briefStatus: 'hold',
    killLog: [
      {
        id: 'kill-auto-1',
        briefId: 'brief-auto-1',
        briefUrl: '/brain/brief-auto-1',
        oneLiner: 'Auto-dropped shallow thread cluster',
        reason: 'Insufficient non-builder payment evidence',
        tags: ['auto_drop'],
        origin: 'auto_drop',
        superseded: false,
        killedAt: '2026-12-01T10:00:00.000Z',
        createdAt: '2026-12-01T10:00:00.000Z',
      },
    ],
  };
}

async function setupApiMocks(page: Page, state: MockState) {
  await page.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname.replace(/^\/api\/v1/, '');
    const method = req.method();

    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });

    if (pathname === '/auth/login' && method === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      state.loginPayloads.push(body);
      if (body.password === 'wrong') {
        return json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' } }, 401);
      }
      return json({
        accessToken: 'mock-access-token',
        user: {
          id: 'user-1',
          email: String(body.email || 'founder@example.com'),
          name: 'Founder',
          timezone: 'UTC',
          role: 'owner',
          totpEnabled: false,
        },
      });
    }

    if (pathname === '/auth/refresh' && method === 'POST') {
      return json({ error: { code: 'NO_REFRESH_TOKEN', message: 'No refresh' } }, 401);
    }

    if (pathname === '/auth/logout' && method === 'POST') {
      return json({ ok: true });
    }

    if (pathname === '/dashboard/summary') {
      return json({
        itemsLast7d: 42,
        newPainPoints7d: 12,
        activeClusters: 3,
        failedExtractions: 0,
        llmSpendTodayUsd: 0.14,
        connectors: [
          { name: 'hn', enabled: true, lastStatus: 'ok', itemsLast7d: 30, lastError: null },
          { name: 'stackexchange', enabled: true, lastStatus: 'idle', itemsLast7d: 12, lastError: null },
          { name: 'googlesheets', enabled: true, lastStatus: 'ok', itemsLast7d: 0, lastError: null },
        ],
      });
    }

    if (pathname === '/dashboard/timeseries') {
      return json({
        series: [
          { date: '2026-12-04', hn: 10, stackexchange: 4, googlesheets: 0, manual: 1 },
          { date: '2026-12-05', hn: 14, stackexchange: 6, googlesheets: 2, manual: 2 },
        ],
      });
    }

    if (pathname === '/dashboard/top-clusters') {
      return json({
        clusters: [
          {
            id: 'cl-1',
            title: 'Developers managing parallel AI coding agent sessions across git worktrees',
            score: 8.4,
          },
        ],
      });
    }

    if (pathname === '/dashboard/feed') {
      return json({ feed: [] });
    }

    if (pathname === '/dashboard/yield') {
      return json({
        yield7d: [
          {
            sourceKey: 'hn',
            itemsCollected: 30,
            passedFilter: 18,
            extracted: 15,
            painRecords: 9,
            nonBuilderShare: 67,
            paySignalShare: 22,
          },
          {
            sourceKey: 'stackexchange:pm',
            itemsCollected: 12,
            passedFilter: 8,
            extracted: 6,
            painRecords: 4,
            nonBuilderShare: 100,
            paySignalShare: 50,
          },
        ],
        yield30d: [],
      });
    }

    if (pathname === '/llm/usage') {
      return json({
        todayRequests: 4,
        dailyRequestLimit: 20,
        todayCostUsd: 0.14,
        dailyBudgetUsd: 2.0,
        todayInputTokens: 5000,
        todayOutputTokens: 1200,
        last7dCostUsd: 0.85,
      });
    }

    if (pathname === '/notifications') {
      return json({ unreadCount: 0, notifications: [] });
    }

    if (pathname === '/search') {
      return json({
        items: [{ id: 'item-1', title: 'Parallel agent session pain', source: 'hn' }],
        painRecords: [],
        clusters: [{ id: 'cl-1', title: 'Agent session coordination', score: 8.4 }],
        briefs: [{ id: 'brief-1', title: 'Agent session hold brief', verdict: 'hold' }],
        logEntries: [],
      });
    }

    if (pathname === '/clusters' && method === 'GET') {
      return json({
        clusters: [
          {
            id: 'cl-1',
            title: 'Agent session coordination',
            summary: 'Developers running parallel coding agent sessions.',
            memberIds: ['pp-1', 'pp-2'],
            distinctItems: 3,
            distinctSources: 2,
            avgPain: 4.2,
            score: 8.4,
            scoreBreakdown: {
              distinctItems: 3,
              distinctSources: 2,
              avgPain: 2.1,
              recency: 0.8,
              willingnessToPay: 0.5,
            },
            firstSeen: '2026-12-01T10:00:00.000Z',
            lastSeen: '2026-12-05T10:00:00.000Z',
            manualOverrides: { titleLocked: false },
          },
        ],
      });
    }

    if (pathname === '/clusters/preview') {
      return json({
        preview: {
          threshold: 0.25,
          totalRecords: 6,
          clusterCount: 1,
          sizeDistribution: { '6': 1 },
          largestClusters: [],
        },
      });
    }

    if (pathname === '/clusters/run' && method === 'POST') {
      state.runClusterCalls += 1;
      return json({ clustered: 6, clusterCount: 1 });
    }

    if (pathname === '/settings' && method === 'GET') {
      return json({
        settings: {
          thresholds: {
            signalScoreMin: 3,
            maxItemAgeDays: 30,
            clusterSimilarityMin: 0.78,
            conceptOverlapMax: 0.4,
          },
          budgetCaps: { dailyUsdCap: 2, maxInputChars: 12000, maxOutputTokens: 1200 },
          llmTier: 'free',
          llmModels: { extraction: 'gemini-2.5-flash' },
          signalPhrases: ['we do this manually'],
          retentionDays: 180,
        },
      });
    }

    if (pathname === '/brain/eligibility') {
      return json({
        summary: { eligibleCount: 1, totalCount: 1 },
        clusters: [
          {
            clusterId: 'cl-1',
            clusterTitle: 'Agent session coordination',
            clusterScore: 8.4,
            recordCount: 6,
            distinctNonBuilderAuthors: 4,
            distinctItems: 3,
            eligibility: 'eligible',
            eligibilityReason: 'Meets all thresholds',
          },
        ],
      });
    }

    if (pathname === '/brain/briefs' && method === 'GET') {
      return json({
        briefs: [
          {
            id: 'brief-1',
            clusterId: 'cl-1',
            clusterTitle: 'Agent session coordination',
            verdict: 'hold',
            holdType: 'payment_evidence_missing',
            evidenceStrength: 'moderate',
            status: state.briefStatus,
            clusterScore: 8.4,
            concepts: [],
            fieldEvidenceNotes: [],
            createdAt: '2026-12-05T10:00:00.000Z',
          },
        ],
      });
    }

    if (pathname === '/brain/run' && method === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      state.dryRunPayloads.push(body);
      return json({ queued: 1, ineligible: 0, dryRun: Boolean(body.dryRun) });
    }

    if (pathname === '/brain/briefs/brief-1' && method === 'GET') {
      return json({
        brief: {
          id: 'brief-1',
          clusterId: 'cl-1',
          clusterTitle: 'Agent session coordination',
          briefTitle: 'Agent session coordination',
          verdict: 'hold',
          holdType: 'payment_evidence_missing',
          evidenceStrength: 'moderate',
          status: state.briefStatus,
          clusterScore: 8.4,
          analysis: null,
          concepts: [],
          fieldEvidenceNotes: [],
          createdAt: '2026-12-05T10:00:00.000Z',
        },
        storedRecords: [],
        sourceItems: [],
        speculativeRuns: [],
      });
    }

    if (pathname === '/brain/briefs/brief-1' && method === 'PATCH') {
      const body = req.postDataJSON() as Record<string, unknown>;
      state.reviewPayloads.push(body);
      state.briefStatus = String(body.status || 'killed');
      if (state.briefStatus === 'killed') {
        state.killLog.unshift({
          id: 'kill-human-1',
          briefId: 'brief-1',
          briefUrl: '/brain/brief-1',
          oneLiner: 'Agent session coordination',
          reason: String(body.reviewerNote || ''),
          tags: Array.isArray(body.tags) ? body.tags : [],
          origin: 'human_kill',
          superseded: false,
          killedAt: '2026-12-05T12:00:00.000Z',
          createdAt: '2026-12-05T12:00:00.000Z',
        });
      }
      return json({ ok: true });
    }

    if (pathname === '/brain/kill-log' && method === 'GET') {
      const origin = url.searchParams.get('origin');
      const entries = origin
        ? state.killLog.filter((e) => e.origin === origin)
        : state.killLog;
      return json({ killLog: entries });
    }

    if (pathname === '/items/import' && method === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      state.importPayloads.push(body);
      return json({ totalParsed: 1, createdCount: 1, skippedCount: 0 });
    }

    if (pathname === '/sources' && method === 'GET') {
      return json({
        sources: [
          {
            name: 'hn',
            enabled: true,
            lastStatus: 'ok',
            lastRunAt: '2026-12-05T11:00:00.000Z',
            lastSuccessAt: '2026-12-05T11:00:00.000Z',
            itemsLast7d: 30,
            lastFetchedCount: 15,
            idleReason: null,
            lastError: null,
          },
          {
            name: 'stackexchange',
            enabled: true,
            lastStatus: 'idle',
            lastRunAt: '2026-12-05T11:00:00.000Z',
            lastSuccessAt: '2026-12-05T11:00:00.000Z',
            itemsLast7d: 12,
            lastFetchedCount: 12,
            idleReason: 'Waiting for next scheduled run',
            lastError: null,
          },
          {
            name: 'googlesheets',
            enabled: true,
            lastStatus: 'ok',
            lastRunAt: '2026-12-05T11:00:00.000Z',
            lastSuccessAt: '2026-12-05T11:00:00.000Z',
            itemsLast7d: 0,
            lastFetchedCount: 0,
            idleReason: null,
            lastError: null,
          },
        ],
      });
    }

    if (pathname === '/targets' && method === 'GET') {
      return json({ targets: [] });
    }

    if (pathname === '/jobs' && method === 'GET') {
      return json({ jobs: [] });
    }

    const runMatch = pathname.match(/^\/sources\/([^/]+)\/run$/);
    if (runMatch && method === 'POST') {
      state.runSourceCalls.push(runMatch[1]!);
      return json({ queued: 1 });
    }

    return json({});
  });
}

async function loginViaUi(page: Page, rememberMe = false) {
  await page.goto('/login');
  await page.getByLabel('Email').fill('founder@example.com');
  await page.getByLabel('Password', { exact: true }).fill('FounderSecret123!');
  if (rememberMe) {
    await page.getByLabel('Remember me for 30 days').check();
  }
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/$/);
}

test.describe('PainRadar E2E Verification Suite', () => {
  test('login with and without remember-me + password visibility + theme toggle persistence', async ({
    page,
  }) => {
    const state = createInitialState();
    await setupApiMocks(page, state);

    await page.goto('/login');

    // Show/hide password toggle
    const pwInput = page.getByLabel('Password', { exact: true });
    await expect(pwInput).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(pwInput).toHaveAttribute('type', 'text');

    // Login without remember-me
    await page.getByLabel('Email').fill('founder@example.com');
    await pwInput.fill('FounderSecret123!');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(state.loginPayloads[0]?.rememberMe).toBe(false);

    // Toggle theme inside Layout and verify persistence across reload
    await page.getByRole('button', { name: /dark mode|light mode/i }).click();
    const isDarkAfterToggle = await page.evaluate(() =>
      document.documentElement.classList.contains('dark'),
    );
    await page.reload();
    // On reload with mocked 401 refresh, we land on /login, where theme must still persist
    const isDarkAfterReload = await page.evaluate(() =>
      document.documentElement.classList.contains('dark'),
    );
    expect(isDarkAfterReload).toBe(isDarkAfterToggle);

    // Login WITH remember-me checked
    await page.getByLabel('Email').fill('founder@example.com');
    await page.getByLabel('Password', { exact: true }).fill('FounderSecret123!');
    await page.getByLabel('Remember me for 30 days').check();
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(state.loginPayloads[1]?.rememberMe).toBe(true);
  });

  test('global search shortcut (/) + keyboard navigation', async ({ page }) => {
    const state = createInitialState();
    await setupApiMocks(page, state);
    await loginViaUi(page);

    await page.getByRole('heading', { name: 'Dashboard' }).click();
    await page.keyboard.press('/');
    const searchBox = page.getByLabel('Global search');
    await expect(searchBox).toBeFocused();
    await searchBox.fill('agent');

    const listbox = page.getByRole('listbox', { name: 'Global search results' });
    await expect(listbox).toBeVisible();
    await expect(listbox).toContainText('Agent session hold brief');

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/brain\/brief-1/);
  });

  test('run clustering and dry-run analysis', async ({ page }) => {
    const state = createInitialState();
    await setupApiMocks(page, state);
    await loginViaUi(page);

    await page.getByRole('link', { name: 'Clusters' }).click();
    await expect(page.getByText('Agent session coordination')).toBeVisible();
    await page.getByRole('button', { name: /Run Clustering/i }).click();
    await expect.poll(() => state.runClusterCalls).toBe(1);

    await page.getByRole('link', { name: 'Brain' }).click();
    await expect(page.getByText('Agent session coordination').first()).toBeVisible();
    await page.getByRole('button', { name: /Dry-run analysis/i }).click();
    await expect.poll(() => state.dryRunPayloads.length).toBe(1);
    expect(state.dryRunPayloads[0]?.dryRun).toBe(true);
  });

  test('review actions including kill-log creation and kill-log filter', async ({ page }) => {
    const state = createInitialState();
    await setupApiMocks(page, state);
    await loginViaUi(page);

    await page.getByRole('link', { name: 'Brain' }).click();
    await page.locator('a[href="/brain/brief-1"]').click();
    await expect(page.getByRole('heading', { name: 'Agent session coordination' })).toBeVisible();

    await page.getByPlaceholder(/Reviewer note/i).fill('Too crowded by IDE extensions');
    await page.getByPlaceholder(/Tags/i).fill('crowded, devtools');
    await page.getByRole('button', { name: /Kill \(add to Kill Log\)/i }).click();

    await expect.poll(() => state.reviewPayloads.length).toBe(1);
    expect(state.reviewPayloads[0]?.status).toBe('killed');

    await page.getByRole('link', { name: 'Kill Log' }).click();
    await expect(page.getByText('Too crowded by IDE extensions')).toBeVisible();
    await expect(page.getByText('auto-dropped (can be re-evaluated)', { exact: true })).toBeVisible();
  });

  test('manual import and each connector Run now', async ({ page }) => {
    const state = createInitialState();
    await setupApiMocks(page, state);
    await loginViaUi(page);

    await page.getByRole('link', { name: 'Manual Import' }).click();
    await page.getByPlaceholder(/Manual invoice matching pain/i).fill('Manual Reddit Pain Thread');
    await page
      .getByPlaceholder(/Paste the review, job post, or thread text here/i)
      .fill('We spend 4 hours a week fixing this.');
    await page.getByRole('button', { name: /Import Item/i }).click();
    await expect.poll(() => state.importPayloads.length).toBe(1);

    await page.getByRole('link', { name: 'Sources & Targets' }).click();
    await expect(page.getByText('Waiting for next scheduled run')).toBeVisible();
    const expectedSources = ['hn', 'stackexchange', 'googlesheets'];
    for (let i = 0; i < expectedSources.length; i++) {
      const sourceName = expectedSources[i]!;
      await expect(page.getByRole('button', { name: 'Run now' })).toHaveCount(3);
      await Promise.all([
        page.waitForResponse(
          (res) => res.url().includes(`/sources/${sourceName}/run`) && res.status() === 200,
        ),
        page.getByRole('button', { name: 'Run now' }).nth(i).click(),
      ]);
      await expect(page.getByText(`${sourceName} sync queued`)).toBeVisible();
    }
    expect(state.runSourceCalls).toEqual(expectedSources);
  });

  test('capture after screenshots across light/dark and 360/768/1280 widths', async ({ page }) => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const state = createInitialState();
    await setupApiMocks(page, state);

    const widths = [
      { w: 360, h: 800, label: '360' },
      { w: 768, h: 1024, label: '768' },
      { w: 1280, h: 800, label: '1280' },
    ];

    for (const theme of ['light', 'dark'] as const) {
      await page.addInitScript((t) => {
        localStorage.setItem('pr_theme', t);
      }, theme);

      for (const vp of widths) {
        await page.setViewportSize({ width: vp.w, height: vp.h });
        await page.goto('/login');
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `login-${theme}-${vp.label}.png`),
        });
      }

      await page.setViewportSize({ width: 1280, height: 800 });
      await loginViaUi(page);
      for (const vp of widths) {
        await page.setViewportSize({ width: vp.w, height: vp.h });
        await page.goto('/');
        await page.waitForTimeout(300);
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `dashboard-${theme}-${vp.label}.png`),
        });
      }
    }
  });
});
