# HustleHub+ DevSecOps pipeline (P3-16)

## Scope and baseline

This implementation builds on the clean source snapshot at `55c68dc3c6fa3291c5ea11009dd8522dea3ed88c` (8 November 2026). It reuses the existing API, client, tax logic, authentication, idempotency protection, logging, Dockerfiles, Compose fixture, Postman collections, Playwright tests and Sonar project.

It does not deploy to a hosting service, modify Atlas, change production controllers, or push images to a registry. It implements continuous integration and deployment-readiness verification; hosted deployment is optional in the lecturer guidelines.

Assessment anchors:

- INSY7314 POE, pp. 8-9: automatic GitHub Actions dependency installation, backend/frontend tests and builds, failing checks, static analysis and Compose orchestration.
- INSY7314 POE, p. 16: a robust pipeline with security tests, both stack builds, correct failure propagation and both application containers running in the pipeline.
- INSY7314 Module Manual, Learning Unit 6, especially pp. 155-159: workflow execution, interpreting failures and using repository secrets rather than committing credentials.
- Lecturer POE Guidelines: backend unit/Postman CLI testing, frontend unit/browser testing, container execution and inspectable evidence.

## Files

| Path | Responsibility |
|---|---|
| `.github/workflows/ci.yml` | Automatic workflow, independent checks, Sonar integration and final gate |
| `scripts/ci/integration.mjs` | Isolated Compose lifecycle, identity checks, TLS export, suite execution and cleanup |
| `scripts/ci/seed-admin.cjs` | Guarded administrator provisioning through stdin inside the disposable API container |
| `scripts/ci/postman.cjs` | Runs the existing v2.1 collections with a private temporary environment and complete-run checks |
| `scripts/ci/playwright.config.cjs` | Runs the existing Chromium tests against the built Nginx client |
| `scripts/ci/playwright-reporter.cjs` | Publishes browser case results without typed values, traces or attachments |
| `scripts/ci/report.cjs` | Safe JUnit/JSON reporting, fixture validation and collection result evaluation |
| `scripts/ci/normalise-coverage.cjs` | Converts valid LCOV source paths to repository-relative paths before upload |
| `scripts/ci/gate.cjs` | Fails on unsuccessful or unexpectedly skipped required jobs |
| `scripts/ci/contract.test.cjs` | Tests CI helper behaviour, security/configuration contracts and Postman CLI reporting |
| `scripts/ci/negative-control.cjs` | Intentionally failing test used only by an explicit manual evidence run |
| `ci-output/.gitignore` | Keeps generated reports out of Git |

The application source and Postman collections are preserved. The API development dependency is now pinned to Postman CLI 1.76.0 instead of the discontinued Newman runner; the API lockfile must be regenerated with npm before committing.

## Workflow structure

| Job | What executes | Failure condition |
|---|---|---|
| Configuration contracts | Existing 10 client-container checks, 17 Compose checks, 25 CI checks and shell syntax checks | Failed assertion or syntax error |
| Backend | Node 22, locked installation, existing backend tests and LCOV coverage | Install/test failure or missing coverage |
| Frontend | Node 24, locked installation, Vitest coverage, ESLint and Vite production build | Install/test/lint/build failure or missing coverage |
| Dependency audits | Independent `api`, `client` and `e2e` installations and npm audits | Any high/critical advisory or audit/registry error |
| Docker integration | Separate runner/stack for each of smoke, functional, security, limits and browser | Build/startup/non-root/TLS/test/completeness/cleanup failure |
| Sonar | Existing project configuration, both LCOV files and blocking quality gate | Missing token, unavailable analysis, scanner error or failed quality gate |
| CI gate | Evaluates all required upstream job results | Any required result other than `success` |

Integration matrix jobs use `fail-fast: false`, so one failing suite does not cancel the others. This does NOT suppress failures. The final `CI gate` is the status to require on `dev` pull requests.

Each integration job builds both real Docker images, starts both application containers plus a local MongoDB replica set, checks that all are healthy, verifies both application UIDs are nonzero and then executes its assigned suite. Browser tests use the built Nginx frontend, not a substitute Vite development server.

Five separate stacks trade some repeated builds for deterministic tests. No test suite shares API rate-limit counters, accounts, transactions or MongoDB data with another suite.

## Events and Sonar scope

The workflow runs automatically on:

- Pushes to `dev`, `main`, `feature/**`, `fix/**` and `chore/**`.
- Pull requests targeting `dev` or `main`.
- Explicit manual dispatches.

When the repository's `SONAR_ENABLED` variable is `true`, SonarCloud is required on `main` runs and pull requests targeting `main`. Other events and repositories without the opt-in run the remaining required checks. SonarCloud refuses secret-bearing analysis of fork PRs before checkout. Review the contribution and run the approved code from a trusted repository branch if a hosted scan is required.

## Secret and database boundaries

The optional SonarCloud job uses the `SONAR_TOKEN` secret. The remaining jobs do not need persistent secrets. API integration jobs generate their own 64-character hexadecimal JWT signing secret and administrator password. They never consume production `MONGO_URI`, the assessment administrator password, or Grafana credentials.

`integration.mjs`:

1. Selects the existing Compose files with project name `hustlehub-ci`.
2. Uses a private empty env file, overriding local dotenv discovery.
3. Requires the effective API URI to be exactly `mongodb://mongo:27017/hustlehub_ci?replicaSet=rs0` and `COMPOSE_CI_FIXTURE=true`.
4. Checks that MongoDB has no published host port, application ports bind to `127.0.0.1`, logging delivery is disabled and HTTPS/CORS settings are correct.
5. Refuses to reuse an existing `hustlehub-ci` container set.
6. Creates a new disposable database and certificate volume.
7. Seeds the administrator directly in MongoDB with the application's bcrypt helper, avoiding registration/login rate-limit consumption.
8. Exports only the public certificate to a private temporary directory.
9. Runs one suite, then removes only this disposable project and its volumes.

The seeding script independently checks the database URI, fixture marker, credential shape, database name and replica-set identity. It is not included in the API image and is not an HTTP endpoint. Passwords are passed through process environment, not command arguments or persisted Postman environments.

The CI fixture uses a private Docker network and separate project-scoped database and TLS volumes from local development.

## Certificate verification

The existing certificate initializer provides a localhost certificate. The API's healthcheck verifies it inside the container. Postman CLI receives the exported public certificate through `--ssl-extra-ca-certs`; redirects and insecure TLS are disabled.

Playwright reuses the existing narrowly scoped certificate public-key pin and CA-verified Node fixtures. Its CI configuration disables automatic Vite startup, because the real frontend container must be tested. There is no `NODE_TLS_REJECT_UNAUTHORIZED=0`, Postman CLI `--insecure`, browser-wide `ignoreHTTPSErrors`, or application TLS downgrade.

## Postman CLI integration details

No collection is rewritten. Mark's functional collection runs in full; Ewald's security collection runs twice with distinct top-level folders, each on its own fresh stack:

| Suite argument | Existing collection | Selection |
|---|---|---|
| `functional` | `postman/postman_collection.json` | All 120 request definitions |
| `security` | `postman/part3_security_collection.json` | `Security Matrix` |
| `limits` | `postman/part3_security_collection.json` | `Rate Limits` |

The runner supplies `baseUrl`, `clientOrigin`, `adminEmail`, `adminPassword` and `jwtSecret` through an environment file in a temporary directory restricted to the current user, never as command arguments. The CLI runs a local v2.1 JSON collection with `--report-events=false`, no Postman API key and a clean temporary home directory. It writes a Newman-schema JSON report only into this private directory. The runner checks command exit status, request/script/assertion failures, pending/skipped assertions, and whether every selected request definition was visited. A collection that stops early cannot appear successful because of its last passing assertion. Private JSON and environment files are removed before returning.

The CI JUnit report records each emitted assertion plus one run-completeness check. Therefore its case count differs from the earlier Newman reports which may collapse repeated requests. The console states actual executed request and assertion-event counts; these are not hard-coded success numbers.

The original Newman JUnit reports remain historical submission evidence. The local `api/package.json` commands now use Postman CLI and retain their existing paths; run them on a fresh API process. CI uses independent disposable stacks and writes only safe generated reports under `ci-output/`, never into submission evidence.

## Artifacts and diagnostics

Artifacts retained for 14 days:

- `backend-coverage` and `frontend-coverage`: the respective `lcov.info` files, normalized to repository-relative source paths so separate analysis jobs can resolve them.
- `integration-smoke`, `integration-functional`, `integration-security`, `integration-limits`, `integration-browser`: safe JUnit/JSON results, pre-test container status/UID snapshots, startup classifications and the final runner result.

Raw error text, expected/actual response bodies, JWTs, environments, TLS private keys, Playwright HTML reports, traces and screenshots are not exported. Generated case identifiers avoid accidental sensitive data in assertion names. Console output identifies a failed collection request by its static collection name, or a browser test by source file and line. Reproduce locally using the existing owner documentation when detailed payload diagnostics are needed.

An empty result set, skipped required test, script error, early abort or incomplete run fails. CI startup classifications include only `database.ready` / `app.start`, success/failure and a fixed phase name. Raw database exception messages are deliberately not copied.

Artifacts are diagnostic outputs, not proof of success on their own. Always inspect the job conclusion and `CI gate`. A partial coverage file or a pre-test healthy container snapshot does not override a later failure.

The API health endpoint is a liveness check after database startup, not a continuous database-readiness monitor. The actual booking/income integration tests separately verify live persistence.

## Configure GitHub once

Use the personal repository's branch rules to require `CI gate` on `main`. If you want the optional SonarCloud job, configure its repository variables and secret in **Settings → Secrets and variables → Actions**. Complete a real scan on the personal project before reporting a hosted SonarCloud result. [Sonar setup](../docker/local-services.md#local-sonarqube)

All action references are full commit SHAs verified against upstream tags on 8 November 2026. Check out with persisted Git credentials disabled; use a read-only repository token. Node dependency caches are deliberately disabled for this first pipeline to keep trust boundaries straightforward.

## Postman CLI dependency and privacy contract

`api/package.json` pins `postman-cli` at `1.76.0` and removes `newman`. Commit the `api/package-lock.json` regenerated using `npm --prefix api install --package-lock-only`, then `npm --prefix api ci`. Audit the full API dependency graph and confirm no high or critical advisories remain. Do not publish raw Postman reports or temporary environments.

The CLI accepts local v2.1 JSON collections, folder selection using `-i`, a custom CA via `--ssl-extra-ca-certs`, and JSON reports using `--reporter-json-structure newman`. The report is analysed internally for the same complete-run contract used previously. No cloud login or API key is needed. `--report-events=false` disables automatic API Catalog/Application Inventory reporting; the child process also uses an isolated home and no inherited Postman key.

This update changes the automation runner, not the existing collection requests, assertions, test data rules or assessment evidence. First execute the three Postman CLI suites on disposable Compose stacks and compare their pass/fail behavior to the previously recorded Newman results before merging.

## Local verification on macOS

From the repository root, after installing all four implementation stages:

```bash
cd ~/Documents/GitHub/HustleHub-Plus
npm --prefix api ci
npm --prefix client ci
npm --prefix e2e ci

node --test scripts/ci/contract.test.cjs
node --test client/docker/containerConfig.check.mjs scripts/composeConfig.test.mjs
npm --prefix api run test:coverage
npm --prefix client run test:coverage
npm --prefix client run lint
VITE_API_URL=https://localhost:4000 npm --prefix client run build
```

The baseline has 98 backend and 28 frontend tests. The new helper suite has 25 tests; existing container configuration suites total 27. Counts describe the source baseline, not a promise that a future run will pass.

Check the full dependency graph, including development tooling:

```bash
npm --prefix api audit --audit-level=high
npm --prefix client audit --audit-level=high
npm --prefix e2e audit --audit-level=high
```

The gate deliberately blocks high/critical advisories in runtime AND test/build dependencies. Moderate/low findings are displayed but do not cross this threshold; review and track them. Registry outages also fail rather than masquerading as a clean audit. Previous work already documented outstanding API/client advisories. A failing audit is not a reason to weaken the gate.

For an affected package, `npm --prefix <package> audit fix` can apply compatible fixes. Review its manifest/lockfile diff and rerun the regression checks. Do not use `--force`, delete the lockfile, set `continue-on-error`, or silently suppress findings. Commit dependency remediation separately. Incompatible upgrades require assessment rather than an invented version override.

For the full local integration milestone, first stop the ordinary Compose stack without removing its database and certificate volumes, and stop any native API/Vite processes occupying ports 4000 and 5173:

```bash
docker compose down
npm --prefix e2e run install:browser

bash <<'SH'
set -euo pipefail
for suite in smoke functional security limits browser; do
  node scripts/ci/integration.mjs "$suite"
done
SH
```

Every invocation builds its own stack and cleans it up. The runner supplies its own environment and database. The script is intended for macOS/Linux, matching the development machine and hosted Ubuntu runners.

If an interrupted run leaves the disposable project behind, inspect it first:

```bash
docker compose --env-file /dev/null -p hustlehub-ci -f compose.yaml -f compose.ci.yaml ps -a
```

Remove only that disposable project before retrying:

```bash
docker compose --env-file /dev/null -p hustlehub-ci -f compose.yaml -f compose.ci.yaml down --volumes --remove-orphans
```

Do not substitute the normal development project name into that command.

## First GitHub validation and PR

Push the feature branch and open a pull request into `main`. Check the complete PR run's `CI gate` result. If SonarCloud is enabled, confirm its job and quality gate also pass.

## Prove that failure propagates

The manual `failure_probe` input runs a real, intentionally failing `node:test` assertion in the backend job. It changes no application file and cannot be enabled accidentally by ordinary push or PR events. The expected result is a failed backend job and failed final `CI gate`, not a successful job labelled as a failure test.

GitHub normally exposes manual dispatch after the workflow exists on the repository's default branch. After a verified normal PR run and merge, open Actions > HustleHub DevSecOps > Run workflow, select `main`, and enable the failure probe. Capture the failed test and failed gate. Then run normally with the checkbox disabled and capture the passing result. Wait for the negative-control run to finish before starting its replacement, because same-ref manual runs cancel older runs.

Before the workflow is on the default branch, an alternative is a temporary feature-branch commit changing one existing assertion to a deliberately wrong expectation. Push it, capture the failing PR run, restore the exact assertion in a follow-up commit, push and require the new run to pass. Never merge the broken assertion or disable the assertion to obtain green.

The helper tests also execute the negative-control file in a subprocess and verify its nonzero exit. That local helper test proves the fixture works; it is not a substitute for the real red/green GitHub evidence.

## Completion boundary

Historical P3-16 evidence records runs on the assessment repository. Use real runs on the personal repository to verify its GitHub permissions and any enabled SonarCloud integration.

Known separate follow-ups remain: explicit JWT algorithm pinning from the security review, final README/architecture updates, final coordinated evidence and the release/submission review. A passing pipeline proves its implemented checks passed; it is not a claim that all possible security weaknesses are absent.

## References

- IIE, INSY7314 POE (2026), pp. 8-9 and 16; INSY7314 Module Manual (2026), LU6, pp. 155-159; lecturer POE Guidelines.
- https://docs.github.com/en/actions/reference/security/secure-use
- https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax
- https://docs.docker.com/reference/cli/docker/compose/up/
- https://docs.npmjs.com/cli/commands/npm-audit/
- https://learning.postman.com/docs/reference/newman-cli/migrate-to-postman-cli (Newman migration)
- https://learning.postman.com/docs/postman-cli/postman-cli-reporters (Newman-schema JSON and reporter options)
- https://docs.sonarsource.com/sonarqube-cloud/administering-sonarcloud/managing-subscription/subscription-plans
- https://github.com/SonarSource/sonarqube-scan-action
- Existing project contracts: `docs/testing/security-postman-suite.md`, `docs/testing/e2e-playwright.md`, `docs/security/static-analysis.md`, `docs/docker/compose.md`.

## P3-16 CI runner update

The archived Part 2 and Part 3 evidence was generated with Newman. New CI runs use Postman CLI 1.76.0 (`api/package.json`) against the **same exported v2.1 collections** and the same checked request contracts. The local `test:api` and security scripts now call `postman collection run` with the CA certificate. Do not overwrite previously committed evidence during CI; its isolated runner writes safe reports only to `ci-output/`.

Install the locked dependency with `npm --prefix api ci`. Use a fresh HTTPS API instance for each complete suite, just as with Newman. Postman CLI local-file runs do not need an account or cloud API key; the CI runner additionally uses `--report-events=false` and removes raw temporary reports.

## CI collection execution after P3-16

The security collection and fixture contracts are unchanged. The P3-16 pipeline runs them with Postman CLI 1.76.0 instead of Newman's deprecated library. It selects the `Security Matrix` and `Rate Limits` folders separately using `-i`, against a freshly created disposable MongoDB replica set and a fresh API process each time. Certificate verification remains enabled. Generated administrator credentials and the JWT secret are provided through a restricted temporary environment, and exported CI evidence contains only anonymous case identifiers and pass/fail status. The original Newman reports remain historical assessment evidence.
