const mongoose = require('mongoose');

const BOOKING_STATUSES = [
  'requested',
  'accepted',
  'declined',
  'completed',
  // Earlier bookings already recorded their simulated payment at creation.
  'confirmed',
  'cancelled'
];

const statusEventSchema = new mongoose.Schema({
  status: { type: String, required: true, enum: BOOKING_STATUSES },
  at: { type: Date, required: true },
  by: { type: String, required: true, enum: ['client', 'freelancer'] }
}, { _id: false });

const bookingSchema = new mongoose.Schema(
  {
    gig: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Gig',
      required: true,
      index: true
    },
    client: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    freelancer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    amount: {
      type: Number,
      required: true,
      min: 0.01
    },
    gigTitle: {
      type: String,
      immutable: true,
      maxlength: 100
    },
    status: {
      type: String,
      required: true,
      enum: BOOKING_STATUSES,
      default: 'requested'
    },
    statusHistory: { type: [statusEventSchema], default: undefined },
    requestKey: {
      type: String,
      immutable: true,
      minlength: 36,
      maxlength: 36
    }
  },
  {
    timestamps: true
  }
);

// The partial unique index preserves bookings created before request keys existed.
bookingSchema.index(
  { client: 1, requestKey: 1 },
  {
    name: 'unique_client_booking_request',
    unique: true,
    partialFilterExpression: { requestKey: { $type: 'string' } }
  }
);

module.exports = mongoose.model('Booking', bookingSchema);
