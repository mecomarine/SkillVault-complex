import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { db } from '../db.ts';
import { resolveConfinedPath } from '../security.ts';
import { buildValidDocxBuffer, type DocxSectionSpec } from '../vault/docx-builder.ts';
import { VAULT_GENERAL_DOCUMENTS_DIR } from '../vault/vault-service.ts';

interface WorkbookSeedSpec {
  docUid: string;
  title: string;
  description: string;
  categorySlug: string;
  fileFormat: 'docx' | 'md' | 'txt' | 'json';
  originalFilename: string;
  sections?: DocxSectionSpec[];
  textBody?: string;
}

const WORKBOOKS: WorkbookSeedSpec[] = [
  // A. Student Success & University Workbooks (6)
  {
    docUid: 'DOC-WB-STU-001',
    title: 'First-Year University Orientation & Registration Checklist (Editable DOCX)',
    description: 'Printable and editable Word checklist covering course unit clearances, faculty deadlines, hostel setup, campus library enrollment, and month-one budget caps.',
    categorySlug: 'education-learning-study-skills',
    fileFormat: 'docx',
    originalFilename: 'first-year-university-orientation-checklist.docx',
    sections: [
      {
        heading: '1. Registration & Academic Clearance Essentials',
        paragraphs: [
          'Complete official faculty registration and verify credit-unit minimums before the add/drop deadline expires. Keep PDF screenshots and stamped paper slips together in a dedicated degree folder.',
        ],
        checklist: [
          'Verify official departmental course handbook and compulsory prerequisite modules',
          'Confirm minimum and maximum allowed credit units for Semester 1 and Semester 2',
          'Enroll in university library portal, academic email account, and LMS platform',
          'Note office hours and building rooms for every lecturer and teaching assistant',
        ],
      },
      {
        heading: '2. Hostel, Roommate & Monthly Student Cashflow Rules',
        paragraphs: [
          'Agree on quiet study hours, cleaning turns, and guest boundaries during the first three days of shared accommodation before unspoken frustrations accumulate.',
        ],
        checklist: [
          'Write down shared cleaning schedule and quiet sleeping window (e.g., 11 PM - 6 AM)',
          'Divide monthly student allowance across food, transport, printing/data, and an untouched 15% emergency cushion',
          'Save digital scans of admission letter, student ID, and medical clearance to cloud backup',
        ],
      },
    ],
  },
  {
    docUid: 'DOC-WB-STU-002',
    title: '6-Week Exam Countdown & Red-Amber-Green Syllabus Audit Template',
    description: 'Structured Markdown study audit template to rank every exam topic by mastery confidence, schedule timed past papers, and track weak-topic error logs.',
    categorySlug: 'education-learning-study-skills',
    fileFormat: 'md',
    originalFilename: 'six-week-exam-countdown-audit.md',
    textBody: `# 6-Week Exam Countdown & Syllabus Triage Template

## Step 1: Honest Topic Inventory (Red / Amber / Green)
Rate every examinable module **without looking at your notes**:
- **RED**: Cannot explain concept cleanly or solve unfamiliar past questions yet (Priority 1)
- **AMBER**: Recognize definitions, make errors under timed exam rules (Priority 2)
- **GREEN**: Solved two timed questions accurately from memory (Maintenance review only)

| Course Code | Topic / Chapter | Status (R/A/G) | Next Active Recall Drill | Date Cleared |
| --- | --- | --- | --- | --- |
| CORE-101 | Chapter 3 Problem Types | RED | Closed-book worked example + 3 mixed questions | |
| CORE-101 | Core Principles Summary | AMBER | Blank-page Feynman explanation in 10 mins | |

## Step 2: Weekly Revision Allocation
- **Weeks 6-4**: Clear RED foundations via active recall and worked problems; limit passive highlighting to zero.
- **Weeks 3-2**: Full timed past-paper simulations under quiet clock rules (no phone nearby).
- **Final 7 Days**: Review error notebook only, verify exam venue & materials, protect 7-8 hours of sleep nightly.

## Step 3: Post-Mock Mistake Diagnosis
1. Concept gap (did not know rule)
2. Reading slip (misread question instruction)
3. Time pacing error (spent too long on section A)
`,
  },
  {
    docUid: 'DOC-WB-STU-003',
    title: 'Cornell Note-Taking & Active Recall Study Sheet (Editable DOCX)',
    description: 'Ready-to-customize Word study template combining Cue Questions, Structured Lecture Notes, 24-Hour Summary Box, and Spaced Review Checkpoints.',
    categorySlug: 'education-learning-study-skills',
    fileFormat: 'docx',
    originalFilename: 'cornell-note-taking-template.docx',
    sections: [
      {
        heading: 'Header Block: Course, Date & Core Topic Question',
        paragraphs: [
          'Course / Module: ____________________   Date: ____________   Lecturer: ____________________',
          'Central Question Today: What mechanism, argument, or problem-solving method does this lecture teach?',
        ],
      },
      {
        heading: 'Left Column Cue Questions -> Right Column Concise Concepts',
        paragraphs: [
          'During class, capture key claims, cause-effect links, worked equations, and real examples concisely in bullet fragments—never full verbatim dictation.',
          'Within 24 hours after lecture, fill the left cue column with test questions so you can cover the right side and quiz yourself cold before midterms.',
        ],
        checklist: [
          'Cue Q1: Why does this principle matter and when does it break down?',
          'Cue Q2: What are the three core steps inside this workflow or derivation?',
          'Cue Q3: How would an examiner test this under an unfamiliar scenario?',
        ],
      },
      {
        heading: 'Bottom 3-Line Synthesis & Review Intervals',
        paragraphs: [
          'Summary in your own words: Write 2-3 clear sentences explaining this page to a first-year student.',
          'Review Schedule: [ ] Day 1 Cleanup   [ ] Day 3 Recall Test   [ ] Day 7 Mock Problem   [ ] Pre-Exam Sprint',
        ],
      },
    ],
  },
  {
    docUid: 'DOC-WB-STU-004',
    title: 'University Essay Research Matrix & APA/Harvard Citation Checklist',
    description: 'Plain-text academic writing blueprint for organizing peer-reviewed papers, tracking page quotes vs. original paraphrase, and checking citation accuracy.',
    categorySlug: 'education-learning-study-skills',
    fileFormat: 'txt',
    originalFilename: 'university-research-matrix-checklist.txt',
    textBody: `SKILLVAULT UNIVERSITY RESEARCH & CITATION WORKSHEET
====================================================

1. PROMPT DECODER
- Instruction Verb (Analyze / Compare / Evaluate / Argue): __________________________
- Core Scope & Boundaries: _________________________________________________________
- Working Thesis Claim (1-2 testable sentences): _________________________________

2. SOURCE SYNTHESIS LOG (KEEP SOURCE SEPARATE FROM DRAFT PROSE)
Source #1 | Author & Year | Publication | Core Finding | Credibility Check (Peer-Reviewed? Y/N)
Key Quote (with exact page number): "..."
My Plain-English Paraphrase (written with source closed): ...

Source #2 | Author & Year | Publication | Disagreement or Extension | Page #
My Connection to Source #1: ...

3. PRE-SUBMISSION ACADEMIC INTEGRITY AUDIT
[ ] Every direct phrase longer than 3 words has quotation marks + exact page citation.
[ ] Paraphrased sections reflect my own sentence structure and synthesis, not synonym swaps.
[ ] Every citation inside the bibliography was personally opened and verified (zero unverified AI links).
[ ] PEEL check completed on each body paragraph: Point -> Evidence -> Explanation -> Link to Thesis.
`,
  },
  {
    docUid: 'DOC-WB-STU-005',
    title: 'GPA Credit-Unit & Weekly Time-Block Planner (JSON Config & Schema)',
    description: 'Structured JSON planner schema organizing course credit weightings, continuous assessment weights, and weekly campus time blocks.',
    categorySlug: 'education-learning-study-skills',
    fileFormat: 'json',
    originalFilename: 'student-gpa-weekly-planner-schema.json',
    textBody: JSON.stringify(
      {
        template: 'SkillVault Semester Planning Schema',
        version: '1.0',
        gpaFormulaNote: 'cumulativeGpa = sum(gradePoints * creditUnits) / sum(creditUnits)',
        sampleCourses: [
          { code: 'MTH-102', creditUnits: 4, caWeightPct: 30, examWeightPct: 70, targetWeeklyDeepHours: 5 },
          { code: 'CSC-104', creditUnits: 3, caWeightPct: 40, examWeightPct: 60, targetWeeklyDeepHours: 4 },
          { code: 'GST-101', creditUnits: 2, caWeightPct: 30, examWeightPct: 70, targetWeeklyDeepHours: 2 },
        ],
        weeklyProtectedRules: [
          'Minimum 7 hours sleep per night before 8 AM classes',
          'Sunday 20-minute calendar reset covering deadlines for next 14 days',
          'Phone placed on silent outside desk during 45-minute study blocks',
        ],
      },
      null,
      2
    ),
  },
  {
    docUid: 'DOC-WB-STU-006',
    title: 'Academic Integrity & Ethical AI Study Disclosure Policy Guide',
    description: 'Clear reference guide outlining permissible vs. prohibited AI study practices for literature reviews, coding labs, and exam prep.',
    categorySlug: 'education-learning-study-skills',
    fileFormat: 'md',
    originalFilename: 'ethical-ai-study-guide.md',
    textBody: `# Ethical AI Usage Checklist for University Students

## Permissible & Helpful Study Applications
- Asking an AI assistant to explain difficult definitions using fresh analogies.
- Generating practice quiz questions from *your own* lecture outlines.
- Reviewing grammar clarity on completed drafts you authored personally.

## High-Risk Practices to Strictly Avoid
- Submitting generated paragraphs as personal academic writing.
- Copying bibliography citations without opening original journal DOIs or PDFs.
- Entering private research participant data or restricted exam papers into consumer chatbots.

## Self-Verification Test Before Turning In Any Assignment
Can you stand beside your desk and defend every claim, table, and citation aloud in front of your lecturer without notes? If not, tighten your understanding first.
`,
  },

  // B. Affiliate Marketing & Digital Business Toolkits (6)
  {
    docUid: 'DOC-WB-AFF-001',
    title: 'Affiliate Product Quality Audit & Buyer-Fit Scorecard (Editable DOCX)',
    description: 'Practical Word evaluation worksheet for vetting digital books, tools, and courses before placing your reputation behind a referral link.',
    categorySlug: 'marketing-sales-ecommerce',
    fileFormat: 'docx',
    originalFilename: 'affiliate-product-quality-scorecard.docx',
    sections: [
      {
        heading: '1. Five-Point Product Verification Before Promoting',
        paragraphs: [
          'Never recommend a digital guide or software subscription strictly because of headline commission percentages. Inspect free samples, refund rules, and real deliverable clarity first.',
        ],
        checklist: [
          'Did I inspect at least Page 1 preview, table of contents, or full guide copy personally?',
          'Does the product solve a clear practical problem without promising guaranteed effortless riches?',
          'Are formats, device compatibility, currency options, and download steps clearly stated for buyers?',
          'Does the merchant track referrals transparently and honor scheduled payouts reliably?',
        ],
      },
      {
        heading: '2. Honest Recommendation Bridge Sheet',
        paragraphs: [
          'Best suited for: Describe exact reader stage, constraint, and goal.',
          'Who should skip it: Clarifying who does NOT need the edition multiplies audience trust.',
          'Mandatory disclosure reminder: Always note clearly when links earn a referral commission at zero extra cost to buyers.',
        ],
      },
    ],
  },
  {
    docUid: 'DOC-WB-AFF-002',
    title: 'First 100 Affiliate Clicks & Conversion Diagnostic Sheet',
    description: 'Markdown tracking log and conversion troubleshooting guide diagnosing low clicks, checkout drop-offs, and weak problem-solution positioning.',
    categorySlug: 'marketing-sales-ecommerce',
    fileFormat: 'md',
    originalFilename: 'affiliate-conversion-diagnostic-log.md',
    textBody: `# First 100 Clicks & Conversion Diagnostic Log

## Why Raw Link Drops Rarely Convert
Posting "Check this out [link]" offers buyers zero reason to click or trust the destination. Frame every recommendation around **1 real problem -> 1 concrete takeaway -> 1 clear next step**.

| Date | Channel | Edition Shared | Helpful Context Written | Clicks | Verified Orders | Bottleneck Diagnosis |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

## Quick Diagnostic Key
- **Low clicks (<2%)**: Headline didn't speak to an urgent concrete buyer problem.
- **Clicks but zero sales**: Audience clicked out of curiosity; product fit or pre-click expectations were vague.
- **Steady orders**: Double down on clear FAQ notes answering format, currency, and instant-delivery questions upfront.
`,
  },
  {
    docUid: 'DOC-WB-AFF-003',
    title: 'Digital Product Launch & Protected Delivery Checklist (Editable DOCX)',
    description: 'Complete Word launch manual covering manuscript QA, metadata, pricing tiers, protected download verification, and first-week customer support.',
    categorySlug: 'make-money-online',
    fileFormat: 'docx',
    originalFilename: 'digital-product-launch-checklist.docx',
    sections: [
      {
        heading: '1. Manuscript & File Integrity Checks',
        paragraphs: [
          'Open the final exported PDF and companion templates across both desktop and mobile screens before opening checkout to paying buyers.',
        ],
        checklist: [
          'Verify table of contents page numbers match actual interior sections cleanly',
          'Check clickable external references open valid authoritative destinations',
          'Confirm paid downloads are protected behind verified session/token checks—never open public folders',
        ],
      },
      {
        heading: '2. Checkout, Currency & Receipt Verification',
        paragraphs: [
          'Run one controlled checkout flow in test mode confirming receipt rendering, library unlock, and repeat download continuity.',
        ],
        checklist: [
          'Confirm multi-currency display reflects configured NGN/USD/GBP rates cleanly',
          'Verify buyer receives instant library unlock + downloadable receipt after verification',
          'Prepare clear 24-hour customer support channel for download or login questions',
        ],
      },
    ],
  },
  {
    docUid: 'DOC-WB-AFF-004',
    title: '30-Day Organic Content & Email Welcome Sequence Planner',
    description: 'Structured text planner outlining a 5-email educational welcome sequence and 3-pillar weekly social media cadence with zero pushy spam.',
    categorySlug: 'marketing-sales-ecommerce',
    fileFormat: 'txt',
    originalFilename: 'organic-content-and-welcome-sequence.txt',
    textBody: `SKILLVAULT 5-EMAIL WELCOME SEQUENCE & WEEKLY CONTENT PLANNER
==============================================================

A. 5-EMAIL PERMISSION WELCOME SEQUENCE
Email 1 (Day 0 - Immediate): Deliver promised checklist cleanly + ask one reply question about their #1 hurdle.
Email 2 (Day 2 - Practical Win): Walk through one focused 10-minute mistake fix using plain examples.
Email 3 (Day 4 - Case Walkthrough): Share a grounded behind-the-scenes process breakdown (problem -> adjustment -> result).
Email 4 (Day 6 - Honest Recommendation): Introduce relevant full manual/workbook, listing who it fits & transparent pricing.
Email 5 (Day 9 - Q&A Close): Answer top 3 reader hesitations politely with no fake countdown pressure.

B. WEEKLY 3-POST SOCIAL PILLARS (PICK ONE PRIMARY PLATFORM FIRST)
- Pillar 1 (Checklist Post): Actionable 5-step takeaway readers can bookmark immediately.
- Pillar 2 (Mistake Teardown): "Why X fails and what clean habit replaces it."
- Pillar 3 (Preview Walkthrough): Screenshot/summary of one framework page + clear link in profile/post.
`,
  },
  {
    docUid: 'DOC-WB-AFF-005',
    title: 'Lean Online Business Unit Economics & Startup Cashflow Schema (JSON)',
    description: 'Machine-readable JSON model for solo digital founders tracking gross revenue, gateway fees, affiliate commissions, and lean monthly fixed overhead.',
    categorySlug: 'business-entrepreneurship',
    fileFormat: 'json',
    originalFilename: 'lean-online-business-unit-economics.json',
    textBody: JSON.stringify(
      {
        model: 'Lean Digital Product Unit Economics',
        exampleOrderNgn: 5000,
        paystackFeeEstimatePct: 1.5,
        paystackFlatFeeNgn: 100,
        affiliateCommissionPct: 30,
        notes: [
          'Validate customer willingness to pay before adding monthly recurring SaaS overhead.',
          'Keep separate business reserve account for taxes, refunds, and tool renewals.',
        ],
      },
      null,
      2
    ),
  },
  {
    docUid: 'DOC-WB-AFF-006',
    title: 'Honest Product Page Copy & Objection-Handling Worksheet',
    description: 'Markdown copywriting template helping digital creators write clear, hype-free sales descriptions grounded in previews and verifiable deliverables.',
    categorySlug: 'marketing-sales-ecommerce',
    fileFormat: 'md',
    originalFilename: 'honest-product-page-copy-worksheet.md',
    textBody: `# Honest Product Page Copy Worksheet

## Five Questions Visitors Ask Within 10 Seconds
1. **What exact problem does this manual solve?** (Plain language, zero buzzwords)
2. **Who was it written for?** (Specific skill level, background, constraint)
3. **What format do I receive?** (e.g., Downloadable A4 PDF, Interactive Online Reader, Editable Workbook)
4. **Can I inspect a sample first?** (Link directly to Page-1 preview & chapter list)
5. **What happens right after checkout?** (Instant account library unlock + re-download history)

## Trust Checklist
- Replace "guaranteed results" with measurable workflows and honest prerequisite disclaimers.
- State supported currencies and secure Paystack payment verification upfront.
`,
  },

  // C. Career, Freelancing & Personal Finance Toolkits (6)
  {
    docUid: 'DOC-WB-CAR-001',
    title: 'ATS-Clean CV & Accomplishment Bullet Builder Template (Editable DOCX)',
    description: 'Single-column Word CV structure engineered for clean applicant tracking parsing with Action-Context-Result accomplishment formula prompts.',
    categorySlug: 'career-professional-development',
    fileFormat: 'docx',
    originalFilename: 'ats-clean-cv-builder-template.docx',
    sections: [
      {
        heading: 'FULL NAME — Target Role Title',
        paragraphs: [
          'City, Country | Email Address | Phone | LinkedIn / Portfolio URL',
          'Summary (2-3 lines max): Specific strengths, tools, and measurable experience aligned directly to the target posting.',
        ],
      },
      {
        heading: 'Work Experience & Accomplishment Formula',
        paragraphs: [
          'Use the Action + Scope + Result formula: "Automated weekly inventory reconciliation in Google Sheets across 420 SKUs, reducing manual reporting errors and saving 4 hours weekly."',
        ],
        checklist: [
          'Use standard headings: Experience, Projects, Education, Technical Skills',
          'Avoid text boxes, decorative skill bars, or multi-column tables that confuse ATS parsers',
          'Export final copy as clean searchable PDF named FirstName-LastName-Role-CV.pdf',
        ],
      },
    ],
  },
  {
    docUid: 'DOC-WB-CAR-002',
    title: '6-Story STAR Behavioral Interview Preparation Workbook',
    description: 'Markdown interview prep sheet for drafting concise 90-second Situation-Task-Action-Result stories covering ownership, conflict, and delivery.',
    categorySlug: 'career-professional-development',
    fileFormat: 'md',
    originalFilename: 'star-interview-prep-workbook.md',
    textBody: `# 6-Story STAR Behavioral Interview Workbook

Prepare six sharp stories (90 seconds each when spoken aloud) covering:
1. Solving an ambiguous problem with limited guidance
2. Catching and fixing a mistake early with clear ownership
3. Resolving disagreement with a teammate or stakeholder calmly
4. Delivering cleanly under a compressed deadline
5. Learning an unfamiliar tool rapidly to ship results
6. Disagreeing respectfully using data rather than ego

## Structure Template
- **Situation (15s)**: Context + constraint
- **Task (10s)**: What you specifically owned
- **Action (45s)**: Concrete decisions *you* took ("I", not vague "we")
- **Result (20s)**: Measurable outcome + what you improved afterward
`,
  },
  {
    docUid: 'DOC-WB-CAR-003',
    title: '1-Page Freelance Project Scope, Deposit & Milestone Brief (Editable DOCX)',
    description: 'Clean Word client agreement brief preventing scope creep by locking deliverables, timeline milestones, revision rounds, and 50/50 payment schedule.',
    categorySlug: 'make-money-online',
    fileFormat: 'docx',
    originalFilename: 'freelance-scope-and-milestone-brief.docx',
    sections: [
      {
        heading: '1. Project Objective & Included Deliverables',
        paragraphs: [
          'Client Name: ____________________   Date: ____________   Target Completion: ____________',
          'Specific Deliverables Included: List exact pages, drafts, or configured modules included inside the quoted fee.',
        ],
        checklist: [
          'Explicit Out-of-Scope Note: Extra pages/features billed as separate add-on milestone',
          'Included Revision Cap: Two (2) consolidated feedback rounds per milestone',
          'Client Asset Deadline: Source copy/access provided within 3 business days of kickoff',
        ],
      },
      {
        heading: '2. Milestone Billing & Ownership',
        paragraphs: [
          'Deposit (50%): Due prior to kickoff scheduling. Final Balance (50%): Due upon final review approval before production handoff.',
        ],
      },
    ],
  },
  {
    docUid: 'DOC-WB-CAR-004',
    title: 'Remote Async Status Update & Time-Zone Overlap Kit',
    description: 'Plain-text remote communication cheat sheet for clear blockers, Loom updates, and outage contingency readiness.',
    categorySlug: 'career-professional-development',
    fileFormat: 'txt',
    originalFilename: 'remote-async-communication-kit.txt',
    textBody: `SKILLVAULT ASYNC REMOTE WORK COMMUNICATION KIT
================================================

1. NO-"HELLO"-ONLY MESSAGES RULE
Combine greeting + full context + question/deadline in one clear message:
"Hi Ada — finishing the Q3 onboarding doc now. Quick check: should billing FAQ section link to /support or /terms? Need by 3 PM WAT to keep today's release on track."

2. WEEKLY FRIDAY UPDATE FORMAT (UNDER 60 SECONDS TO READ)
- Shipped this week: [2-3 completed links/deliverables]
- Blockers / Risks: [What needs decision or input]
- Top 3 next week: [Committed priorities]

3. HOME OFFICE RESILIENCE CHECKLIST
[ ] Primary broadband + mobile hotspot tested failover
[ ] Backup power bank / inverter ready for key video calls
[ ] Headset mic tested 10 minutes ahead of external interviews
`,
  },
  {
    docUid: 'DOC-WB-CAR-005',
    title: '3-Bucket Personal Cashflow & Debt Paydown Planner (JSON + Rules)',
    description: 'Structured JSON budgeting template splitting payday earnings across Essentials, Stability Reserves, and Flexible Spending with debt payoff tracking.',
    categorySlug: 'personal-finance-productivity',
    fileFormat: 'json',
    originalFilename: 'personal-cashflow-buckets-planner.json',
    textBody: JSON.stringify(
      {
        system: 'SkillVault 3-Bucket Personal Cashflow Method',
        buckets: [
          { name: 'Essentials & Fixed Bills', targetPct: 55, examples: ['Housing', 'Food', 'Utilities', 'Transport'] },
          { name: 'Emergency Reserve & Debt Paydown', targetPct: 25, examples: ['3-Month Buffer', 'High-Interest Debt'] },
          { name: 'Guilt-Free Flexible Living', targetPct: 20, examples: ['Social', 'Books', 'Discretionary'] },
        ],
        paydayRule: 'Automate or transfer Bucket 2 on payday morning before discretionary spending begins.',
      },
      null,
      2
    ),
  },
  {
    docUid: 'DOC-WB-CAR-006',
    title: 'Workplace Bottom-Line-Up-Front (BLUF) Memo & Meeting Agenda Guide',
    description: 'Markdown professional communication guide for concise executive updates, early risk flags, and decision-focused team meetings.',
    categorySlug: 'personal-development-productivity',
    fileFormat: 'md',
    originalFilename: 'workplace-bluf-memo-and-meeting-guide.md',
    textBody: `# Workplace BLUF Memo & Meeting Agenda Template

## BLUF Structure (Bottom Line Up Front)
- **Decision / Update Needed**: State the core conclusion or ask in sentence one.
- **Key Supporting Facts**: 3 concise bullets maximum.
- **Proposed Options & Trade-offs**: Option A vs. Option B with recommended pick.
- **Timeline**: Exact response deadline if waiting on sign-off.

## 25-Minute Action Meeting Rule
Never hold a recurring meeting without a pre-read 3-line agenda and an explicit column capturing **Decision Taken | Owner | Due Date**.
`,
  },

  // D. Technology & AI Practical Toolkits (6)
  {
    docUid: 'DOC-WB-TECH-001',
    title: 'Small Business Brand-Voice & FAQ Prompt Toolkit (Editable DOCX)',
    description: 'Practical Word playbook with copy-pasteable RCCE prompt structures for consistent customer service replies, product listings, and staff SOP drafts.',
    categorySlug: 'artificial-intelligence-technology',
    fileFormat: 'docx',
    originalFilename: 'small-business-ai-prompt-toolkit.docx',
    sections: [
      {
        heading: '1. Brand-Voice Context Card (Paste Before Any Drafting Prompt)',
        paragraphs: [
          'Audience: Busy everyday buyers looking for plain answers.',
          'Tone rules: Calm, respectful, concrete, zero exaggerated marketing fluff or fake urgency.',
          'Privacy guard: NEVER paste real customer full names, card tokens, national IDs, or private phone numbers.',
        ],
      },
      {
        heading: '2. Reusable Customer FAQ & SOP Prompt Patterns',
        paragraphs: [
          'Pattern A (Support Reply): "Rewrite the rough bullet notes below into a warm 4-sentence customer email confirming delivery steps, with zero blame and clear next action."',
          'Pattern B (Team Checklist): "Convert these messy rough notes into a numbered 7-step training SOP for a new assistant, noting common mistakes under step 3 and step 6."',
        ],
      },
    ],
  },
  {
    docUid: 'DOC-WB-TECH-002',
    title: 'RCCE ChatGPT Prompt Engineering Cheat Sheet & Critique Loop',
    description: 'Markdown reference covering Role-Context-Constraint-Example prompt templates, structured table requests, and Devil’s Advocate self-critique prompts.',
    categorySlug: 'artificial-intelligence-technology',
    fileFormat: 'md',
    originalFilename: 'rcce-chatgpt-prompt-cheatsheet.md',
    textBody: `# RCCE Practical Prompt Engineering Cheat Sheet

## The 4-Part Reliable Prompt Blueprint
- **R — Role**: Experienced domain specialist (e.g., university study coach, careful copy editor).
- **C — Context**: Exact audience, starting constraints, and real goal.
- **C — Constraints**: Word cap, tone rules, no fabricated statistics, plain language.
- **E — Example / Output Format**: Markdown table, checklist, or 3 bullet summary.

## Iterative Follow-Up Power Prompts
1. *"List 4 weak assumptions or blind spots inside the plan above."*
2. *"Rewrite section 2 for a complete beginner using zero technical acronyms."*
3. *"Convert these notes into a 2-column action checklist with owner and deadline."*
`,
  },
  {
    docUid: 'DOC-WB-TECH-003',
    title: '15-Point Pre-Launch Website QA & Domain Ownership Checklist (Editable DOCX)',
    description: 'Word pre-launch inspection guide covering DNS ownership, SSL HTTPS, mobile navigation, broken links, metadata, and error handling.',
    categorySlug: 'artificial-intelligence-technology',
    fileFormat: 'docx',
    originalFilename: 'website-prelaunch-qa-checklist.docx',
    sections: [
      {
        heading: '1. Domain, HTTPS & Essential Pages Check',
        paragraphs: [
          'Verify domain registrar login belongs permanently to your own organization email with 2FA enabled—never solely inside a contractor’s account.',
        ],
        checklist: [
          'HTTPS SSL padlocks cleanly on both root domain and www subdomain',
          'Home, About, Offerings/Products, Contact, Privacy Policy, and Terms resolve without 404 errors',
          'Page titles, meta descriptions, and favicon display cleanly across desktop & mobile tabs',
        ],
      },
      {
        heading: '2. Mobile Viewport & Real Form Tests',
        paragraphs: [
          'Inspect every screen at 375px mobile width confirming zero horizontal scrollbars, legible fonts, and working contact submissions.',
        ],
        checklist: [
          'Compress hero/banner photos cleanly for fast mobile loading speeds',
          'Submit a test inquiry through the Contact form and verify receipt',
          'Verify automatic backup schedule or Git repository export exists off-server',
        ],
      },
    ],
  },
  {
    docUid: 'DOC-WB-TECH-004',
    title: 'No-Code Automation Trigger, Filter & Duplicate-Guard Blueprint',
    description: 'Plain-text systems design worksheet for mapping form-to-sheet automations cleanly with error notifications and safe test sandboxes.',
    categorySlug: 'artificial-intelligence-technology',
    fileFormat: 'txt',
    originalFilename: 'nocode-automation-design-blueprint.txt',
    textBody: `SKILLVAULT NO-CODE AUTOMATION DESIGN WORKSHEET
===============================================

WORKFLOW NAME: ____________________________________   OWNER: __________________

1. TRIGGER EVENT: What exact verified event starts the run? (e.g., Form Submitted, Paid Order Webhook)
2. DUPLICATE GUARD: Which unique key prevents processing the same item twice? (e.g., payment_reference / row_id)
3. STEP-BY-STEP ACTIONS:
   Step 1 -> Validate required fields exist
   Step 2 -> Append sanitized record to Google Sheet / Database
   Step 3 -> Send concise alert email/Slack notification
4. FAILURE SAFETY NET:
[ ] Error notification sends immediately to owner inbox if API step returns 4xx/5xx.
[ ] Tested end-to-end with synthetic dummy record before toggling live.
`,
  },
  {
    docUid: 'DOC-WB-TECH-005',
    title: 'Team Responsible AI Data Classification & Sign-Off Policy (JSON)',
    description: 'Structured JSON governance charter classifying green/amber/red organizational data tiers for safe team AI tool adoption.',
    categorySlug: 'artificial-intelligence-technology',
    fileFormat: 'json',
    originalFilename: 'team-responsible-ai-policy-charter.json',
    textBody: JSON.stringify(
      {
        policyTitle: 'Small Team Responsible AI Adoption Charter',
        dataTiers: {
          greenPublic: 'Public blog posts, general educational outlines — safe for approved AI drafting.',
          amberInternal: 'Anonymized workflow notes without customer PII — summarize with identifiers stripped.',
          redRestricted: 'Customer payment data, passwords, API keys, medical/legal IDs — strictly prohibited in consumer chat prompts.',
        },
        humanAccountabilityRule: 'A named team member reviews and verifies every externally published draft, quote, and statistic.',
      },
      null,
      2
    ),
  },
  {
    docUid: 'DOC-WB-TECH-006',
    title: 'AI Hallucination & Citation Verification Quick-Check Protocol',
    description: 'Concise Markdown verification protocol helping analysts, writers, and students catch fabricated quotes, statistics, and legal claims fast.',
    categorySlug: 'artificial-intelligence-technology',
    fileFormat: 'md',
    originalFilename: 'ai-citation-verification-protocol.md',
    textBody: `# 3-Check AI Output Verification Protocol

1. **Source Existence Check**: Paste any quoted book title, court case, or journal DOI directly into an official search portal before citing it. Never ask the chatbot "Are you sure?" as verification.
2. **Number & Date Check**: Cross-check all financial figures, regulatory dates, and statistical percentages against primary annual reports or official documentation.
3. **Logic & Constraint Check**: Read generated prose aloud checking for smooth confident sentences that say nothing concrete or silently contradict earlier constraints.
`,
  },
];

let workbooksSeededDone = false;

export async function ensureEducationalWorkbooksSeeded(): Promise<{ seeded: number; existing: number; total: number }> {
  if (workbooksSeededDone) {
    const countRow = db.prepare('SELECT COUNT(*) as c FROM managed_documents WHERE is_deleted = 0').get() as { c: number };
    return { seeded: 0, existing: Number(countRow?.c || 0), total: Number(countRow?.c || 0) };
  }

  if (!fs.existsSync(VAULT_GENERAL_DOCUMENTS_DIR)) {
    fs.mkdirSync(VAULT_GENERAL_DOCUMENTS_DIR, { recursive: true });
  }

  const MIME_BY_FMT: Record<string, string> = {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    md: 'text/markdown; charset=utf-8',
    txt: 'text/plain; charset=utf-8',
    json: 'application/json; charset=utf-8',
  };

  let seeded = 0;
  let existing = 0;

  for (const spec of WORKBOOKS) {
    const found = db.prepare('SELECT id, storage_rel_path FROM managed_documents WHERE doc_uid = ?').get(spec.docUid) as
      | { id: number; storage_rel_path: string }
      | undefined;

    if (found) {
      const absCheck = path.resolve(VAULT_GENERAL_DOCUMENTS_DIR, path.basename(found.storage_rel_path || spec.originalFilename));
      if (fs.existsSync(absCheck)) {
        existing++;
        continue;
      }
    }

    let fileBuf: Buffer;
    let editableText = '';

    if (spec.fileFormat === 'docx') {
      fileBuf = await buildValidDocxBuffer({
        title: spec.title,
        subtitle: spec.description,
        categoryLabel: spec.categorySlug,
        author: 'SkillVault Editorial Publishing',
        sections: spec.sections || [],
      });
    } else {
      editableText = spec.textBody || '';
      fileBuf = Buffer.from(editableText, 'utf8');
    }

    const diskName = `${spec.docUid}_${spec.originalFilename}`;
    const absPath = resolveConfinedPath(VAULT_GENERAL_DOCUMENTS_DIR, diskName);
    fs.writeFileSync(absPath, fileBuf);
    const sha256 = crypto.createHash('sha256').update(fileBuf).digest('hex');
    const relPath = `GENERAL_DOCUMENTS/${diskName}`;

    if (found) {
      db.prepare(`
        UPDATE managed_documents
        SET storage_rel_path = ?, file_size_bytes = ?, sha256 = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(relPath, fileBuf.length, sha256, found.id);
    } else {
      db.prepare(`
        INSERT INTO managed_documents (
          doc_uid, title, description, category_slug, file_format, mime_type,
          original_filename, storage_rel_path, editable_text_content, can_edit_inline,
          file_size_bytes, sha256, publication_status, is_deleted
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 0)
      `).run(
        spec.docUid,
        spec.title,
        spec.description,
        spec.categorySlug,
        spec.fileFormat,
        MIME_BY_FMT[spec.fileFormat] || 'application/octet-stream',
        spec.originalFilename,
        relPath,
        editableText,
        spec.fileFormat === 'docx' ? 0 : 1,
        fileBuf.length,
        sha256
      );
    }
    seeded++;
  }

  workbooksSeededDone = true;
  const countRow = db.prepare('SELECT COUNT(*) as c FROM managed_documents WHERE is_deleted = 0').get() as { c: number };
  return { seeded, existing, total: Number(countRow?.c || 0) };
}
