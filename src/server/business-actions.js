import "server-only";
import { ADMIN_ID } from "@/lib/seed";
import { ageFromBirthday, firstName, nowISO, todayISO, uid, fmtDate, fmtTime, addDays, addMonths, rangeDates, weekday, isAssessmentOutdated } from "@/lib/dates";
import { cohortSessionDates, computeRate, expandBookingDates, gradeLevelForProfile, matchTutors, onApprovedLeave, tutorBusy, tutorFreeOn, tutorQualifies, approvedSlot, tutorWorksPlaygroupDate, slotOccupied, slotRequestable } from "@/lib/logic";
import { HOURS, PLAYGROUP_SESSION_RATE, SUBJECTS, phHoliday } from "@/lib/constants";
import { assessmentProgram, assessmentSubjects, academicAssessmentsComplete, bookingAssessmentIds, bookingSubjects } from "@/lib/assessment-program";

export function createBusinessActions({ get, mutate, actorId }) {
  const nextBookingId = (state, program) => {
      const prefix = program === "academic" ? "bk_acd" : program === "playgroup" ? "bk_plg" : "bk_rd";
      const pattern = new RegExp(`^${prefix}(\\d+)$`);
      const lastNumber = state.bookings.reduce((max, booking) => {
          const match = String(booking.id).match(pattern);
          return match ? Math.max(max, Number(match[1])) : max;
      }, 0);
      return `${prefix}${lastNumber + 1}`;
  };
  const pushNotif = (d, userId, text, channels = ["web", "email"], threadId) => {
    d.notifications.unshift({ id: uid("n"), userId, threadId, text, at: nowISO(), read: false, channels });
  };
  const pushBookingNotif = (d, bookingId, userId, text, channels = ["web", "email"]) => pushNotif(d, userId, text, channels, `booking:${bookingId}`);
  const pushAdmins = (d, text, channels = ["web"], threadId) => d.users.filter((u) => u.role === "admin").forEach((a) => pushNotif(d, a.id, text, channels, threadId));
  const logAct = (d, userId, kind, text) => d.activities.unshift({ id: uid("a"), userId, kind, text, at: nowISO() });
  const adminIdOf = (d) => d.users.find((u) => u.role === "admin")?.id || ADMIN_ID;
  const actingAdminIdOf = (d) => d.users.some((u) => u.id === actorId && u.role === "admin") ? actorId : adminIdOf(d);
  const nameOf = (d, id) => {
    const profile = d.tutees.find((t) => t.userId === id) || d.tutors.find((t) => t.userId === id);
    const account = d.users.find((u) => u.id === id);
    return profile?.fullName || (account?.role === "admin" || id === ADMIN_ID ? "Admin" : account?.username) || (account?.role === "tutor" ? "Tutor" : account?.role === "tutee" ? "Tutee" : "User");
  };
  const firstNameOf = (d, id) => firstName(nameOf(d, id), "User");
  const playgroupTutorFree = (d, tutorId, dates, ignoreBookingId, ignoreCohortId) => dates.every((date) => {
    const overlappingSession = d.sessions.some((session) => {
      if (session.tutorId !== tutorId || session.date !== date || !["scheduled", "needs_reassignment"].includes(session.status) || session.bookingId === ignoreBookingId) return false;
      const [hour, minute] = session.time.split(":").map(Number);
      const start = hour * 60 + minute;
      const end = start + (Number(session.durationMinutes) || 60);
      return start < 690 && end > 600;
    });
    const overlappingCohort = d.bookings.some((booking) => booking.cohortId !== ignoreCohortId && ["pending", "approved", "confirmed", "awaiting_admin", "to_pay", "awaiting_payment_approval"].includes(booking.status) && (booking.tutorAssignments?.[date] === tutorId || (!booking.tutorAssignments && booking.tutorId === tutorId && booking.dates.includes(date))));
    return !overlappingSession && !overlappingCohort;
  });
  const playgroupTutorLoad = (d, tutorId, weekdayNumber) => d.bookings.reduce((total, booking) => {
    if (booking.program !== "playgroup" || !["pending", "approved", "confirmed", "awaiting_admin"].includes(booking.status)) return total;
    return total + booking.dates.filter((date) => weekday(date) === weekdayNumber && booking.tutorAssignments?.[date] === tutorId).length;
  }, 0);
  const actions = {
// ---------- Generic ----------
  notify(userId, text, channels = ["web", "email"]) {
      mutate((n) => pushNotif(n, userId, text, channels));
  },
  markNotificationsRead(userId) {
      mutate((n) => n.notifications.filter((x) => x.userId === userId).forEach((x) => (x.read = true)));
  },
  markBookingNotificationsRead(bookingId) {
      mutate((n) => n.notifications.filter((x) => x.userId === actorId && x.threadId === `booking:${bookingId}`).forEach((x) => (x.read = true)));
  },
  markMessageNotificationsRead(userId, threadId) {
      mutate((n) => n.notifications
          .filter((x) => x.userId === userId && x.text.startsWith("New message") && (x.threadId === threadId || !x.threadId))
          .forEach((x) => (x.read = true)));
  },
  sendMessage(threadId, fromId, text) {
      const messageText = text.trim();
      if (!messageText)
          return;
      mutate((n) => {
          n.messages ?? (n.messages = []);
          n.messages.push({ id: uid("m"), threadId, fromId, text: messageText, at: nowISO() });
          const sender = n.users.find((u) => u.id === fromId);
          const recipientId = sender?.role === "admin" ? threadId : adminIdOf(n);
          if (recipientId !== fromId && n.users.some((u) => u.id === recipientId)) logAct(n, fromId, "other", `Sent a message to ${nameOf(n, recipientId)}`);
          if (recipientId !== fromId && n.users.some((u) => u.id === recipientId)) {
              pushNotif(n, recipientId, `New message from ${firstNameOf(n, fromId)}`, ["web"], threadId);
          }
      });
  },
  saveTuteeProfile(userId, p) {
      mutate((n) => {
          const t = n.tutees.find((x) => x.userId === userId);
          if (!t)
              return;
          Object.assign(t, p);
          if (t.birthday)
              t.age = ageFromBirthday(t.birthday);
          t.complete = !!(t.fullName && t.birthday && t.gradeLevel && t.contact);
      });
  },
  saveTutorProfile(userId, p) {
      mutate((n) => {
          const t = n.tutors.find((x) => x.userId === userId);
          if (t)
              Object.assign(t, p);
      });
  },
  saveAdminProfile(userId, p) {
      mutate((n) => {
          n.adminProfiles ??= [];
          const profile = n.adminProfiles.find((entry) => entry.id === userId);
          const before = profile ? { ...profile } : {};
          if (profile) Object.assign(profile, p);
          else n.adminProfiles.push({ id: userId, ...p });
          const saved = n.adminProfiles.find((entry) => entry.id === userId);
          if (saved.birthday) saved.age = ageFromBirthday(saved.birthday);
          const fieldLabels = { fullName: "name", age: "age", contact: "contact number", birthday: "birthday", photo: "profile photo" };
          const changedFields = Object.keys(p || {}).filter((key) => fieldLabels[key] && (!profile || before[key] !== p[key]));
          if (changedFields.length) logAct(n, userId, "profile", `Updated admin profile: ${[...new Set(changedFields)].map((key) => fieldLabels[key]).join(", ")}`);
      });
      return { ok: true };
  },
  // ---------- Tutee flows ----------
  requestAssessment(tuteeId, modality, learningNeeds = "") {
      const d = get();
      const latest = [...d.assessments].reverse().find((a) => a.tuteeId === tuteeId && assessmentProgram(d, a) === "reading");
      if (latest && (["pending_admin_scheduling", "booked"].includes(latest.status) || latest.status === "completed" && !isAssessmentOutdated(latest)))
          return { ok: false, error: "An initial reading assessment is already pending or still valid for this month." };
      const id = uid("as");
      mutate((n) => {
          n.assessments.push({ id, tuteeId, modality, learningNeeds: String(learningNeeds).slice(0, 2000), status: "pending_admin_scheduling", program: "reading" });
          pushNotif(n, tuteeId, "Your reading program booking request was received. Status: Pending Admin Assessment Scheduling.", ["web", "email"]);
          pushAdmins(n, `New reading program booking request from ${nameOf(n, tuteeId)}. Initial assessment needs scheduling.`);
          logAct(n, tuteeId, "booking", "Requested a Reading Program initial assessment");
      });
      return { ok: true, id };
  },
  renewReadingAssessment(bookingId) {
      const d = get();
      const booking = d.bookings.find((entry) => entry.id === bookingId && entry.program === "reading");
      const current = booking && d.assessments.find((entry) => entry.id === booking.assessmentId && entry.tuteeId === booking.tuteeId);
      if (!booking || !current || assessmentProgram(d, current) !== "reading" || !isAssessmentOutdated(current)) return { ok: false, error: "This Reading assessment is not outdated." };
      if (!["pending_assessment", "assessment_scheduled", "ready_for_matching", "to_pay", "awaiting_payment_approval", "confirmed"].includes(booking.status)) return { ok: false, error: "Only an active Reading booking can request a new assessment." };
      if (d.assessments.some((entry) => entry.tuteeId === booking.tuteeId && assessmentProgram(d, entry) === "reading" && ["pending_admin_scheduling", "booked"].includes(entry.status))) return { ok: false, error: "A Reading initial assessment is already waiting or scheduled." };
      if (d.sessions.some((session) => session.bookingId === booking.id && session.status !== "cancelled" && session.tutorId)) return { ok: false, error: "This booking already has a tutor assignment. Create a new Reading booking for a fresh assessment." };
      const assessmentId = uid("as");
      mutate((n) => {
          const target = n.bookings.find((entry) => entry.id === bookingId);
          const nextAssessment = { id: assessmentId, tuteeId: target.tuteeId, modality: target.modality, learningNeeds: target.learningNeeds || "", status: "pending_admin_scheduling", program: "reading", bookingId: target.id, createdAt: nowISO() };
          n.assessments.push(nextAssessment);
          target.assessmentId = assessmentId;
          pushNotif(n, target.tuteeId, "Your previous Reading assessment is over one month old. The admin will schedule a new initial assessment.", ["web", "email"]);
          pushAdmins(n, `A new initial Reading assessment is needed for ${nameOf(n, target.tuteeId)}.`);
      });
      return { ok: true, assessmentId };
  },
  scheduleAssessment(id, date, time) {
      const assessment = get().assessments.find((x) => x.id === id);
      const program = assessmentProgram(get(), assessment);
      if (!assessment || !program) return { ok: false, error: "This assessment is not linked to a single program." };
      const validDate = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date && date >= todayISO();
      if (!validDate)
          return { ok: false, error: "Choose today or a future date for the assessment." };
      const validTime = program === "academic" ? HOURS.includes(time) : /^09:(00|15|30|45)$/.test(String(time));
      if (!validTime)
          return { ok: false, error: program === "academic" ? "Choose an Academic assessment time during center hours (10:00 AM–5:00 PM)." : "Initial assessments must be scheduled between 9:00 AM and 10:00 AM." };
      if (phHoliday(date)) return { ok: false, error: `${phHoliday(date)} is a Philippine holiday. Choose another assessment date.` };
      const firstRequestedSession = get().bookings
          .filter((booking) => booking.assessmentId === id || Object.values(booking.assessmentIdsBySubject || {}).includes(id))
          .filter((booking) => !["cancelled", "rejected", "expired", "terminated"].includes(booking.status))
          .flatMap((booking) => booking.sessionSlots || (booking.dates || []).map((sessionDate) => ({ date: sessionDate, time: booking.sessionTimes?.[sessionDate] ?? booking.time })))
          .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))[0];
      if (firstRequestedSession && `${date}${time}` >= `${firstRequestedSession.date}${firstRequestedSession.time}`)
          return { ok: false, error: `Schedule the initial assessment before the first requested session (${fmtDate(firstRequestedSession.date)} at ${fmtTime(firstRequestedSession.time)}).` };
      if (!get().assessments.some((x) => x.id === id && x.status === "pending_admin_scheduling"))
          return { ok: false, error: "This assessment request is no longer awaiting scheduling." };
      if (get().assessments.some((x) => x.id !== id && x.status === "booked" && x.date === date && x.time === time))
          return { ok: false, error: "That initial assessment slot is already occupied." };
      mutate((n) => {
          const a = n.assessments.find((x) => x.id === id && x.status === "pending_admin_scheduling");
          if (!a) return;
          a.date = date; a.time = time; a.status = "booked";
          n.bookings.filter((booking) => (booking.assessmentId === a.id || Object.values(booking.assessmentIdsBySubject || {}).includes(a.id)) && ["pending_assessment", "assessment_scheduled"].includes(booking.status)).forEach((booking) => {
              const allScheduled = booking.program !== "academic" || bookingAssessmentIds(booking).every((assessmentId) => {
                  const linked = n.assessments.find((entry) => entry.id === assessmentId);
                  return ["booked", "completed"].includes(linked?.status);
              });
              if (!allScheduled) { booking.status = "assessment_scheduled"; return; }
              booking.status = "to_pay";
              booking.paymentStatus = "to_pay";
              booking.paymentDeadlineAt = new Date(Date.now() + (n.paymentSettings?.paymentDeadlineHours || 48) * 60 * 60 * 1000).toISOString();
              booking.expiresAt = booking.paymentDeadlineAt;
              booking.paymentAmount = booking.totalFee;
          });
          if (program === "reading") n.assessments.filter((x) => x.tuteeId === a.tuteeId && x.id !== a.id && assessmentProgram(n, x) === program && x.status === "pending_admin_scheduling").forEach((x) => { x.status = "cancelled"; });
          logAct(n, actingAdminIdOf(n), "booking", `Scheduled an initial ${program === "academic" ? "Academic" : "Reading"} assessment for ${nameOf(n, a.tuteeId)}`);
          pushNotif(n, a.tuteeId, `Your ${program === "academic" ? "Academic" : "Reading"} initial assessment is scheduled for ${fmtDate(date)} at ${fmtTime(time)}.`, ["web", "email", "sms"]);
      });
      return { ok: true };
  },
  completeAssessment(id, v) {
      const d = get();
      const assessment = d.assessments.find((x) => x.id === id && x.status === "booked");
      if (!assessment)
          return { ok: false, error: "Only a scheduled initial assessment can be completed." };
      const program = assessmentProgram(d, assessment);
      if (!program) return { ok: false, error: "This assessment is linked to more than one program. Create a separate assessment for each program." };
      const linkedBookings = d.bookings.filter((booking) => (booking.assessmentId === assessment.id || Object.values(booking.assessmentIdsBySubject || {}).includes(assessment.id)) && booking.program === program && !["cancelled", "rejected", "expired", "terminated"].includes(booking.status));
      if (!linkedBookings.length || linkedBookings.some((booking) => booking.paymentStatus !== "paid"))
          return { ok: false, error: "Payment must be approved before entering initial assessment results." };
      const results = typeof v?.results === "string" ? v.results.trim() : "";
      const learningNeeds = typeof v?.learningNeeds === "string" ? v.learningNeeds.trim() : "";
      const readingLevel = typeof v?.readingLevel === "string" ? v.readingLevel.trim() : "";
      if (!results || !learningNeeds || (program === "reading" && (!readingLevel || readingLevel.length > 100)))
          return { ok: false, error: program === "reading" ? "Enter a reading level (up to 100 characters), assessment results, and learning needs." : "Enter assessment results and learning needs." };
      let academicReady = false;
      mutate((n) => {
          const a = n.assessments.find((x) => x.id === id && x.status === "booked");
          if (!a) return;
          a.program = program;
          a.status = "completed";
          a.completedAt = nowISO();
          a.results = results;
          a.learningNeeds = learningNeeds;
          if (program === "reading") a.readingLevel = readingLevel;
          else delete a.readingLevel;
          if (program === "academic") {
              const linkedBookingIds = new Set(linkedBookings.map((entry) => entry.id));
              const booking = n.bookings.find((entry) => linkedBookingIds.has(entry.id));
              if (booking) {
                  const subject = Object.entries(booking.assessmentIdsBySubject || {}).find(([, assessmentId]) => assessmentId === a.id)?.[0] || booking.subject;
                  const allComplete = academicAssessmentsComplete(n, booking);
                  academicReady = allComplete;
                  if (allComplete) booking.status = "awaiting_admin";
                  booking.learningNeedsBySubject = { ...(booking.learningNeedsBySubject || {}), [subject]: learningNeeds };
                  if (bookingSubjects(booking).length === 1) booking.learningNeeds = learningNeeds;
                  const matches = matchTutors(n, { program: "academic", subject, gradeLevel: booking.gradeLevel, modality: booking.modality, learningNeeds, dates: booking.dates, times: booking.sessionTimes, time: booking.time, ignoreBookingId: booking.id });
                  booking.recommendationsBySubject = { ...(booking.recommendationsBySubject || {}), [subject]: matches.slice(0, 3).map((match) => match.tutor.userId) };
                  if (allComplete) booking.recommendations = matches.slice(0, 3).map((match) => match.tutor.userId);
              }
              pushNotif(n, a.tuteeId, academicReady ? "All your Academic subject assessments are complete. The admin will now review tutor matches for your requested schedule." : "Your Academic assessment is complete. The remaining subject assessments will be completed before tutor matching.", ["web", "email", "sms"]);
              pushAdmins(n, academicReady ? `All Academic assessments are complete for ${nameOf(n, a.tuteeId)}. Review the subject results and tutor matches.` : `An Academic subject assessment was completed for ${nameOf(n, a.tuteeId)}. Other requested subjects still need assessment.`);
              logAct(n, actingAdminIdOf(n), "other", `Completed Academic assessment for ${nameOf(n, a.tuteeId)}`);
              return;
          }
          let waitingBookings = n.bookings.filter((booking) => booking.program === "reading" && booking.assessmentId === a.id && ["pending_assessment", "assessment_scheduled", "to_pay", "awaiting_payment_approval", "confirmed"].includes(booking.status));
          if (!waitingBookings.length && !a.bookingId) {
              const legacyRequests = n.bookings.filter((booking) => {
                  if (booking.program !== "reading" || booking.tuteeId !== a.tuteeId || !["pending_assessment", "assessment_scheduled", "to_pay", "awaiting_payment_approval", "confirmed"].includes(booking.status)) return false;
                  const linkedAssessment = n.assessments.find((entry) => entry.id === booking.assessmentId);
                  return (!linkedAssessment || assessmentProgram(n, linkedAssessment) === "reading") && !linkedAssessment?.bookingId;
              });
              if (legacyRequests.length === 1) {
                  waitingBookings = legacyRequests;
                  waitingBookings[0].assessmentId = a.id;
                  a.bookingId = waitingBookings[0].id;
              }
          }
          waitingBookings.forEach((booking) => {
              booking.status = "ready_for_matching";
              booking.learningNeeds = learningNeeds;
              const matches = matchTutors(n, { program: "reading", subject: "Reading", gradeLevel: booking.gradeLevel, modality: booking.modality, learningNeeds, dates: booking.dates, times: booking.sessionTimes, time: booking.time, ignoreBookingId: booking.id });
              booking.recommendations = matches.filter((match) => match.full).slice(0, 3).map((match) => match.tutor.userId);
          });
          pushNotif(n, a.tuteeId, waitingBookings.length
              ? "Your reading assessment is complete. Your selected Reading Program schedule is now being matched with a tutor."
              : "Your reading assessment is complete. You can now select a schedule for your Reading Program.", ["web", "email", "sms"]);
          if (waitingBookings.length) pushAdmins(n, `Reading assessment completed for ${nameOf(n, a.tuteeId)}. Suggested tutors are ready for admin confirmation.`);
          logAct(n, actingAdminIdOf(n), "other", `Completed reading assessment for ${nameOf(n, a.tuteeId)} — level: ${readingLevel}`);
      });
      return { ok: true };
  },
  cancelAssessment(id) {
      mutate((n) => {
          const a = n.assessments.find((x) => x.id === id);
          if (a) {
              a.status = "cancelled";
              logAct(n, actingAdminIdOf(n), "other", `Cancelled reading assessment for ${nameOf(n, a.tuteeId)}`);
          }
      });
  },
  bookPlaygroup(tuteeId, cohortId) {
      const d = get();
      const c = d.cohorts.find((x) => x.id === cohortId);
      if (!c)
          return { ok: false, error: "Class not found." };
      if (d.bookings.some((b) => b.program === "playgroup" && b.cohortId === cohortId && b.tuteeId === tuteeId && !["declined", "rejected", "cancelled", "terminated", "completed"].includes(b.status)))
          return { ok: false, error: "You are already enrolled in this class." };
      const activeBookings = d.bookings.filter((b) => b.program === "playgroup" && b.cohortId === cohortId && ["pending", "approved", "confirmed", "awaiting_admin", "to_pay", "awaiting_payment_approval"].includes(b.status));
      if (activeBookings.length >= 6)
          return { ok: false, error: "This class is full. Please choose another schedule." };
      if ((c.modality ?? "face-to-face") !== "face-to-face" || c.time !== "10:00" || JSON.stringify(c.weekdays) !== JSON.stringify([1, 3, 5]))
          return { ok: false, error: "Playgroup classes must meet Monday, Wednesday and Friday at 10:00 AM, Face-to-Face." };
      const bookingId = nextBookingId(d, "playgroup");
      const tutee = d.tutees.find((t) => t.userId === tuteeId);
      const dates = cohortSessionDates(c);
      if (!dates.length || dates[0] < todayISO() || dates[0] > addMonths(todayISO(), 1))
          return { ok: false, error: "The first Playgroup session must be within the next month." };
      const activeTuteeStatuses = ["pending", "approved", "pending_assessment", "assessment_scheduled", "ready_for_matching", "confirmed", "awaiting_admin", "to_pay", "awaiting_payment_approval"];
      const dateConflict = dates.some((date) => d.bookings.some((booking) => booking.tuteeId === tuteeId && activeTuteeStatuses.includes(booking.status) && (booking.sessionSlots || (booking.dates || []).map((bookingDate) => ({ date: bookingDate, time: booking.sessionTimes?.[bookingDate] ?? booking.time }))).some((slot) => slot.date === date && slot.time === (c.time || "10:00"))) || d.sessions.some((session) => session.tuteeId === tuteeId && ["scheduled", "needs_reassignment"].includes(session.status) && session.date === date && session.time === (c.time || "10:00")));
      if (dateConflict) return { ok: false, error: "You already have a booking or request at one or more Playgroup dates and times." };
      const tutorAssignments = {};
      for (const weekdayNumber of [1, 3, 5]) {
          const weekdayDates = dates.filter((date) => weekday(date) === weekdayNumber);
          const fixedTutorId = c.weekdayTutorIds?.[weekdayNumber];
          const candidates = c.weekdayTutorIds?.[weekdayNumber] || c.assignmentMode === "manual" || c.assignmentMode === "fixed"
              ? d.tutors.filter((t) => t.userId === fixedTutorId && t.status === "active")
              : d.tutors.filter((t) => t.status === "active")
                  .sort((a, b) => playgroupTutorLoad(d, a.userId, weekdayNumber) - playgroupTutorLoad(d, b.userId, weekdayNumber) || ((c.rotationOrder || {})[a.userId] ?? 999) - ((c.rotationOrder || {})[b.userId] ?? 999));
          const tutor = candidates.find((candidate) => weekdayDates.every((date) => tutorWorksPlaygroupDate(d, candidate.userId, date) && !onApprovedLeave(d, candidate.userId, date) && !tutorBusy(d, candidate.userId, date, "10:00", undefined)) && playgroupTutorFree(d, candidate.userId, weekdayDates, undefined, cohortId));
          if (tutor) weekdayDates.forEach((date) => { tutorAssignments[date] = tutor.userId; });
      }
      const assignedTutorIds = [...new Set(Object.values(tutorAssignments))];
      const allDatesAssigned = dates.length > 0 && dates.every((date) => tutorAssignments[date]);
      mutate((n) => {
          const cc = n.cohorts.find((x) => x.id === cohortId);
          cc.enrolled.push(tuteeId);
          n.bookings.push({
              id: bookingId,
              tuteeId,
              program: "playgroup",
              subject: "Playgroup",
              gradeLevel: tutee?.gradeLevel || "Nursery",
              modality: c.modality ?? "face-to-face",
              learningNeeds: "",
              bookingType: "recurring",
              dates,
              time: cc.time,
              ratePerHour: PLAYGROUP_SESSION_RATE,
              totalFee: PLAYGROUP_SESSION_RATE * dates.length,
              status: "pending",
              bookingStatus: "pending",
              tutorAssignmentStatus: allDatesAssigned ? (cc.assignmentMode === "manual" || cc.assignmentMode === "fixed" || Object.keys(cc.weekdayTutorIds || {}).length ? "Admin-Assigned" : "Automatically Assigned") : "Unassigned",
              assignmentMode: cc.assignmentMode || "automatic",
              recommendations: [],
              createdAt: nowISO(),
              cohortId,
              tutorId: assignedTutorIds.length === 1 ? assignedTutorIds[0] : undefined,
              tutorAssignments,
          });
          if (!allDatesAssigned) pushAdmins(n, `Playgroup booking from ${nameOf(n, tuteeId)} in ${cc.label} has one or more sessions without an available tutor and needs assignment.`);
          pushNotif(n, tuteeId, `Playgroup booking received: ${cc.label}, starting ${fmtDate(cc.startDate)}. Status: Pending; tutor assignment is ${allDatesAssigned ? "pending administrator approval" : "incomplete"}.`, ["web", "email", "sms"]);
          pushAdmins(n, `${nameOf(n, tuteeId)} reserved a slot in ${cc.label} (${cc.enrolled.length}/${cc.capacity})`);
          logAct(n, tuteeId, "booking", `Requested a Playgroup booking for ${cc.label}, starting ${fmtDate(cc.startDate)} (${dates.length} sessions)`);
      });
      return { ok: true, bookingId };
  },
  submitTutorialBooking(v) {
      const d = get();
      const profileGrade = gradeLevelForProfile(d.tutees.find((tutee) => tutee.userId === v.tuteeId)?.gradeLevel);
      if (!profileGrade) return { ok: false, error: "Set a valid grade level in the tutee profile before booking." };
      v.gradeLevel = profileGrade;
      if (!v.dates.length || !v.time)
          return { ok: false, error: "Choose at least one date and time." };
      if (v.dates.some((date) => weekday(date) === 0))
          return { ok: false, error: "Sunday is closed. Please choose another day." };
      if (v.dates.some((date) => phHoliday(date))) return { ok: false, error: "No sessions can be booked." };
      v.sessionType = v.program === "academic" && v.sessionType === "group" ? "group" : "one-on-one";
      if (v.program === "reading") v.sessionType = "one-on-one";
      if (v.dates.some((date) => date < todayISO()))
          return { ok: false, error: "Past dates cannot be booked. Please choose a future date." };
      if (v.program !== "academic" && v.dates.some((date) => date > addMonths(todayISO(), 1)))
          return { ok: false, error: "Sessions can only be booked within the next month." };
      if (v.program === "academic" && (v.recurrence?.start > addMonths(todayISO(), 1) || v.dates.some((date) => date > addDays(v.recurrence?.end || todayISO(), 28))))
          return { ok: false, error: "Choose a cycle start date within the next month. Holiday make-up sessions may extend up to four weeks beyond the cycle." };
      const requestedSlots = v.sessionSlots || v.dates.map((date) => ({ date, time: v.sessionTimes?.[date] ?? v.time }));
      const activeStatuses = ["pending", "approved", "pending_assessment", "assessment_scheduled", "ready_for_matching", "awaiting_admin", "to_pay", "awaiting_payment_approval", "confirmed"];
      const overlapsBooking = d.bookings.some((booking) => booking.tuteeId === v.tuteeId && activeStatuses.includes(booking.status) && (booking.sessionSlots || booking.dates.map((date) => ({ date, time: booking.sessionTimes?.[date] ?? booking.time }))).some((existing) => requestedSlots.some((requested) => existing.date === requested.date && existing.time === requested.time)));
      const overlapsSession = d.sessions.some((session) => session.tuteeId === v.tuteeId && ["scheduled", "needs_reassignment"].includes(session.status) && requestedSlots.some((requested) => requested.date === session.date && requested.time === session.time));
      if (overlapsBooking || overlapsSession)
          return { ok: false, error: "You already have a booking or request at that date and time." };
      if (v.program === "academic") {
          const cycleWeeks = v.recurrence?.cycleWeeks;
          const slots = v.sessionSlots;
          const expectedDates = expandBookingDates({ type: "recurring", days: v.recurrence?.days, start: v.recurrence?.start, end: v.recurrence?.end });
          const templates = new Map((slots || []).map((slot) => [slot.seriesKey, slot]));
          const perDate = new Map();
          for (const slot of slots || []) perDate.set(slot.date, (perDate.get(slot.date) || 0) + 1);
          const perDay = new Map();
          for (const slot of templates.values()) perDay.set(slot.day, (perDay.get(slot.day) || 0) + 1);
          const maxSessions = v.bookingType === "recurring" && [2, 3, 4].includes(cycleWeeks) ? 18 * cycleWeeks : 0;
          const perDaySubject = new Map();
          for (const slot of templates.values()) {
            const key = `${slot.day}|${slot.subject}`;
            perDaySubject.set(key, (perDaySubject.get(key) || 0) + 1);
          }
          if (!Array.isArray(slots) || !slots.length || !maxSessions || slots.length > maxSessions || v.dates.length < 1 || [...perDate.values()].some((count) => count > 3) || new Set(slots.map((slot) => `${slot.date}|${slot.time}`)).size !== slots.length || new Set(slots.map((slot) => slot.date)).size !== v.dates.length || !v.recurrence || !Array.isArray(v.recurrence.days) || v.recurrence.days.length < 1 || v.recurrence.days.length > 6 || JSON.stringify([...v.dates].sort()) !== JSON.stringify(expectedDates) || slots.length !== [...templates.values()].reduce((total, template) => total + v.dates.filter((date) => weekday(date) === template.day).length, 0) || templates.size > 18 || [...perDay.values()].some((count) => count > 3) || [...perDaySubject.values()].some((count) => count > 2) || !Array.isArray(v.subjects) || v.subjects.length < 1 || v.subjects.length > 5 || v.subjects.some((subject) => !SUBJECTS.includes(subject)) || new Set(v.subjects).size !== v.subjects.length || slots.some((slot) => !slot.seriesKey || !v.dates.includes(slot.date) || !HOURS.includes(slot.time) || !SUBJECTS.includes(slot.subject) || !v.subjects.includes(slot.subject) || templates.get(slot.seriesKey)?.subject !== slot.subject || templates.get(slot.seriesKey)?.time !== slot.time || templates.get(slot.seriesKey)?.day !== slot.day))
              return { ok: false, error: "Choose 1–3 sessions per day and no more than 18 per week, with at most two sessions for the same subject per day and five subjects per request." };
      }
      if (v.program === "reading" && (!Array.isArray(v.sessionSlots) || v.sessionSlots.length !== v.dates.length || v.sessionSlots.some((slot) => !v.dates.includes(slot.date) || slot.subject !== "Reading" || !HOURS.includes(slot.time) || slot.time !== v.sessionTimes?.[slot.date])))
          return { ok: false, error: "Choose an available time for each Reading Program session." };
      const capacityOptions = { program: v.program, subject: v.subject, gradeLevel: v.gradeLevel, modality: v.modality, sessionType: v.sessionType };
      const groupPairs = [];
      const occupied = Array.isArray(v.sessionSlots)
          ? v.sessionSlots.filter((slot) => !slotRequestable(d, slot.date, slot.time, { ...capacityOptions, subject: slot.subject })).map((slot) => slot.date)
          : v.dates.filter((date) => slotOccupied(d, date, v.time, undefined, undefined, capacityOptions));
      if (occupied.length)
          return { ok: false, error: `That time is no longer open on: ${[...new Set(occupied)].map(fmtDate).join(", ")}. Please choose another slot.`, unavailableDates: [...new Set(occupied)] };
      const matches = matchTutors(d, {
          program: v.program,
          subject: v.subject,
          gradeLevel: v.gradeLevel,
          modality: v.modality,
          learningNeeds: v.learningNeeds,
          dates: v.dates,
          time: v.time,
      });
      const bookingId = nextBookingId(d, v.program);
      const rate = computeRate(v.program, v.gradeLevel, v.modality);
      let readingAssessmentComplete = false;
      let academicAssessment;
      let bookingLearningNeeds = v.learningNeeds;
      let bookingRecommendations = matches.slice(0, 3).map((m) => m.tutor.userId);
      mutate((n) => {
          let assessmentId = v.assessmentId;
          let assessment;
          if (v.program === "reading") {
              assessment = [...n.assessments].reverse().find((entry) => entry.tuteeId === v.tuteeId && entry.id === v.assessmentId && assessmentProgram(n, entry) === "reading" && ["pending_admin_scheduling", "booked", "completed"].includes(entry.status));
              if (!assessment && !v.assessmentId) assessment = [...n.assessments].reverse().find((entry) => entry.tuteeId === v.tuteeId && assessmentProgram(n, entry) === "reading" && ["pending_admin_scheduling", "booked"].includes(entry.status));
              if (!assessment && !v.assessmentId) assessment = [...n.assessments].reverse().find((entry) => entry.tuteeId === v.tuteeId && assessmentProgram(n, entry) === "reading" && entry.status === "completed" && !isAssessmentOutdated(entry));
              if (assessment?.status === "completed" && isAssessmentOutdated(assessment)) assessment = undefined;
              if (!assessment) {
                  assessmentId = uid("as");
                  assessment = { id: assessmentId, tuteeId: v.tuteeId, modality: v.modality, learningNeeds: String(v.learningNeeds || "").slice(0, 2000), status: "pending_admin_scheduling", program: "reading" };
                  n.assessments.push(assessment);
                  pushAdmins(n, `New Reading Program booking from ${nameOf(n, v.tuteeId)}. Initial assessment needs scheduling.`);
              } else {
                  assessmentId = assessment.id;
              }
              assessment.bookingId = bookingId;
              readingAssessmentComplete = assessment.status === "completed";
              if (readingAssessmentComplete) {
                  bookingLearningNeeds = assessment.learningNeeds || v.learningNeeds;
                  bookingRecommendations = matchTutors(n, { program: "reading", subject: "Reading", gradeLevel: v.gradeLevel, modality: v.modality, learningNeeds: bookingLearningNeeds, dates: v.dates, times: v.sessionTimes, time: v.time, ignoreBookingId: bookingId }).filter((match) => match.full).slice(0, 3).map((match) => match.tutor.userId);
                  pushAdmins(n, `Reading Program booking from ${nameOf(n, v.tuteeId)} is ready for tutor confirmation. Suggested tutors are available in matching.`);
              }
          } else if (v.program === "academic") {
              const subjects = [...new Set((v.sessionSlots || []).map((slot) => slot.subject).concat(v.subjects || [], v.subject || []).map((subject) => String(subject || "").trim()).filter(Boolean))];
              const assessmentIdsBySubject = {};
              for (const subject of subjects) {
                  let existing = [...n.assessments].reverse().find((entry) => entry.tuteeId === v.tuteeId && assessmentProgram(n, entry) === "academic" && entry.status === "completed" && assessmentSubjects(n, entry).includes(subject));
                  if (!existing) {
                      const id = uid("as");
                      existing = { id, tuteeId: v.tuteeId, subject, modality: v.modality, learningNeeds: String(v.learningNeeds || "").slice(0, 2000), status: "pending_admin_scheduling", program: "academic", bookingId, createdAt: nowISO() };
                      n.assessments.push(existing);
                  }
                  assessmentIdsBySubject[subject] = existing.id;
              }
              assessmentId = assessmentIdsBySubject[subjects[0]];
              academicAssessment = { assessmentIdsBySubject, subjects };
          }
          const assessmentComplete = v.program !== "reading" || readingAssessmentComplete;
          const b = {
              id: bookingId,
              tuteeId: v.tuteeId,
              program: v.program,
              subject: v.program === "reading" ? "Reading" : v.subject,
              gradeLevel: v.gradeLevel,
              modality: v.modality,
              learningNeeds: bookingLearningNeeds,
              bookingType: v.bookingType,
              sessionType: v.sessionType,
              dates: v.dates,
              time: v.time,
              ...(v.sessionTimes ? { sessionTimes: v.sessionTimes } : {}),
              ...(v.sessionSubjects ? { sessionSubjects: v.sessionSubjects } : {}),
              ...(v.sessionSlots ? { sessionSlots: v.sessionSlots } : {}),
              recurrence: v.recurrence,
              cycleType: v.cycleType,
              cycleStart: v.cycleStart,
              cycleEnd: v.cycleEnd,
              cycleSessionAllowance: v.cycleSessionAllowance,
              ratePerHour: rate,
              totalFee: rate * (v.sessionSlots?.length ?? v.dates.length),
              status: v.program === "reading" ? readingAssessmentComplete ? "ready_for_matching" : "pending_assessment" : v.program === "academic" ? (Object.values(academicAssessment.assessmentIdsBySubject).every((id) => n.assessments.find((entry) => entry.id === id)?.status === "completed") ? "to_pay" : "pending_assessment") : "awaiting_admin",
              recommendations: bookingRecommendations,
              createdAt: nowISO(),
              ...(v.program !== "reading" ? { expiresAt: new Date(Date.now() + Math.max(1, Number(process.env.BOOKING_PENDING_TTL_HOURS) || 72) * 3600000).toISOString() } : {}),
              assessmentId,
              ...(academicAssessment ? { assessmentIdsBySubject: academicAssessment.assessmentIdsBySubject, subjects: academicAssessment.subjects } : {}),
          };
          const paired = groupPairs.filter((entry) => entry.session);
          if (v.program === "academic" && b.status === "to_pay") {
              b.paymentStatus = "to_pay";
              b.paymentDeadlineAt = new Date(Date.now() + (n.paymentSettings?.paymentDeadlineHours || 48) * 60 * 60 * 1000).toISOString();
              b.expiresAt = b.paymentDeadlineAt;
              b.paymentAmount = b.totalFee;
          }
          if (groupPairs.length && paired.length === groupPairs.length) {
              b.status = "confirmed";
              const tutorIds = [...new Set(paired.map((entry) => entry.session.tutorId))];
              if (tutorIds.length === 1) b.tutorId = tutorIds[0];
          }
          n.bookings.push(b);
          paired.forEach(({ slot, session }) => n.sessions.push({ id: uid("s"), assignmentId: session.assignmentId, bookingId, tutorId: session.tutorId, tuteeId: v.tuteeId, date: slot.date, time: slot.time, modality: v.modality, status: "scheduled" }));
          if (paired.length) {
              const pairText = paired.map(({ slot, session }) => `${fmtDate(slot.date)} at ${fmtTime(slot.time)} with ${firstNameOf(n, session.tutorId)}`).join("; ");
              pushBookingNotif(n, b.id, v.tuteeId, `Your group booking was paired with the existing tutor assignment: ${pairText}.`, ["web", "email", "sms"]);
              [...new Set(paired.map((entry) => entry.session.tutorId))].forEach((tutorId) => pushNotif(n, tutorId, `A group student matching your existing assignment was added: ${firstNameOf(n, v.tuteeId)} — ${b.subject} (${b.modality}).`, ["web", "email"]));
          }
          if (!groupPairs.length || paired.length < groupPairs.length) pushBookingNotif(n, b.id, v.tuteeId, v.program === "reading" && !assessmentComplete
              ? "Your Reading Program schedule request was received. It will be confirmed after your initial assessment is complete. The admin will schedule the assessment between 9:00 and 10:00 AM and send you the date and time."
              : v.program === "academic"
                  ? "Your Academic booking request was received. Each subject needs its own initial assessment unless a completed assessment is already on file. The admin will schedule any needed assessments during center hours."
              : v.program === "reading"
                  ? "Your Reading Program booking and schedule were received. Your completed assessment is on file, and the admin will confirm a tutor for your selected schedule."
                  : matches.length
                  ? "Booking request submitted. Your open slot is reserved while our admin reviews the tutor recommendations."
                  : "Booking request submitted. Your open slot is reserved while we wait for a matching tutor to become available.", ["web", "email"]);
          const sessionCount = v.sessionSlots?.length ?? v.dates.length;
          if ((v.program !== "reading" || !readingAssessmentComplete && assessmentComplete) && (!groupPairs.length || paired.length < groupPairs.length)) pushAdmins(n, `New ${v.program === "academic" ? "Academic" : "booking"} request from ${nameOf(n, v.tuteeId)} — ${b.subject}, ${sessionCount} session(s). ${v.program === "academic" ? "Initial assessment needs scheduling." : matches.length ? "Review recommendations." : "No tutor matches yet; review when an eligible tutor's availability is approved."}`);
          const programName = v.program === "reading" ? "Reading Program" : "Academic Tutorial";
          const slotSummary = requestedSlots.slice(0, 4).map((slot) => `${slot.subject ?? b.subject} on ${fmtDate(slot.date)} at ${fmtTime(slot.time)}`).join("; ");
          const remainingSlots = requestedSlots.length > 4 ? `; and ${requestedSlots.length - 4} more session(s)` : "";
          logAct(n, v.tuteeId, "booking", `Requested ${programName} schedule for ${b.subject} (${sessionCount} session(s)): ${slotSummary}${remainingSlots}`);
      });
      return { ok: true, bookingId, autoPaired: groupPairs.length > 0 && groupPairs.every((entry) => !!entry.session) };
  },
  rateSession(sessionId, rating, feedback) {
      mutate((n) => {
          const se = n.sessions.find((x) => x.id === sessionId);
          const bookingSessions = se && n.sessions.filter((x) => x.bookingId === se.bookingId && x.status !== "cancelled");
          const finalSession = bookingSessions?.slice().sort((a, b) => `${b.date}${b.time}`.localeCompare(`${a.date}${a.time}`))[0];
          if (!se || se.status !== "completed" || !bookingSessions?.length || bookingSessions.some((x) => x.status !== "completed") || finalSession.id !== se.id || se.rating != null || !Number.isInteger(rating) || rating < 1 || rating > 5 || typeof feedback !== "string" || feedback.length > 2000)
              return;
          se.rating = rating;
          se.feedback = feedback;
          logAct(n, se.tuteeId, "rating", `Rated ${nameOf(n, se.tutorId)} ${rating}★ for the ${fmtDate(se.date)} session`);
      });
  },
  // ---------- Tutor ----------
  submitLeave(tutorId, datesOrStart, endDateOrReason, reason, details = {}) {
      const dates = Array.isArray(datesOrStart) ? [...new Set(datesOrStart)].sort() : null;
      const startDate = dates ? dates[0] : datesOrStart;
      const endDate = dates ? dates[dates.length - 1] : endDateOrReason;
      const leaveReason = dates ? endDateOrReason : reason;
      mutate((n) => {
          n.leaves.push({ id: uid("lv"), tutorId, startDate, endDate, ...(dates ? { dates } : {}), reason: leaveReason, leaveType: details.leaveType || leaveReason, otherReason: details.otherReason || "", note: details.note || "", signature: details.signature || "", status: "pending", submittedAt: nowISO() });
          logAct(n, tutorId, "other", `Submitted a ${details.leaveType || leaveReason} leave request for ${dates ? dates.map(fmtDate).join(", ") : `${fmtDate(startDate)} to ${fmtDate(endDate)}`}`);
          pushAdmins(n, `${nameOf(n, tutorId)} requested leave ${dates ? dates.map(fmtDate).join(", ") : `${fmtDate(startDate)} – ${fmtDate(endDate)}`}`);
          pushNotif(n, tutorId, "Leave request submitted. Status: Pending Approval.", ["web"]);
      });
  },
  // ---------- Admin ----------
  scheduleInterview(tutorId, at, notes) {
      mutate((n) => {
          const t = n.tutors.find((x) => x.userId === tutorId);
          if (!t)
              return;
          t.status = "interview";
          t.interviewAt = at;
          t.interviewNotes = notes;
          logAct(n, actingAdminIdOf(n), "other", `Scheduled an interview for tutor applicant ${nameOf(n, tutorId)} at ${new Date(at).toLocaleString()}`);
          pushNotif(n, tutorId, `Interview scheduled: ${new Date(at).toLocaleString()}. ${notes}`, ["web", "email", "sms"]);
      });
  },
  evaluateApplicant(tutorId, accept, reason) {
      mutate((n) => {
          const t = n.tutors.find((x) => x.userId === tutorId);
          if (!t)
              return;
          t.status = accept ? "active" : "rejected";
          t.verifiedAt = accept ? nowISO() : undefined;
          t.rejectionReason = accept ? undefined : reason;
          logAct(n, actingAdminIdOf(n), "other", `${accept ? "Approved" : "Rejected"} tutor application for ${nameOf(n, tutorId)}${!accept && reason ? `: ${reason}` : ""}`);
          pushNotif(n, tutorId, accept ? "Congratulations! Your application is approved. Your account is now a Tutor account." : `Your application was not approved. ${reason || ""}`, ["web", "email", "sms"]);
      });
  },
  verifyExistingTutor(tutorId, approve, reason) {
      mutate((n) => {
          const t = n.tutors.find((x) => x.userId === tutorId);
          if (!t)
              return;
          t.status = approve ? "active" : "rejected";
          t.verifiedAt = approve ? nowISO() : undefined;
          t.rejectionReason = approve ? undefined : reason;
          logAct(n, actingAdminIdOf(n), "other", `${approve ? "Verified" : "Rejected"} existing tutor registration for ${nameOf(n, tutorId)}`);
          pushNotif(n, tutorId, approve ? "Your tutor account is verified and active." : `Verification not approved: ${reason || "Please contact the admin."}`, ["web", "email"]);
      });
  },
  setTutorPay(tutorId, hourlyRate, fixedSalary) {
      mutate((n) => {
          const t = n.tutors.find((x) => x.userId === tutorId);
          if (t) {
              t.hourlyRate = hourlyRate;
              t.fixedSalary = fixedSalary;
          }
      });
  },
  adminEditTutorAvailability(tutorId, date, slots, modalities) {
      const d = get();
      const tutor = d.tutors.find((x) => x.userId === tutorId);
      if (!tutor || tutor.status !== "active")
          return { ok: false, error: "Choose an active tutor." };
      if (!date || date < todayISO())
          return { ok: false, error: "Choose today or a future date." };
      if (slots.some((time) => !HOURS.includes(time)))
          return { ok: false, error: "The schedule contains an invalid time." };
      const uniqueSlots = [...new Set(slots)].sort();
      const uniqueModalities = [...new Set(modalities)];
      const conflicts = d.sessions
          .filter((session) => session.tutorId === tutorId && session.date === date && session.status === "scheduled" && (!uniqueSlots.includes(session.time) || !uniqueModalities.includes(session.modality)))
          .map((session) => session.id);
      mutate((n) => {
          n.availability.forEach((entry) => {
              if (entry.tutorId === tutorId && entry.date === date && (entry.status === "approved" || entry.status === "pending")) {
                  entry.status = "rejected";
                  entry.note = `${entry.note ? `${entry.note} ` : ""}Replaced by an admin schedule edit.`;
              }
          });
          n.availability.push({
              id: uid("av"),
              batchId: uid("batch"),
              tutorId,
              date,
              slots: uniqueSlots,
              modalities: uniqueModalities,
              status: "approved",
              submittedAt: nowISO(),
              note: "Updated directly by admin.",
          });
          conflicts.forEach((sessionId) => {
              const session = n.sessions.find((x) => x.id === sessionId);
              if (session) {
                  session.status = "needs_reassignment";
                  pushNotif(n, session.tuteeId, `Your session with ${firstNameOf(n, tutorId)} on ${fmtDate(session.date)} at ${fmtTime(session.time)} needs rescheduling because the tutor's availability changed. The admin will follow up.`, ["web", "email", "sms"]);
              }
          });
          pushNotif(n, tutorId, `The admin updated your availability for ${fmtDate(date)}.`, ["web", "email"]);
          if (conflicts.length)
              pushAdmins(n, `${conflicts.length} session(s) of ${nameOf(n, tutorId)} need reassignment after an admin schedule edit.`);
          logAct(n, actingAdminIdOf(n), "availability", `Edited ${nameOf(n, tutorId)}'s availability for ${fmtDate(date)}`);
      });
      return { ok: true, conflicts };
  },
  setTutorWeeklySchedule(tutorId, days, modalities) {
      const d = get();
      const tutor = d.tutors.find((x) => x.userId === tutorId);
      if (!tutor || tutor.status !== "active") return { ok: false, error: "Choose an active tutor." };
      const allowedDays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      const workDays = Object.keys(days || {});
      if (workDays.length !== 5 || workDays.some((day) => !allowedDays.includes(day))) return { ok: false, error: "Set exactly five working days from Monday through Saturday." };
      if (Object.values(days).some((value) => value !== true)) return { ok: false, error: "Choose five working days; the remaining day is the day off." };
      const uniqueModalities = [...new Set(modalities || [])];
      if (!uniqueModalities.length || uniqueModalities.some((m) => !["online", "face-to-face"].includes(m))) return { ok: false, error: "Select at least one supported modality." };
      const conflicts = d.sessions.filter((session) => {
          if (session.tutorId !== tutorId || !["scheduled", "needs_reassignment"].includes(session.status)) return false;
          const day = new Date(`${session.date}T00:00:00`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
          return !days[day] || !uniqueModalities.includes(session.modality);
      }).map((session) => session.id);
      mutate((n) => {
          n.tutorSchedules ??= {};
          n.tutorSchedules[tutorId] = { days: Object.fromEntries(Object.keys(days).map((day) => [day, true])), modalities: uniqueModalities, updatedAt: nowISO() };
          conflicts.forEach((id) => {
              const session = n.sessions.find((x) => x.id === id);
              if (session) {
                  session.status = "needs_reassignment";
                  pushNotif(n, session.tuteeId, `Your session on ${fmtDate(session.date)} at ${fmtTime(session.time)} needs rescheduling because the tutor's weekly rotation changed. The admin will follow up.`, ["web", "email", "sms"]);
              }
          });
          pushNotif(n, tutorId, `The admin updated your weekly schedule. Day off: ${allowedDays.find((day) => !days[day])}.`, ["web", "email"]);
          if (conflicts.length) pushAdmins(n, `${conflicts.length} session(s) of ${nameOf(n, tutorId)} need reassignment after a weekly schedule change.`);
          logAct(n, actingAdminIdOf(n), "availability", `Updated ${nameOf(n, tutorId)}'s weekly tutor schedule`);
      });
      return { ok: true, conflicts };
  },
  flagTutorSessionsForReassignment(tutorId) {
      const d = get();
      const tutor = d.tutors.find((entry) => entry.userId === tutorId);
      if (!tutor) return { ok: false, error: "Tutor not found." };
      const today = todayISO();
      const affected = d.sessions.filter((session) => session.tutorId === tutorId && session.status === "scheduled" && session.date >= today);
      const playgroupBookings = d.bookings.filter((booking) => booking.program === "playgroup" && ["approved", "confirmed", "to_pay", "awaiting_payment_approval"].includes(booking.status));
      const playgroupDates = playgroupBookings.flatMap((booking) => (booking.dates || []).filter((date) => date >= today && (booking.tutorAssignments?.[date] || d.cohorts.find((cohort) => cohort.id === booking.cohortId)?.weekdayTutorIds?.[weekday(date)] || booking.tutorId) === tutorId && !booking.reassignmentPendingDates?.[date]).map((date) => ({ bookingId: booking.id, date })));
      if (!affected.length && !playgroupDates.length) return { ok: true, count: 0 };
      const requestedAt = nowISO();
      mutate((n) => {
          const affectedIds = new Set(affected.map((session) => session.id));
          n.sessions.forEach((session) => {
              if (affectedIds.has(session.id)) {
                  session.status = "needs_reassignment";
                  session.reassignmentRequestedAt = requestedAt;
              }
          });
          for (const { bookingId, date } of playgroupDates) {
              const booking = n.bookings.find((entry) => entry.id === bookingId);
              if (booking) {
                  booking.reassignmentPendingDates ??= {};
                  booking.reassignmentPendingDates[date] = requestedAt;
              }
          }
          const tutorName = nameOf(n, tutorId);
          const total = affected.length + playgroupDates.length;
          const affectedByBooking = new Map();
          for (const session of affected) affectedByBooking.set(session.bookingId, (affectedByBooking.get(session.bookingId) || 0) + 1);
          for (const { bookingId } of playgroupDates) {
              affectedByBooking.set(bookingId, (affectedByBooking.get(bookingId) || 0) + 1);
          }
          affectedByBooking.forEach((count, bookingId) => {
              const booking = n.bookings.find((entry) => entry.id === bookingId);
              if (booking) pushBookingNotif(n, bookingId, booking.tuteeId, `${count} upcoming session(s) are listed under Reassigned Sessions with status Pending. Tutor: --- until a replacement is assigned. Session times are unchanged; check My Bookings for updates.`, ["web", "email", "sms"]);
          });
          pushAdmins(n, `${total} upcoming session(s) handled by ${tutorName} were flagged for reassignment.`);
          logAct(n, actingAdminIdOf(n), "match", `Flagged ${total} upcoming session(s) handled by ${tutorName} for reassignment`);
      });
      return { ok: true, count: affected.length + playgroupDates.length };
  },
  decideLeave(leaveId, approve, adminNote = "") {
      mutate((n) => {
          const l = n.leaves.find((x) => x.id === leaveId);
          if (!l)
              return;
          l.status = approve ? "approved" : "rejected";
          l.decidedAt = nowISO();
          l.note = String(adminNote || "").trim().slice(0, 2000);
          if (!approve) {
              logAct(n, actingAdminIdOf(n), "other", `Rejected ${nameOf(n, l.tutorId)}'s leave request`);
              pushNotif(n, l.tutorId, "Your leave request was not approved. Existing schedule remains unchanged.", ["web", "email"]);
              return;
          }
          const affected = n.sessions.filter((s) => s.tutorId === l.tutorId && s.status === "scheduled" && (l.dates ? l.dates.includes(s.date) : s.date >= l.startDate && s.date <= l.endDate));
          affected.forEach((s) => (s.status = "needs_reassignment"));
          l.affectedSessionIds = affected.map((s) => s.id);
          logAct(n, actingAdminIdOf(n), "other", `Approved ${nameOf(n, l.tutorId)}'s leave request`);
          pushNotif(n, l.tutorId, "Your leave request was approved.", ["web", "email"]);
          if (affected.length)
              pushAdmins(n, `Approved leave of ${nameOf(n, l.tutorId)} affects ${affected.length} confirmed session(s). Arrange rescheduling or tutor reassignment.`);
      });
  },
  adminLeave(adminId, startDate, endDate, reason) {
      mutate((n) => {
          n.leaves.push({ id: uid("lv"), tutorId: adminId, startDate, endDate, reason, status: "approved", submittedAt: nowISO() });
      });
  },
  proposeBookingSchedule(bookingId, sessions) {
      const d = get();
      const booking = d.bookings.find((x) => x.id === bookingId);
      if (!booking || booking.status !== "awaiting_admin")
          return { ok: false, error: "This booking is no longer awaiting assignment." };
      if (booking.sessionSlots?.length)
          return { ok: false, error: "Academic session slots cannot be changed in this editor. Reject the request and ask the tutee to submit a new schedule." };
      if (d.sessions.some((session) => session.bookingId === bookingId && session.status !== "cancelled"))
          return { ok: false, error: "A schedule cannot be changed after tutor matching has started." };
      if (!sessions.length)
          return { ok: false, error: "A booking must include at least one session." };
      const sorted = [...sessions].sort((a, b) => a.date.localeCompare(b.date));
      if (sorted.some((session) => !session.date || session.date < todayISO() || !HOURS.includes(session.time)))
          return { ok: false, error: "Choose a future date and a valid time for every session." };
      if (new Set(sorted.map((session) => session.date)).size !== sorted.length)
          return { ok: false, error: "Each session needs a different date. Use one date per session." };
      const occupied = sorted.find((session) => slotOccupied(d, session.date, session.time, bookingId));
      if (occupied)
          return { ok: false, error: `${fmtDate(occupied.date)} at ${fmtTime(occupied.time)} is already occupied.` };
      const current = booking.dates.map((date) => ({ date, time: booking.sessionTimes?.[date] ?? booking.time })).sort((a, b) => a.date.localeCompare(b.date));
      if (!booking.scheduleProposal && current.length === sorted.length && current.every((session, i) => session.date === sorted[i].date && session.time === sorted[i].time))
          return { ok: false, error: "The proposed schedule is the same as the current request." };
      mutate((n) => {
          const target = n.bookings.find((x) => x.id === bookingId);
          target.scheduleProposal = { sessions: sorted, proposedAt: nowISO() };
          pushNotif(n, target.tuteeId, "The admin proposed a schedule change for your booking. Review it in Pending Requests and approve or decline it.", ["web", "email"]);
          pushAdmins(n, `A schedule change for ${nameOf(n, target.tuteeId)}'s ${target.subject} booking is waiting for tutee approval.`);
          logAct(n, actingAdminIdOf(n), "booking", `Proposed a schedule change for ${nameOf(n, target.tuteeId)}'s ${target.subject} booking: ${sorted.map((slot) => `${fmtDate(slot.date)} at ${fmtTime(slot.time)}`).join(", ")}`);
      });
      return { ok: true };
  },
  decideBookingScheduleProposal(bookingId, approve) {
      const d = get();
      const booking = d.bookings.find((x) => x.id === bookingId);
      const proposal = booking?.scheduleProposal;
      if (!booking || !proposal)
          return { ok: false, error: "There is no schedule change waiting for approval." };
      const sessionProposal = !!proposal.sessionId;
      const currentSession = sessionProposal ? d.sessions.find((x) => x.id === proposal.sessionId) : undefined;
      if (sessionProposal && (!currentSession || (currentSession.status !== "scheduled" && currentSession.status !== "needs_reassignment")))
          return { ok: false, error: "This session can no longer be rescheduled." };
      if (!sessionProposal && booking.status !== "awaiting_admin")
          return { ok: false, error: "This booking is no longer awaiting schedule approval." };
      if (approve && sessionProposal) {
          const proposed = proposal.sessions[0];
          const tutor = currentSession && d.tutors.find((x) => x.userId === currentSession.tutorId);
          if (!proposed || proposed.date < todayISO() || slotOccupied(d, proposed.date, proposed.time, bookingId, currentSession?.id))
              return { ok: false, error: "The proposed slot is no longer available. Ask the admin to edit the schedule again." };
          if (!tutor || tutor.status !== "active" || !approvedSlot(d, tutor.userId, proposed.date, proposed.time, currentSession.modality) || onApprovedLeave(d, tutor.userId, proposed.date) || tutorBusy(d, tutor.userId, proposed.date, proposed.time, bookingId))
              return { ok: false, error: "The tutor is no longer available at the proposed time. Ask the admin to edit the tutor schedule or propose another time." };
      }
      else if (approve && proposal.sessions.some((session) => session.date < todayISO() || slotOccupied(d, session.date, session.time, bookingId))) {
          return { ok: false, error: "A proposed slot is no longer available. Ask the admin to edit the schedule again." };
      }
      mutate((n) => {
          const target = n.bookings.find((x) => x.id === bookingId);
          const pendingProposal = target.scheduleProposal;
          const accepted = pendingProposal.sessions;
          target.scheduleProposal = undefined;
          if (pendingProposal.sessionId) {
              const session = n.sessions.find((x) => x.id === pendingProposal.sessionId);
              if (approve) {
                  const oldDate = session.date;
                  const proposed = accepted[0];
                  session.date = proposed.date;
                  session.time = proposed.time;
                  session.status = "scheduled";
                  target.dates = [...new Set([...target.dates.filter((date) => date !== oldDate), proposed.date])].sort();
                  const sessionTimes = { ...(target.sessionTimes ?? {}) };
                  delete sessionTimes[oldDate];
                  sessionTimes[proposed.date] = proposed.time;
                  target.sessionTimes = sessionTimes;
                  target.time = sessionTimes[target.dates[0]] ?? proposed.time;
                  target.recurrence = undefined;
                  pushNotif(n, target.tuteeId, `You approved the rescheduled session: ${fmtDate(proposed.date)} at ${fmtTime(proposed.time)}.`, ["web", "email", "sms"]);
                  pushNotif(n, session.tutorId, `Your session with ${firstNameOf(n, target.tuteeId)} was rescheduled to ${fmtDate(proposed.date)} at ${fmtTime(proposed.time)}.`, ["web", "email"]);
                  pushAdmins(n, `${nameOf(n, target.tuteeId)} approved a session reschedule for ${target.subject}.`);
              }
              else {
                  pushNotif(n, target.tuteeId, "You declined the proposed session time. The session remains on its current schedule while the admin follows up.", ["web", "email"]);
                  pushAdmins(n, `${nameOf(n, target.tuteeId)} declined a session reschedule for ${target.subject}.`);
              }
          }
          else if (approve) {
              target.dates = accepted.map((session) => session.date);
              target.sessionTimes = Object.fromEntries(accepted.map((session) => [session.date, session.time]));
              target.time = accepted[0].time;
              target.bookingType = accepted.length > 1 ? "recurring" : "one-time";
              target.recurrence = undefined;
              target.totalFee = target.ratePerHour * accepted.length;
              const matches = matchTutors(n, {
                  program: target.program,
                  subject: target.subject,
                  gradeLevel: target.gradeLevel,
                  modality: target.modality,
                  learningNeeds: target.learningNeeds,
                  dates: target.dates,
                  time: target.time,
                  times: target.sessionTimes,
                  ignoreBookingId: target.id,
              });
              target.recommendations = matches.slice(0, 3).map((match) => match.tutor.userId);
              pushNotif(n, target.tuteeId, "You approved the updated schedule. The admin will now review tutor matches for those dates and times.", ["web", "email"]);
              pushAdmins(n, `${nameOf(n, target.tuteeId)} approved the updated schedule for ${target.subject}. Tutor matching is ready for review.`);
          }
          else {
              pushNotif(n, target.tuteeId, "You declined the proposed schedule. Your original request remains in place while the admin follows up.", ["web", "email"]);
              pushAdmins(n, `${nameOf(n, target.tuteeId)} declined the proposed schedule for ${target.subject}. Follow up or submit another proposal.`);
          }
      });
      return { ok: true };
  },
  confirmBookingSession(bookingId, requestedSlots, tutorId) {
      const d = get();
      const booking = d.bookings.find((entry) => entry.id === bookingId);
      if (!booking || booking.status !== "awaiting_admin") return { ok: false, error: "This booking is no longer awaiting matching." };
      if (booking.program === "academic" && (booking.paymentStatus !== "paid" || !academicAssessmentsComplete(d, booking))) return { ok: false, error: "Payment and all subject assessments must be complete before tutor matching." };
      if (booking.scheduleProposal) return { ok: false, error: "Wait for the tutee to respond to the proposed schedule first." };
      const canonicalSlots = booking.sessionSlots ?? booking.dates.map((date) => ({ seriesKey: `day-${new Date(`${date}T00:00:00Z`).getUTCDay()}`, date, time: booking.sessionTimes?.[date] ?? booking.time, subject: booking.sessionSubjects?.[date] ?? booking.subject, day: new Date(`${date}T00:00:00Z`).getUTCDay() }));
      const requests = Array.isArray(requestedSlots) ? requestedSlots : [requestedSlots];
      const slots = requests.length && typeof requests[0] === "string" ? canonicalSlots.filter((slot) => requests.includes(slot.date)) : requests;
      const seriesKeys = new Set(slots.map((slot) => slot?.seriesKey));
      if (!slots.length || seriesKeys.size !== 1 || slots.some((slot) => !canonicalSlots.some((entry) => entry.seriesKey === slot.seriesKey && entry.date === slot.date && entry.time === slot.time && entry.subject === slot.subject))) return { ok: false, error: "Choose sessions from one selected weekly time slot." };
      if (slots.some((slot) => d.sessions.some((session) => session.bookingId === bookingId && session.date === slot.date && session.time === slot.time && session.status !== "cancelled"))) return { ok: false, error: "A tutor is already assigned to one of these sessions." };
      const tutor = d.tutors.find((entry) => entry.userId === tutorId);
      const subject = slots[0].subject;
      const time = slots[0].time;
      const availableSlots = slots.filter((slot) => {
          const options = { program: booking.program, subject: slot.subject, gradeLevel: booking.gradeLevel, modality: booking.modality, sessionType: booking.sessionType ?? "one-on-one", time: slot.time, ignoreBookingId: booking.id };
          return tutor && tutorQualifies(tutor, options) && tutorFreeOn(d, tutor, options, slot.date);
      });
      if (!tutor || availableSlots.length !== slots.length) return { ok: false, error: "This tutor is no longer eligible or available for every session in that weekly slot." };
      mutate((n) => {
          const target = n.bookings.find((entry) => entry.id === bookingId);
          slots.forEach((slot) => n.sessions.push({ id: uid("s"), assignmentId: uid("ta"), bookingId, tutorId, tuteeId: target.tuteeId, date: slot.date, time: slot.time, modality: target.modality, status: "scheduled" }));
          const assigned = n.sessions.filter((session) => session.bookingId === bookingId && session.status !== "cancelled");
          const allTargetSlots = target.sessionSlots ?? canonicalSlots;
          const allAssigned = allTargetSlots.every((slot) => assigned.some((session) => session.date === slot.date && session.time === slot.time));
          const tutorIds = [...new Set(assigned.map((session) => session.tutorId))];
          target.tutorId = allAssigned && tutorIds.length === 1 ? tutorIds[0] : undefined;
          if (allAssigned) {
              target.status = "confirmed";
              const scheduleText = allTargetSlots.map((slot) => {
                  const assignedSession = assigned.find((session) => session.date === slot.date && session.time === slot.time);
                  return `${slot.subject ?? target.sessionSubjects?.[slot.date] ?? target.subject} with ${nameOf(n, assignedSession?.tutorId)} on ${fmtDate(slot.date)} at ${fmtTime(slot.time)}`;
              }).join("; ");
              pushBookingNotif(n, target.id, target.tuteeId, `Your booking is confirmed for all sessions: ${scheduleText}.`, ["web", "email", "sms"]);
          }
          const tutorName = nameOf(n, tutorId);
          const assignedDatesText = slots.map((slot) => `${fmtDate(slot.date)} at ${fmtTime(slot.time)}`).join(", ");
          pushNotif(n, tutorId, `New assignment: ${nameOf(n, target.tuteeId)} — ${subject}, ${assignedDatesText} (${target.modality}).`, ["web", "email"]);
          pushAdmins(n, `${nameOf(n, target.tuteeId)}'s ${subject} weekday series was assigned to ${tutorName}.${allAssigned ? " All sessions are now assigned." : " Other weekdays remain pending matching."}`);
          logAct(n, actingAdminIdOf(n), "match", `Assigned ${tutorName} to ${nameOf(n, target.tuteeId)} for ${subject}: ${assignedDatesText}${allAssigned ? " (all sessions assigned)" : " (partial assignment)"}`);
      });
      return { ok: true };
  },
  confirmReadingAssignment(bookingIds, tutorId) {
      const d = get();
      if (!Array.isArray(bookingIds) || !bookingIds.length) return { ok: false, error: "Choose a Reading Program assignment." };
      const bookings = bookingIds.map((id) => d.bookings.find((entry) => entry.id === id));
      const first = bookings[0];
      if (!first || first.program !== "reading" || bookings.some((booking) => !booking || booking.program !== "reading" || !["ready_for_matching", "to_pay", "awaiting_payment_approval", "confirmed"].includes(booking.status) || booking.tuteeId !== first.tuteeId || booking.assessmentId !== first.assessmentId || booking.scheduleProposal)) return { ok: false, error: "This Reading Program assignment is no longer ready for matching." };
      if (bookings.some((booking) => booking.paymentStatus !== "paid")) return { ok: false, error: "Payment must be approved before assigning a Reading tutor." };
      if (!d.assessments.some((entry) => entry.id === first.assessmentId && entry.tuteeId === first.tuteeId && entry.status === "completed" && !isAssessmentOutdated(entry))) return { ok: false, error: "Complete a current initial assessment before confirming a tutor." };
      const tutor = d.tutors.find((entry) => entry.userId === tutorId);
      const slotMap = new Map();
      for (const booking of bookings) {
          const slots = booking.sessionSlots ?? booking.dates.map((date) => ({ date, time: booking.sessionTimes?.[date] ?? booking.time, subject: "Reading" }));
          for (const slot of slots) {
              const key = `${slot.date}|${slot.time}`;
              if (!slotMap.has(key)) slotMap.set(key, { ...slot, subject: "Reading", bookingId: booking.id });
          }
      }
      const slots = [...slotMap.values()].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
      const options = { program: "reading", subject: "Reading", gradeLevel: first.gradeLevel, modality: first.modality, sessionType: "one-on-one", ignoreBookingId: first.id };
      if (!tutor || bookings.some((booking) => booking.gradeLevel !== first.gradeLevel || booking.modality !== first.modality) || slots.some((slot) => !tutorQualifies(tutor, options) || !tutorFreeOn(d, tutor, { ...options, time: slot.time }, slot.date))) return { ok: false, error: "This tutor is no longer eligible or available for every session in the combined Reading schedule." };
      mutate((n) => {
          const assignmentId = uid("ta");
          for (const slot of slots) {
              const booking = n.bookings.find((entry) => entry.id === slot.bookingId);
              n.sessions.push({ id: uid("s"), assignmentId, bookingId: booking.id, tutorId, tuteeId: first.tuteeId, date: slot.date, time: slot.time, modality: first.modality, status: "scheduled" });
          }
          bookings.forEach((booking) => {
              const target = n.bookings.find((entry) => entry.id === booking.id);
              target.status = "confirmed";
              target.tutorId = tutorId;
          });
          const name = nameOf(n, tutorId);
          const scheduleText = slots.map((slot) => `${fmtDate(slot.date)} at ${fmtTime(slot.time)}`).join(", ");
          for (const booking of bookings) pushBookingNotif(n, booking.id, first.tuteeId, `Your Reading Program assignment is confirmed with ${firstName(name, "Tutor")}. Sessions: ${scheduleText}.`, ["web", "email", "sms"]);
          pushNotif(n, tutorId, `New Reading Program assignment: ${nameOf(n, first.tuteeId)}. Sessions: ${scheduleText} (${first.modality}).`, ["web", "email"]);
          logAct(n, actingAdminIdOf(n), "match", `Assigned ${name} to ${nameOf(n, first.tuteeId)} for the Reading Program: ${scheduleText}`);
      });
      return { ok: true, sessions: slots.length };
  },
  rejectReadingAssignment(bookingIds, reason) {
      if (!Array.isArray(bookingIds) || !bookingIds.length) return { ok: false, error: "Choose a Reading Program assignment." };
      const bookings = get().bookings.filter((entry) => bookingIds.includes(entry.id));
      const first = bookings[0];
      if (!first || bookings.length !== bookingIds.length || bookings.some((booking) => booking.program !== "reading" || !["ready_for_matching", "to_pay", "awaiting_payment_approval", "confirmed"].includes(booking.status) || booking.tuteeId !== first.tuteeId || booking.assessmentId !== first.assessmentId)) return { ok: false, error: "This Reading Program assignment is no longer awaiting review." };
      const rejectedAt = nowISO();
      mutate((n) => {
          bookings.forEach((booking) => {
              const target = n.bookings.find((entry) => entry.id === booking.id);
              target.status = "rejected";
              target.cancelledAt = rejectedAt;
              target.terminationReason = String(reason || "The requested schedule is not available.");
          });
          pushNotif(n, first.tuteeId, `We couldn't confirm your Reading Program assignment. ${reason} Please choose another schedule.`, ["web", "email", "sms"]);
          logAct(n, actingAdminIdOf(n), "match", `Rejected the Reading Program assignment for ${nameOf(n, first.tuteeId)}: ${reason}`);
      });
      return { ok: true };
  },
  confirmBooking(bookingId, tutorId, allowPartial = false) {
      const d = get();
      const b = d.bookings.find((x) => x.id === bookingId);
      if (!b)
          return { ok: false, error: "Booking not found." };
      if (b.status !== (b.program === "reading" ? "ready_for_matching" : "awaiting_admin"))
          return { ok: false, error: "Only pending requests can be assigned." };
      if (b.program === "reading" && b.paymentStatus !== "paid") return { ok: false, error: "Payment must be approved before assigning a Reading tutor." };
      if (b.program === "academic" && (b.paymentStatus !== "paid" || !academicAssessmentsComplete(d, b))) return { ok: false, error: "Payment and all subject assessments must be complete before tutor matching." };
      if (b.scheduleProposal)
          return { ok: false, error: "Wait for the tutee to approve or decline the proposed schedule first." };
      const t = d.tutors.find((x) => x.userId === tutorId);
      if (!t)
          return { ok: false, error: "Tutor not found." };
      const p = {
          program: b.program,
          subject: b.subject,
          gradeLevel: b.gradeLevel,
          modality: b.modality,
          learningNeeds: b.learningNeeds,
          sessionType: b.sessionType ?? "one-on-one",
          dates: b.dates,
          time: b.time,
          times: b.sessionTimes,
          ignoreBookingId: b.id,
      };
      const okDates = b.dates.filter((dt) => tutorFreeOn(d, t, p, dt));
      const missing = b.dates.filter((dt) => !okDates.includes(dt));
      if (!okDates.length)
          return { ok: false, error: "That tutor is no longer available for any requested date." };
      if (missing.length && !allowPartial)
          return { ok: false, error: `Tutor can't cover: ${missing.map(fmtDate).join(", ")}` };
      mutate((n) => {
          const bb = n.bookings.find((x) => x.id === bookingId);
          bb.status = "confirmed";
          bb.tutorId = tutorId;
          bb.dates = okDates;
          bb.totalFee = bb.ratePerHour * okDates.length;
          okDates.forEach((dt) => {
              const sessionTime = bb.sessionTimes?.[dt] ?? bb.time;
              const shared = bb.program === "academic" && bb.sessionType === "group"
                  ? n.sessions.find((x) => x.date === dt && x.time === sessionTime && x.tutorId === tutorId && ["scheduled", "needs_reassignment"].includes(x.status) && n.bookings.find((other) => other.id === x.bookingId)?.sessionType === "group")
                  : undefined;
              const s = { id: uid("s"), assignmentId: shared?.assignmentId ?? uid("ta"), bookingId: bb.id, tutorId, tuteeId: bb.tuteeId, date: dt, time: sessionTime, modality: bb.modality, status: "scheduled" };
              n.sessions.push(s);
          });
          const tutorFullName = nameOf(n, tutorId);
          const tutorFirstName = firstName(tutorFullName, "Tutor");
          const tuteeFirstName = firstNameOf(n, bb.tuteeId);
          const scheduleText = okDates.map((date) => `${fmtDate(date)} at ${fmtTime(bb.sessionTimes?.[date] ?? bb.time)}`).join(", ");
          pushBookingNotif(n, bb.id, bb.tuteeId, `Booking confirmed! Tutor ${tutorFirstName} — ${bb.subject}: ${scheduleText}.${missing.length ? ` Dates removed (tutor unavailable): ${missing.map(fmtDate).join(", ")}.` : ""}`, ["web", "email", "sms"]);
          pushNotif(n, tutorId, `New assignment: ${tuteeFirstName} — ${bb.subject}: ${scheduleText} (${bb.modality}).`, ["web", "email"]);
          logAct(n, actingAdminIdOf(n), "match", `Assigned ${tutorFullName} to ${nameOf(n, bb.tuteeId)} for ${bb.subject}: ${scheduleText}`);
      });
      return { ok: true, missing };
  },
  rejectBooking(bookingId, reason) {
      const rejectedAt = nowISO();
      mutate((n) => {
          const b = n.bookings.find((x) => x.id === bookingId);
          if (!b)
              return;
          b.status = "rejected";
          b.cancelledAt = rejectedAt;
          b.scheduleProposal = undefined;
          n.sessions.filter((session) => session.bookingId === bookingId && session.status !== "completed").forEach((session) => { session.status = "cancelled"; });
          b.terminationReason = reason;
          pushBookingNotif(n, b.id, b.tuteeId, `We couldn't confirm your booking. ${reason} Please choose another schedule.`, ["web", "email", "sms"]);
      });
  },
  cancelTutorialBooking(bookingId) {
      const booking = get().bookings.find((entry) => entry.id === bookingId);
      if (!booking || !["pending_assessment", "assessment_scheduled", "ready_for_matching", "awaiting_admin", "to_pay"].includes(booking.status) || booking.paymentStatus === "paid") return { ok: false, error: "Only unpaid pending requests can be cancelled." };
      mutate((n) => {
          const target = n.bookings.find((entry) => entry.id === bookingId);
          target.status = "cancelled";
          target.cancelledAt = nowISO();
          target.scheduleProposal = undefined;
          for (const assessmentId of bookingAssessmentIds(target)) {
              const assessment = n.assessments.find((entry) => entry.id === assessmentId && entry.tuteeId === target.tuteeId);
              const otherActiveLinked = n.bookings.some((entry) => entry.id !== target.id && bookingAssessmentIds(entry).includes(assessmentId) && !["cancelled", "rejected", "expired", "terminated"].includes(entry.status));
              if (assessment && assessment.status !== "completed" && !otherActiveLinked) assessment.status = "cancelled";
          }
          n.sessions.filter((session) => session.bookingId === bookingId && session.status !== "completed").forEach((session) => { session.status = "cancelled"; });
          pushBookingNotif(n, target.id, target.tuteeId, `Your ${target.subject} request was cancelled and its reserved capacity released.`, ["web"]);
          pushAdmins(n, `${nameOf(n, target.tuteeId)} cancelled a pending ${target.subject} request.`);
      });
      return { ok: true };
  },
  cancelPlaygroupBooking(bookingId) {
      const booking = get().bookings.find((entry) => entry.id === bookingId);
      if (!booking || booking.program !== "playgroup" || !["pending", "approved", "confirmed", "awaiting_admin"].includes(booking.status))
          return { ok: false, error: "Only an active Playgroup booking can be cancelled." };
      mutate((n) => {
          const target = n.bookings.find((entry) => entry.id === bookingId);
          target.status = "cancelled";
          target.cancelledAt = nowISO();
          target.bookingStatus = "cancelled";
          target.tutorAssignmentStatus = "cancelled";
          target.tutorAssignments = {};
          target.tutorId = undefined;
          const cohort = n.cohorts.find((entry) => entry.id === target.cohortId);
          if (cohort) cohort.enrolled = cohort.enrolled.filter((tuteeId) => tuteeId !== target.tuteeId);
          pushNotif(n, target.tuteeId, `Your Playgroup booking${cohort ? ` for ${cohort.label}` : ""} was cancelled and its slot released.`, ["web"]);
          pushAdmins(n, `${nameOf(n, target.tuteeId)} cancelled their Playgroup booking${cohort ? ` for ${cohort.label}` : ""}.`);
      });
      return { ok: true };
  },
  terminateBooking(bookingId, reason) {
      mutate((n) => {
          const b = n.bookings.find((x) => x.id === bookingId);
          if (!b)
              return;
          b.status = "terminated";
          b.scheduleProposal = undefined;
          b.terminatedAt = nowISO();
          b.terminationReason = reason;
          const today = todayISO();
          n.sessions.forEach((s) => {
              if (s.bookingId === bookingId && s.status !== "completed" && s.date >= today)
                  s.status = "cancelled";
          });
          if (b.cohortId) {
              const c = n.cohorts.find((x) => x.id === b.cohortId);
              if (c)
                  c.enrolled = c.enrolled.filter((x) => x !== b.tuteeId);
          }
          const txt = `Contract terminated: ${b.subject} (${reason || "completed"}).`;
          if (b.tutorId) {
              pushNotif(n, b.tutorId, `Contract with ${firstNameOf(n, b.tuteeId)} ended.`, ["web"]);
          }
          pushNotif(n, b.tuteeId, txt, ["web", "email"]);
      });
  },
  completeSession(sessionId, attended) {
      mutate((n) => {
          const s = n.sessions.find((x) => x.id === sessionId);
          if (!s)
              return;
          s.status = "completed";
          s.attended = attended;
          const open = n.sessions.some((x) => x.bookingId === s.bookingId && x.status !== "completed" && x.status !== "cancelled");
          if (!open) {
              const b = n.bookings.find((x) => x.id === s.bookingId);
              if (b && b.status === "confirmed") {
                  b.status = "completed";
                  b.completedAt = nowISO();
              }
          }
          const booking = n.bookings.find((x) => x.id === s.bookingId);
          if (booking?.scheduleProposal?.sessionId === s.id) {
              booking.scheduleProposal = undefined;
              pushBookingNotif(n, s.bookingId, s.tuteeId, "The pending schedule proposal was withdrawn because the session was completed.", ["web"]);
          }
          if (!open)
              pushBookingNotif(n, s.bookingId, s.tuteeId, `Your final session on ${fmtDate(s.date)} is complete. You can now rate your tutor.`, ["web"]);
      });
  },
  checkInSession(sessionId, tutorId) {
      const d = get();
      const session = d.sessions.find((x) => x.id === sessionId);
      if (!session || session.tutorId !== tutorId)
          return { ok: false, error: "Session not found." };
      if (session.date !== todayISO())
          return { ok: false, error: "You can check in on the day of your session." };
      if (session.status !== "scheduled")
          return { ok: false, error: "This session is not currently scheduled." };
      if (session.tutorCheckedInAt)
          return { ok: false, error: "You are already checked in for this session." };
      const checkedInAt = nowISO();
      mutate((n) => {
          const target = n.sessions.find((x) => x.id === sessionId);
          target.tuteeCheckedInAt = checkedInAt;
          target.tutorCheckedInAt = checkedInAt;
          target.attended = true;
          pushNotif(n, target.tuteeId, `${firstNameOf(n, target.tutorId)} checked you in for today's session at ${fmtTime(target.time)}.`, ["web"]);
          pushAdmins(n, `${firstNameOf(n, target.tutorId)} checked in at ${fmtTime(target.time)} and marked ${firstNameOf(n, target.tuteeId)} present.`);
          const booking = n.bookings.find((entry) => entry.id === target.bookingId);
          const subject = booking?.sessionSlots?.find((slot) => slot.date === target.date && slot.time === target.time)?.subject || booking?.sessionSubjects?.[target.date] || booking?.subject || "session";
          logAct(n, tutorId, "attendance", `Checked in ${nameOf(n, target.tuteeId)} for ${subject} on ${fmtDate(target.date)} at ${fmtTime(target.time)}`);
      });
      return { ok: true, checkedInAt };
  },
  reassignSession(sessionId, tutorId) {
      const d = get();
      const s = d.sessions.find((x) => x.id === sessionId);
      if (!s)
          return { ok: false, error: "Session not found." };
      const t = d.tutors.find((x) => x.userId === tutorId);
      if (!t || t.status !== "active")
          return { ok: false, error: "Tutor not active." };
      if (!approvedSlot(d, tutorId, s.date, s.time, s.modality) || onApprovedLeave(d, tutorId, s.date) || tutorBusy(d, tutorId, s.date, s.time, undefined))
          return { ok: false, error: "That tutor is not free for this slot (approved availability, leave and existing sessions are checked)." };
      mutate((n) => {
          const ss = n.sessions.find((x) => x.id === sessionId);
          const old = ss.tutorId;
          const reassignedAt = nowISO();
          ss.tutorId = tutorId;
          ss.status = "scheduled";
          ss.reassignedAt = reassignedAt;
          ss.reassignmentHistory ??= [];
          ss.reassignmentHistory.push({ at: reassignedAt, date: ss.date, time: ss.time, oldTutorId: old, newTutorId: tutorId });
          const b = n.bookings.find((x) => x.id === ss.bookingId);
          if (b) {
              if (b.tutorId === old) b.tutorId = tutorId;
              b.reassignmentHistory ??= [];
              b.reassignmentHistory.push({ sessionId, date: ss.date, time: ss.time, oldTutorId: old, newTutorId: tutorId, at: reassignedAt });
          }
          pushBookingNotif(n, ss.bookingId, ss.tuteeId, `Your session on ${fmtDate(ss.date)} at ${fmtTime(ss.time)} was reassigned to ${firstNameOf(n, tutorId)}. Your calendar and My Bookings details are updated.`, ["web", "email", "sms"]);
          pushNotif(n, tutorId, `You were assigned a session on ${fmtDate(ss.date)} at ${fmtTime(ss.time)}. Your calendar is updated.`, ["web", "email"]);
          logAct(n, actingAdminIdOf(n), "match", `Reassigned ${b?.subject || "session"} on ${fmtDate(ss.date)} at ${fmtTime(ss.time)} for ${nameOf(n, ss.tuteeId)} from ${nameOf(n, old)} to ${nameOf(n, tutorId)}`);
      });
      return { ok: true };
  },
  reassignPlaygroupSession(bookingId, date, tutorId) {
      const d = get();
      const booking = d.bookings.find((entry) => entry.id === bookingId && entry.program === "playgroup");
      const cohort = booking && d.cohorts.find((entry) => entry.id === booking.cohortId);
      const tutor = d.tutors.find((entry) => entry.userId === tutorId && entry.status === "active");
      if (!booking || !tutor || !(booking.dates || []).includes(date) || !booking.reassignmentPendingDates?.[date]) return { ok: false, error: "This Playgroup session is no longer pending reassignment." };
      if (date < todayISO()) return { ok: false, error: "Past Playgroup sessions cannot be reassigned." };
      if (!tutorWorksPlaygroupDate(d, tutorId, date) || onApprovedLeave(d, tutorId, date) || tutorBusy(d, tutorId, date, booking.time || cohort?.time || "10:00", booking.id) || !playgroupTutorFree(d, tutorId, [date], booking.id, booking.cohortId)) return { ok: false, error: "That tutor is not scheduled to work or has a conflict for this Playgroup session." };
      const oldTutorId = booking.tutorAssignments?.[date] || cohort?.weekdayTutorIds?.[weekday(date)] || booking.tutorId;
      if (!oldTutorId || oldTutorId === tutorId) return { ok: false, error: "Choose a different available tutor." };
      const affectedBookings = d.bookings.filter((entry) => {
          if (entry.program !== "playgroup" || entry.cohortId !== booking.cohortId || !entry.reassignmentPendingDates?.[date] || !(entry.dates || []).includes(date)) return false;
          const entryTutorId = entry.tutorAssignments?.[date] || cohort?.weekdayTutorIds?.[weekday(date)] || entry.tutorId;
          return entryTutorId === oldTutorId;
      });
      if (!affectedBookings.length) return { ok: false, error: "This Playgroup session is no longer pending reassignment." };
      mutate((n) => {
          const reassignedAt = nowISO();
          const cohortName = cohort?.label || "Playgroup";
          for (const entry of affectedBookings) {
              const target = n.bookings.find((item) => item.id === entry.id);
              target.tutorAssignments = { ...(target.tutorAssignments || {}), [date]: tutorId };
              target.reassignmentPendingDates = { ...(target.reassignmentPendingDates || {}) };
              delete target.reassignmentPendingDates[date];
              const assignedIds = [...new Set(Object.values(target.tutorAssignments).filter(Boolean))];
              target.tutorId = assignedIds.length === 1 ? assignedIds[0] : undefined;
              target.tutorAssignmentStatus = Object.keys(target.reassignmentPendingDates).length ? "Reassignment Pending" : "Admin-Assigned";
              target.reassignmentHistory ??= [];
              target.reassignmentHistory.push({ date, time: target.time || cohort?.time || "10:00", oldTutorId, newTutorId: tutorId, at: reassignedAt });
              pushBookingNotif(n, target.id, target.tuteeId, `Your ${cohortName} session on ${fmtDate(date)} was reassigned to ${firstNameOf(n, tutorId)}. Your calendar and My Bookings details are updated.`, ["web", "email", "sms"]);
              logAct(n, actingAdminIdOf(n), "match", `Reassigned ${cohortName} session on ${fmtDate(date)} for ${nameOf(n, target.tuteeId)} from ${nameOf(n, oldTutorId)} to ${nameOf(n, tutorId)}`);
          }
          pushNotif(n, tutorId, `You were assigned ${cohortName} sessions on ${fmtDate(date)} at ${fmtTime(booking.time || cohort?.time || "10:00")}. Your calendar is updated.`, ["web", "email"]);
      });
      return { ok: true };
  },
  proposeSessionReschedule(sessionId, date, time) {
      const d = get();
      const session = d.sessions.find((x) => x.id === sessionId);
      if (!session || (session.status !== "scheduled" && session.status !== "needs_reassignment"))
          return { ok: false, error: "Only an upcoming session can be rescheduled." };
      if (session.date < todayISO())
          return { ok: false, error: "Past sessions cannot be rescheduled." };
      if (!date || date < todayISO() || !HOURS.includes(time))
          return { ok: false, error: "Choose today or a future date and a valid time." };
      if (session.date === date && session.time === time)
          return { ok: false, error: "Choose a different date or time." };
      const booking = d.bookings.find((x) => x.id === session.bookingId);
      if (!booking || booking.status !== "confirmed")
          return { ok: false, error: "Only a confirmed class session can be rescheduled." };
      if (booking.scheduleProposal && booking.scheduleProposal.sessionId !== sessionId)
          return { ok: false, error: "Another schedule change is already waiting for tutee approval." };
      if (date !== session.date && booking.dates.includes(date))
          return { ok: false, error: "This booking already has a session on that date." };
      if (slotOccupied(d, date, time, session.bookingId, session.id))
          return { ok: false, error: "That date and time is already occupied." };
      mutate((n) => {
          const target = n.bookings.find((x) => x.id === session.bookingId);
          target.scheduleProposal = { sessionId, sessions: [{ date, time }], proposedAt: nowISO() };
          pushNotif(n, target.tuteeId, `The admin proposed moving your session to ${fmtDate(date)} at ${fmtTime(time)}. Approve or decline it in Pending Requests.`, ["web", "email"]);
          pushAdmins(n, `A session reschedule for ${nameOf(n, target.tuteeId)} is waiting for tutee approval.`);
          logAct(n, actingAdminIdOf(n), "booking", `Proposed rescheduling a session for ${nameOf(n, target.tuteeId)} to ${fmtDate(date)} ${fmtTime(time)}`);
      });
      return { ok: true };
  },
  cancelSession(sessionId) {
      mutate((n) => {
          const s = n.sessions.find((x) => x.id === sessionId);
          if (!s)
              return;
          s.status = "cancelled";
          logAct(n, actingAdminIdOf(n), "booking", `Cancelled a scheduled session for ${nameOf(n, s.tuteeId)}`);
          const booking = n.bookings.find((x) => x.id === s.bookingId);
          if (booking?.scheduleProposal?.sessionId === s.id)
              booking.scheduleProposal = undefined;
          pushBookingNotif(n, s.bookingId, s.tuteeId, `Your session on ${fmtDate(s.date)} was cancelled. We'll contact you about rescheduling.`, ["web", "email", "sms"]);
      });
  },
  updateCohort(id, p) {
      const d = get();
      const cohort = d.cohorts.find((x) => x.id === id);
      if (!cohort) return { ok: false, error: "Cohort not found." };
      const label = String(p?.label ?? cohort.label).trim();
      const startDate = p?.startDate ?? cohort.startDate;
      if (!label) return { ok: false, error: "Enter a cohort name." };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || Number.isNaN(Date.parse(`${startDate}T00:00:00Z`)) || new Date(`${startDate}T00:00:00Z`).toISOString().slice(0, 10) !== startDate || weekday(startDate) !== 1) return { ok: false, error: "Choose a Monday to set the cohort’s start week." };
      const updated = { ...cohort, label, startDate, weekdays: [1, 3, 5], sessionsCount: 12 };
      const nextDates = cohortSessionDates(updated);
      const nextDateSet = new Set(nextDates);
      if (d.cohorts.some((other) => other.id !== id && cohortSessionDates(other).some((date) => nextDateSet.has(date)))) return { ok: false, error: "Those cycle dates overlap another Playgroup cohort. Choose different dates." };
      const dateChanged = startDate !== cohort.startDate;
      const bookings = d.bookings.filter((booking) => booking.program === "playgroup" && booking.cohortId === id && ["pending", "approved", "confirmed", "awaiting_admin"].includes(booking.status));
      if (dateChanged && bookings.some((booking) => ["approved", "confirmed"].includes(booking.status))) return { ok: false, error: "This cycle has approved bookings. Contact the administrator before changing its dates." };
      mutate((n) => {
          const target = n.cohorts.find((x) => x.id === id);
          Object.assign(target, p, { label, startDate, weekdays: [1, 3, 5], time: "10:00", sessionsCount: 12, capacity: 6, modality: "face-to-face" });
          logAct(n, actingAdminIdOf(n), "booking", `Updated Playgroup schedule cycle: ${label}`);
          if (dateChanged) {
              n.bookings.filter((booking) => booking.program === "playgroup" && booking.cohortId === id && ["pending", "awaiting_admin"].includes(booking.status)).forEach((booking) => {
                  const priorAssignments = booking.tutorAssignments || {};
                  const nextAssignments = {};
                  nextDates.forEach((date) => {
                      const day = weekday(date);
                      const priorDate = booking.dates.find((oldDate) => weekday(oldDate) === day);
                      const tutorId = target.weekdayTutorIds?.[day] || priorAssignments[priorDate];
                      if (tutorId && tutorWorksPlaygroupDate(n, tutorId, date) && !onApprovedLeave(n, tutorId, date) && !tutorBusy(n, tutorId, date, "10:00", booking.id) && playgroupTutorFree(n, tutorId, [date], booking.id, id)) nextAssignments[date] = tutorId;
                  });
                  booking.dates = nextDates;
                  booking.tutorAssignments = nextAssignments;
                  const assignedIds = [...new Set(Object.values(nextAssignments))];
                  booking.tutorId = assignedIds.length === 1 ? assignedIds[0] : undefined;
                  booking.tutorAssignmentStatus = nextDates.every((date) => nextAssignments[date]) ? "Admin-Assigned" : "Unassigned";
                  pushBookingNotif(n, booking.id, booking.tuteeId, `The dates for your Playgroup cycle ${label} have changed. Check your schedule for the updated sessions.`, ["web", "email", "sms"]);
                  if (!nextDates.every((date) => nextAssignments[date])) pushAdmins(n, `The updated Playgroup cycle ${label} needs tutor assignments for one or more dates.`);
              });
          }
      });
      return { ok: true };
  },
  deleteCohort(id) {
      const d = get();
      const cohort = d.cohorts.find((item) => item.id === id);
      if (!cohort) return { ok: false, error: "Cohort not found." };
      const bookings = d.bookings.filter((booking) => booking.program === "playgroup" && booking.cohortId === id && !["cancelled", "declined", "rejected", "terminated", "completed"].includes(booking.status));
      mutate((n) => {
          bookings.forEach((booking) => {
              const target = n.bookings.find((item) => item.id === booking.id);
              if (!target) return;
              target.status = "cancelled";
              target.bookingStatus = "cancelled";
              target.cohortId = undefined;
              pushBookingNotif(n, target.id, target.tuteeId, `The Playgroup cycle ${cohort.label} was cancelled by the administrator. Your slot is released.`, ["web", "email", "sms"]);
              [...new Set(Object.values(target.tutorAssignments || {}))].forEach((tutorId) => pushNotif(n, tutorId, `The Playgroup cycle ${cohort.label} was cancelled by the administrator.`, ["web", "email"]));
          });
          n.cohorts = n.cohorts.filter((item) => item.id !== id);
          logAct(n, actingAdminIdOf(n), "booking", `Deleted Playgroup schedule cycle: ${cohort.label}`);
      });
      return { ok: true };
  },
  assignPlaygroupBooking(bookingId, tutorId) {
      const d = get();
      const booking = d.bookings.find((b) => b.id === bookingId && b.program === "playgroup");
      const tutor = d.tutors.find((t) => t.userId === tutorId && t.status === "active");
      if (!booking || !tutor) return { ok: false, error: "Choose an active tutor and a Playgroup booking." };
      if (["approved", "confirmed"].includes(booking.status) && booking.tutorId && booking.tutorId !== tutorId) return { ok: false, error: "This confirmed assignment requires administrator approval before it can be changed." };
      if (!booking.dates.every((date) => tutorWorksPlaygroupDate(d, tutorId, date) && !onApprovedLeave(d, tutorId, date) && !tutorBusy(d, tutorId, date, "10:00", booking.id)) || !playgroupTutorFree(d, tutorId, booking.dates, booking.id, booking.cohortId)) return { ok: false, error: "That tutor is not scheduled to work or has a conflict on one or more Playgroup dates." };
      mutate((n) => {
          const target = n.bookings.find((b) => b.id === bookingId);
          target.tutorId = tutorId;
          target.tutorAssignments = Object.fromEntries(target.dates.map((date) => [date, tutorId]));
          target.tutorAssignmentStatus = "Admin-Assigned";
          logAct(n, actingAdminIdOf(n), "match", `Assigned ${nameOf(n, tutorId)} to ${nameOf(n, target.tuteeId)}'s ${target.cohortId ? n.cohorts.find((item) => item.id === target.cohortId)?.label || "Playgroup" : "Playgroup"} booking for ${(target.dates || []).map(fmtDate).join(", ")}`);
          pushBookingNotif(n, target.id, target.tuteeId, `A tutor has been assigned to your Playgroup booking: ${firstNameOf(n, tutorId)}. Booking status remains ${target.status}.`, ["web", "email", "sms"]);
      });
      return { ok: true };
  },
  assignPlaygroupWeekday(cohortId, weekdayNumber, tutorId) {
      const d = get();
      if (![1, 3, 5].includes(Number(weekdayNumber))) return { ok: false, error: "Choose Monday, Wednesday, or Friday." };
      const cohort = d.cohorts.find((item) => item.id === cohortId);
      const tutor = d.tutors.find((item) => item.userId === tutorId && item.status === "active");
      if (!cohort || !tutor) return { ok: false, error: "Choose an active tutor and Playgroup cohort." };
      const bookings = d.bookings.filter((booking) => booking.program === "playgroup" && booking.cohortId === cohortId && ["pending", "approved", "confirmed", "to_pay", "awaiting_payment_approval"].includes(booking.status));
      if (bookings.some((booking) => ["approved", "confirmed"].includes(booking.status) && booking.dates.some((date) => date >= todayISO() && weekday(date) === Number(weekdayNumber) && booking.tutorAssignments?.[date] !== tutorId))) return { ok: false, error: "This weekday has a confirmed tutor. Get administrator approval before changing it." };
      const dates = [...new Set((bookings.length ? bookings.flatMap((booking) => booking.dates) : cohortSessionDates(cohort)).filter((date) => date >= todayISO() && weekday(date) === Number(weekdayNumber)))];
      if (!dates.every((date) => tutorWorksPlaygroupDate(d, tutorId, date) && !onApprovedLeave(d, tutorId, date) && !tutorBusy(d, tutorId, date, "10:00", undefined)) || !playgroupTutorFree(d, tutorId, dates, undefined, cohortId)) return { ok: false, error: "That tutor is not scheduled to work or has a conflict on one or more dates for this weekday." };
      mutate((n) => {
          const targetCohort = n.cohorts.find((item) => item.id === cohortId);
          targetCohort.weekdayTutorIds = { ...(targetCohort.weekdayTutorIds || {}), [weekdayNumber]: tutorId };
          const affectedBookings = n.bookings.filter((booking) => booking.program === "playgroup" && booking.cohortId === cohortId && ["pending", "approved", "confirmed"].includes(booking.status));
          const affectedTutees = [...new Set(affectedBookings.map((booking) => nameOf(n, booking.tuteeId)))];
          logAct(n, actingAdminIdOf(n), "match", `Assigned ${nameOf(n, tutorId)} to ${targetCohort.label} ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][weekdayNumber]} sessions${affectedTutees.length ? ` for ${affectedTutees.join(", ")}` : ""}`);
          n.bookings.filter((booking) => booking.program === "playgroup" && booking.cohortId === cohortId && ["pending", "approved", "confirmed"].includes(booking.status)).forEach((booking) => {
              booking.tutorAssignments ||= {};
              booking.dates.filter((date) => date >= todayISO() && weekday(date) === Number(weekdayNumber)).forEach((date) => { booking.tutorAssignments[date] = tutorId; });
              const assignedIds = [...new Set(Object.values(booking.tutorAssignments))];
              booking.tutorId = assignedIds.length === 1 ? assignedIds[0] : undefined;
              booking.tutorAssignmentStatus = booking.dates.every((date) => booking.tutorAssignments[date]) ? "Admin-Assigned" : "Unassigned";
              pushBookingNotif(n, booking.id, booking.tuteeId, `Your Playgroup tutor for ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][weekdayNumber]} sessions is ${firstNameOf(n, tutorId)}.`, ["web", "email", "sms"]);
          });
      });
      return { ok: true };
  },
  approvePlaygroupBooking(bookingId) {
      const booking = get().bookings.find((b) => b.id === bookingId && b.program === "playgroup");
      if (!booking || !["pending", "awaiting_admin"].includes(booking.status)) return { ok: false, error: "This Playgroup booking is no longer waiting for approval." };
      if (!booking.dates.every((date) => booking.tutorAssignments?.[date])) return { ok: false, error: "Assign an available tutor for every Playgroup weekday before approving this booking." };
      const assignedTutorIds = [...new Set(Object.values(booking.tutorAssignments))];
      mutate((n) => {
          const target = n.bookings.find((b) => b.id === bookingId);
          target.status = "to_pay"; target.bookingStatus = "to_pay"; target.paymentStatus = "unpaid"; target.paymentDeadlineAt = new Date(Date.now() + (n.paymentSettings?.paymentDeadlineHours || 48) * 60 * 60 * 1000).toISOString(); target.expiresAt = target.paymentDeadlineAt; target.tutorAssignmentStatus = "Confirmed";
          const assignedSummary = assignedTutorIds.map((tutorId) => `${nameOf(n, tutorId)} (${target.dates.filter((date) => target.tutorAssignments[date] === tutorId).length} sessions)`).join(", ");
          logAct(n, actingAdminIdOf(n), "booking", `Approved ${nameOf(n, target.tuteeId)}'s Playgroup schedule booking for ${target.cohortId ? n.cohorts.find((cohort) => cohort.id === target.cohortId)?.label || "cohort" : "cohort"}; assigned ${assignedSummary}`);
          pushBookingNotif(n, target.id, target.tuteeId, `Your Playgroup booking was approved. Please submit payment within ${n.paymentSettings?.paymentDeadlineHours || 48} hours to confirm all 12 sessions.`, ["web", "email", "sms"]);
          assignedTutorIds.forEach((tutorId) => {
              const tutorDates = target.dates.filter((date) => target.tutorAssignments[date] === tutorId);
              pushNotif(n, tutorId, `Your Playgroup assignment is confirmed for ${tutorDates.length} sessions, starting ${fmtDate(tutorDates[0])}.`, ["web", "email"]);
          });
      });
      return { ok: true };
  },
  addCohort(c) {
      const d = get();
      const label = String(c?.label ?? "").trim();
      if (!label) return { ok: false, error: "Enter a cohort name." };
      if (!/^\d{4}-\d{2}-\d{2}$/.test(c.startDate || "") || Number.isNaN(Date.parse(`${c.startDate}T00:00:00Z`)) || new Date(`${c.startDate}T00:00:00Z`).toISOString().slice(0, 10) !== c.startDate || weekday(c.startDate) !== 1) return { ok: false, error: "Choose a Monday to set the cohort’s start week." };
      const proposedDates = cohortSessionDates({ ...c, weekdays: [1, 3, 5], sessionsCount: 12 });
      if (proposedDates.length !== 12) return { ok: false, error: "Choose a valid start date for the 12-session cycle." };
      const dateSet = new Set(proposedDates);
      if (d.cohorts.some((cohort) => cohortSessionDates(cohort).some((date) => dateSet.has(date)))) return { ok: false, error: "Those cycle dates overlap another Playgroup cohort. Choose different dates." };
      mutate((n) => {
          n.cohorts.push({ ...c, label, weekdays: [1, 3, 5], time: "10:00", capacity: 6, sessionsCount: 12, modality: "face-to-face", id: uid("pg"), enrolled: [] });
          logAct(n, actingAdminIdOf(n), "booking", `Created Playgroup schedule cycle: ${label}`);
      });
      return { ok: true };
  },
  removeFromCohort(cohortId, tuteeId) {
      mutate((n) => {
          const c = n.cohorts.find((x) => x.id === cohortId);
          if (c)
              c.enrolled = c.enrolled.filter((x) => x !== tuteeId);
          n.bookings.forEach((b) => {
              if (b.cohortId === cohortId && b.tuteeId === tuteeId)
                  b.status = "terminated";
          });
      });
  },
  addMaterial(m) {
      mutate((n) => {
          n.materials.unshift({ ...m, id: uid("mat"), uploadedAt: nowISO(), revoked: false });
          logAct(n, actingAdminIdOf(n), "upload", `Uploaded learning material: ${m.title}`);
          if (m.allowTutees)
              n.tutees.forEach((t) => pushNotif(n, t.userId, `New learning material available: ${m.title}`, ["web"]));
          if (m.allowTutors)
              n.tutors.filter((t) => t.status === "active").forEach((t) => pushNotif(n, t.userId, `New learning material available: ${m.title}`, ["web"]));
      });
  },
  updateMaterial(id, p) {
      mutate((n) => {
          const m = n.materials.find((x) => x.id === id);
          if (m) {
              Object.assign(m, p);
              logAct(n, actingAdminIdOf(n), "upload", `Updated learning material: ${m.title}`);
          }
      });
  },
  deleteMaterial(id) {
      mutate((n) => {
          const material = n.materials.find((m) => m.id === id);
          if (material) logAct(n, actingAdminIdOf(n), "upload", `Removed learning material: ${material.title}`);
          n.materials = n.materials.filter((m) => m.id !== id);
      });
  },
  logMaterialAccess(materialId, userId) {
      mutate((n) => {
          n.materialLogs.unshift({ id: uid("ml"), materialId, userId, at: nowISO() });
          const m = n.materials.find((x) => x.id === materialId);
          if (m)
              logAct(n, userId, "upload", `Viewed material: ${m.title}`);
      });
  },
  };
  return actions;
}
