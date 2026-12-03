import { nowISO, uid } from "@/lib/dates";

export function assessmentProgram(state, assessment) {
  if (assessment?.program === "academic" || assessment?.program === "reading") return assessment.program;
  if (!assessment) return null;

  const linkedPrograms = new Set((state?.bookings || [])
    .filter((booking) => booking.tuteeId === assessment.tuteeId && (booking.assessmentId === assessment.id || Object.values(booking.assessmentIdsBySubject || {}).includes(assessment.id)))
    .map((booking) => booking.program)
    .filter((program) => program === "academic" || program === "reading"));

  if (linkedPrograms.size === 1) return [...linkedPrograms][0];
  if (linkedPrograms.size > 1) return null;
  // Assessments created before Academic assessments existed were Reading assessments.
  return "reading";
}

export function bookingSubjects(booking) {
  const subjects = [
    ...(booking?.subjects || []),
    ...(booking?.sessionSlots || []).map((slot) => slot.subject),
    ...Object.values(booking?.sessionSubjects || {}),
    booking?.subject,
  ].map((subject) => String(subject || "").trim()).filter(Boolean);
  return [...new Set(subjects)];
}

export function academicAssessmentsForBooking(state, booking) {
  if (!booking || booking.program !== "academic") return [];
  const map = booking.assessmentIdsBySubject;
  if (map && Object.keys(map).length) {
    return Object.entries(map).map(([subject, id]) => ({
      subject,
      assessment: (state?.assessments || []).find((entry) => entry.id === id && entry.tuteeId === booking.tuteeId) || null,
    }));
  }
  const assessment = (state?.assessments || []).find((entry) => entry.id === booking.assessmentId && entry.tuteeId === booking.tuteeId) || null;
  return bookingSubjects(booking).map((subject) => ({ subject, assessment }));
}

export function academicAssessmentsComplete(state, booking) {
  const subjects = bookingSubjects(booking);
  const entries = academicAssessmentsForBooking(state, booking);
  return subjects.length > 0 && subjects.every((subject) => entries.some((entry) => entry.subject === subject && entry.assessment?.status === "completed"));
}

export function bookingAssessmentIds(booking) {
  const ids = Object.values(booking?.assessmentIdsBySubject || {}).filter(Boolean);
  if (!ids.length && booking?.assessmentId) ids.push(booking.assessmentId);
  return [...new Set(ids)];
}

export function bookingAssessmentsScheduled(state, booking) {
  const ids = bookingAssessmentIds(booking);
  return ids.length > 0 && ids.every((id) => {
    const assessment = (state?.assessments || []).find((entry) => entry.id === id && entry.tuteeId === booking.tuteeId);
    return ["booked", "completed"].includes(assessment?.status);
  });
}

export function assessmentSubjects(state, assessment) {
  if (assessment?.subject) return [assessment.subject];
  const subjects = new Set();
  for (const booking of state?.bookings || []) {
    if (booking.tuteeId !== assessment?.tuteeId) continue;
    for (const [subject, id] of Object.entries(booking.assessmentIdsBySubject || {})) {
      if (id === assessment.id) subjects.add(subject);
    }
    if (booking.assessmentId === assessment.id && !Object.keys(booking.assessmentIdsBySubject || {}).length) subjects.add(booking.subject || bookingSubjects(booking)[0]);
  }
  return [...subjects];
}

export function assessmentSubject(state, assessment) {
  return assessmentSubjects(state, assessment)[0] || "";
}

export function bookingAssessment(state, booking, subject) {
  if (!booking) return null;
  const assessmentId = subject ? booking.assessmentIdsBySubject?.[subject] || booking.assessmentId : booking.assessmentId;
  if (!assessmentId) return null;
  const assessment = (state?.assessments || []).find((entry) => entry.id === assessmentId && entry.tuteeId === booking.tuteeId);
  return assessmentProgram(state, assessment) === booking.program ? assessment : null;
}

export function isolateReadingAssessmentLinks(state) {
  let changed = false;
  for (const booking of state?.bookings || []) {
    if (booking.program !== "reading" || !booking.assessmentId) continue;
    const assessment = (state.assessments || []).find((entry) => entry.id === booking.assessmentId && entry.tuteeId === booking.tuteeId);
    if (!assessment) continue;

    const academicLinked = assessment.program === "academic"
      || state.bookings.some((entry) => entry.id !== booking.id && entry.program === "academic" && (entry.assessmentId === assessment.id || Object.values(entry.assessmentIdsBySubject || {}).includes(assessment.id)));
    if (!academicLinked) continue;

    const id = uid("as");
    const readingAssessment = {
      id,
      tuteeId: booking.tuteeId,
      modality: booking.modality,
      learningNeeds: booking.learningNeeds || "",
      status: "pending_admin_scheduling",
      program: "reading",
      bookingId: booking.id,
      createdAt: nowISO(),
    };
    state.assessments.push(readingAssessment);
    booking.assessmentId = id;
    if (["ready_for_matching", "awaiting_admin"].includes(booking.status)) booking.status = "pending_assessment";
    booking.recommendations = [];
    changed = true;
  }
  return changed;
}
