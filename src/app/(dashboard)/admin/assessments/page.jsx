"use client";
import { useState } from "react";
import { Alert, Button, Card, Empty, Field, FilterPopover, FilterTrigger, Input, Modal, PageHeader, Textarea, Select, peso } from "@/components/ui";
import { HOURS, PH_HOLIDAYS, READING_SKILLS } from "@/lib/constants";
import { fmtDate, fmtTime, isAssessmentOutdated, todayISO } from "@/lib/dates";
import { useStore } from "@/lib/store";
import { assessmentProgram, assessmentSubject } from "@/lib/assessment-program";

export default function Assessments({ embedded = false, onAssignTutor, programFilter = null, showCompletedRequests = !embedded, showEmptyState = !embedded } = {}) {
  const s = useStore();
  const [rec, setRec] = useState(null);
  const [f, setF] = useState({ readingLevel: "", results: "", learningNeeds: "" });
  const [schedule, setSchedule] = useState({});
  const [schedulingId, setSchedulingId] = useState(null);
  const [errors, setErrors] = useState({});
  const [sortOrder, setSortOrder] = useState("newest");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [scheduleBooking, setScheduleBooking] = useState(null);
  const programOf = (assessment) => assessmentProgram(s.db, assessment);
  const activeAssessments = s.db.assessments.filter((a) => ["pending_admin_scheduling", "booked"].includes(a.status) && (!programFilter || programOf(a) === programFilter));
  const activeProgramsByTutee = new Set(activeAssessments.map((a) => `${programOf(a)}:${a.tuteeId}:${assessmentSubject(s.db, a)}`));
  const latestCompleted = new Map();
  if (showCompletedRequests) s.db.assessments.filter((a) => a.status === "completed" && !activeProgramsByTutee.has(`${programOf(a)}:${a.tuteeId}:${assessmentSubject(s.db, a)}`) && (!programFilter || programOf(a) === programFilter)).forEach((a) => {
    const booking = s.db.bookings.find((entry) => (entry.assessmentId === a.id || Object.values(entry.assessmentIdsBySubject || {}).includes(a.id)) && entry.program === programOf(a));
    const activeRequest = booking && ["pending_assessment", "assessment_scheduled", "ready_for_matching", "to_pay", "awaiting_payment_approval", "confirmed", "awaiting_admin"].includes(booking.status);
    const alreadyAssigned = booking && (booking.tutorId || s.db.sessions.some((session) => session.bookingId === booking.id && session.tutorId && session.status !== "cancelled"));
    if (activeRequest && !alreadyAssigned) latestCompleted.set(`${programOf(a)}:${a.tuteeId}:${assessmentSubject(s.db, a)}`, a);
  });
  const nm = (id) => s.db.tutees.find((t) => t.userId === id);
  const list = [...activeAssessments, ...(showCompletedRequests ? latestCompleted.values() : [])].sort((a, b) => {
    const comparison = String(a.createdAt || a.date || "").localeCompare(String(b.createdAt || b.date || ""));
    return sortOrder === "newest" ? -comparison : comparison;
  });
  const scheduleAssessment = async (assessment) => {
    setErrors((v) => ({ ...v, [assessment.id]: "" }));
    const academic = programOf(assessment) === "academic";
    const result = await s.scheduleAssessment(assessment.id, schedule[assessment.id]?.date, schedule[assessment.id]?.time || (academic ? HOURS[0] : "09:00"));
    if (!result?.ok) setErrors((v) => ({ ...v, [assessment.id]: result?.error || "Could not schedule the initial assessment." }));
  };
  const saveResults = async (event) => {
    event.preventDefault();
    const result = await s.completeAssessment(rec.id, f);
    if (!result?.ok) {
      setErrors((v) => ({ ...v, [rec.id]: result?.error || "Could not save assessment results." }));
      return;
    }
    setRec(null);
  };

  return <>
  {!embedded && <PageHeader title="Initial assessments" subtitle="Schedule Reading and Academic assessments, then record results and learning needs." />}
    {list.length > 0 && <div className="relative mb-3 flex justify-end"><FilterTrigger onClick={() => setFiltersOpen((open) => !open)} ariaLabel="Filter reading requests" expanded={filtersOpen} count={sortOrder !== "newest" ? 1 : 0}/>{filtersOpen && <FilterPopover onClear={() => setSortOrder("newest")} onApply={() => setFiltersOpen(false)}><fieldset><legend className="mb-2 text-xs font-extrabold text-slate-700">Sort by</legend><div className="space-y-1">{[["newest", "Newest first"], ["oldest", "Oldest first"]].map(([value, label]) => <label key={value} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 hover:bg-brand-50"><input type="radio" name="reading-request-sort" checked={sortOrder === value} onChange={() => setSortOrder(value)} className="accent-brand-600"/>{label}</label>)}</div></fieldset></FilterPopover>}</div>}
    {list.length === 0 && showEmptyState && <Empty>No assessment requests yet.</Empty>}
    <div className="space-y-3">
      {list.map((a) => {
        const program = programOf(a);
        const linkedBookings = s.db.bookings.filter((booking) => (booking.assessmentId === a.id || Object.values(booking.assessmentIdsBySubject || {}).includes(a.id)) && booking.program === program && !["cancelled", "rejected", "expired", "terminated"].includes(booking.status));
        const linkedBooking = linkedBookings[0];
        const linkedBookingsPaid = linkedBookings.length > 0 && linkedBookings.every((booking) => booking.paymentStatus === "paid");
        const tutee = nm(a.tuteeId);
        const outdated = program === "reading" && isAssessmentOutdated(a);
        const slots = linkedBooking?.sessionSlots || (linkedBooking?.dates || []).map((date) => ({ date, time: linkedBooking.sessionTimes?.[date] ?? linkedBooking.time }));
        const firstRequestedSession = slots.slice().sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))[0];
        const assessmentDate = schedule[a.id]?.date || "";
        const validAssessmentTimes = (program === "academic" ? HOURS : ["09:00", "09:15", "09:30", "09:45"]).filter((time) => !firstRequestedSession || assessmentDate < firstRequestedSession.date || (assessmentDate === firstRequestedSession.date && time < firstRequestedSession.time));
        const assigned = linkedBookings.some((booking) => booking.tutorId || s.db.sessions.some((session) => session.bookingId === booking.id && session.tutorId && session.status !== "cancelled"));
        const statusText = outdated ? "Outdated" : a.status === "pending_admin_scheduling" ? "Pending" : a.status === "booked" ? "Pending" : "Pending";
        return <Card key={a.id} className="space-y-4 !rounded-3xl !border-0 !p-5 shadow-sm sm:!px-7 sm:!py-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
          <div><div className="font-extrabold text-slate-800">{tutee?.fullName} · {tutee?.age ?? "?"} y/o</div><div className="text-sm font-bold text-slate-600">{program === "academic" ? `Academic · ${assessmentSubject(s.db, a) || linkedBooking?.subject || ""} · ` : "Reading · "}{slots.length} sessions · {peso(linkedBooking?.totalFee || 0)} · {a.modality === "face-to-face" ? "Face-to-Face" : "Online"}</div></div>
            <span className="min-w-36 rounded-xl bg-amber-100 px-4 py-2 text-center text-sm font-extrabold text-amber-700">{statusText}</span>
          </div>
          <div className="font-semibold">Initial Assessment: {outdated ? <span className="text-red-600">Outdated</span> : a.status === "pending_admin_scheduling" ? "N/A" : a.status === "booked" ? fmtDate(a.date) : "Completed"}</div>
          {a.status === "completed" && <div className="space-y-1 text-sm font-semibold text-slate-700">{program === "reading" && <p>Reading Level: {a.readingLevel || "N/A"}</p>}<p>Assessment Result: {a.results || "N/A"}</p><p>Learning Needs: {a.learningNeeds || "N/A"}</p></div>}
          <div className="grid gap-3 sm:grid-cols-2">
            {a.status === "pending_admin_scheduling" && <Button className="w-full rounded-2xl py-4" onClick={() => setSchedulingId(schedulingId === a.id ? null : a.id)}>Schedule Initial Assessment</Button>}
            {a.status === "booked" && linkedBookingsPaid && <Button className="w-full rounded-2xl py-4" onClick={() => { setRec(a); setF({ readingLevel: "", results: "", learningNeeds: "" }); }}>Enter Assessment Results</Button>}
            {a.status === "booked" && !linkedBookingsPaid && <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-800">Assessment results can be entered after payment is approved.</p>}
            {a.status === "completed" && (outdated ? linkedBooking && !assigned && <Button className="w-full rounded-2xl py-4" onClick={async () => { const result = await s.renewReadingAssessment(linkedBooking.id); if (!result?.ok) setErrors((v) => ({ ...v, [a.id]: result?.error || "A new assessment request could not be created." })); }}>Schedule Initial Assessment</Button> : linkedBookingsPaid && linkedBooking && !assigned && onAssignTutor && <Button className="w-full rounded-2xl py-4" onClick={() => onAssignTutor(linkedBooking.id)}>Assign a Tutor</Button>)}
            {linkedBooking && <Button className="w-full rounded-2xl py-4" onClick={() => setScheduleBooking(linkedBooking)}>View Requested Schedule</Button>}
          </div>
          {schedulingId === a.id && a.status === "pending_admin_scheduling" && <div className="grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Field label="Assessment date" hint={firstRequestedSession ? `Schedule on or before ${fmtDate(firstRequestedSession.date)}.` : undefined}><Input type="date" min={todayISO()} max={firstRequestedSession?.date} value={schedule[a.id]?.date || ""} onChange={(event) => setSchedule((v) => ({ ...v, [a.id]: { ...v[a.id], date: event.target.value, time: v[a.id]?.time || (program === "academic" ? HOURS[0] : "09:00") } }))} /></Field>
            <Field label={program === "academic" ? "Start time (center hours)" : "Start time (assessment ends by 10 AM)"}><Select value={schedule[a.id]?.time || (program === "academic" ? HOURS[0] : "09:00")} onChange={(event) => setSchedule((v) => ({ ...v, [a.id]: { ...v[a.id], time: event.target.value } }))}>{validAssessmentTimes.map((time) => { const occupied = s.db.assessments.some((x) => x.id !== a.id && x.status === "booked" && x.date === assessmentDate && x.time === time); return <option key={time} value={time} disabled={occupied}>{fmtTime(time)}{occupied ? " (booked)" : ""}</option>; })}</Select></Field>
            <Button disabled={!assessmentDate || assessmentDate < todayISO() || assessmentDate > (firstRequestedSession?.date || "9999-12-31") || !!PH_HOLIDAYS[assessmentDate] || !validAssessmentTimes.includes(schedule[a.id]?.time || (program === "academic" ? HOURS[0] : "09:00"))} onClick={() => scheduleAssessment(a)}>Send Schedule</Button>
            {PH_HOLIDAYS[assessmentDate] && <div className="sm:col-span-3"><Alert kind="warn">{PH_HOLIDAYS[assessmentDate]} is a Philippine holiday. Choose another date.</Alert></div>}
          </div>}
          {errors[a.id] && <Alert kind="error">{errors[a.id]}</Alert>}
          <p className="text-sm text-slate-400">Booked on {linkedBooking?.createdAt || a.createdAt ? new Date(linkedBooking?.createdAt || a.createdAt).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" }) : "—"}</p>
        </Card>;
      })}
    </div>
    <Modal open={!!rec} onClose={() => setRec(null)} title={`Record ${rec && programOf(rec) === "academic" ? `Academic · ${assessmentSubject(s.db, rec)}` : "Reading"} assessment results`}>
      {rec && <form className="space-y-4" onSubmit={saveResults}>
        {programOf(rec) === "reading" && <Field label="Reading level" hint={`Skill areas: ${READING_SKILLS.join(", ")}`}><Input required value={f.readingLevel} onChange={(e) => setF({ ...f, readingLevel: e.target.value })} placeholder="e.g. Sight Words – Level 2" /></Field>}
        <Field label="Assessment results"><Textarea required value={f.results} onChange={(e) => setF({ ...f, results: e.target.value })} /></Field>
        <Field label="Learning needs"><Textarea required value={f.learningNeeds} onChange={(e) => setF({ ...f, learningNeeds: e.target.value })} /></Field>
        {errors[rec.id] && <Alert kind="error">{errors[rec.id]}</Alert>}
        <Button type="submit">Save & notify parent</Button>
      </form>}
    </Modal>
    <Modal open={!!scheduleBooking} onClose={() => setScheduleBooking(null)} title="Requested Reading Schedule">
      {scheduleBooking ? <div className="space-y-3">{(scheduleBooking.sessionSlots || (scheduleBooking.dates || []).map((date) => ({ date, time: scheduleBooking.sessionTimes?.[date] ?? scheduleBooking.time }))).map((slot, index) => <div key={`${slot.date}-${slot.time}-${index}`} className="flex justify-between rounded-xl bg-slate-50 p-3 text-sm font-semibold"><span>{fmtDate(slot.date)}</span><span>{fmtTime(slot.time)}</span></div>)}{!scheduleBooking.dates?.length && !scheduleBooking.sessionSlots?.length && <Empty>No tutoring sessions were requested.</Empty>}</div> : <Empty>No requested schedule available.</Empty>}
    </Modal>
  </>;
}
