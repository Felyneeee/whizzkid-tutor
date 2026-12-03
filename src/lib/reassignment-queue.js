const ACTIVE_BOOKING_STATUSES = new Set(["approved", "confirmed", "completed", "to_pay", "awaiting_payment_approval", "awaiting_admin", "ready_for_matching"]);
const ACTIVE_PLAYGROUP_STATUSES = new Set(["approved", "confirmed", "to_pay", "awaiting_payment_approval"]);

export function getPendingReassignmentSummary(db, today) {
  const bookings = db?.bookings || [];
  const sessions = db?.sessions || [];
  const proposedSessionIds = new Set();
  let proposalCount = 0;

  for (const booking of bookings) {
    if (!ACTIVE_BOOKING_STATUSES.has(booking.status) || !booking.rescheduleProposal) continue;
    const proposal = booking.rescheduleProposal;
    const items = Array.isArray(proposal.sessions) ? proposal.sessions : proposal.sessionId ? [proposal] : [];
    for (const item of items) {
      if (!item?.sessionId || !item.date || !item.time) continue;
      const session = sessions.find((entry) => entry.id === item.sessionId && entry.bookingId === booking.id);
      if (!session || session.status === "cancelled" || session.date < today || item.date < today) continue;
      proposedSessionIds.add(session.id);
      proposalCount += 1;
    }
  }

  const reassignmentSessions = sessions.filter((session) => {
    const booking = bookings.find((entry) => entry.id === session.bookingId);
    return session.status === "needs_reassignment"
      && session.date >= today
      && !proposedSessionIds.has(session.id)
      && booking
      && ACTIVE_BOOKING_STATUSES.has(booking.status);
  });

  const playgroupCount = bookings
    .filter((booking) => booking.program === "playgroup" && ACTIVE_PLAYGROUP_STATUSES.has(booking.status))
    .reduce((total, booking) => total + Object.keys(booking.reassignmentPendingDates || {})
      .filter((date) => date >= today && (booking.dates || []).includes(date)).length, 0);

  return {
    count: proposalCount + reassignmentSessions.length + playgroupCount,
    reassignmentSessions,
    playgroupCount,
  };
}

export function isPendingSessionReassignment(db, session, today) {
  if (!session || session.status !== "needs_reassignment" || session.date < today) return false;
  const booking = (db?.bookings || []).find((entry) => entry.id === session.bookingId);
  return !!booking && ACTIVE_BOOKING_STATUSES.has(booking.status);
}
