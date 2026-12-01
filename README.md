# TRS SOS Work Sheet — The Royal School Gojra

Teachers ke liye monthly **Scheme of Studies (SOS)** banane, save karne aur A4 par print karne ki web app.
Mobile aur computer dono par chalti hai.

## Features

- **Dropdowns:** Session, Class, Subject, Month. Har combination ka ek hi batch banta hai, is liye duplicate ya mixup nahi hota.
- **Week / Unit format:** 4 weeks × 8 units (Settings se tabdeel ho sakta hai). Har unit mein Day & Date, Class Work aur Home Work.
- **Auto-save:** likhte hi save hota hai. Sirf badla hua cell save hota hai, is liye kai teachers ek waqt mein kaam karein to kisi ka data overwrite nahi hota. Doosre device ki changes live nazar aati hain.
- **Submit:** aakhir mein teacher apna naam likh kar Submit karti hai. Baad mein **Saved SOS** se wahi batch khol kar changes ho sakti hain.
- **Print:** A4 par ek page, Excel format jaisa: upar *The Royal School Gojra*, Subject / Class / Month / Session, table, aur neeche Coordinator, Quality Assurance, Teacher aur Principal ke signatures. Content ziyada ho to font khud chhota ho kar ek page mein fit ho jata hai. "Save as PDF" bhi kar sakte hain.
- **Security:** sirf wohi log login kar sakte hain jinka Admin ne username/password banaya ho. Link kisi aur ke paas chala jaye tab bhi wo login ke baghair kuch dekh nahi sakta. Database rules bhi bina account ke har read/write rok deti hain.
- **Roles:**

  | Permission | Teacher | Coordinator | Admin |
  |---|---|---|---|
  | SOS banana / edit | ✓ | ✓ | ✓ |
  | Locked SOS edit | — | ✓ | ✓ |
  | Approve / Lock | — | ✓ | ✓ |
  | Delete SOS | — | — | ✓ |
  | Settings & Roles | — | — | ✓ |

- **Settings (Admin):** sessions, classes, subjects aur months add, rename, hide ya reorder karein. Form ke columns rename, hide ya naye add karein (e.g. "Activity"). Signatures add, rename ya hide karein. Weeks aur units ki tadaad, school ka naam aur backup bhi yahin se.
- **Offline support:** internet chala jaye to data phone par save rehta hai aur connection aate hi sync ho jata hai.

## Setup (sirf ek dafa, ~10 minute)

### 1. Firebase project
1. <https://console.firebase.google.com> par **Add project** karein (naam e.g. `trs-sos`).
2. **Build → Firestore Database → Create database** (Production mode, location `asia-south1`).
3. **Build → Authentication → Get started → Sign-in method** mein **Email/Password** ko **Enable** karein.
4. **Project settings (⚙) → General → Your apps → Web (`</>`)** se app register karein aur `firebaseConfig` copy karein.

### 2. Config
`js/config.js` kholein aur `firebaseConfig` mein apni values paste karein.

### 3. Security rules
**Firestore → Rules** mein `firestore.rules` file ka poora content paste kar ke **Publish** karein.

### 4. Pehla Admin
1. **Authentication → Users → Add user**: Email `admin@trs-sos.app`, aur apna password.
2. **Firestore → Data → Start collection** → Collection ID: `roles`
   - Document ID: `admin@trs-sos.app`
   - Fields: `role` (string) = `admin`, `name` (string) = apna naam
3. App mein username `admin` aur apne password se login karein.
4. **Settings → Users** se har teacher ka username aur password banayein (e.g. `sana`), aur unhe de dein.

### 5. Online chalana (hosting)
**GitHub Pages:** repo → **Settings → Pages → Source: Deploy from a branch → `main` / root → Save**.
Link: `https://devlopersoftware9-dev.github.io/TRS-SOS-Work-Sheet/`

Phir Firebase → **Authentication → Settings → Authorized domains** mein `devlopersoftware9-dev.github.io` add karein.

Ye link teachers ko bhej dein. Mobile par browser menu se **"Add to Home screen"** kar ke app ki tarah use ho sakti hai.

> Firebase config ke baghair app **Demo Mode** mein chalti hai. Us mein data sirf usi browser mein save hota hai, testing ke liye.

## Files
```
index.html        app shell
css/style.css     design + A4 print styles
js/config.js      Firebase config + default settings
js/store.js       database layer (Firestore / demo)
js/app.js         screens: login, new SOS, editor, saved list, settings
js/print.js       A4 print sheet + fit-to-page
firestore.rules   database security rules
```
