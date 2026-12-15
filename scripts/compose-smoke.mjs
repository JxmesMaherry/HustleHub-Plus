import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { resolve } from 'node:path';

const CI_MONGO_URI = 'mongodb://mongo:27017/hustlehub_ci?replicaSet=rs0';
const FRONTEND_ORIGIN = 'http://localhost:5173';
const CERT_PATH = process.env.COMPOSE_CI_CA_PATH || 'api/certs/compose-ci-localhost-cert.pem';

// Reject destructive integration tests unless the isolated Compose database is active.
function assertDisposableDatabase() {
  const code = `
    if (process.env.COMPOSE_CI_FIXTURE !== 'true' ||
        process.env.MONGO_URI !== ${JSON.stringify(CI_MONGO_URI)} ||
        typeof process.env.JWT_SECRET !== 'string' ||
        process.env.JWT_SECRET.length < 32) process.exit(2);
  `;
  execFileSync('docker', [
    'compose', '-p', 'hustlehub-ci', '-f', 'compose.yaml', '-f', 'compose.ci.yaml',
    'exec', '-T', 'api', 'node', '-e', code
  ], { stdio: 'ignore', timeout: 15000 });
}

// Use the generated certificate to verify HTTPS without disabling TLS checks.
function send({ secure = true, path, method = 'GET', body, token, requestKey, ca }) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (secure) headers.Origin = FRONTEND_ORIGIN;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (requestKey) headers['Idempotency-Key'] = requestKey;
  const payload = body === undefined ? undefined : JSON.stringify(body);

  return new Promise((resolveResult, reject) => {
    const transport = secure ? httpsRequest : httpRequest;
    const options = {
      hostname: '127.0.0.1',
      port: secure ? 4000 : 5173,
      path,
      method,
      headers,
      ...(secure ? { ca, servername: 'localhost' } : {})
    };
    const request = transport(options, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (part) => {
        text += part;
        if (text.length > 128 * 1024) request.destroy(new Error('Oversized smoke-test response'));
      });
      response.on('end', () => {
        let data;
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
        resolveResult({ status: response.statusCode, headers: response.headers, data, text });
      });
    });
    request.setTimeout(15000, () => request.destroy(new Error('Smoke-test request timed out')));
    request.once('error', reject);
    request.end(payload);
  });
}

async function run() {
  assertDisposableDatabase();
  const ca = readFileSync(resolve(CERT_PATH));
  const api = (path, options = {}) => send({ path, ca, ...options });

  const health = await api('/health');
  assert.equal(health.status, 200, 'API must return HTTP 200');
  assert.equal(health.data?.status, 'OK');
  assert.equal(health.data?.protocol, 'HTTPS');
  assert.equal(health.headers['access-control-allow-origin'], FRONTEND_ORIGIN);
  console.log('PASS: TLS-verified API health and browser CORS origin');

  for (const path of ['/', '/login', '/bookings', '/freelancer/dashboard', '/admin']) {
    const page = await send({ secure: false, path });
    assert.equal(page.status, 200, `SPA route ${path} must return HTTP 200`);
    assert.match(page.headers['content-type'] || '', /text\/html/);
    assert.match(page.text, /id="root"/);
  }
  const absentAsset = await send({ secure: false, path: '/assets/does-not-exist.js' });
  assert.equal(absentAsset.status, 404, 'Missing build assets must return 404');
  console.log('PASS: frontend static serving, SPA fallback, missing asset status');

  const unique = randomUUID().replaceAll('-', '');
  const password = `Smoke${randomUUID()}A1!`;
  const freelancerEmail = `freelancer-${unique}@example.test`;
  const clientEmail = `client-${unique}@example.test`;

  async function createAccount(fullName, email, role) {
    const registration = await api('/api/auth/register', {
      method: 'POST',
      body: { fullName, email, password, role }
    });
    assert.equal(registration.status, 201, `${role} registration failed`);

    const login = await api('/api/auth/login', {
      method: 'POST',
      body: { email, password }
    });
    assert.equal(login.status, 200, `${role} login failed`);
    assert.equal(typeof login.data?.token, 'string');
    return login.data.token;
  }

  const freelancerToken = await createAccount('Smoke Freelancer', freelancerEmail, 'freelancer');
  const clientToken = await createAccount('Smoke Client', clientEmail, 'client');
  const otherFreelancer = await createAccount('Other Freelancer', `other-${unique}@example.test`, 'freelancer');
  console.log('PASS: isolated freelancer/client registration and login');

  const createdGig = await api('/api/gigs', {
    method: 'POST',
    token: freelancerToken,
    body: {
      title: 'Compose smoke service',
      description: 'A disposable service used only by the isolated integration test.',
      category: 'Web Development',
      price: 123.45,
      active: true
    }
  });
  assert.equal(createdGig.status, 201, 'Gig creation failed');
  assert.ok(createdGig.data?.gig?.id, 'Gig creation must return an ID');
  console.log('PASS: authenticated freelancer gig creation');

  const requestBooking = (requestKey = randomUUID()) => api('/api/bookings', {
    method: 'POST',
    token: clientToken,
    requestKey,
    body: { gigId: createdGig.data.gig.id }
  });
  const transition = (id, status, token = freelancerToken) => api(`/api/bookings/${id}/status`, {
    method: 'PATCH',
    token,
    body: { status }
  });
  const incomeForFreelancer = async () => {
    const income = await api('/api/income/me', { token: freelancerToken });
    assert.equal(income.status, 200);
    return income.data;
  };
  const requestKey = randomUUID();
  const firstBooking = await requestBooking(requestKey);
  assert.equal(firstBooking.status, 201, 'Booking creation failed');
  assert.equal(firstBooking.data?.booking?.amount, 123.45);
  assert.equal(firstBooking.data.booking.status, 'requested');
  assert.equal(firstBooking.data.transaction, null);
  assert.equal(firstBooking.data?.replayed, false);

  const replay = await requestBooking(requestKey);
  assert.equal(replay.status, 200, 'Booking replay failed');
  assert.equal(replay.data?.replayed, true);
  assert.equal(replay.data?.booking?.id, firstBooking.data.booking.id);
  assert.equal(replay.data.transaction, null);

  const clientBookings = await api('/api/bookings/mine', { token: clientToken });
  assert.equal(clientBookings.status, 200);
  assert.equal(clientBookings.data?.bookings?.length, 1, 'Replay must not duplicate bookings');

  const bookingId = firstBooking.data.booking.id;
  const freelancerView = await api(`/api/bookings/${bookingId}`, { token: freelancerToken });
  assert.equal(freelancerView.status, 200);
  assert.deepEqual(freelancerView.data.booking.availableStatuses, ['accepted', 'declined']);
  assert.equal((await api(`/api/bookings/${bookingId}`, { token: otherFreelancer })).status, 404);
  assert.equal((await incomeForFreelancer()).transactionCount, 0);
  assert.equal((await transition(bookingId, 'accepted', clientToken)).status, 403);
  assert.equal((await transition(bookingId, 'accepted', otherFreelancer)).status, 404);
  assert.equal((await transition(bookingId, 'completed')).status, 409);

  const accepted = await transition(bookingId, 'accepted');
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.booking.status, 'accepted');
  assert.equal(accepted.data.transaction, null);
  assert.equal((await incomeForFreelancer()).totalIncome, 0);

  const completed = await Promise.all([
    transition(bookingId, 'completed'),
    transition(bookingId, 'completed')
  ]);
  for (const result of completed) {
    assert.equal(result.status, 200);
    assert.equal(result.data.booking.status, 'completed');
    assert.deepEqual(result.data.booking.statusHistory.map(({ status }) => status), ['requested', 'accepted', 'completed']);
    assert.equal(result.data.transaction.booking, bookingId);
    assert.equal(result.data.transaction.amount, 123.45);
    assert.equal(result.data.transaction.id, completed[0].data.transaction.id);
  }
  assert.equal((await transition(bookingId, 'cancelled', clientToken)).status, 409);
  const clientView = await api(`/api/bookings/${bookingId}`, { token: clientToken });
  assert.equal(clientView.data.booking.status, 'completed');
  assert.deepEqual(clientView.data.booking.availableStatuses, []);
  assert.equal((await requestBooking(requestKey)).data.transaction.id, completed[0].data.transaction.id);

  const declinedId = (await requestBooking()).data.booking.id;
  assert.equal((await transition(declinedId, 'declined')).data.booking.status, 'declined');
  assert.equal((await transition(declinedId, 'accepted')).status, 409);

  const withdrawnId = (await requestBooking()).data.booking.id;
  const withdrawn = await transition(withdrawnId, 'cancelled', clientToken);
  assert.equal(withdrawn.data.booking.status, 'cancelled');
  assert.equal(withdrawn.data.booking.statusHistory.at(-1).by, 'client');

  const cancelledId = (await requestBooking()).data.booking.id;
  assert.equal((await transition(cancelledId, 'accepted')).status, 200);
  assert.equal((await transition(cancelledId, 'cancelled')).data.booking.status, 'cancelled');
  assert.equal((await transition(cancelledId, 'completed')).status, 409);

  const income = await incomeForFreelancer();
  assert.equal(income.totalIncome, 123.45);
  assert.equal(income.transactionCount, 1);
  console.log('PASS: booking ownership, lifecycle transitions, idempotent completion and freelancer income');
  console.log('P3-11 disposable Compose integration smoke test: PASSED');
}

run().catch((error) => {
  console.error('P3-11 smoke test failed:', error.message);
  console.error('The test requires the isolated hustlehub-ci Compose project.');
  process.exitCode = 1;
});
