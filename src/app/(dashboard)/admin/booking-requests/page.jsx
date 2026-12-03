"use client";
import { useState } from "react";
import { PageHeader, Tabs } from "@/components/ui";
import Matching from "@/app/(dashboard)/admin/matching/page";
import Assessments from "@/app/(dashboard)/admin/assessments/page";
import Classes from "@/app/(dashboard)/admin/classes/page";
import PlaygroupBookingRequests from "@/app/(dashboard)/admin/booking-requests/PlaygroupBookingRequests";
import ReassignmentRequests from "@/app/(dashboard)/admin/booking-requests/ReassignmentRequests";
import { useStore } from "@/lib/store";
import { getPendingReassignmentSummary } from "@/lib/reassignment-queue";
import { todayISO } from "@/lib/dates";
import { assessmentProgram } from "@/lib/assessment-program";

export default function BookingRequests() {
  const s = useStore();
  const [program, setProgram] = useState("academic");
  const [playgroupStage, setPlaygroupStage] = useState("schedule");
  const pendingBookings = s.db.bookings.filter((booking) => ["awaiting_admin", "ready_for_matching"].includes(booking.status));
  const academicAssessments = s.db.assessments.filter((assessment) => ["pending_admin_scheduling", "booked"].includes(assessment.status) && s.db.bookings.some((booking) => booking.assessmentId === assessment.id && booking.program === "academic")).length;
  const academicCount = pendingBookings.filter((booking) => booking.program === "academic").length + academicAssessments;
  const readingAssessments = s.db.assessments.filter((assessment) => ["pending_admin_scheduling", "booked"].includes(assessment.status) && assessmentProgram(s.db, assessment) === "reading");
  const readingCount = pendingBookings.filter((booking) => booking.program === "reading").length + readingAssessments.length;
  const playgroupCount = pendingBookings.filter((booking) => booking.program === "playgroup").length;
  const reassignmentCount = getPendingReassignmentSummary(s.db, todayISO()).count;

  return <>
    <PageHeader title="Booking Requests" />
    <Tabs tabs={[
      { id: "academic", label: "Academic Program", count: academicCount },
      { id: "reading", label: "Reading Program", count: readingCount },
      { id: "playgroup", label: "Playgroup Program", count: playgroupCount },
      { id: "reassignment", label: "Reassignment / Reschedule", count: reassignmentCount },
    ]} value={program} onChange={setProgram} />

    {program === "academic" && <>
      <Assessments embedded programFilter="academic" showCompletedRequests={false} showEmptyState={false} />
      <Matching embedded programFilter="academic" cardLayout showReschedules={false} showEmptyState={false} />
    </>}
    {program === "reading" && <>
      <Assessments embedded programFilter="reading" showCompletedRequests={false} showEmptyState={false} />
      <Matching embedded programFilter="reading" cardLayout showReschedules={false} showEmptyState={false} />
    </>}
    {program === "playgroup" && <>
      <Tabs variant="segmented" tabs={[{ id: "schedule", label: "Playgroup Schedule" }, { id: "requests", label: "Booking Requests", count: playgroupCount }]} value={playgroupStage} onChange={setPlaygroupStage} />
      {playgroupStage === "schedule" ? <Classes embedded /> : <PlaygroupBookingRequests />}
    </>}
    {program === "reassignment" && <ReassignmentRequests />}
  </>;
}
