# APEX Metal Industries

Order, delivery and inventory system. The page is static and needs no build step. Data is kept in Supabase and can be read only after signing in.

- `index.html`, `app.js`, `reports.js`, `oldapp.js`, `master.js`, `app.css`: the application
- `config.js`: the public project address and publishable key
- `server/database.sql`: tables, access rules, stock checks and the nightly backup
- `server/apex-setup.ts`: creates the login for a person who holds a one-time code
- `vendor/`: libraries

Do not put backups, Excel exports or passwords in this repository. It is public.
