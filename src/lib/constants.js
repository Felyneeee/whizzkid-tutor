// One-hour session start times. All sessions finish by the center's 6 PM close.
export const HOURS = ["10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00"];
// Nationwide non-working holidays from Proclamations 1006 (2026) and 1427 (2027).
// Eid dates are added when the government proclaims them.
export const PH_HOLIDAYS = {
  "2026-01-01": "New Year's Day", "2026-02-17": "Chinese New Year", "2026-04-02": "Maundy Thursday",
  "2026-04-03": "Good Friday", "2026-04-04": "Black Saturday", "2026-04-09": "Araw ng Kagitingan",
  "2026-05-01": "Labor Day", "2026-06-12": "Independence Day", "2026-08-21": "Ninoy Aquino Day",
  "2026-03-20": "Eid'l Fitr", "2026-05-27": "Eid'l Adha",
  "2026-08-31": "National Heroes Day", "2026-11-01": "All Saints' Day", "2026-11-02": "All Souls' Day",
  "2026-11-30": "Bonifacio Day", "2026-12-08": "Feast of the Immaculate Conception", "2026-12-24": "Christmas Eve",
  "2026-12-25": "Christmas Day", "2026-12-30": "Rizal Day", "2026-12-31": "Last Day of the Year",
  "2027-01-01": "New Year's Day", "2027-02-06": "Chinese New Year",
  "2027-03-25": "Maundy Thursday", "2027-03-26": "Good Friday", "2027-03-27": "Black Saturday",
  "2027-04-09": "Araw ng Kagitingan", "2027-05-01": "Labor Day", "2027-06-12": "Independence Day",
  "2027-08-21": "Ninoy Aquino Day", "2027-08-30": "National Heroes Day", "2027-11-01": "All Saints' Day",
  "2027-11-02": "All Souls' Day", "2027-11-30": "Bonifacio Day", "2027-12-08": "Feast of the Immaculate Conception",
  "2027-12-24": "Christmas Eve", "2027-12-25": "Christmas Day", "2027-12-30": "Rizal Day", "2027-12-31": "Last Day of the Year",
};
export const phHoliday = (date) => PH_HOLIDAYS[date] || "";
export const TUTOR_SHIFT_STARTS = ["09:00", "10:00"];
export const SUBJECTS = ["English", "Mathematics", "Araling Panlipunan (AP)", "Filipino", "Science"];
export const READING_SKILLS = [
    "Phonemic Awareness",
    "Sight Words",
    "Fluency",
    "Comprehension",
    "Advanced Reading",
];
export const GRADE_LEVELS = [
    "Nursery",
    "Kinder",
    "Grade 1",
    "Grade 2",
    "Grade 3",
    "Grade 4",
    "Grade 5",
    "Grade 6",
    "Grade 7",
    "Grade 8",
    "Grade 9",
    "Grade 10",
    "Grade 11",
    "Grade 12",
];
export const GRADE_BANDS = ["Preschool", "Elementary", "Junior High", "Senior High"];
export function bandOf(grade) {
    if (grade === "Nursery" || grade === "Kinder")
        return "Preschool";
    const n = Number(grade.replace("Grade ", ""));
    if (n <= 6)
        return "Elementary";
    if (n <= 10)
        return "Junior High";
    return "Senior High";
}
// ---- Rates (per hour, PHP) — calculated while the tutee fills the form ----
export const BASE_RATES = {
    Preschool: 300,
    Elementary: 350,
    "Junior High": 450,
    "Senior High": 550,
};
export const READING_PREMIUM = 50;
export const FACE_TO_FACE_PREMIUM = 50;
export const PLAYGROUP_SESSION_RATE = 500;
export const ASSESSMENT_FEE = 500;
export const PROGRAMS = {
    reading: {
        name: "Reading Programs",
        blurb: "Phonemic awareness, sight words, fluency, comprehension and advanced reading. Starts with an initial assessment.",
        ages: "Ages 3–15",
        icon: "BookOpenText",
        color: "bg-sunny-100 text-sunny-500",
    },
    academic: {
        name: "Academic Tutorials",
        blurb: "Subject tutorials in English, Filipino, Araling Panlipunan, Science and Math. Starts with an initial assessment before tutor matching.",
        ages: "Nursery to High School",
        icon: "PencilLine",
        color: "bg-brand-100 text-brand-700",
    },
    playgroup: {
        name: "Playgroup Class",
        blurb: "Fun, structured activities for little ones — 1 month, 3x a week at ₱500 per session.",
        ages: "Ages 2.8–4",
        icon: "Blocks",
        color: "bg-coral-100 text-coral-600",
    },
};
export const CENTER = {
    name: "TooTee Academic Center",
    address: "Buhay na Tubig, Imus, 4103 Cavite",
    phone: "0945-413-4851",
    email: "TooTee@gmail.com",
    hours: "Mon–Sat, 9:00 AM – 6:00 PM",
};
export const FAQS = [
    {
        q: "How do I enroll my child?",
        a: "Create a parent account, complete your child's profile, then pick a program. Reading Programs and Academic Tutorials begin with an initial assessment before tutor matching; Playgroup is booked directly from the class calendar.",
    },
    {
        q: "Are lessons online or face-to-face?",
        a: "Both. All of our tutors handle online and face-to-face sessions; you pick the modality when you book.",
    },
    {
        q: "How are tutors matched to my child?",
        a: "The system checks subject expertise, grade level, learning needs, modality and each tutor's admin-approved availability. Our admin then reviews the recommendations and confirms the assignment.",
    },
    {
        q: "How do Academic Tutorial schedules work?",
        a: "Choose a 2, 3, or 4-week cycle. The tutor assigned to each selected weekday will cover that weekday throughout the cycle.",
    },
    {
        q: "How much does it cost?",
        a: "The rate is ₱500 per session for Reading and Playgroup. Academic tutorial rates are computed while you fill out the booking form, based on grade level and modality.",
    },
];
