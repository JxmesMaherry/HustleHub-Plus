const mongoose = require('mongoose');

const Gig = require('../models/Gig');
const Booking = require('../models/Booking');
const Transaction = require('../models/Transaction');
const eventLogger = require('../utils/logger');

const STATUS_TRANSITIONS = {
  accepted: { freelancer: ['requested'] },
  declined: { freelancer: ['requested'] },
  completed: { freelancer: ['accepted'] },
  cancelled: { client: ['requested', 'accepted'], freelancer: ['accepted'] }
};

const toBookingResponse = (booking, role) => ({
  id: booking.id,
  gig: booking.gig,
  gigTitle: booking.gigTitle,
  client: booking.client,
  freelancer: booking.freelancer,
  amount: booking.amount,
  status: booking.status,
  statusHistory: booking.statusHistory ?? [],
  availableStatuses: Object.entries(STATUS_TRANSITIONS)
    .filter(([, roles]) => roles[role]?.includes(booking.status))
    .map(([status]) => status),
  createdAt: booking.createdAt,
  updatedAt: booking.updatedAt
});

const toTransactionResponse = (transaction) => ({
  id: transaction.id,
  booking: transaction.booking,
  client: transaction.client,
  freelancer: transaction.freelancer,
  amount: transaction.amount,
  status: transaction.status,
  createdAt: transaction.createdAt
});

async function findRecordedTransaction(booking, session) {
  // Legacy confirmed bookings were settled before the lifecycle was introduced.
  if (booking.status !== 'completed' && booking.status !== 'confirmed') return null;

  const query = Transaction.findOne({ booking: booking._id });
  const transaction = await (session ? query.session(session) : query);
  if (!transaction) throw new Error('Settled booking is missing its transaction');
  return transaction;
}

async function sendExistingResponse(res, booking, gigId) {
  if (String(booking.gig) !== gigId) {
    return res.status(409).json({
      error: 'Idempotency-Key has already been used for a different booking'
    });
  }

  const transaction = await findRecordedTransaction(booking);
  return res.status(200).json({
    message: 'Booking request already exists',
    replayed: true,
    booking: toBookingResponse(booking, 'client'),
    transaction: transaction ? toTransactionResponse(transaction) : null
  });
}

const createBooking = async (req, res, next) => {
  try {
    const clientId = req.auth.id;
    const gigId = req.body.gigId;
    const requestKey = req.bookingRequestKey;
    const filter = { client: clientId, requestKey };

    // Replays work even after the gig is removed or the booking changes status.
    const existing = await Booking.findOne(filter);
    if (existing) return await sendExistingResponse(res, existing, gigId);

    const gig = await Gig.findOne({ _id: gigId, active: true });
    if (!gig) {
      return res.status(404).json({ error: 'Gig not found or unavailable' });
    }

    let booking;
    try {
      booking = await Booking.create({
        gig: gig._id,
        gigTitle: gig.title,
        client: clientId,
        freelancer: gig.freelancer,
        amount: gig.price,
        status: 'requested',
        statusHistory: [{ status: 'requested', at: new Date(), by: 'client' }],
        requestKey
      });
    } catch (error) {
      if (error?.code === 11000) {
        const winner = await Booking.findOne(filter);
        if (winner) return await sendExistingResponse(res, winner, gigId);
      }
      throw error;
    }

    return res.status(201).json({
      message: 'Booking request submitted',
      replayed: false,
      booking: toBookingResponse(booking, 'client'),
      transaction: null
    });
  } catch (error) {
    return next(error);
  }
};

const updateBookingStatus = async (req, res, next) => {
  const { id } = req.params;
  const { status } = req.body ?? {};

  if (!mongoose.isObjectIdOrHexString(id)) {
    return res.status(400).json({ error: 'Invalid booking ID' });
  }
  if (typeof status !== 'string' || !Object.hasOwn(STATUS_TRANSITIONS, status) ||
      Object.keys(req.body).length !== 1) {
    return res.status(400).json({ error: 'Provide only a valid booking status' });
  }

  const { id: userId, role } = req.auth;
  try {
    const result = await mongoose.connection.transaction(async (session) => {
      const booking = await Booking.findOne({ _id: id, [role]: userId }).session(session);
      if (!booking) return { code: 404, error: 'Booking not found' };

      const fromStatuses = STATUS_TRANSITIONS[status][role];
      if (!fromStatuses) return { code: 403, error: 'Your role cannot perform this booking action' };

      if (booking.status === status) {
        const transaction = await findRecordedTransaction(booking, session);
        return { booking, transaction };
      }
      if (!fromStatuses.includes(booking.status)) {
        return { code: 409, error: 'This action is unavailable for the current booking status' };
      }

      const at = new Date();
      booking.status = status;
      booking.statusHistory ??= [];
      booking.statusHistory.push({ status, by: role, at });
      await booking.save({ session });

      // A failed payment write rolls back the status and activity together.
      let transaction = null;
      if (status === 'completed') {
        [transaction] = await Transaction.create([{
          booking: booking._id,
          client: booking.client,
          freelancer: booking.freelancer,
          amount: booking.amount,
          status: 'confirmed',
          createdAt: at
        }], { session });
      }
      return { booking, transaction, changed: true };
    });

    if (result.error) {
      return res.status(result.code).json({ error: result.error });
    }

    if (result.changed && result.transaction) {
      eventLogger.logEvent('transaction.commit', 'success', {
        requestId: req.requestId,
        method: req.method,
        statusCode: 200
      });
    }

    return res.status(200).json({
      booking: toBookingResponse(result.booking, role),
      transaction: result.transaction ? toTransactionResponse(result.transaction) : null
    });
  } catch (error) {
    return next(error);
  }
};

const getMyBookings = async (req, res, next) => {
  try {
    const bookings = await Booking.find({
      client: req.auth.id
    }).sort({ createdAt: -1 });

    return res.status(200).json({
      bookings: bookings.map((booking) => toBookingResponse(booking, 'client'))
    });
  } catch (error) {
    return next(error);
  }
};

const getFreelancerBookings = async (req, res, next) => {
  try {
    const bookings = await Booking.find({
      freelancer: req.auth.id
    }).sort({ createdAt: -1 });

    return res.status(200).json({
      bookings: bookings.map((booking) => toBookingResponse(booking, 'freelancer'))
    });
  } catch (error) {
    return next(error);
  }
};

const getBookingById = async (req, res, next) => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) {
    return res.status(400).json({ error: 'Invalid booking ID' });
  }

  try {
    const { id, role } = req.auth;
    const booking = await Booking.findOne({
      _id: req.params.id,
      [role]: id
    });

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    return res.status(200).json({ booking: toBookingResponse(booking, role) });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  createBooking,
  getMyBookings,
  getFreelancerBookings,
  getBookingById,
  updateBookingStatus
};
