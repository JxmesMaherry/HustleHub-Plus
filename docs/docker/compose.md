# Running HustleHub+ with Docker Compose

The default stack runs the React client, the HTTPS API and a single-node MongoDB 8 replica set. The replica set enables the transaction that commits booking completion and its simulated payment together. Compose waits for MongoDB to elect a writable primary before starting the API, then waits for API health before starting the client.

## Portfolio demo

From a clone, run `./scripts/demo.sh --seed` with Docker running and port 5180 available. Open [the demo](http://localhost:5180) and use the printed local credentials. Use `./scripts/demo.sh` for the same stack without inserting sample data. The demo launcher uses Bash-compatible shell tooling on macOS, Linux or WSL and requires Compose 2.24.4 or newer. [Compose override requirements](https://docs.docker.com/reference/compose-file/merge/#replace-value)

The `hustlehub-demo` project has its own MongoDB database and Docker volumes. It exposes only the browser port on loopback. Nginx verifies the API's certificate using a public-only volume, while the API reads its signing secret from a private volume. A browser can sign in without importing a certificate. The development stack still uses the separate frontend and HTTPS API ports below.

Seeding creates three reusable accounts and three gigs in one database transaction. It leaves existing demo data in place, including changes to sample gigs. `./scripts/demo.sh --stop` stops the demo and keeps its volumes. Running it again reuses its records and sign-ins.

## Start the application

Run these commands from the repository root with Docker Desktop or Docker Engine and Compose running. If you already have a root `.env` with a `JWT_SECRET`, keep it and skip the first command.

```bash
(umask 077; set -C; printf 'JWT_SECRET=%s\n' "$(openssl rand -hex 32)" > .env)
docker compose config --quiet
docker compose up --build -d --wait
docker compose ps
```

Compose uses the fixed internal address `mongodb://mongo:27017/hustlehub?replicaSet=rs0`. Existing Atlas and Grafana Cloud entries in the root `.env` can be removed. The API and MongoDB share a dedicated Docker network, and the default stack publishes no MongoDB host port. This development replica set relies on network isolation for access.

The browser uses `http://localhost:5173` for the React app and `https://localhost:4000` for the API. Keep `CLIENT_ORIGIN` and `VITE_API_URL` set to these addresses unless you intend to change the browser origin. Vite embeds its public API URL during the image build.

The first build downloads base images and packages. With the application images and the MongoDB image cached, use `docker compose up -d --wait` to start without rebuilding. OpenSSL is installed in the TLS initializer image at build time.

## Verify HTTPS

```bash
mkdir -p api/certs
docker compose cp api:/app/certs/localhost-cert.pem api/certs/compose-localhost-cert.pem
curl --fail --cacert api/certs/compose-localhost-cert.pem https://localhost:4000/health
curl --fail --silent --show-error -o /dev/null -w 'Frontend HTTP %{http_code}\n' http://localhost:5173/login
```

Expect API status `OK` over HTTPS, frontend HTTP `200`, and healthy `mongo`, `api`, and `client` containers. Both initializers should exit successfully. Trust the exported public certificate in your local certificate store before using the browser. Keep the private key in the Docker volume.

## Keep or inspect local data

```bash
docker compose exec -T mongo mongosh --quiet hustlehub --eval 'db.getCollectionNames()'
docker compose logs -f api
docker compose down
```

`docker compose down` preserves the `mongo_data` and `tls_certs` volumes. The next startup reuses them. Use `--volumes` only for a deliberate reset of your local database and certificate. The development database starts empty. Existing Atlas records remain where they were stored.

To replace an expired certificate in the default project while keeping your records, stop the stack with `docker compose down`, remove only `hustlehub_tls_certs` with `docker volume rm hustlehub_tls_certs`, then start the stack and trust the newly exported certificate.

To provision a local administrator, first register a client using the UI, then substitute its email in the command below. Sign in again after the update.

```bash
docker compose exec -T mongo mongosh --quiet hustlehub \
  --eval 'db.users.updateOne({email: "you@example.test", role: "client"}, {$set: {role: "admin"}})'
```

## Run the API and Vite on the host

Use the [native setup in the README](../../README.md#option-b--native-development-servers) for package installation, the signing secret and HTTPS. The following commands start just the database and expose port 27017 on loopback for the host-run API.

```bash
docker compose -f compose.yaml -f compose.native.yaml up -d --wait mongo
docker compose -f compose.yaml -f compose.native.yaml run --rm --no-deps mongo-init
```

In `api/.env`, use `MONGO_URI=mongodb://127.0.0.1:27017/hustlehub?replicaSet=rs0&directConnection=true`. The direct connection keeps the host-side driver on the published address even though the replica set advertises Docker's internal `mongo` hostname. Stop the native database with `docker compose -f compose.yaml -f compose.native.yaml down` before switching back to the full stack.

## Run integration tests with disposable data

The CI overlay shares the replica-set startup but selects the `hustlehub_ci` database under a separate `hustlehub-ci` Compose project. The runner generates short-lived signing and administrator credentials, validates isolation, and removes only the disposable project's containers and volumes. Stop the development stack first to free the two application ports.

```bash
docker compose down
node scripts/ci/integration.mjs smoke
```

The smoke test checks certificate trust, frontend routing, registration and login, creating a gig, requesting it, checking allowed transitions and ownership, completing it concurrently, and verifying the freelancer's income. The same runner supports `functional`, `security`, `limits` and `browser`. See the [CI setup](../ci/devsecops.md#local-verification-on-macos) for their dependencies.

## Troubleshoot

| Symptom | Check |
|---|---|
| API exits before becoming healthy | `docker compose logs mongo-init api`. Check writable-primary setup and the root `JWT_SECRET`. |
| Browser cannot connect | Visit the HTTPS health endpoint directly, trust the exported certificate, and confirm the API origin. |
| Port is in use | Stop the other Compose project or host process using that port. |
| CI cannot start | Stop any app using ports 4000 and 5173 and check for an existing `hustlehub-ci` project. |
| Working directory has old environment values | Run `docker compose config --quiet` before startup. In native mode update `api/.env` separately. |

The [external service inventory](local-services.md) covers local monitoring, static analysis and first-run downloads.
