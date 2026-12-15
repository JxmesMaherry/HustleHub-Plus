import { useState } from 'react';
import { useAuth } from '../../context/useAuth';
import { BOOKING_ACTION_LABELS, bookingReference, toSafeBooking } from './bookingFormat';

const CONFIRM_MESSAGES = {
  accepted: 'Accept this client’s request?',
  declined: 'Decline this request?',
  completed: 'Mark this booking complete and record the simulated payment?',
  cancelled: 'Cancel this booking?'
};

export default function BookingActions({ booking, onUpdated }) {
  const { request } = useAuth();
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const bookingPath = `/api/bookings/${booking.id}`;

  async function updateStatus() {
    setBusy(true);
    setError('');

    try {
      const data = await request(`${bookingPath}/status`, {
        method: 'PATCH',
        body: { status: selected }
      });
      const updated = toSafeBooking(data?.booking);
      if (!updated) throw new Error('The booking update could not be verified.');
      onUpdated(updated);
    } catch (error) {
      setError(error.message || 'The booking could not be updated.');
      if (error.status === 409) {
        // A participant may have updated the booking since this page loaded.
        const latest = await request(bookingPath).catch(() => null);
        const updated = toSafeBooking(latest?.booking);
        if (updated) onUpdated(updated);
      }
    } finally {
      setSelected(null);
      setBusy(false);
    }
  }

  if (!booking.availableStatuses.length && !error) return null;

  return (
    <div className="booking-actions" role="group" aria-label={`Actions for ${bookingReference(booking.id)}`}>
      {error && <p className="field-error" role="alert">{error}</p>}
      {selected ? (
        <>
          <p>{CONFIRM_MESSAGES[selected]}</p>
          <div className="booking-buttons">
            <button type="button" onClick={updateStatus} disabled={busy}>
              {busy ? 'Updating…' : 'Confirm'}
            </button>
            <button type="button" className="button-secondary" onClick={() => setSelected(null)} disabled={busy}>
              Go back
            </button>
          </div>
        </>
      ) : (
        <div className="booking-buttons">
          {booking.availableStatuses.map((status) => (
            <button key={status} type="button" className="button-secondary" onClick={() => setSelected(status)}>
              {status === 'cancelled' && booking.status === 'requested' ? 'Withdraw request' : BOOKING_ACTION_LABELS[status]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
