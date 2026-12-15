# External services and local alternatives

| Service | Role in the project | Local workflow |
|---|---|---|
| MongoDB Atlas | Former managed database for users, gigs, bookings and simulated transactions | Compose runs a MongoDB 8 replica set. The `mongo_data` volume stores development records. |
| Grafana Cloud Loki | Optional structured log delivery | Use `docker compose logs -f api` or add self-hosted Loki and Grafana. Both services persist their data in named volumes. |
| SonarQube Cloud | Optional hosted static analysis and quality gate | Run SonarQube Community Build in a separate Compose project and scan against its localhost URL. Hosted checks use repository-owned settings when enabled. |
| GitHub Actions and GitHub | Hosted checks, shared Git history and pull requests | Run the same test and build commands locally. Use GitHub when pushing branches, opening pull requests, or publishing hosted check results. |
| Postman and Playwright | API collections and browser automation | The CI runner uses checked-in collections without cloud reporting and runs Chromium against the local stack. |
| Image, package and browser download services | Tool and dependency distribution | The first setup needs access to image registries, Alpine, npm and, for browser tests, the Playwright browser CDN. Cached images support normal application startup. Fresh vulnerability audits query npm. |
| Authentication, payments and tax | Marketplace features | The application manages accounts locally, records simulated payments, and calculates its illustrative 2026/27 tax estimate from bundled rules. |

The demonstration video and engineering reference links are optional documentation. Opening those links uses the relevant public websites.

## Local Grafana and Loki

```bash
docker compose -f compose.yaml -f compose.monitoring.yaml up --build -d --wait
```

Open Grafana at `http://localhost:3000`. On first use, sign in with Grafana's default `admin` account and password `admin`, then set a local password. In **Explore**, select **HustleHub Loki** and run `{service="hustlehub-api"}`. The API sends structured events in batches every five seconds. Signing in or making a booking generates events you can see in Explore.

For the existing dashboard, import `docs/monitoring/grafana-dashboard.json` in Grafana and select **HustleHub Loki** when prompted for a data source. The `loki_data` and `grafana_data` volumes hold logs and Grafana state. Stop both with `docker compose -f compose.yaml -f compose.monitoring.yaml down`. The optional native Grafana Cloud integration is documented separately. [Grafana Cloud setup](../monitoring/grafana-cloud.md)

## Local SonarQube

```bash
docker compose -f compose.sonar.yaml up -d
```

Open `http://localhost:9000` once SonarQube starts. On first login, use `admin` as the initial username and password, then set a new password. Create a local project with key `hustlehub-plus` and generate a project analysis token. This development instance uses SonarQube's embedded database in the `sonar_data` volume. It can run separately from HustleHub. [SonarQube Community Build setup](https://docs.sonarsource.com/sonarqube-community-build/try-out-sonarqube)

With Node.js 24 and a [SonarScanner CLI](https://docs.sonarsource.com/sonarqube-community-build/analyzing-source-code/scanners/sonarscanner) for your host architecture, run the following from the repository root. Enter the local project token when prompted.

```bash
npm --prefix api ci
npm --prefix client ci
npm --prefix api run test:coverage
node scripts/ci/normalise-coverage.cjs api
npm --prefix client run test:coverage
node scripts/ci/normalise-coverage.cjs client

printf 'Local Sonar token: '
read -rs SONAR_TOKEN
printf '\n'
SONAR_HOST_URL=http://localhost:9000 SONAR_TOKEN="$SONAR_TOKEN" sonar-scanner
unset SONAR_TOKEN
```

The scanner uses the repo's source settings and both LCOV reports. It waits for the configured quality gate and returns its result. Stop SonarQube with `docker compose -f compose.sonar.yaml down`.

GitHub Actions can optionally require SonarCloud for `main`. To enable it for the personal repository, configure `SONAR_ORGANIZATION` and `SONAR_PROJECT_KEY` as Actions variables and `SONAR_TOKEN` as an Actions secret, then set `SONAR_ENABLED=true` as an Actions variable. The rest of the workflow runs with no Sonar account. [CI details](../ci/devsecops.md)
