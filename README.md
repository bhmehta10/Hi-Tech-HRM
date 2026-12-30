# Hi-Tech HRM

Attendance, leave and payroll-ready exports for one company of about 15–50 people, with
eSSL / ZKTeco biometric devices pushing punches straight to the server.

**Version 1 includes**

- eSSL / ZKTeco push (ADMS) receiver, plus file import for older devices
- Shifts (including night shifts), weekly offs, holidays, grace time, half-day and overtime rules
- Daily attendance processing every 15 minutes, with missed-punch correction requests
- Leave types with monthly accrual, balances, and manager approval
- Monthly muster with paid days, LOP, late marks and OT; month lock; CSV export for Tally
- Mobile-friendly web portal for employees, managers and HR (no app to install)

Product plan and roadmap: see the Hi-Tech HRM spec document.

## How it works

```
eSSL device --(HTTP push, port 80)--> /iclock/cdata --> RawPunch (stored unchanged)
                                                             |
                              scheduler (every 15 min) ------+--> AttendanceDay (status per employee per day)
                                                                       |
                              leave + punch corrections approved ------+
                                                                       v
                                            Reports -> lock month -> CSV for Tally
```

The attendance rules live in `src/lib/domain/attendance.ts` as a pure function with tests in
`tests/`. Changing a rule and re-processing a month recomputes everything from the raw punches.

## Running it

Production runs on one small server with Docker: PostgreSQL, the app, and Caddy in front.
Caddy serves the portal over HTTPS (Let's Encrypt) and keeps the device path `/iclock/*` on plain
HTTP, ports 80 and 8081, because eSSL firmware cannot do HTTPS.

Hosting on DigitalOcean (Bangalore), with a one-shot setup script, nightly backups and automatic
updates from `main`: see **[deploy/README.md](deploy/README.md)**.

On a server that already has Docker:

```bash
cp .env.example .env          # set DOMAIN, SESSION_SECRET, POSTGRES_PASSWORD, ADMIN_PASSWORD
./deploy/deploy.sh            # builds, starts, creates the shift, leave types and admin login
```

Open `https://<DOMAIN>/` and sign in with `ADMIN` and your `ADMIN_PASSWORD`. Then, in **Setup**:
check the General shift, add holidays and departments, and add each device's serial number.
In **Employees**, add staff with their device user ID (the number they are enrolled under on the
eSSL device). Use **Setup → Leave balance adjustment** for opening balances.

## Connecting an eSSL device

1. On the device: **Menu → Comm. → Ethernet**, set DNS to the office router (if using a name).
2. **Menu → Comm. → Cloud Server Setting** (on some models **ADMS**): set **Server address** to
   the server's domain (with **Enable Domain Name** on) or its IP, and **Server port** to `80`.
   Turn off **Proxy** and, if shown, set **HTTPS** off.
3. Note the serial number (**Menu → System Info → Device Info**) and add it under **Setup**.
4. Within a minute the device shows as "last seen" on the Home and Setup pages, and new punches
   flow in. Older logs are uploaded too; duplicates are ignored.

If your model has no Cloud Server / ADMS menu, export the attendance log to a USB drive or
from eTimeTrackLite and use **Setup → Import punches from a file**. CSV format:
`user id, YYYY-MM-DD HH:MM:SS` per line.

## Email alerts and backup

Manage > **Email and backup** holds the sending account. For a Microsoft 365 mailbox the HRM sends through
Microsoft Graph with an Entra app registration (Mail.Send application permission), because Exchange Online is
switching off password sign-in for SMTP; any other provider can use plain SMTP. Once set up it sends:

- new leave, punch correction and comp-off requests to HR admins and the person's manager, and decisions back to the person;
- a morning summary at 10:45 IST on working days (not in yet, came late, on leave, yesterday's missed punches, waiting approvals, device offline), and a reminder to each person with a missed punch;
- on the 1st at 09:00 IST, each person's own attendance report for last month (missed punches, late marks, half days and absences first), and on the 3rd a reminder to anyone who has neither confirmed it nor sent a correction. Last month's corrections stay open until the 3rd. The same report is in the portal (Home, Attendance > Monthly report), and Reports shows who has answered. Dates are in `src/lib/domain/attendance-report.ts`;
- a gzipped `pg_dump` of the database every night after 1 AM IST (restore with `gunzip -c file | psql`). "Download backup" gives the same file on demand.

People get emails only if their employee record has an email address (Employees > "Change email, shift, department or probation").

## Onboarding, documents and policy sign-off

**Manage > Onboarding** holds one checklist per person: papers they upload, letters HR gives them, steps HR ticks off, and
policies they sign. Each line and policy is for everyone or for chosen departments, and can be for new joiners only. HR loads
a recommended set (`src/lib/domain/onboarding-defaults.ts`), edits it, publishes the policies, then opens it to staff.

- Files (JPG, PNG, PDF) are stored in the database (`StoredFile`), readable only by their owner and HR admins. Each time HR
  opens one it is written to the audit log.
- A published policy version never changes. A signature keeps the person's typed name, time, address, device and the SHA-256
  of the text, after they enter their password again. A new version is signed again by everyone.
- Rules and due dates are in `src/lib/domain/onboarding.ts`.

## Tally export

**Reports → Download for Tally (CSV)** gives one row per employee with paid days, LOP days,
paid and unpaid leave, late marks and OT hours. Lock the month first so the numbers stop
changing. Paid days use a calendar-day basis: present, paid leave, weekly offs and holidays
count 1, a half day 0.5, and absent, leave without pay and uncorrected missed punches 0.

## Paying salaries through Tally

**Salary → Pay through Tally** gives an XML file with one payment entry per employee, once the month's slips are
published. Import it in TallyPrime (Alt+O > Transactions), then send the entries from Tally's e-Payments report. The HRM
never moves money. The page also keeps the Tally ledger names and bank details, and makes a Rs 1 test file for one person.

Each entry has a fixed ID per month and person, and the HRM asks before giving out a month's file twice, so a second import
doesn't pay people twice. The format is in `src/lib/domain/tally-payment.ts`.

## Development

```bash
npm install
cp .env.example .env              # point DATABASE_URL at a local Postgres
npx prisma migrate dev
ADMIN_PASSWORD=changeme123 npm run db:seed
npm run dev                       # http://localhost:3000
npm test                          # attendance, device parsing and export rules
npm run attendance:process -- 2026-11-01 2026-11-30   # re-run a date range
```

Test a device without hardware:

```bash
printf '101\t2026-11-26 09:42:10\t0\t1\n101\t2026-11-26 18:45:00\t1\t1\n' |
  curl -X POST --data-binary @- "http://localhost:3000/iclock/cdata?SN=<serial>&table=ATTLOG"
```

Stack: Next.js 15 (App Router, server actions), TypeScript, Prisma, PostgreSQL. All times are IST.

## Not in version 1 yet

Salary calculation and statutory files (PF ECR, ESI, PT, TDS), MIS
dashboards, multi-level approvals, and the sandwich leave rule. The data
model already has room for audit history.
