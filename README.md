# APEX Metal Industries

Order, delivery and inventory system. The page is static and needs no build step. Data is kept in Supabase and can be read only after signing in.

- `index.html`, `app.js`, `reports.js`, `oldapp.js`, `master.js`, `app.css`: the application
- `start.js`: shows the sign-in page at once; `sw.js`: keeps these files (never business data) on the device so the app opens fast
- `config.js`: the public project address and publishable key
- `phone.js`, `phone.css`: the look inside the Android app; a browser is not affected
- `android/`: the Android app, which shows this same page; `android/build.sh` builds it, `APEX-Metal.apk` is the finished app
- `server/database.sql`: tables, access rules, stock checks and the nightly backup
- `server/apex-setup.ts`: creates the login for a person who holds a one-time code
- `vendor/`: libraries

Do not put backups, Excel exports, passwords or the signing key of the Android app in this repository. It is public.
