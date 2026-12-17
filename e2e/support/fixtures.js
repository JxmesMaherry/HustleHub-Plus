'use strict';

const { test: base, expect } = require('@playwright/test');
const { settings, certificateSpkiHash } = require('./settings');

const test = base.extend({
  // Pin the API certificate when the worker runs. Test discovery needs no certificate.
  launchOptions: [async ({ launchOptions }, use) => {
    const spki = certificateSpkiHash(settings.caCertPath);
    await use({
      ...launchOptions,
      executablePath: process.env.E2E_CHROMIUM_PATH || launchOptions.executablePath,
      args: [...(launchOptions.args ?? []), `--ignore-certificate-errors-spki-list=${spki}`]
    });
  }, { scope: 'worker' }]
});

module.exports = { test, expect };
