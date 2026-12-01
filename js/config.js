// =====================================================================
//  FIREBASE CONFIG
//  Firebase console > Project settings > General > "Your apps" > Web app
//  se apni config yahan paste karein.
//  Agar apiKey khaali ho to app "Demo Mode" mein chalti hai
//  (data sirf isi browser mein save hota hai).
// =====================================================================
export const firebaseConfig = {
  apiKey: "AIzaSyAHpddLdjy02sdnvKtjvnl5wO5pbaJCCn8",
  authDomain: "trs-sos-work-sheet.firebaseapp.com",
  projectId: "trs-sos-work-sheet",
  storageBucket: "trs-sos-work-sheet.firebasestorage.app",
  messagingSenderId: "718250800723",
  appId: "1:718250800723:web:06135f47224d5ab1eaf8a6"
};

// Teachers sirf username likhein (e.g. "sana") — andar se ye email ban jata hai:
// sana@trs-sos.app  (asal email ki zaroorat nahi)
export const USERNAME_DOMAIN = "trs-sos.app";

// Default settings — pehli dafa app chalne par yahi settings database mein
// save ho jati hain. Baad mein Admin > Settings se sab change ho sakta hai.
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
  printTeacherName: true,
  printEmptyRows: true,
  teacherCanEditSubmitted: true
};
