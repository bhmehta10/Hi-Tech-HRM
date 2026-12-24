---
description: Runs the Hi-Tech HRM with dummy staff on a throwaway database, uses the real screens in a browser, and tries to break the change. Use after any change to screens, sign-in, attendance, leave, salary, the database or the fingerprint-machine endpoint, and before every commit or pull request.
---

# Verify the HRM

Unit tests cover the rules. This covers what staff actually do on the screens. Both must pass.

## 1. Run the standard checks

```bash
npm ci                                  # only if node_modules is missing
bash .claude/skills/verify/verify.sh    # about 2 minutes, including the build
```

It creates its own PostgreSQL in a temp folder, starts the app on port 4199, uses it as HR and as
two dummy employees, then deletes everything. It never reads the live database or sends email.
Exit code 0 means every check passed. Screenshots are in `/tmp/hrm-verify/shots`.

## 2. Try to break the change you just made

The standard checks don't know what you changed, so test that by hand:

```bash
bash .claude/skills/verify/verify.sh start   # leaves the app running at http://127.0.0.1:4199
bash .claude/skills/verify/verify.sh check   # adds the dummy staff and data
```

Then drive it with a short Playwright script (copy the helpers in `checks.mjs`). Sign-ins:

| Who | Login | Password |
|---|---|---|
| HR admin | `ADMIN` | `Dummy-Admin-1` |
| Employee, no department or manager | `ravi` | `Dummy-Ravi-22` |
| Employee, has a department | `meena` | `Dummy-Meena-22` |

Try at least three of these, choosing what fits the change:

- Leave every optional box blank. Then put the wrong thing in each box.
- Do it twice. Press Back and send the form again.
- Do it as an employee who should not be allowed to, by opening the address directly.
- Use the edges: joining date today, first and last day of a month, a Sunday, a locked month.
- Look at it at phone width (390 px). Most staff use it on a phone.

Finish with `bash .claude/skills/verify/verify.sh stop`.

## 3. Look at the screenshots

Open the screenshots of the screens you changed. Look for cut-off text, overlapping boxes, and
wrong names or amounts. A passing check does not mean the screen looks right.

## 4. Report

Say what you tested, what you tried to break, and what happened, with a screenshot of the changed
screen. List anything you could not test. Never say "verified" if a check failed or was skipped.

## Rules

- Dummy data only. Never put real names, salaries, PAN or bank details here: this repository is public.
- Never point this at hrm.hitechchemicals.in or a copy of the live database.
- If a check fails, fix the app. Change a check only when the rule itself changed on purpose, and
  say so in the pull request. Salary, leave and attendance rules change only when Bhavik asks.
- When you fix a bug that these checks missed, add a check that would have caught it.
