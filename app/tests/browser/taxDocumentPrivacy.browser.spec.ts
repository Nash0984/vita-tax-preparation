import path from 'node:path';
import { readFileSync } from 'node:fs';
import { expect, test, type Browser } from '@playwright/test';

const password = 'browser generated password';
const fixture = path.resolve(
  import.meta.dirname,
  '..',
  'fixtures',
  'private-tax-document.pdf',
);

async function login(browser: Browser, username: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/#/login');
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/#\/dashboard$/);
  return { context, page };
}

test('keeps a real App Storage upload private across users and tenants', async ({
  browser,
}) => {
  const owner = await login(browser, 'tax-a');
  await owner.page.goto('/#/documents');
  await owner.page.getByTestId('input-document-file').setInputFiles(fixture);
  await owner.page.getByLabel('Document request (optional)').selectOption(
    'browser-request-a',
  );

  let releaseRegistration!: () => void;
  let registrationStarted!: () => void;
  const registrationGate = new Promise<void>((resolve) => {
    releaseRegistration = resolve;
  });
  const registrationSeen = new Promise<void>((resolve) => {
    registrationStarted = resolve;
  });
  await owner.page.route('**/api/tax/documents', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    registrationStarted();
    await registrationGate;
    await route.continue();
  });
  await owner.page.getByTestId('button-upload-document').click();
  await registrationSeen;
  const beforeRegistration = await owner.page.request.get(
    '/api/tax/document-requests',
  );
  expect(beforeRegistration.status()).toBe(200);
  expect((await beforeRegistration.json()).requests).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'browser-request-a', status: 'requested' }),
    ]),
  );
  releaseRegistration();

  await expect(owner.page.getByRole('status')).toHaveText('Upload complete.');
  const record = owner.page.locator('[data-testid^="document-record-"]');
  await expect(record).toContainText('private-tax-document.pdf');
  const documentId = (await record.getAttribute('data-testid'))?.replace(
    'document-record-',
    '',
  );
  expect(documentId).toBeTruthy();

  await owner.page.reload();
  await expect(owner.page.locator(`[data-testid="document-record-${documentId}"]`))
    .toContainText('private-tax-document.pdf');
  await expect(owner.page.getByTestId('document-request-browser-request-a'))
    .toContainText('fulfilled');

  const downloadPromise = owner.page.waitForEvent('download');
  await owner.page.getByRole('link', { name: 'Open authenticated file' }).click();
  const download = await downloadPromise;
  expect(await download.createReadStream()).toBeTruthy();
  expect(download.suggestedFilename()).toBe('private-tax-document.pdf');

  const filePath = `/api/tax/documents/${documentId}/file`;
  const sameTenantOtherUser = await login(browser, 'tax-b');
  const crossTenantUser = await login(browser, 'tax-c');
  const [sameTenantResponse, crossTenantResponse] = await Promise.all([
    sameTenantOtherUser.page.request.get(filePath),
    crossTenantUser.page.request.get(filePath),
  ]);
  expect(sameTenantResponse.status()).toBe(404);
  expect(crossTenantResponse.status()).toBe(404);
  expect(await sameTenantResponse.json()).toEqual(await crossTenantResponse.json());
  expect(await sameTenantResponse.json()).toEqual({
    error: { code: 'NOT_FOUND', message: 'Tax document not found' },
  });

  const sameTenantStaff = await login(browser, 'staff-a');
  const crossTenantStaff = await login(browser, 'staff-b');
  const staffDownload = await sameTenantStaff.page.request.get(filePath);
  const deniedStaffDownload = await crossTenantStaff.page.request.get(filePath);
  expect(staffDownload.status()).toBe(200);
  expect(await staffDownload.body()).toEqual(readFileSync(fixture));
  expect(deniedStaffDownload.status()).toBe(404);
  expect(await deniedStaffDownload.json()).toEqual({
    error: { code: 'NOT_FOUND', message: 'Tax document not found' },
  });

  await Promise.all([
    owner.context.close(),
    sameTenantOtherUser.context.close(),
    crossTenantUser.context.close(),
    sameTenantStaff.context.close(),
    crossTenantStaff.context.close(),
  ]);
});
