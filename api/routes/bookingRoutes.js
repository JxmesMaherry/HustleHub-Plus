const express = require('express');

const {
  createBooking,
  getMyBookings,
  getFreelancerBookings,
  getBookingById,
  updateBookingStatus
} = require('../controllers/bookingController');

const {
  protect,
  authorizeRoles
} = require('../middleware/authMiddleware');

const validateBooking = require(
  '../middleware/validateBooking'
);

const {
  bookingLimiter
} = require('../middleware/rateLimiters');

const router = express.Router();

// Only authenticated clients may reach the booking rate limiter.
router.post(
  '/',
  protect,
  authorizeRoles('client'),
  bookingLimiter,
  validateBooking,
  createBooking
);

// Clients may retrieve only their own booking history.
router.get(
  '/mine',
  protect,
  authorizeRoles('client'),
  getMyBookings
);

// Freelancers may retrieve only bookings associated with their account.
router.get(
  '/freelancer',
  protect,
  authorizeRoles('freelancer'),
  getFreelancerBookings
);

// Both participants can open a booking and use only their permitted actions.
router.get(
  '/:id',
  protect,
  authorizeRoles('client', 'freelancer'),
  getBookingById
);

router.patch(
  '/:id/status',
  protect,
  authorizeRoles('client', 'freelancer'),
  updateBookingStatus
);

module.exports = router;
