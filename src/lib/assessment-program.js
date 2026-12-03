import { nowISO, uid } from "@/lib/dates";

export function assessmentProgram(state, assessment) {
  if (assessment?.program === "academic" || assessment?.program === "reading") return assessment.program;
  if (!assessment) return null;

  const linkedPrograms = new Set((state?.bookings || [])
    .filter((booking) => booking.assessmentId === assessment.id && booking.tuteeId === assessment.tuteeId)
    .map((booking) => booking.program)
    .filter((program) => program === "academic" || program === "reading"));

  if (linkedPrograms.size === 1) return [...linkedPrograms][0];
  if (linkedPrograms.size > 1) return null;
  // Assessments created before Academic assessments existed were Reading assessments.
  return "reading";
}

export function bookingAssessment(state, booking) {
  if (!booking?.assessmentId) return null;
  const assessment = (state?.assessments || []).find((entry) => entry.id === booking.assessmentId && entry.tuteeId === booking.tuteeId);
  return assessmentProgram(state, assessment) === booking.program ? assessment : null;
}

export function isolateReadingAssessmentLinks(state) {
  let changed = false;
  for (const booking of state?.bookings || []) {
    if (booking.program !== "reading" || !booking.assessmentId) continue;
    const assessment = (state.assessments || []).find((entry) => entry.id === booking.assessmentId && entry.tuteeId === booking.tuteeId);
    if (!assessment) continue;

    const academicLinked = assessment.program === "academic"
      || state.bookings.some((entry) => entry.id !== booking.id && entry.assessmentId === assessment.id && entry.program === "academic");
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
