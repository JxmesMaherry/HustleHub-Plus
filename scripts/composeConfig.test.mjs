import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const compose = read('compose.yaml');
const overlay = read('compose.ci.yaml');
const native = read('compose.native.yaml');
const nativeEnv = read('api/.env.example');
const monitoring = read('compose.monitoring.yaml');
const example = read('.env.example');
const certInit = read('docker/cert-init.sh');
const tlsImage = read('docker/tls.Dockerfile');
const mongoInit = read('docker/mongo-init.sh');
const smoke = read('scripts/compose-smoke.mjs');

test('builds the existing API and client images from their own contexts', () => {
  assert.match(compose, /context: \.\/api/);
  assert.match(compose, /context: \.\/client/);
  assert.match(compose, /dockerfile: Dockerfile/g);
});

test('publishes both application ports only on localhost', () => {
  assert.match(compose, /127\.0\.0\.1:4000:4000/);
  assert.match(compose, /127\.0\.0\.1:5173:8080/);
  assert.doesNotMatch(compose, /\n\s+- "0\.0\.0\.0:/);
});

test('keeps the browser API origin public and HTTPS by default', () => {
  assert.match(compose, /VITE_API_URL: \$\{VITE_API_URL:-https:\/\/localhost:4000\}/);
  assert.match(example, /VITE_API_URL=https:\/\/localhost:4000/);
  assert.doesNotMatch(compose, /VITE_API_URL:.*http:\/\/api:/);
});

test('configures exact CORS origin to match the browser host port', () => {
  assert.match(compose, /CLIENT_ORIGIN: \$\{CLIENT_ORIGIN:-http:\/\/localhost:5173\}/);
  assert.match(example, /CLIENT_ORIGIN=http:\/\/localhost:5173/);
});

test('uses the local database even if an older environment still has an Atlas URI', () => {
  assert.match(compose, /MONGO_URI: mongodb:\/\/mongo:27017\/hustlehub\?replicaSet=rs0/);
  assert.match(compose, /JWT_SECRET: \$\{JWT_SECRET:-\}/);
  assert.doesNotMatch(example, /^MONGO_URI=/m);
  assert.match(example, /^JWT_SECRET=$/m);
  assert.doesNotMatch(compose, /mongodb\+srv:\/\//);
});

test('uses HTTPS inside the API container with trusted health probes', () => {
  assert.match(compose, /USE_HTTPS: "true"/);
  assert.match(compose, /SSL_KEY_PATH: \/app\/certs\/localhost-key\.pem/);
  assert.match(compose, /HEALTHCHECK_CA_CERT_PATH: \/app\/certs\/localhost-cert\.pem/);
  assert.match(compose, /tls_certs:\/app\/certs:ro/);
});

test('initialises local certificates separately from both application images', () => {
  assert.match(compose, /tls-init:/);
  assert.match(compose, /dockerfile: tls\.Dockerfile/);
  assert.match(compose, /service_completed_successfully/);
  assert.match(tlsImage, /RUN apk add --no-cache openssl/);
  assert.doesNotMatch(certInit, /apk add/);
  assert.match(certInit, /openssl req -x509/);
  assert.match(certInit, /subjectAltName=DNS:localhost,IP:127\.0\.0\.1/);
});

test('restricts the private TLS key to the API runtime user', () => {
  assert.match(certInit, /chown 1000:1000/);
  assert.match(certInit, /chmod 600 "\$key"/);
  assert.match(certInit, /chmod 644 "\$cert"/);
});

test('starts the frontend only after API container health succeeds', () => {
  assert.match(compose, /client:[\s\S]*depends_on:[\s\S]*api:[\s\S]*condition: service_healthy/);
});

test('the local replica set persists its data without publishing the database port', () => {
  const mongo = compose.split('  mongo:')[1].split('  mongo-init:')[0];
  assert.match(mongo, /image: mongo:8\.0/);
  assert.match(mongo, /--replSet.*rs0/);
  assert.match(mongo, /mongo_data:\/data\/db/);
  assert.doesNotMatch(mongo, /\n\s+ports:/);
  assert.doesNotMatch(overlay, /\n\s+ports:/);
});

test('native development opts in to a loopback bind and connects directly', () => {
  assert.match(native, /127\.0\.0\.1:27017:27017/);
  assert.match(nativeEnv, /mongodb:\/\/127\.0\.0\.1:27017\/hustlehub\?replicaSet=rs0&directConnection=true/);
});

test('the replica-set initializer waits for a writable primary', () => {
  assert.match(mongoInit, /rs\.initiate/);
  assert.match(mongoInit, /host: "mongo:27017"/);
  assert.match(mongoInit, /isWritablePrimary/);
  assert.match(compose, /mongo-init:[\s\S]*condition: service_healthy/);
  assert.match(compose, /mongo-init:\s*\n\s+condition: service_completed_successfully/);
});

test('CI uses its own database name and the shared replica-set startup', () => {
  assert.match(overlay, /^name: hustlehub-ci$/m);
  assert.match(overlay, /MONGO_URI: mongodb:\/\/mongo:27017\/hustlehub_ci\?replicaSet=rs0/);
  assert.match(overlay, /COMPOSE_CI_FIXTURE: "true"/);
  assert.doesNotMatch(overlay, /--replSet|mongo-init:/);
});

test('CI uses a generated signing secret rather than a committed credential', () => {
  assert.match(overlay, /JWT_SECRET: \$\{CI_JWT_SECRET:-\}/);
  assert.doesNotMatch(overlay, /JWT_SECRET: (?!\$\{)/);
});

test('CI disables outbound Grafana delivery', () => {
  for (const key of ['GRAFANA_LOKI_URL', 'GRAFANA_LOKI_USER', 'GRAFANA_LOKI_TOKEN']) {
    assert.match(overlay, new RegExp(`${key}: ""`));
  }
  assert.match(overlay, /LOCAL_LOKI_ENABLED: "false"/);
});

test('the default stack logs to stdout and optional monitoring runs entirely locally', () => {
  assert.doesNotMatch(compose, /GRAFANA_LOKI_|LOCAL_LOKI_ENABLED|loki:|grafana:/);
  assert.match(monitoring, /LOCAL_LOKI_ENABLED: "true"/);
  assert.match(monitoring, /loki_data:\/loki/);
  assert.match(monitoring, /grafana_data:\/var\/lib\/grafana/);
  assert.match(monitoring, /127\.0\.0\.1:3000:3000/);
  assert.doesNotMatch(monitoring, /3100:3100/);
  assert.match(read('docker/grafana/datasources.yaml'), /url: http:\/\/loki:3100/);
});

test('the demo has separate data and publishes only its browser port', () => {
  const demo = read('compose.demo.yaml');
  assert.match(demo, /^name: hustlehub-demo$/m);
  assert.match(demo, /ports: !reset \[\]/);
  assert.match(demo, /ports: !override \["127\.0\.0\.1:5180:8080"\]/);
  assert.match(demo, /MONGO_URI: mongodb:\/\/mongo:27017\/hustlehub_demo\?replicaSet=rs0/);
  assert.match(demo, /demo_public_cert:\/etc\/nginx\/hustlehub\/certs:ro/);
  assert.match(read('docker/demo-proxy.conf'), /proxy_ssl_verify on;/);
  assert.match(read('scripts/demo.sh'), /if \[ "\$mode" = "--seed" \]; then\n\s+demo_compose exec/);
});

test('the integration smoke script refuses non-disposable databases', () => {
  assert.match(smoke, /COMPOSE_CI_FIXTURE/);
  assert.match(smoke, /process\.env\.MONGO_URI/);
  assert.match(smoke, /hustlehub-ci/);
  assert.match(smoke, /process\.env\.JWT_SECRET\.length < 32/);
});

test('the integration workflow validates booking replay and income', () => {
  assert.match(smoke, /randomUUID\(\)/);
  assert.match(smoke, /\/api\/bookings/);
  assert.match(smoke, /replayed, true/);
  assert.match(smoke, /\/api\/income\/me/);
  assert.match(smoke, /\/api\/auth\/register/);
});

test('the smoke test verifies HTTPS using an explicit CA certificate', () => {
  assert.match(smoke, /server[name]*: 'localhost'/);
  assert.match(smoke, /readFileSync\(resolve\(CERT_PATH\)\)/);
  assert.doesNotMatch(smoke, /rejectUnauthorized:\s*false/);
});
