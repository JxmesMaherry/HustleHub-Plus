'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Gig = require('../models/Gig');
const Booking = require('../models/Booking');
const Transaction = require('../models/Transaction');
const validateBooking = require('../middleware/validateBooking');
const { createBooking, updateBookingStatus } = require('../controllers/bookingController');
const { createHttpContext } = require('./helpers/http');
const eventLogger = require('../utils/logger');

const CLIENT_A = '507f191e810c19729de860ea';
const CLIENT_B = '507f191e810c19729de860eb';
const GIG_A = '507f1f77bcf86cd799439011';
const GIG_B = '507f1f77bcf86cd799439012';
const KEY_A = '123e4567-e89b-42d3-a456-426614174000';
const KEY_B = '123e4567-e89b-42d3-a456-426614174001';

function validate(body, header) {
  const context = createHttpContext(body, {
    headers: header === undefined ? {} : { 'idempotency-key': header }
  });
  validateBooking(context.req, context.res, context.next);
  return context;
}

function request(gigId, key, clientId = CLIENT_A) {
  return createHttpContext({ gigId }, {
    auth: { id: clientId, role: 'client' },
    bookingRequestKey: key
  });
}

async function book(gigId, key, clientId = CLIENT_A) {
  const context = request(gigId, key, clientId);
  await createBooking(context.req, context.res, context.next);
  return context;
}

// The model double enforces the same key per client and lets submissions race.
function createStore(t) {
  const bookings = [];
  const transactions = [];
  const settings = { gigActive: true };

  t.mock.method(Booking, 'findOne', async (filter) =>
    bookings.find((row) => row.client === filter.client && row.requestKey === filter.requestKey) || null);
  t.mock.method(Transaction, 'findOne', async (filter) =>
    transactions.find((row) => row.booking === filter.booking) || null);
  t.mock.method(Gig, 'findOne', async (filter) => settings.gigActive ? {
    _id: filter._id,
    title: 'Booking lifecycle test gig',
    freelancer: '507f191e810c19729de860ec',
    price: 450.25
  } : null);
  t.mock.method(Booking, 'create', async (record) => {
    await new Promise(setImmediate);
    if (bookings.some((row) => row.client === record.client && row.requestKey === record.requestKey)) {
      throw Object.assign(new Error('Duplicate key'), { code: 11000 });
    }
    const id = String(bookings.length + 1).padStart(24, '0');
    const booking = { ...record, _id: id, id, createdAt: new Date(), updatedAt: new Date() };
    bookings.push(booking);
    return booking;
  });

  return { bookings, transactions, settings };
}

test('booking model defines a unique per-client request index for new records only', () => {
  const index = Booking.schema.indexes().find(([fields]) =>
    fields.client === 1 && fields.requestKey === 1
  );

  assert.ok(index);
  assert.equal(index[1].unique, true);
  assert.deepEqual(index[1].partialFilterExpression, {
    requestKey: { $type: 'string' }
  });
});

test('database startup creates booking indexes before reporting readiness', async (t) => {
  const connectDB = require('../config/db');
  const before = process.env.MONGO_URI;
  const events = [];

  t.mock.method(mongoose, 'connect', async () => { events.push('connect'); });
  t.mock.method(Booking, 'createIndexes', async () => { events.push('booking indexes'); });
  t.mock.method(Transaction, 'createIndexes', async () => { events.push('transaction indexes'); });
  t.mock.method(eventLogger, 'logEvent', (event, outcome) => {
    if (event === 'database.ready' && outcome === 'success') events.push('ready');
  });
  process.env.MONGO_URI = 'mongodb://localhost:27017/hustlehub_test';

  try {
    await connectDB();
    assert.deepEqual(events, ['connect', 'booking indexes', 'transaction indexes', 'ready']);
  } finally {
    if (before === undefined) delete process.env.MONGO_URI;
    else process.env.MONGO_URI = before;
  }
});

test('booking input requires an exact UUID v4 request key', () => {
  for (const header of [
    undefined,
    'short',
    '123e4567-e89b-12d3-a456-426614174000',
    '123e4567-e89b-42d3-7456-426614174000',
    ' 123e4567-e89b-42d3-a456-426614174000 ',
    [KEY_A]
  ]) {
    const result = validate({ gigId: GIG_A }, header);
    assert.equal(result.res.statusCode, 400);
    assert.equal(result.nextCalls.length, 0);
  }

  const valid = validate({ gigId: GIG_A.toUpperCase() }, KEY_A.toUpperCase());
  assert.equal(valid.nextCalls.length, 1);
  assert.equal(valid.req.bookingRequestKey, KEY_A);
  assert.deepEqual(valid.req.body, { gigId: GIG_A });
});

test('a new request snapshots the gig and creates no simulated payment', async (t) => {
  const store = createStore(t);
  const result = await book(GIG_A, KEY_A);

  assert.equal(result.res.statusCode, 201);
  assert.equal(result.res.body.replayed, false);
  assert.equal(result.res.body.transaction, null);
  assert.equal(result.res.body.booking.status, 'requested');
  assert.deepEqual(result.res.body.booking.availableStatuses, ['cancelled']);
  assert.equal(store.bookings[0].requestKey, KEY_A);
  assert.equal(store.bookings[0].amount, 450.25);
  assert.equal(store.bookings[0].gigTitle, 'Booking lifecycle test gig');
  assert.equal(store.transactions.length, 0);
});

test('same key and gig returns the original request even after gig removal', async (t) => {
  const store = createStore(t);
  const first = await book(GIG_A, KEY_A);
  store.settings.gigActive = false;
  const second = await book(GIG_A, KEY_A);

  assert.equal(first.res.statusCode, 201);
  assert.equal(second.res.statusCode, 200);
  assert.equal(second.res.body.replayed, true);
  assert.equal(second.res.body.booking.id, first.res.body.booking.id);
  assert.equal(second.res.body.transaction, null);
  assert.equal(store.bookings.length, 1);
});

test('reusing a key for a different gig returns 409 without writing', async (t) => {
  const store = createStore(t);
  await book(GIG_A, KEY_A);
  const conflict = await book(GIG_B, KEY_A);

  assert.equal(conflict.res.statusCode, 409);
  assert.match(conflict.res.body.error, /Idempotency-Key/);
  assert.equal(store.bookings.length, 1);
  assert.equal(store.transactions.length, 0);
});

test('same gig can be requested again with a different key', async (t) => {
  const store = createStore(t);
  const first = await book(GIG_A, KEY_A);
  const second = await book(GIG_A, KEY_B);

  assert.equal(first.res.statusCode, 201);
  assert.equal(second.res.statusCode, 201);
  assert.notEqual(first.res.body.booking.id, second.res.body.booking.id);
  assert.equal(store.bookings.length, 2);
  assert.equal(store.transactions.length, 0);
});

test('the same request key is independently scoped to each client', async (t) => {
  const store = createStore(t);
  const first = await book(GIG_A, KEY_A, CLIENT_A);
  const second = await book(GIG_A, KEY_A, CLIENT_B);

  assert.equal(first.res.statusCode, 201);
  assert.equal(second.res.statusCode, 201);
  assert.equal(store.bookings.length, 2);
});

test('concurrent matching submissions create a single pending booking', async (t) => {
  const store = createStore(t);
  const results = await Promise.all([book(GIG_A, KEY_A), book(GIG_A, KEY_A)]);

  assert.deepEqual(results.map((row) => row.res.statusCode).sort(), [200, 201]);
  assert.equal(store.bookings.length, 1);
  assert.equal(store.transactions.length, 0);
  assert.equal(results[0].res.body.booking.id, results[1].res.body.booking.id);
});

test('concurrent conflicting submissions accept only one requested gig', async (t) => {
  const store = createStore(t);
  const results = await Promise.all([book(GIG_A, KEY_A), book(GIG_B, KEY_A)]);

  assert.deepEqual(results.map((row) => row.res.statusCode).sort(), [201, 409]);
  assert.equal(store.bookings.length, 1);
  assert.equal(store.transactions.length, 0);
});

test('a settled replay returns its original transaction and fails if the record is missing', async (t) => {
  const store = createStore(t);
  await book(GIG_A, KEY_A);
  const booking = store.bookings[0];
  booking.status = 'confirmed';
  const transaction = { id: '507f191e810c19729de860ee', booking: booking._id };
  store.transactions.push(transaction);

  const valid = await book(GIG_A, KEY_A);
  assert.equal(valid.res.statusCode, 200);
  assert.equal(valid.res.body.booking.status, 'confirmed');
  assert.deepEqual(valid.res.body.booking.availableStatuses, []);
  assert.equal(valid.res.body.transaction.id, transaction.id);

  store.transactions.pop();
  const inconsistent = await book(GIG_A, KEY_A);
  assert.equal(inconsistent.res.body, undefined);
  assert.match(inconsistent.nextCalls[0].message, /missing its transaction/);
});

test('a failed completion payment leaves the accepted booking unchanged', async (t) => {
  const freelancer = '507f191e810c19729de860ec';
  const at = new Date();
  let stored = {
    id: '507f1f77bcf86cd799439013',
    _id: '507f1f77bcf86cd799439013',
    client: CLIENT_A,
    freelancer,
    amount: 450.25,
    status: 'accepted',
    statusHistory: [{ status: 'accepted', by: 'freelancer', at }]
  };
  const session = {};
  const commits = [];
  let failPayment = true;

  t.mock.method(mongoose.connection, 'transaction', async (callback) => {
    const result = await callback(session);
    stored = session.pending;
    return result;
  });
  t.mock.method(Booking, 'findOne', (filter) => ({
    session: async (usedSession) => {
      assert.equal(usedSession, session);
      assert.deepEqual(filter, { _id: stored.id, freelancer });
      return {
        ...stored,
        statusHistory: [...stored.statusHistory],
        async save({ session: writeSession }) {
          assert.equal(writeSession, session);
          session.pending = this;
        }
      };
    }
  }));
  t.mock.method(Transaction, 'create', async ([record], { session: writeSession }) => {
    assert.equal(writeSession, session);
    assert.equal(record.amount, 450.25);
    if (failPayment) throw new Error('Payment write failed');
    return [{ ...record, id: '507f191e810c19729de860ee' }];
  });
  t.mock.method(eventLogger, 'logEvent', (event) => commits.push(event));

  async function complete() {
    const context = createHttpContext({ status: 'completed' }, {
      params: { id: stored.id }, auth: { role: 'freelancer', id: freelancer }
    });
    await updateBookingStatus(context.req, context.res, context.next);
    return context;
  }

  const failure = await complete();
  assert.match(failure.nextCalls[0].message, /Payment write failed/);
  assert.equal(stored.status, 'accepted');
  assert.equal(stored.statusHistory.length, 1);
  assert.deepEqual(commits, []);

  failPayment = false;
  const success = await complete();
  assert.equal(success.res.statusCode, 200);
  assert.equal(stored.status, 'completed');
  assert.equal(stored.statusHistory.length, 2);
  assert.equal(success.res.body.transaction.amount, 450.25);
  assert.deepEqual(commits, ['transaction.commit']);
});

test('unavailable gigs return 404 without creating financial records', async (t) => {
  const store = createStore(t);
  store.settings.gigActive = false;
  const result = await book(GIG_A, KEY_A);

  assert.equal(result.res.statusCode, 404);
  assert.equal(store.bookings.length, 0);
  assert.equal(store.transactions.length, 0);
});
