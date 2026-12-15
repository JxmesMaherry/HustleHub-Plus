// Shape checks and messages for /api/bookings responses.

export const BOOKING_STATUS_LABELS = {
  requested: 'Requested',
  accepted: 'Accepted',
  declined: 'Declined',
  completed: 'Completed',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
  unknown: 'Unknown'
};

export const BOOKING_ACTION_LABELS = {
  accepted: 'Accept booking',
  declined: 'Decline booking',
  completed: 'Mark complete',
  cancelled: 'Cancel booking'
};

export function hasRecordedPayment(booking) {
  return booking.status === 'completed' || booking.status === 'confirmed';
}

export function toSafeBooking(booking) {
  if (
    !booking || typeof booking.id !== 'string' || typeof booking.gig !== 'string' ||
    typeof booking.amount !== 'number' || !Number.isFinite(booking.amount)
  ) {
    return null;
  }

  return {
    id: booking.id,
    gigId: booking.gig,
    gigTitle: typeof booking.gigTitle === 'string' ? booking.gigTitle : '',
    amount: booking.amount,
    status: Object.hasOwn(BOOKING_STATUS_LABELS, booking.status) ? booking.status : 'unknown',
    statusHistory: Array.isArray(booking.statusHistory)
      ? booking.statusHistory.filter((event) =>
        event && Object.hasOwn(BOOKING_STATUS_LABELS, event.status) &&
        ['client', 'freelancer'].includes(event.by) &&
        typeof event.at === 'string' && Number.isFinite(Date.parse(event.at)))
      : [],
    availableStatuses: Array.isArray(booking.availableStatuses)
      ? booking.availableStatuses.filter((status) => Object.hasOwn(BOOKING_ACTION_LABELS, status))
      : [],
    createdAt: typeof booking.createdAt === 'string' ? booking.createdAt : null
  };
}

export function toSafeBookings(data) {
  return Array.isArray(data?.bookings) ? data.bookings.map(toSafeBooking).filter(Boolean) : null;
}

// A short, human-readable reference derived from the booking's database ID.
export function bookingReference(id) {
  return `HH-${id.slice(-8).toUpperCase()}`;
}

export function describeBookingError(error) {
  if (error?.name === 'AbortError') return null;

  if (error?.status === 429) {
    const seconds = Number(error.retryAfter);
    const wait = Number.isFinite(seconds) && seconds > 0
      ? `Try again in ${Math.ceil(seconds / 60)} minute${seconds > 60 ? 's' : ''}.`
      : 'Wait a few minutes before trying again.';
    return `Too many booking attempts. ${wait}`;
  }

  if (error?.status === 404) return 'This gig is no longer available to book.';
  if (error?.status === 403) return 'Only client accounts can book gigs.';
  if (error?.status === 401) return 'Your session ended. Please sign in again.';
  return error?.message || 'The booking request could not be sent.';
}
