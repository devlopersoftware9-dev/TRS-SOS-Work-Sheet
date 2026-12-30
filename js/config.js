// =====================================================================
//  FIREBASE CONFIG
//  Paste your config from Firebase console > Project settings > General >
//  "Your apps" > Web app.
//  If apiKey is empty the app runs in Demo mode (data stays in this browser).
// =====================================================================
export const firebaseConfig = {
  apiKey: "AIzaSyAHpddLdjy02sdnvKtjvnl5wO5pbaJCCn8",
  authDomain: "trs-sos-work-sheet.firebaseapp.com",
  projectId: "trs-sos-work-sheet",
  storageBucket: "trs-sos-work-sheet.firebasestorage.app",
  messagingSenderId: "718250800723",
  appId: "1:718250800723:web:06135f47224d5ab1eaf8a6"
};

// Users sign in with a username (e.g. "sana"), which maps internally to
// sana@trs-sos.app (no real email address needed).
export const USERNAME_DOMAIN = "trs-sos.app";

// The one Super Admin (full access, sees the delete log). Username: admin
export const SUPER_EMAIL = "admin@trs-sos.app";

// What the Super Admin can allow each Admin to do
export const PERMISSIONS = [
  ["viewAll", "See all teachers' SOS, modules and worksheets"],
  ["editAll", "Edit other teachers' work"],
  ["deleteWork", "Delete SOS, modules and worksheets"],
  ["lists", "Add or change sessions, classes, subjects and months"],
  ["formSettings", "Change form columns, signatures, module and worksheet settings"],
  ["users", "Add teachers and reset their passwords"],
  ["backup", "Download backups and Excel of everyone's work"]
];

// Default settings, saved to the database the first time an admin signs in.
// Everything can be changed later from Settings.
export const DEFAULT_SETTINGS = {
  schoolName: "The Royal School Gojra",
  subtitle: "",
  sessions: [{ name: "2026-27", hidden: false }],
  classes: ["Playgroup", "Nursery", "Prep", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"]
    .map(name => ({ name, hidden: false })),
  subjects: ["English", "Urdu", "Mathematics", "Science", "Islamiat", "Social Studies", "Computer", "General Knowledge", "Nazra Quran"]
    .map(name => ({ name, hidden: false })),
  months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
    .map(name => ({ name, hidden: false })),
  weeks: 4,
  unitsPerWeek: 8,
  columns: [
    { key: "date", label: "Day and Date", show: true, builtin: true },
    { key: "week", label: "Week", show: true, builtin: true },
    { key: "unit", label: "Unit", show: true, builtin: true },
    { key: "cw", label: "Class Work", show: true, builtin: true },
    { key: "hw", label: "Home Work", show: true, builtin: true }
  ],
  signatures: [
    { label: "Coordinator Signature", show: true },
    { label: "Quality Assurance Signature", show: true },
    { label: "Teacher Signature", show: true },
    { label: "Principal Signature", show: true }
  ],
  // ---------------- Class Module (lesson plans)
  moduleHeaderName: "The Royal School, Gojra",
  moduleCover: {
    focusTitle: "Nurturing the 4 C’s in every lesson",
    focusIntro: "Skills development, not rote memorization: every module builds four skills our students need to learn and to lead.",
    cards: [
      { title: "Creativity", text: "Imagine, invent and express. Students write original stories, poems and dialogues and present ideas in their own way." },
      { title: "Communication", text: "Speak, listen, read and write with clarity and confidence through discussions, presentations and daily practice." },
      { title: "Collaboration", text: "Learn together. Pair work, group projects and peer feedback teach students to share roles and respect every voice." },
      { title: "Critical Thinking", text: "Ask why and how. Students question, compare, infer and justify answers with evidence rather than memorizing them." }
    ],
    aligned: "Aligned with the Single National Curriculum",
    resolution: "Resolution of Year",
    motto: "“Learn to Lead.”"
  },
  moduleSignatures: [
    { label: "Prepared By", show: true },
    { label: "Vice Principal", show: true },
    { label: "Principal", show: true }
  ],
  // Main heads of every lesson. type "text" = one line, "rich" = full editor
  moduleSections: [
    { key: "topic", label: "Topic", type: "text", show: true, builtin: true },
    { key: "time", label: "Time", type: "text", show: true, builtin: true },
    { key: "aids", label: "A.V. Aids", type: "rich", show: true, builtin: true },
    { key: "objectives", label: "Objectives", type: "rich", show: true, builtin: true },
    { key: "pre", label: "Pre-teaching (Introduction)", type: "rich", show: true, builtin: true },
    { key: "while", label: "While-teaching (Proceedings)", type: "rich", show: true, builtin: true },
    { key: "post", label: "Post-teaching (Wrap-up)", type: "rich", show: true, builtin: true },
    { key: "diaryCw", label: "Diary: CW", type: "text", show: true, builtin: true },
    { key: "diaryHw", label: "Diary: HW", type: "text", show: true, builtin: true }
  ],
  moduleLessonTime: "35 minutes",   // Class Module: time filled in for each new lesson
  // ---------------- Breakdown (Super Admin can rename, add, hide and reorder)
  breakdown: {
    monthTitle: "Monthly Breakdown",
    yearTitle: "Yearly Breakdown",
    sections: [
      { key: "book", label: "Book", hint: "Chapters, units, pages and topics from the book for this month.", show: true, builtin: true },
      { key: "project", label: "Project", hint: "The project or activity for this month.", show: true, builtin: true }
    ],
    monthSignatures: [{ label: "Teacher", show: true }, { label: "Coordinator", show: true }, { label: "Principal", show: true }],
    yearSignatures: [{ label: "Coordinator", show: true }, { label: "Vice Principal", show: true }, { label: "Principal", show: true }]
  },
  // ---------------- Worksheets
  worksheet: { showDate: false, showRoll: false, defaultLayout: "landscape" },
  printTeacherName: true,
  printEmptyRows: true,
  teacherCanEditSubmitted: true
};
