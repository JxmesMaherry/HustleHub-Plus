import { BOOKING_STATUS_LABELS } from './bookingFormat';

const dateTime = new Intl.DateTimeFormat('en-ZA', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Africa/Johannesburg'
});

export default function BookingProgress({ booking }) {
  return (
    <div className="booking-progress">
      <span className={`booking-status booking-status-${booking.status}`}>
        {BOOKING_STATUS_LABELS[booking.status]}
      </span>
      {booking.statusHistory.length > 0 && (
        <details>
          <summary>Activity</summary>
          <ol>
            {booking.statusHistory.map(({ status, by, at }) => (
              <li key={status}>
                {BOOKING_STATUS_LABELS[status]} by {by}
                <time dateTime={at}>{dateTime.format(new Date(at))}</time>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
