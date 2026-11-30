import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { hashPassword, issueSession } from "@/server/auth";
import { mysqlPool } from "@/server/mysql";
import { isValidPdfDataUrl } from "@/lib/resumes";
import { checkRateLimit, readJson, RequestBodyError } from "@/server/request-guards";
import { ageFromBirthday, ageMonthsFromBirthday } from "@/lib/dates";
export const runtime = "nodejs";
export async function POST(request) {
    let connection;
    try {
        const body = await readJson(request, 1024 * 1024);
        const limit = await checkRateLimit(request, "register-tutor", "all", 10, 60 * 60 * 1000);
        if (!limit.allowed) {
            return NextResponse.json({ error: "Too many registration attempts. Try again later." }, { status: 429, headers: { "Retry-After": String(limit.retryAfter) } });
        }
        const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
        const username = typeof body.username === "string" ? body.username.trim() : "";
        const password = typeof body.password === "string" ? body.password : "";
        const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
        const contact = typeof body.contact === "string" ? body.contact.trim() : "";
        const applicantType = body.applicantType === "existing" ? "existing" : "new";
        const birthday = typeof body.birthday === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.birthday) ? body.birthday : null;
        const ageMonths = birthday ? ageMonthsFromBirthday(birthday) : null;
        const calculatedAge = birthday && ageMonths !== null ? ageFromBirthday(birthday) : null;
        const age = calculatedAge !== null && calculatedAge >= 20 && calculatedAge <= 60 ? calculatedAge : null;
        const photo = typeof body.photo === "string" ? body.photo : "";
        const resumeName = typeof body.resumeName === "string" ? body.resumeName.slice(0, 255) : "";
        const resumeData = typeof body.resumeData === "string" ? body.resumeData : "";
        const bio = typeof body.bio === "string" ? body.bio.slice(0, 4000) : "";
        const subjects = Array.isArray(body.subjects) ? body.subjects.filter((x) => typeof x === "string").slice(0, 30) : [];
        const gradeBands = Array.isArray(body.gradeBands) ? body.gradeBands.filter((x) => typeof x === "string").slice(0, 10) : [];
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
            return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
        }
        if (!/^[a-zA-Z0-9_-]{3,32}$/.test(username)) {
            return NextResponse.json({ error: "Username must be 3–32 characters using letters, numbers, _ or -." }, { status: 400 });
        }
        if (password.length < 12 || password.length > 128) {
            return NextResponse.json({ error: "Use a password between 12 and 128 characters." }, { status: 400 });
        }
        if (!fullName || fullName.length > 200 || !/^\d{10}$/.test(contact) || !age || !birthday || !subjects.length || !gradeBands.length) {
            return NextResponse.json({ error: "Complete all required tutor application fields." }, { status: 400 });
        }
        if ((applicantType === "new" && !resumeData) || (resumeData && !isValidPdfDataUrl(resumeData))) {
            return NextResponse.json({ error: "Upload a valid PDF resume no larger than 600 KB." }, { status: 400 });
        }
        if (photo.length > 2000000) {
            return NextResponse.json({ error: "Profile photo is too large." }, { status: 400 });
        }
        if (photo.length + resumeData.length > 850000) {
            return NextResponse.json({ error: "The resume and profile image are too large together. Please use smaller files." }, { status: 413 });
        }
        const id = randomUUID();
        const createdAt = new Date();
        const passwordHash = await hashPassword(password);
        connection = await mysqlPool.getConnection();
        await connection.beginTransaction();
        await connection.execute("INSERT INTO users (id, role, email, username, password_hash) VALUES (?, 'tutor', ?, ?, ?)", [id, email, username, passwordHash]);
        await connection.execute(`INSERT INTO tutor_profiles
         (user_id, applicant_type, status, full_name, photo, age, contact, resume_name, resume_data,
          bio, subjects, grade_bands, birthday)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [id, applicantType, applicantType === "new" ? "pending_review" : "pending_verification",
            fullName, photo, age, contact, resumeName, resumeData, bio,
            JSON.stringify(subjects), JSON.stringify(gradeBands), birthday]);
        const createdAtText = createdAt.toISOString().slice(0, 19).replace("T", " ");
        const [admins] = await connection.query("SELECT id FROM users WHERE role = 'admin'");
        const applicantEvent = applicantType === "new" ? "Submitted a tutor application" : "Submitted a tutor verification request";
        await connection.execute(
            "INSERT INTO activities (id, user_id, kind, activity_text, created_at) VALUES (?, ?, 'other', ?, ?)",
            [randomUUID(), id, applicantEvent, createdAtText],
        );
        const [appStateRows] = await connection.query("SELECT id FROM application_state WHERE id = 1 FOR UPDATE");
        if (appStateRows.length) {
            const adminText = `${applicantType === "new" ? "New tutor application" : "Existing tutor registration"} from ${fullName}`;
            const notificationRows = admins.map((admin) => [
                randomUUID(), admin.id, adminText, createdAtText, JSON.stringify(["web"]),
            ]);
            notificationRows.push([
                randomUUID(), id,
                applicantType === "new" ? "Application received. Status: Pending Review." : "Registration received. Status: Pending Verification.",
                createdAtText, JSON.stringify(["web"]),
            ]);
            for (const row of notificationRows) {
                await connection.execute(
                    "INSERT INTO notifications (id, user_id, notification_text, created_at, channels) VALUES (?, ?, ?, ?, ?)",
                    row,
                );
            }
            await connection.execute("UPDATE application_state SET revision = revision + 1 WHERE id = 1");
        }
        const user = { id, role: "tutor", email, username, createdAt: createdAt.toISOString() };
        const response = NextResponse.json({ user }, { status: 201 });
        await issueSession(id, response, connection);
        await connection.commit();
        return response;
    }
    catch (error) {
        if (error instanceof RequestBodyError) {
            return NextResponse.json({ error: error.message }, { status: error.status });
        }
        if (connection)
            await connection.rollback().catch(() => undefined);
        console.error("Tutor registration failed:", {
            code: error?.code,
            sqlState: error?.sqlState,
            message: error?.message,
        });
        if (error?.code === "ER_DUP_ENTRY") {
            return NextResponse.json({ error: "That email or username is already registered." }, { status: 409 });
        }
        const detail = error?.code
            ? ` (Error code: ${error.code})`
            : process.env.NODE_ENV === "production" ? "" : ` (${error?.message || "unknown error"})`;
        return NextResponse.json({ error: `Could not create the account. Check the database setup and try again.${detail}` }, { status: 503 });
    }
    finally {
        connection?.release();
    }
}
