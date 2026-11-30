import { BASE_RATES, FACE_TO_FACE_PREMIUM, GRADE_LEVELS, HOURS, PLAYGROUP_SESSION_RATE, bandOf, phHoliday } from "./constants";
import { addDays, parseISO, rangeDates, todayISO, weekday } from "./dates";
export function gradeLevelForProfile(grade) {
    if (grade === "Preschool" || grade === "Kinder") return "Kinder";
    if (grade === "Elementary") return "Grade 1";
    if (grade === "High School") return "Grade 7";
    return GRADE_LEVELS.includes(grade) ? grade : "";
}
export function tutorialSlotAllowed(date, time) {
    if (!HOURS.includes(time) || weekday(date) === 0 || phHoliday(date)) return false;
    const day = weekday(date);
    return ![1, 3, 5].includes(day) || time >= "12:00";
}
// ---------- Rates ----------
export function computeRate(program, grade, modality) {
    if (program === "playgroup")
        return PLAYGROUP_SESSION_RATE;
    if (program === "reading")
        return 500;
    if (program === "academic")
        return 600;
    let rate = BASE_RATES[bandOf(grade || "Grade 1")];
    if (modality === "face-to-face")
        rate += FACE_TO_FACE_PREMIUM;
    return rate;
}
// ---------- Dates for a booking ----------
export function expandBookingDates(opts) {
    if (opts.type === "one-time")
        return opts.date ? [opts.date] : [];
    if (!opts.start || !opts.end || !opts.days?.length)
        return [];
    // Keep the requested number of sessions for every selected weekday. A
    // holiday occurrence is made up on that weekday in the following week.
    const weeks = Math.max(1, Math.floor((new Date(`${opts.end}T00:00:00Z`) - new Date(`${opts.start}T00:00:00Z`)) / 604800000) + 1);
    const dates = [];
    for (const day of opts.days) {
        let next = rangeDates(opts.start, addDays(opts.start, 6)).find((date) => weekday(date) === day);
        if (!next) next = addDays(opts.start, (day - weekday(opts.start) + 7) % 7);
        for (let index = 0; index < weeks; index += 1) {
            while (phHoliday(next)) next = addDays(next, 7);
            dates.push(next);
            next = addDays(next, 7);
        }
    }
    return dates.sort();
}
// ---------- Leave / availability / sessions ----------
export function onApprovedLeave(db, tutorId, date) {
    return db.leaves.some((l) => l.tutorId === tutorId && l.status === "approved" && (l.dates ? l.dates.includes(date) : date >= l.startDate && date <= l.endDate));
}
/** Only ADMIN-APPROVED availability counts. Pending/rejected are ignored. */
export function approvedSlot(db, tutorId, date, time, modality) {
    const weekly = db.tutorSchedules?.[tutorId];
    if (weekly) {
        const day = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][weekday(date)];
        return !!weekly.days?.[day] && (weekly.modalities || ["online", "face-to-face"]).includes(modality);
    }
    return db.availability.some((a) => a.tutorId === tutorId &&
        a.status === "approved" &&
        a.date === date &&
        a.slots.includes(time) &&
        a.modalities.includes(modality));
}
/** Playgroup eligibility follows the tutor's working day, regardless of subject or modality profile. */
export function tutorWorksPlaygroupDate(db, tutorId, date) {
    const weekly = db.tutorSchedules?.[tutorId];
    const day = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][weekday(date)];
    if (weekly) return weekly.days?.[day] === true;
    return db.availability.some((entry) => entry.tutorId === tutorId && entry.status === "approved" && entry.date === date && entry.slots.includes("10:00"));
}
export function tutorBusy(db, tutorId, date, time, ignoreBookingId, sessionType = "one-on-one") {
    const active = db.sessions.filter((s) => s.tutorId === tutorId && s.date === date && s.time === time &&
        (s.status === "scheduled" || s.status === "needs_reassignment") && s.bookingId !== ignoreBookingId);
    if (!active.length) return false;
    const groups = sessionType === "group" && active.every((s) => db.bookings.find((b) => b.id === s.bookingId)?.sessionType === "group");
    // Group bookings share one tutor assignment, with a hard two-student ceiling.
    return !groups || active.length >= 2;
}
export function tutorAssessmentBusy(db, tutorId, date, time) {
    return tutorBusy(db, tutorId, date, time);
}
/** Group slots keep the grade and modality of the first active student. */
function groupSlotMatchesFirstStudent(db, date, time, options) {
    if (options.program !== "academic" || options.sessionType !== "group") return true;
    const activeStatuses = new Set(["pending", "approved", "pending_assessment", "assessment_scheduled", "ready_for_matching", "awaiting_admin", "to_pay", "awaiting_payment_approval", "confirmed"]);
    const existing = db.bookings
        .filter((booking) => booking.program === "academic" && booking.sessionType === "group" && activeStatuses.has(booking.status))
        .filter((booking) => (booking.sessionSlots || booking.dates.map((sessionDate) => ({ date: sessionDate, time: booking.sessionTimes?.[sessionDate] ?? booking.time })))
            .some((slot) => slot.date === date && slot.time === time))
        .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    const first = existing[0];
    return !first || (first.gradeLevel === options.gradeLevel && first.modality === options.modality);
}
/** Center slot capacity is derived from eligible tutors; pending requests reserve seats. */
export function remainingCapacity(db, date, time, options = {}, ignoreBookingId, ignoreSessionId) {
    if (!tutorialSlotAllowed(date, time)) return 0;
    const program = options.program ?? "academic";
    const sessionType = options.sessionType ?? "one-on-one";
    const modality = options.modality ?? "online";
    const base = { program, subject: options.subject ?? (program === "reading" ? "Reading" : "English"), gradeLevel: options.gradeLevel ?? "Grade 1", modality, sessionType };
    if (!groupSlotMatchesFirstStudent(db, date, time, base)) return 0;
    const eligible = db.tutors.filter((t) => tutorQualifies(t, base) && approvedSlot(db, t.userId, date, time, modality) && !onApprovedLeave(db, t.userId, date));
    const eligibleIds = new Set(eligible.map((tutor) => tutor.userId));
    const capacity = eligible.length * (program === "academic" && sessionType === "group" ? 2 : 1);
    let used = db.sessions.filter((s) => {
        if (s.id === ignoreSessionId || s.date !== date || s.time !== time || !["scheduled", "needs_reassignment"].includes(s.status)) return false;
        const booking = db.bookings.find((b) => b.id === s.bookingId);
        return eligibleIds.has(s.tutorId) && booking?.program === program && (booking?.sessionType ?? "one-on-one") === sessionType;
    }).length;
    used += db.bookings.filter((b) => b.id !== ignoreBookingId && b.program !== "playgroup" && ["assessment_scheduled", "ready_for_matching", "awaiting_admin", "to_pay", "awaiting_payment_approval", "confirmed"].includes(b.status) && b.program === program && (b.sessionType ?? "one-on-one") === sessionType && (b.sessionSlots || b.dates.map((sessionDate) => ({ date: sessionDate, time: b.sessionTimes?.[sessionDate] ?? b.time }))).some((slot) => slot.date === date && slot.time === time) && !db.sessions.some((session) => session.bookingId === b.id && session.date === date && session.time === time && ["scheduled", "needs_reassignment"].includes(session.status))).length;
    return Math.max(0, capacity - used);
}
export function slotOccupied(db, date, time, ignoreBookingId, ignoreSessionId, options = {}) {
    return remainingCapacity(db, date, time, options, ignoreBookingId, ignoreSessionId) === 0;
}
/** A request can be held pending when no eligible tutor has opened that slot yet. */
export function slotRequestable(db, date, time, options = {}, ignoreBookingId) {
    if (!tutorialSlotAllowed(date, time)) return false;
    const base = { program: options.program ?? "academic", subject: options.subject ?? "English", gradeLevel: options.gradeLevel ?? "Grade 1", modality: options.modality ?? "online", sessionType: options.sessionType ?? "one-on-one" };
    if (!groupSlotMatchesFirstStudent(db, date, time, base)) return false;
    const hasEligibleTutor = db.tutors.some((tutor) => tutorQualifies(tutor, base) && approvedSlot(db, tutor.userId, date, time, base.modality) && !onApprovedLeave(db, tutor.userId, date));
    const reserved = base.sessionType !== "group" && db.bookings.some((booking) => booking.id !== ignoreBookingId && booking.program === base.program && (booking.sessionType ?? "one-on-one") === base.sessionType && ["assessment_scheduled", "ready_for_matching", "awaiting_admin", "to_pay", "awaiting_payment_approval", "confirmed"].includes(booking.status) && (booking.sessionSlots || booking.dates.map((sessionDate) => ({ date: sessionDate, time: booking.sessionTimes?.[sessionDate] ?? booking.time }))).some((slot) => slot.date === date && slot.time === time));
    if (reserved) return false;
    return hasEligibleTutor ? !slotOccupied(db, date, time, ignoreBookingId, undefined, base) : true;
}
export function hasOpenSlot(db, date) {
    return !phHoliday(date) && HOURS.some((time) => !slotOccupied(db, date, time));
}
// ---------- Ratings ----------
export function tutorRating(db, tutorId) {
    const rated = db.sessions.filter((s) => s.tutorId === tutorId && typeof s.rating === "number");
    if (!rated.length)
        return null;
    return rated.reduce((a, s) => a + (s.rating || 0), 0) / rated.length;
}
export function bookingTimeOnDate(booking, date) {
    return booking.sessionTimes?.[date] ?? booking.time;
}
export function tutorQualifies(t, p) {
    if (t.status !== "active")
        return false;
    const needSubject = p.program === "reading" ? ["Reading"] : p.subject === "Mathematics" || p.subject === "Math" ? ["Mathematics", "Math"] : p.subject === "Araling Panlipunan (AP)" ? ["Araling Panlipunan (AP)", "Araling Panlipunan", "AP"] : [p.subject];
    if (!t.subjects.some((subject) => needSubject.includes(subject)))
        return false;
    return true;
}
function tutorHasGradeBand(t, band) {
    const bands = t.gradeBands || [];
    if (band === "Preschool") return bands.some((value) => ["Preschool", "Nursery", "Kinder"].includes(value));
    if (band === "Junior High") return bands.some((value) => ["Junior High", "High School"].includes(value));
    if (band === "Elementary") return bands.includes("Elementary");
    return false;
}
export function tutorFreeOn(db, t, p, date) {
    const time = p.times?.[date] ?? p.time;
    if (date < todayISO())
        return false;
    if (!approvedSlot(db, t.userId, date, time, p.modality))
        return false;
    if (onApprovedLeave(db, t.userId, date))
        return false;
    if (tutorBusy(db, t.userId, date, time, p.ignoreBookingId, p.sessionType))
        return false;
    return true;
}
export function matchTutors(db, p) {
    const out = [];
    const candidateTutors = db.tutors.filter((tutor) => tutorQualifies(tutor, p));
    const workloadByTutor = new Map(candidateTutors.map((tutor) => [tutor.userId,
        (db.sessions || []).filter((session) => session.tutorId === tutor.userId
            && p.dates.includes(session.date)
            && ["scheduled", "needs_reassignment"].includes(session.status)
            && session.bookingId !== p.ignoreBookingId).length]));
    for (const t of candidateTutors) {
        const ok = p.dates.filter((d) => tutorFreeOn(db, t, p, d));
        if (!ok.length)
            continue;
        const rating = tutorRating(db, t.userId);
        const full = ok.length === p.dates.length;
        const gradeScore = tutorHasGradeBand(t, bandOf(p.gradeLevel)) ? 25 : 0;
        const scheduleScore = (ok.length / p.dates.length) * 25;
        const subjectScore = tutorQualifies(t, p) ? 35 : 0;
        const workload = workloadByTutor.get(t.userId) || 0;
        // Workload is a soft preference: each existing session reduces points
        // gradually, and never by itself makes an otherwise eligible tutor score zero.
        const workloadScore = 15 / (1 + workload / Math.max(1, p.dates.length * 2));
        const score = gradeScore + scheduleScore + subjectScore + workloadScore;
        out.push({
            tutor: t,
            coverage: ok.length,
            total: p.dates.length,
            full,
            gradeScore,
            scheduleScore,
            subjectScore,
            workloadScore,
            workload,
            score,
            rating,
            missingDates: p.dates.filter((d) => !ok.includes(d)),
        });
    }
    return out.sort((a, b) => b.score - a.score || (b.rating ?? 0) - (a.rating ?? 0));
}
/** Time slots on a date with number of compatible tutors who are free. */
export function timesForDate(db, base, date) {
    if (phHoliday(date)) return [];
    const day = weekday(date);
    const hours = day === 1 || day === 3 || day === 5
        ? ["12:00", "13:00", "14:00", "15:00", "16:00", "17:00"]
        : day === 2 || day === 4 || day === 6 ? HOURS : [];
    return hours.map((time) => {
        return { time, count: remainingCapacity(db, date, time, base) };
    });
}
export function dateHasTutors(db, base, date) {
    return timesForDate(db, base, date).some((t) => t.count > 0);
}
/** Alternative slots: first on same date other hours, then upcoming days. */
export function alternativeSlots(db, base, aroundDate, limit = 8) {
    const out = [];
    const startFrom = aroundDate < todayISO() ? todayISO() : aroundDate;
    for (let i = 0; i < 30 && out.length < limit; i++) {
        const date = addDays(startFrom, i);
        for (const t of timesForDate(db, base, date)) {
            if (t.count > 0 && out.length < limit)
                out.push({ date, time: t.time, count: t.count });
        }
    }
    return out;
}
// ---------- Playgroup ----------
export function cohortSessionDates(c) {
    const dates = [];
    let cur = c.startDate;
    let guard = 0;
    while (dates.length < c.sessionsCount && guard++ < 120) {
        if (c.weekdays.includes(weekday(cur)) && !phHoliday(cur))
            dates.push(cur);
        cur = addDays(cur, 1);
    }
    return dates;
}
export function isPastSession(date, time) {
    const d = parseISO(date);
    const [h, m] = time.split(":").map(Number);
    d.setHours(h + 1, m, 0, 0);
    return d.getTime() < Date.now();
}
