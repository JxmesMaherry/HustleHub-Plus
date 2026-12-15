# HustleHub+ — Engineering Playbook

**Purpose:** A working reference for maintaining and extending HustleHub+ as a secure freelance marketplace and portfolio project. Use it to preserve implementation quality, security invariants and a reliable source of truth during future development.

## 1. Source of truth

1. The latest **clean, committed snapshot from the personal `dev` branch** is the starting point for future work. The repository, not a remembered code sketch, determines what actually exists.
2. For implementation decisions, inspect the affected application files, tests, configuration contracts, and linked engineering documentation before proposing changes.
3. Preserve existing business rules and security boundaries unless a new requirement explicitly changes them. Avoid inventing APIs, database fields, directories, permissions or test commands.
4. If a snapshot becomes stale after commits, take a new one. State the exact commit hash when documenting a new baseline.
5. The personal repository's `origin` should point to `HustleHub-Plus.git`, with `dev` as the product baseline. Do not push product-development work to earlier collaboration remotes.

Useful checks:

```bash
cd ~/Documents/GitHub/HustleHub-Plus
git remote -v
git branch --show-current
git status --short
git log -1 --oneline
```

## 2. Product contract

HustleHub+ has three account roles: `client`, `freelancer` and `admin`.

- Visitors browse active listings and create client/freelancer accounts.
- Clients request active gigs, withdraw pending requests and track their own bookings. Either participant can cancel an accepted booking.
- Freelancers manage their gigs, accept or decline requests, and complete accepted bookings. They can review their confirmed transactions, income and illustrative tax projection.
- Administrators review safe user/booking data and moderate gigs; public registration must never grant administrator privileges.

**Money:** Payments are simulated. Requests start pending. Completing an accepted booking records its simulated transaction atomically. Never present this system as a live payments platform without an explicitly designed payment-provider integration.

**Financial reporting:** Confirmed transactions are the source for income. The currently implemented tax logic uses a **2026/27 South African tax-year model** and annualises year-to-date revenue. It is illustrative, not a determination of tax owed. Changing or adding tax years requires updated sources, independent test oracles and UI explanations.

## 3. Architectural boundaries

| Boundary | Invariant |
|---|---|
| Browser → API | The browser talks to the Express API over HTTPS; it never holds database credentials or JWT signing secrets |
| Authentication | API validates JWT signatures, expiry, current database role and session version on protected requests |
| Authorisation | Ownership and role checks run server-side, even when the React UI already hides a control |
| Booking | Server determines owner, freelancer and price; UUID-v4 idempotency key prevents duplicate records |
| Persistence | Booking completion and the simulated payment commit in one MongoDB transaction |
| Income | Only the authenticated freelancer's confirmed transactions feed reporting |
| Logging | Allowlisted structured events; never log tokens, credentials, request bodies or personal data |
| Containers | API and Nginx client run as non-root processes with localhost-bound development ports |
| Tests | Unit tests and isolated end-to-end suites remain reproducible and block regressions |

Important implementation locations:

```text
api/index.js                    Express bootstrap and HTTPS
api/routes/                    Route authentication and endpoint boundaries
api/controllers/               Booking, income, authentication and gig workflows
api/middleware/                Auth, roles, validation, sanitisation and limits
api/models/                    MongoDB schemas
api/services/                  Tax and income calculations
api/utils/                     JWT helpers and event logging
client/src/                    React application
client/src/context/            Auth and session state
client/src/services/api.js     Shared API request logic
postman/                      Functional and security request suites
e2e/                          Browser-level tests
compose.yaml                  Local Docker stack and persistent MongoDB replica set
compose.ci.yaml               Disposable CI integration database
.github/workflows/ci.yml      CI jobs and final quality gate
scripts/ci/                   CI test orchestration and validation
```

## 4. Code and UI conventions

- Keep React components focused; reuse the existing `AuthContext`, route guards and shared `api.js` service rather than creating parallel request logic.
- Keep backend modules separated by routes, middleware, controllers, services and models. Validate at the boundary and enforce domain invariants in the appropriate service/controller.
- Keep changes targeted. Do not replace functioning project code with a generic boilerplate rewrite.
- Use consistent JavaScript code formatting and **short, functional comments** explaining non-obvious behaviour and security decisions. Do not add redundant comments or commentary about the history of a change.
- Preserve existing naming conventions and API response contracts.
- Keep the interface minimal, typography-driven and high contrast. Prefer black/near-black surfaces, neutral text, square corners, whitespace and deliberate hierarchy. Avoid gradients, glows, icons and ornamental interface patterns.
- Prefer accessible semantic controls, visible focus states, keyboard navigation and useful empty/loading/error states.

## 5. Development workflow

Start changes from the latest personal `dev` branch and use a scoped feature branch.

```bash
cd ~/Documents/GitHub/HustleHub-Plus
git switch dev
git pull --ff-only origin dev
git switch -c feature/<short-topic>
```

Before changing code:

1. Read the relevant source, test suite, route contracts and architecture/security documents.
2. Identify the smallest change that satisfies the requirement.
3. Add or adjust a test for behaviour or a security invariant that changes.
4. Keep the work broken into reviewable commits (`feat:`, `fix:`, `test:`, `docs:`, `ci:`).
5. Use pull requests into `dev` once the personal CI and branch rules have been configured.

When implementing fixes in a separate development conversation, provide **the complete contents of every changed file**, with its exact repository-relative path before the code. Keep the same commenting style and explain how to verify the change. Never assume the file still matches a previous snapshot.

## 6. Local execution

The normal Compose project runs a persistent MongoDB replica set on its own Docker network. Follow the [Compose setup](docs/docker/compose.md) to create a signing secret, start the app, and trust the local HTTPS certificate. The [README](README.md#option-b--native-development-servers) also gives the host API and Vite setup against the same Docker database.

Other local stacks can conflict on ports 4000 and 5173. Integration suites use the separate `hustlehub-ci` project. They need the application ports free for each run.

## 7. Testing strategy

Run targeted unit tests during development, then the broader suites at meaningful milestones.

```bash
npm --prefix api test
npm --prefix client test
npm --prefix client run lint
npm --prefix client run build
```

Coverage and analysis inputs:

```bash
npm --prefix api run test:coverage
npm --prefix client run test:coverage
```

For end-to-end validation, use the **disposable Docker integration stack** wherever possible. The Postman and Playwright suites create accounts and transactions; don't repeatedly run them against a persistent personal demonstration database. Every full API-backed suite needs a fresh API process because the current rate limiters are in memory.

Tests must continue to cover:

- Authentication, protected profile access and logout-based session invalidation.
- Client/freelancer/admin role separation and cross-account ownership checks.
- Gig validation, publishing, editing, visibility and deletion.
- Booking creation, idempotent retry, key conflict and atomic transaction records.
- Financial aggregation, monthly totals and independent tax calculation.
- Controlled error codes, rate limits, security headers and invalid input.
- A real-browser registration → gig → booking → income journey.

The CI integration suite uses disposable MongoDB with a replica set, generated credentials and an isolated TLS certificate. See [CI integration guide](docs/ci/devsecops.md) and [browser tests](docs/testing/e2e-playwright.md).

## 8. Personal service ownership

The [external service inventory](docs/docker/local-services.md) lists the local workflows for persistence, logging, and analysis along with the remaining download and collaboration services.

- **Database:** Compose starts with an empty local MongoDB volume. The API can use a separately configured MongoDB replica set outside Compose when needed. Migrate existing records only with authorisation.
- **Signing and administrator access:** Use a locally generated JWT signing secret and promote only a controlled account. Rotate the older administrator credential wherever it is still valid.
- **Observability:** Use Docker logs or the local Grafana and Loki overlay. The optional native Grafana Cloud transport reads its credentials from the API environment.
- **Static analysis:** Run the local SonarQube service or configure the personal repository's optional SonarCloud gate as described in the [service inventory](docs/docker/local-services.md#local-sonarqube).
- **GitHub:** Configure repository-owned Actions variables, secrets and branch rules in GitHub. Require the passing `CI gate` for merges into `dev`.

## 9. Security and release checks

Before sharing the repository broadly or deploying it:

- [ ] Audit old commits, committed exports, screenshots and documentation for embedded credentials or private information.
- [ ] Rotate the known historically exposed administrator credential everywhere it is still valid.
- [ ] Verify a live SonarCloud quality gate if that hosted service is enabled.
- [ ] Use a fresh JWT signing secret and provision any deployment database under your own account.
- [ ] Confirm role/ownership, booking idempotency and tax invariants under the current code.
- [ ] Verify localhost development TLS and hosting-grade TLS separately.
- [ ] Review unpinned JWT algorithm verification, browser-facing CSP, session storage exposure and in-memory rate limits before public deployment.
- [ ] Confirm the difference between simulated transactions and real financial processing remains clear in UI and docs.
- [ ] Require relevant checks for merges into `dev`.
- [ ] Update the source snapshot after release and record its exact commit.

## 10. Snapshot and handover workflow

A snapshot is a **shareable, redacted view of the current source**, not a replacement for the Git repository. To establish a new source of truth:

1. Merge intended changes into personal `dev` and verify the working tree is clean.
2. Check `git rev-parse HEAD` against `git rev-parse origin/dev`.
3. Run a personal-repository snapshot script that captures tracked text files, commit metadata and this playbook, while excluding local secrets, certificates and binary evidence.
4. Inspect the output for credentials before sharing it. Automated redaction is a precaution, not a guarantee.
5. In a new conversation, supply the **latest source snapshot** and this playbook. Treat the captured source as the code baseline and re-check changed files before making replacements.

**Git history preserves original collaboration and older documentation.** The portfolio-facing README and playbook describe current product development; neither rewrites authorship, earlier commits or external records.
