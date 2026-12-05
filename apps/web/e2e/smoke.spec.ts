import { expect, test } from '@playwright/test';

const baseUrl = process.env.SMOKE_BASE_URL;
const email = process.env.SMOKE_EMAIL;
const password = process.env.SMOKE_PASSWORD;

const PAGES = [
  { link: 'Dashboard', heading: /Dashboard/i },
  { link: 'Explore', heading: /Explore Collected Items/i },
  { link: 'Clusters', heading: /Clusters/i },
  { link: 'Brain', heading: /Brain Opportunity Briefs/i },
  { link: 'Kill Log', heading: /Kill Log/i },
  { link: 'Problem Log', heading: /Problem Log/i },
  { link: 'Notifications', heading: /Notifications & Alert Rules/i },
  { link: 'Sources & Targets', heading: /Sources & Watch Targets/i },
  { link: 'Manual Import', heading: /Manual Import/i },
  { link: 'Golden Set', heading: /Golden-Set Acceptance Tests/i },
  { link: 'Settings', heading: /Settings & LLM Cost Controls/i },
];

test('read-only deployed environment smoke test', async ({ page }) => {
  test.skip(
    !baseUrl || !email || !password,
    'Set SMOKE_BASE_URL, SMOKE_EMAIL, and SMOKE_PASSWORD to run the deployed smoke test.',
  );

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const writeRequests: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto('/login');
  await page.getByLabel('Email').fill(email!);
  await page.getByLabel('Password', { exact: true }).fill(password!);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/$/);

  // After login, enforce strictly read-only browsing (no mutating API calls)
  page.on('request', (req) => {
    const method = req.method();
    if (
      req.url().includes('/api/') &&
      ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)
    ) {
      writeRequests.push(`${method} ${req.url()}`);
    }
  });

  for (const p of PAGES) {
    await page.getByRole('link', { name: p.link, exact: true }).click();
    await expect(page.getByRole('heading', { name: p.heading }).first()).toBeVisible({
      timeout: 15_000,
    });
  }

  expect(writeRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
