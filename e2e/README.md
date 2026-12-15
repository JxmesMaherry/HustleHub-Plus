# HustleHub+ browser tests

Real-browser Playwright tests for the React frontend, the HTTPS API and MongoDB together. Full documentation: [`docs/testing/e2e-playwright.md`](../docs/testing/e2e-playwright.md).

```bash
npm --prefix e2e ci
npm --prefix e2e run install:browser
node scripts/ci/integration.mjs browser
```

Run these commands from the repository root with Docker running. The integration runner starts a disposable stack and copies its public API certificate for the test run. For an already running HTTPS API, `npm --prefix e2e test` uses the local certificate. See the [certificate setup](../docs/testing/e2e-playwright.md#certificate-strategy-test-only) for choosing the file.

Use `npm --prefix e2e test -- --list` to discover tests before starting the stack.

| Path | Contents |
|---|---|
| `playwright.config.js` | Chromium project, Vite web server, reporters. |
| `playwright.evidence.config.js` | Writes reports and screenshots to `evidence/part3/e2e/`. |
| `support/` | Settings, the CA-verifying API client, isolated test accounts, UI helpers and the SARS oracle. |
| `tests/` | `marketplace-journey.spec.js` and `access-control.spec.js`. |
