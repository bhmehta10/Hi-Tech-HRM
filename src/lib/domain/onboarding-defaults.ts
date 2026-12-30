// The recommended starting checklist and policy drafts, loaded by HR with one button.
// Everything here can be edited afterwards. Policies load as drafts that nobody sees until HR publishes
// them; [[...]] marks what only the company can fill in, and blocks publishing until it is.

export interface DefaultItem {
  kind: "UPLOAD" | "ISSUE" | "TASK"; title: string; help: string;
  dept?: DeptKey; newOnly?: boolean; optional?: boolean; dueDays: number; hasExpiry?: boolean;
}
export type DeptKey = "accounts" | "sales" | "warehouse" | "purchase" | "hr";

/** Finds the company's own department for a line, whatever it is called. */
export const DEPT_MATCH: Record<DeptKey, { label: string; test: RegExp }> = {
  accounts: { label: "Accounts", test: /account|finance/i },
  sales: { label: "Sales", test: /sales|marketing|business dev/i },
  warehouse: { label: "Warehouse", test: /warehouse|store|godown|dispatch|logistic|production|plant|factory/i },
  purchase: { label: "Purchase", test: /purchase|procure|sourcing|import/i },
  hr: { label: "HR and admin", test: /\bhr\b|human|admin/i },
};

export const DEFAULT_ITEMS: DefaultItem[] = [
  { kind: "UPLOAD", title: "Passport-size photo", help: "A clear, recent photo of your face.", dueDays: 3 },
  { kind: "UPLOAD", title: "PAN card", help: "Front side. Needed for salary tax.", dueDays: 3 },
  { kind: "UPLOAD", title: "Aadhaar (masked copy)", help: "Only the last 4 digits should show. Download it from myaadhaar.uidai.gov.in and choose \"masked\", or cover the first 8 digits. If you prefer not to give Aadhaar, upload a passport, voter ID or driving licence instead.", dueDays: 3 },
  { kind: "UPLOAD", title: "Current address proof", help: "Electricity bill, rent agreement, passport or bank statement from the last 3 months.", dueDays: 7 },
  { kind: "UPLOAD", title: "Bank proof for salary", help: "Cancelled cheque or first page of the passbook, showing your name, account number and IFSC.", dueDays: 3 },
  { kind: "UPLOAD", title: "Emergency contact and nomination form", help: "Emergency contact, blood group (optional), and who should receive your PF and gratuity. Ask HR for the form, sign it and upload a photo.", dueDays: 7 },
  { kind: "UPLOAD", title: "Highest education certificate", help: "Degree, diploma, or last school marksheet.", dueDays: 15 },
  { kind: "UPLOAD", title: "Resume", help: "Your latest resume.", newOnly: true, optional: true, dueDays: 7 },
  { kind: "UPLOAD", title: "Relieving letter from last employer", help: "Or a resignation acceptance or experience letter. Skip it if this is your first job.", newOnly: true, optional: true, dueDays: 30 },
  { kind: "UPLOAD", title: "Last 3 salary slips or Form 16", help: "From your last employer, so this year's income tax is worked out correctly. Skip it if this is your first job.", newOnly: true, optional: true, dueDays: 15 },
  { kind: "UPLOAD", title: "PF declaration with UAN", help: "PF joining declaration (Form 11), signed. Write your UAN if you already have one.", newOnly: true, dueDays: 7 },
  { kind: "UPLOAD", title: "Driving licence", help: "Both sides. Needed if you drive or ride to customers.", dept: "sales", optional: true, dueDays: 15, hasExpiry: true },
  { kind: "UPLOAD", title: "Medical fitness certificate", help: "From a registered doctor, fit for warehouse work.", dept: "warehouse", dueDays: 15, hasExpiry: true },

  { kind: "ISSUE", title: "Appointment letter (signed copy)", help: "Signed by the company and the employee. Every employee must have one, including people who joined years ago.", dueDays: 1 },
  { kind: "ISSUE", title: "Confirmation letter", help: "Given when probation ends. Mark it not needed if probation is extended, and set a reminder for the new date.", newOnly: true, dueDays: 183 },

  { kind: "TASK", title: "HRM login given and app installed on phone", help: "Show them punches, leave and salary slips.", newOnly: true, dueDays: 1 },
  { kind: "TASK", title: "Fingerprint enrolled on the machine", help: "And the machine number saved on the Employees page.", newOnly: true, dueDays: 1 },
  { kind: "TASK", title: "Introduced to the team and reporting person", help: "Office tour, duties for the first week, safety exits and first-aid box.", newOnly: true, dueDays: 1 },
  { kind: "TASK", title: "PF and ESI registration done", help: "If they are covered. Save the UAN and ESI number in the salary structure file.", newOnly: true, dueDays: 15 },
  { kind: "TASK", title: "30-day check-in done", help: "A short talk: what is going well, what is missing.", newOnly: true, dueDays: 30 },
  { kind: "TASK", title: "Tally login and approval limits set", help: "Own login, never a shared one. Rights only for the work they do.", dept: "accounts", newOnly: true, dueDays: 3 },
  { kind: "TASK", title: "Product training and customer handover done", help: "Product range, price list, open orders and dues of the customers they take over.", dept: "sales", newOnly: true, dueDays: 15 },
  { kind: "TASK", title: "Chemical safety induction done", help: "Safety data sheets, spill kit, eye wash, fire extinguisher, lifting and stacking. Before they handle any material.", dept: "warehouse", dueDays: 1 },
  { kind: "TASK", title: "Safety gear given (gloves, goggles, shoes, mask)", help: "Check size and fit. Replace when worn.", dept: "warehouse", dueDays: 1 },
];

export interface DefaultPolicy { title: string; dept?: DeptKey; dueDays: number; body: string }

export const DEFAULT_POLICIES: DefaultPolicy[] = [
  {
    title: "Code of conduct", dueDays: 7,
    body: `This policy says how we work with each other, with customers and with suppliers. It applies to everyone.

## What we expect
- Be honest in your work, records, bills and attendance.
- Treat everyone with respect. No abuse, threats, bullying, or discrimination on religion, caste, gender, age, disability or language.
- Follow safety rules and reasonable instructions from your reporting person.
- Look after company property, stock and money, and use them for company work.
- Do not come to work under the influence of alcohol or drugs.

## Conflict of interest
- Tell the Director in writing if you or a close relative has a business or job with a customer, supplier or competitor.
- Do not take other paid work that clashes with your job here without written permission.

## Gifts
- Do not ask for or accept money from anyone we do business with.
- Small festival gifts such as sweets or a diary are fine. Tell your reporting person about anything worth more than [[amount, e.g. Rs 1,000]].

## If something is wrong
Report it to HR or the Director. Nobody will be punished for reporting something honestly. Breaking this policy can lead to a warning or, after a fair hearing, stronger action.`,
  },
  {
    title: "Attendance and leave policy", dueDays: 7,
    body: `This is a short form of the company's leave, holiday and attendance policy. The full policy is available from HR. Where the law gives you more, the law applies.

## Working hours
- Work days are Monday to Saturday. Sunday is the weekly off.
- Office staff work 8 hours 30 minutes from the first punch, including a 30-minute lunch break.
- Start any time from 8:30 AM to 10:30 AM (Accounts: 8:30 AM to 11:45 AM). Warehouse staff follow the warehouse shift shown in the HRM.
- You get 2 permissions a month, of up to 2 hours each, to come late or leave early.

## Punching
- Punch in and out yourself. Punching for someone else is serious misconduct.
- If you miss a punch, send a correction in the HRM within 3 working days.
- If you are at a customer, record it under Customer visits.

## Leave
- The leave year is April to March.
- After probation: 12 days paid leave (1 a month) and 8 days sick or casual leave.
- During probation: 1 day a month.
- Apply in the HRM before you take leave. In an emergency, inform your reporting person the same day and apply when you can.
- The Director approves all leave. Absence without approval is unpaid.`,
  },
  {
    title: "Prevention of sexual harassment (POSH) policy", dueDays: 7,
    body: `The company does not tolerate sexual harassment. This policy follows the Sexual Harassment of Women at Workplace (Prevention, Prohibition and Redressal) Act, 2013.

## What it covers
It covers the office, the warehouse, customer visits, company travel and events, work from home, and calls, messages and social media connected with work. It protects every woman at our workplace, including interns, contract workers and visitors.

## What sexual harassment means
Any unwelcome act or behaviour such as:
- physical contact and advances
- a demand or request for sexual favours
- sexually coloured remarks, jokes or messages
- showing pornography
- any other unwelcome physical, verbal or non-verbal conduct of a sexual nature

Promising or threatening someone's job, or creating a hostile place to work, in connection with these acts is also sexual harassment.

## Our Internal Committee
- Presiding Officer (a senior woman employee): [[name and phone]]
- Member: [[name and phone]]
- Member: [[name and phone]]
- External member: [[name, organisation and phone]]

## How to complain
- Write to any committee member within 3 months of the incident. The committee can allow up to 3 more months where there is good reason, and will help if you cannot write it.
- You can also complain on the government's SHe-Box portal, shebox.wcd.gov.in.
- The committee completes its inquiry within 90 days. Both sides are heard.
- Names and details are kept confidential.
- Nobody may be punished for complaining or for being a witness. A complaint proved to be false and malicious can lead to action, but a complaint that simply could not be proved will not.

Men and anyone else who face harassment can complain to HR or the Director under the Code of conduct.`,
  },
  {
    title: "Employee data privacy notice", dueDays: 7,
    body: `This notice says what personal information the company keeps about you and why, in line with the Digital Personal Data Protection Act, 2023.

## What we keep
- Name, contact details, photo, date of joining, department and emergency contact
- Identity, address, education and previous job documents
- PAN, bank account, UAN and ESI number, salary and tax details
- Attendance punches, leave and customer visits. If you punch from your phone, your location at the moment you punch. The app does not follow your location at any other time.
- Policies you sign, with the date, time and internet address

## Why we keep it
To employ and pay you, to meet labour, PF, ESI and tax law, to keep the workplace safe, and to deal with disputes.

## Who can see it
You, HR and the Director. We give parts of it to our bank, chartered accountant, government departments and the company that hosts our server, only as needed. We do not sell it.

## How long we keep it
While you work here, and after you leave for [[number of years, ask your CA; wage records need at least 5]] years, unless a law or a dispute needs longer.

## Your rights
You can ask to see your information, correct it, or ask us to delete what we no longer need. Write to [[name and email of the person responsible]]. If you are not satisfied, you can complain to the Data Protection Board of India once we have answered you.`,
  },
  {
    title: "Confidentiality agreement", dueDays: 7,
    body: `In my work I will learn information that belongs to the company or its customers. I agree to the following.

## What is confidential
- Product formulas, processes, test results and technical data
- Customer and supplier names, prices, discounts, orders and dues
- Accounts, bank details, salaries and staff records
- Anything marked confidential or that a sensible person would treat as confidential

## What I will do
- Use this information only for my work and share it only with people who need it for theirs.
- Not send it to my personal email or storage, and not post it online or in AI tools the company has not approved.
- Return all papers, files, samples and devices when I leave, and delete any copies.
- Keep it confidential after I leave the company too.

This does not stop me from reporting something unlawful to the authorities.`,
  },
  {
    title: "Computer, email and phone use", dueDays: 7,
    body: `## Passwords
- Keep your own password for the HRM, email, Tally and computer. Never share it, and never use someone else's.
- Lock your screen when you leave your desk.

## Email and internet
- Use company email for company work.
- Do not open links or files you did not expect. If an email asks for money, a bank change or a password, phone the person on a number you already have.
- Do not install software without permission.

## Company devices and data
- Look after any laptop or phone given to you and report a loss the same day.
- The company may check its own computers, email accounts and systems for security, legal or business reasons.
- Tell [[name of IT contact]] at once if you think an account has been hacked.`,
  },
  {
    title: "Health, safety and emergency rules", dueDays: 3,
    body: `Everyone goes home safe. These rules apply in the office and the warehouse.

- Know the nearest exit, fire extinguisher and first-aid box.
- Report any accident, spill, near miss or unsafe thing to your reporting person the same day, however small.
- Keep passages, exits and electrical panels clear.
- No smoking anywhere near stored chemicals.
- Do not go into the warehouse storage area unless your work needs it, and wear the safety gear shown there.
- You may stop work that you honestly believe is dangerous. Tell your reporting person at once.

## In an emergency
- Leave by the nearest exit and meet at [[assembly point]].
- Call 112 for police, fire or ambulance. Then call [[name and phone of emergency contact]].
- Do not go back in until you are told it is safe.`,
  },
  {
    title: "Accounts: money, payments and records", dept: "accounts", dueDays: 7,
    body: `For everyone in the Accounts team.

## Payments
- The person who enters a payment does not also give the final approval.
- Every payment needs a bill or a written approval. Approval limits: [[who can approve up to what amount]].
- Before changing a supplier's or employee's bank details, phone them on a number we already have. Never rely on an email or message alone.
- Never share bank passwords, OTPs or tokens.

## Records
- Use your own Tally login. Do not back-date, delete or change an entry without a written reason.
- Keep cash counted and matched [[how often, e.g. every evening]].
- Finish GST, TDS, PF, ESI and professional tax work before the due date and tell your reporting person early if you can't.

## Confidentiality and leave
- Salaries, bank balances and customer dues are not discussed outside the team.
- Plan leave away from month end and March closing, except in an emergency.`,
  },
  {
    title: "Sales: customer visits, prices and expenses", dept: "sales", dueDays: 7,
    body: `For everyone in the Sales team.

## Visits
- Record each customer visit in the HRM before you go, or within 3 working days after.
- Wear a helmet or seat belt, keep your licence and insurance valid, and do not use the phone while driving.

## Prices and promises
- Quote only from the current price list. Discounts or credit beyond [[limit]] need the Director's written approval.
- Do not promise delivery dates, product results or credit that the company has not agreed.
- Give customers the current safety data sheet for the product.

## Money and gifts
- Payments go to the company's bank account only. Do not collect cash [[unless approved in writing by whom]].
- Never offer or take a bribe, commission or favour to win an order.

## Expenses
- Claim only what you spent on company work, with bills, within [[number]] days.

## Customers belong to the company
- Keep customer contacts and notes in company records and hand them over if you change role or leave.`,
  },
  {
    title: "Warehouse: chemical handling and safety", dept: "warehouse", dueDays: 1,
    body: `For everyone who works in the warehouse. Read this and finish the safety induction before you handle any material.

## Before you start
- Wear the gloves, goggles, mask and safety shoes given to you. Tell your reporting person if anything is torn or missing.
- Read the label and safety data sheet. Do not handle an unlabelled container.

## Handling and storage
- Keep acids, alkalis, flammables and oxidisers apart, as the storage chart shows.
- Keep containers closed, upright and within the marked stacking height.
- Get help or use a trolley for drums and heavy loads.
- No eating, drinking, smoking or open flame in the storage area.
- Load and unload only when the vehicle is stopped and secured. Check the paperwork against the material.

## Spills and contact
- Move people away, use the spill kit if you are trained and it is safe, and tell your reporting person at once.
- Skin or eyes: wash with plenty of water for at least 15 minutes and get medical help. Take the safety data sheet with you.
- Never wash chemicals into a drain.

## Punching from your phone
- Punch in and out yourself, when you are at the warehouse. The app notes your location only at that moment.

Warehouse safety contact: [[name and phone]]`,
  },
  {
    title: "Purchase: suppliers and fair buying", dept: "purchase", dueDays: 7,
    body: `For everyone who buys for the company.

- Get at least [[number]] quotes for a purchase above [[amount]], and keep them on file.
- Order only with an approved purchase order. Do not split an order to stay under a limit.
- Buy chemicals only from suppliers who give a safety data sheet and proper labels.
- Tell the Director if you or a relative has any link with a supplier.
- Never take money, commission or personal favours from a supplier.
- The person who orders does not also sign that the goods were received.
- Do not share one supplier's prices with another.`,
  },
  {
    title: "HR and admin: handling staff records", dept: "hr", dueDays: 7,
    body: `For everyone who can see staff records in the HRM or on paper.

- Open a person's documents, salary or bank details only when your work needs it. The HRM records each time a document is opened.
- Do not send staff documents by WhatsApp or personal email. Do not save copies on your own phone or computer.
- Keep only masked Aadhaar copies. If someone uploads a full one, send it back.
- Use your own login, not a shared one, and sign out when you finish.
- Keep complaints, medical details and warnings strictly confidential.
- Backup files hold everyone's records. Store them only at [[approved place]].
- If records are lost or seen by the wrong person, tell the Director at once.`,
  },
];
