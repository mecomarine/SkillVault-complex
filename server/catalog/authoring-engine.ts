import type { GuideBlueprint, ProductFormat } from './types.ts';

export interface BookTopicSpec {
  guideNumber: number;
  slug: string;
  title: string;
  subtitle: string;
  categorySlug: string;
  subcategory: string;
  format?: ProductFormat;
  priceNgn?: number;
  priceUsd?: number;
  priceGbp?: number;
  isFree?: boolean;
  isFeatured?: boolean;
  coverPalette?: string;
  coverTemplate?: string;
  subcollection?: string;
  author?: string;
  topic: string;
  audience: string;
  tools: [string, string, string, string];
  outcomes: [string, string, string, string];
  mistakes: [string, string, string];
  chapterTitles?: string[];
  chapterNarratives?: Array<{
    summary?: string;
    coreMechanism?: string;
    implementationProtocol?: string;
    extraParagraphs?: [string, string];
    calloutTitle?: string;
    calloutBody?: string;
    tableRows?: string[][];
  }>;
  customIntro?: string;
  customCaseStudy?: GuideBlueprint['illustrativeCaseStudy'];
  customConclusion?: string;
  customRefs?: Array<{ title: string; publisher: string; url: string; note: string }>;
}

interface CategoryMeta {
  code: string;
  name: string;
  coverImage: string;
  disclaimer: string;
  defaultPalette: string;
  defaultTemplate: string;
  authors: string[];
  refs: Array<{ title: string; publisher: string; url: string; note: string }>;
  chapterPatterns: Array<(topic: string, t1: string, t2: string, t3: string, t4: string) => string>;
}

const DISCLAIMERS = {
  business:
    'Educational & Business Notice: This manual presents structured management, operational, and commercial frameworks for educational use. Business results vary with local demand, execution discipline, supplier reliability, and regulatory compliance.',
  income:
    'Educational & Income Notice: SkillVault manuals focus on verifiable workflows and client-delivery standards. No specific revenue or employment guarantee is implied; individual outcomes reflect skill consistency, demand, and market execution.',
  tech:
    'Technical & Security Notice: Software platforms, APIs, and AI tools evolve regularly. Always review official vendor documentation, data privacy policies, and human-in-the-loop review practices before deploying workflows professionally.',
  finance:
    'Educational Financial Notice: This guide provides general financial literacy and household money-management frameworks. It does not constitute licensed investment, tax, or legal advice. Consult a qualified professional for regulated decisions.',
  career:
    'Career Development Notice: Hiring outcomes depend on role requirements, demonstrated skills, and regional labor markets. Frameworks in this guide reflect verified employer evaluation practices.',
  general:
    'Educational Purpose Notice: Content in this edition is compiled for practical self-education and personal productivity. Adapt routines to your health, schedule, and local context.',
  wealth:
    'Biographical & Historical Analysis Notice: This SkillVault publication synthesizes verifiable public records, corporate filings, interviews, and historical reporting for educational analysis of business strategy and wealth building. It presents analytical takeaways rather than authorized memoirs or financial advice, and distinguishes established facts from broader industry estimates.',
};

const CATEGORY_META: Record<string, CategoryMeta> = {
  'business-entrepreneurship': {
    code: 'A',
    name: 'Business & Entrepreneurship',
    coverImage: '/src/assets/images/cover_business_growth_1796315020818.jpg',
    disclaimer: DISCLAIMERS.business,
    defaultPalette: 'gold',
    defaultTemplate: 'bold_headline',
    authors: ['SkillVault Business Desk', 'Amina Bello & SkillVault Press', 'Tunde Adeyemi, Small Enterprise Series'],
    refs: [
      {
        title: 'Write Your Business Plan & Operations Guide',
        publisher: 'U.S. Small Business Administration (SBA)',
        url: 'https://www.sba.gov/business-guide/plan-your-business/write-your-business-plan',
        note: 'Foundational guide to Lean and traditional operational planning, unit economics, and cash tracking.',
      },
      {
        title: 'Entrepreneurship & Small Enterprise Training Resources',
        publisher: 'SCORE Business Mentoring',
        url: 'https://www.score.org/resource/templates-tools',
        note: 'Downloadable break-even worksheets, cash flow templates, and operational startup checklists.',
      },
      {
        title: 'SME Business Edge Toolkit',
        publisher: 'International Finance Corporation (IFC)',
        url: 'https://www.ifc.org/en/what-we-do/sector-expertise/financial-institutions/smes',
        note: 'Global small and medium enterprise management guidance tailored for emerging markets.',
      },
      {
        title: 'Start and Improve Your Business (SIYB)',
        publisher: 'International Labour Organization (ILO)',
        url: 'https://www.ilo.org/topics/small-and-medium-enterprises/start-and-improve-your-business-siyb',
        note: 'Practical costing, inventory control, and record-keeping curriculum for independent businesses.',
      },
    ],
    chapterPatterns: [
      (topic, t1) => `Mapping Demand, Unit Economics, and ${t1}`,
      (topic, _t1, t2) => `Validating Your Offer Around ${t2} Before Scaling Costs`,
      (topic, _t1, _t2, t3) => `Operational Design: Standardizing Work With ${t3}`,
      (topic, _t1, _t2, _t3, t4) => `Pricing, Margins, and Cash Protection Using ${t4}`,
      (topic) => `Customer Onboarding, Fulfillment Quality, and Zero-Leak Delivery`,
      (topic) => `Preventing Operational Drift: Cost Audits and Mistake Recovery`,
      (topic) => `Measured Expansion, Delegation, and Sustainable Monthly Cadence`,
    ],
  },
  'make-money-online': {
    code: 'B',
    name: 'Making Money, Freelancing & Remote Work',
    coverImage: '/src/assets/images/cover_make_money_online_1796315020689.jpg',
    disclaimer: DISCLAIMERS.income,
    defaultPalette: 'emerald',
    defaultTemplate: 'editorial_folio',
    authors: ['SkillVault Remote Work Lab', 'Chinedu Okafor & Editorial Team', 'SkillVault Freelance Press'],
    refs: [
      {
        title: 'Work Anywhere: Remote Work & Distributed Operations Handbook',
        publisher: 'GitLab Remote Playbook',
        url: 'https://handbook.gitlab.com/handbook/company/culture/all-remote/',
        note: 'Industry-standard documentation on asynchronous communication, written accountability, and distributed collaboration.',
      },
      {
        title: 'Consumer Advice: Avoiding Work-From-Home & Job Scams',
        publisher: 'Federal Trade Commission (FTC)',
        url: 'https://consumer.ftc.gov/articles/job-scams',
        note: 'Clear criteria for distinguishing legitimate remote contracts from advance-fee and reshipping scams.',
      },
      {
        title: 'Digital Freelancing & Cross-Border Trade Guidance',
        publisher: 'International Trade Centre (ITC)',
        url: 'https://www.intracen.org/',
        note: 'Insights on exportable digital services, service agreements, and international client compliance.',
      },
      {
        title: 'Google Workspace Learning Center',
        publisher: 'Google Workspace',
        url: 'https://support.google.com/a/users',
        note: 'Official reference manuals for Docs, Sheets, Drive, and client collaboration setups.',
      },
    ],
    chapterPatterns: [
      (topic, t1) => `Choosing a Viable Market Angle and Configuring ${t1}`,
      (topic, _t1, t2) => `Building Proof of Work With ${t2} That Buyers Trust`,
      (topic, _t1, _t2, t3) => `Scoping Deliverables, Milestones, and ${t3}`,
      (topic, _t1, _t2, _t3, t4) => `Direct Outreach, Discovery Calls, and ${t4}`,
      () => `Clean Client Onboarding, Contracts, and Scope Protection`,
      () => `Diagnosing Slow Replies, Low Close Rates, and Pricing Traps`,
      () => `Turning One-Off Assignments Into Dependable Retainers`,
    ],
  },
  'artificial-intelligence-technology': {
    code: 'C',
    name: 'Technology, AI & Digital Skills',
    coverImage: '/src/assets/images/cover_ai_technology_1796315020245.jpg',
    disclaimer: DISCLAIMERS.tech,
    defaultPalette: 'navy',
    defaultTemplate: 'modern_geometry',
    authors: ['SkillVault Applied Tech Desk', 'Kemi Adebayo & Engineering Editors', 'SkillVault AI & Systems Lab'],
    refs: [
      {
        title: 'Google AI for Developers & Prompt Design Documentation',
        publisher: 'Google AI',
        url: 'https://ai.google.dev/gemini-api/docs/prompting-strategies',
        note: 'Structured technical guidance on system instructions, few-shot examples, evaluation, and reliable outputs.',
      },
      {
        title: 'MDN Web Docs — Modern Web & Application Foundations',
        publisher: 'Mozilla Developer Network',
        url: 'https://developer.mozilla.org/',
        note: 'Open, authoritative technical reference for HTML, CSS, JavaScript, web accessibility, and browser APIs.',
      },
      {
        title: 'NIST AI Risk Management Framework',
        publisher: 'National Institute of Standards and Technology',
        url: 'https://www.nist.gov/itl/ai-risk-management-framework',
        note: 'Practical standards for verifying reliability, privacy, fairness, and human oversight in AI deployments.',
      },
      {
        title: 'OWASP Top Ten Web & Application Security Practices',
        publisher: 'OWASP Foundation',
        url: 'https://owasp.org/www-project-top-ten/',
        note: 'Essential checklist for avoiding authentication flaws, injection bugs, and data leaks.',
      },
    ],
    chapterPatterns: [
      (_topic, t1) => `Core Mental Models and Environment Setup Using ${t1}`,
      (_topic, _t1, t2) => `Designing Reliable Workflows and Inputs With ${t2}`,
      (_topic, _t1, _t2, t3) => `Building End-to-End Implementation Pipelines in ${t3}`,
      (_topic, _t1, _t2, _t3, t4) => `Testing, Edge-Case Verification, and ${t4}`,
      () => `Privacy, Security Hygiene, and Human Review Safeguards`,
      () => `Debugging Fragile Automations and Silent Failure Modes`,
      () => `Maintaining, Documenting, and Scaling Technical Assets`,
    ],
  },
  'marketing-sales-ecommerce': {
    code: 'D',
    name: 'Marketing, Sales & E-commerce',
    coverImage: '/src/assets/images/cover_business_growth_1796315020818.jpg',
    disclaimer: DISCLAIMERS.business,
    defaultPalette: 'emerald',
    defaultTemplate: 'editorial_folio',
    authors: ['SkillVault Growth & Commerce Desk', 'Sola Williams, Commerce Practice', 'SkillVault Editorial'],
    refs: [
      {
        title: 'Google Search Central — Helpful Content & SEO Starter Guide',
        publisher: 'Google Search Central',
        url: 'https://developers.google.com/search/docs/fundamentals/seo-starter-guide',
        note: 'Official search engine indexing, structured page clarity, and organic discovery principles.',
      },
      {
        title: 'FTC Advertising and Marketing on the Internet Rules',
        publisher: 'Federal Trade Commission',
        url: 'https://www.ftc.gov/business-guidance/resources/advertising-marketing-internet-rules-road',
        note: 'Truthful claims, affiliate disclosures, and ethical promotional compliance guidelines.',
      },
      {
        title: 'Shopify Merchant Help & Store Operations Documentation',
        publisher: 'Shopify',
        url: 'https://help.shopify.com/',
        note: 'Product merchandising, checkout trust signals, shipping rules, and post-purchase workflows.',
      },
      {
        title: 'HubSpot Inbound Marketing & CRM Playbook',
        publisher: 'HubSpot Academy',
        url: 'https://academy.hubspot.com/',
        note: 'Free structured curriculum on audience segmentation, lead nurturing, and conversion tracking.',
      },
    ],
    chapterPatterns: [
      (_topic, t1) => `Understanding Buyer Intent, Positioning, and ${t1}`,
      (_topic, _t1, t2) => `Crafting Clear Value Messaging With ${t2}`,
      (_topic, _t1, _t2, t3) => `Channel Mechanics, Traffic Quality, and ${t3}`,
      (_topic, _t1, _t2, _t3, t4) => `Conversion Architecture, Trust Proof, and ${t4}`,
      () => `Ethical Persuasion, Follow-Up Cadence, and Objection Handling`,
      () => `Fixing Wasted Ad Spend, Drop-Offs, and Weak Analytics`,
      () => `Repeat Purchases, Referrals, and Long-Term Brand Equity`,
    ],
  },
  'personal-development-productivity': {
    code: 'E',
    name: 'Personal Development & Productivity',
    coverImage: '/src/assets/images/cover_career_development_1796315019898.jpg',
    disclaimer: DISCLAIMERS.general,
    defaultPalette: 'teal',
    defaultTemplate: 'minimal_studio',
    authors: ['SkillVault Human Performance Desk', 'Damilola Shittu & Editors', 'SkillVault Press'],
    refs: [
      {
        title: 'APA Topics: Stress Management, Resilience & Focus',
        publisher: 'American Psychological Association',
        url: 'https://www.apa.org/topics/stress',
        note: 'Evidence-based research on attention recovery, burnout prevention, and cognitive pacing.',
      },
      {
        title: 'MIT Sloan Management Review — Deep Work & Time Design',
        publisher: 'MIT Sloan',
        url: 'https://sloanreview.mit.edu/',
        note: 'Applied organizational and personal focus strategies backed by field studies.',
      },
      {
        title: 'Getting Things Done — Action Capture & Review Principles',
        publisher: 'David Allen Company Overview',
        url: 'https://gettingthingsdone.com/what-is-gtd/',
        note: 'Core workflow model separating capture, clarification, organization, and weekly review.',
      },
      {
        title: 'Harvard Health: Sleep, Energy, and Cognitive Clarity',
        publisher: 'Harvard Health Publishing',
        url: 'https://www.health.harvard.edu/topics/sleep',
        note: 'Practical relationship between sleep hygiene, sustained willpower, and daily concentration.',
      },
    ],
    chapterPatterns: [
      (_topic, t1) => `Auditing Attention Leaks and Setting Up ${t1}`,
      (_topic, _t1, t2) => `Designing Realistic Daily Execution Around ${t2}`,
      (_topic, _t1, _t2, t3) => `Building Frictionless Cues and Follow-Through With ${t3}`,
      (_topic, _t1, _t2, _t3, t4) => `Weekly Calibration, Energy Pacing, and ${t4}`,
      () => `Handling Interruptions, Perfectionism, and Slow Days`,
      () => `Breaking Procrastination Loops Without Burnout`,
      () => `Sustaining Long-Horizon Habits Through Seasonal Shifts`,
    ],
  },
  'personal-finance-productivity': {
    code: 'F',
    name: 'Finance, Budgeting & Financial Literacy',
    coverImage: '/src/assets/images/cover_personal_finance_1796315020382.jpg',
    disclaimer: DISCLAIMERS.finance,
    defaultPalette: 'charcoal',
    defaultTemplate: 'minimal_studio',
    authors: ['SkillVault Financial Literacy Desk', 'Ibrahim Danjuma & Editorial Team', 'SkillVault Press'],
    refs: [
      {
        title: 'Consumer Financial Protection Bureau — Tools & Money Resources',
        publisher: 'CFPB',
        url: 'https://www.consumerfinance.gov/consumer-tools/',
        note: 'Practical budgeting worksheets, debt payoff comparisons, and consumer credit guides.',
      },
      {
        title: 'OECD/INFE Financial Literacy & Inclusion Core Competencies',
        publisher: 'OECD',
        url: 'https://www.oecd.org/financial/education/',
        note: 'International benchmarks for cash-flow planning, emergency buffers, and fraud awareness.',
      },
      {
        title: 'Central Bank & Deposit Insurance Consumer Guidance (NDIC)',
        publisher: 'Nigeria Deposit Insurance Corporation',
        url: 'https://ndic.gov.ng/',
        note: 'Public reference on licensed deposit protection and verified banking safety.',
      },
      {
        title: 'Investor.gov — Compound Interest & Risk Basics',
        publisher: 'U.S. Securities and Exchange Commission',
        url: 'https://www.investor.gov/',
        note: 'Objective guides on diversification, inflation drag, fee awareness, and Ponzi red flags.',
      },
    ],
    chapterPatterns: [
      (_topic, t1) => `Establishing Clear Financial Visibility With ${t1}`,
      (_topic, _t1, t2) => `Structuring Cash Allocation and Buffers Using ${t2}`,
      (_topic, _t1, _t2, t3) => `Controlling Obligations, Fees, and Risk Through ${t3}`,
      (_topic, _t1, _t2, _t3, t4) => `Disciplined Decision Rules and ${t4}`,
      () => `Handling Irregular Income, Emergencies, and Family Requests`,
      () => `Spotting Hidden Costs, High-Interest Traps, and Scams`,
      () => `Annual Financial Reviews and Long-Term Wealth Hygiene`,
    ],
  },
  'career-professional-development': {
    code: 'G',
    name: 'Career Development & Employment',
    coverImage: '/src/assets/images/cover_career_development_1796315019898.jpg',
    disclaimer: DISCLAIMERS.career,
    defaultPalette: 'teal',
    defaultTemplate: 'editorial_folio',
    authors: ['SkillVault Career Practice', 'Ngozi Eze & Career Editors', 'SkillVault Editorial'],
    refs: [
      {
        title: 'O*NET OnLine — Occupational Skills & Role Benchmarks',
        publisher: 'U.S. Department of Labor ETA',
        url: 'https://www.onetonline.org/',
        note: 'Verified breakdown of core tasks, technical competencies, and career progression across industries.',
      },
      {
        title: 'Harvard Mignone Center — Resume & Cover Letter Guide',
        publisher: 'Harvard University Career Services',
        url: 'https://careerservices.fas.harvard.edu/channels/create-a-resume-cv-or-cover-letter/',
        note: 'Action-verb bullet structure, measurable accomplishment framing, and clean formatting rules.',
      },
      {
        title: 'LinkedIn Career & Profile Optimization Help',
        publisher: 'LinkedIn',
        url: 'https://www.linkedin.com/help/linkedin',
        note: 'Official guidance on searchable profile headlines, recruiter filters, and portfolio attachments.',
      },
      {
        title: 'U.S. Office of Personnel Management — Structured Interviewing (STAR)',
        publisher: 'OPM',
        url: 'https://www.opm.gov/policy-data-oversight/assessment-and-selection/structured-interviews/',
        note: 'Behavioral competency scoring principles behind modern structured interviews.',
      },
    ],
    chapterPatterns: [
      (_topic, t1) => `Decoding Employer Expectations and Preparing ${t1}`,
      (_topic, _t1, t2) => `Translating Past Experience Into Evidence With ${t2}`,
      (_topic, _t1, _t2, t3) => `Positioning, Application Precision, and ${t3}`,
      (_topic, _t1, _t2, _t3, t4) => `Interview Readiness, Communication, and ${t4}`,
      () => `Networking Without Awkwardness and Following Up Professionally`,
      () => `Correcting Silent Rejections, ATS Gaps, and Weak Answers`,
      () => `Navigating Offers, Onboarding, and First-90-Day Credibility`,
    ],
  },
  'education-learning-study-skills': {
    code: 'H',
    name: 'Education, Learning & Study Skills',
    coverImage: '/src/assets/images/cover_ai_technology_1796315020245.jpg',
    disclaimer: DISCLAIMERS.general,
    defaultPalette: 'navy',
    defaultTemplate: 'editorial_folio',
    authors: ['SkillVault Learning Science Desk', 'Prof. Adewale Ogunleye (Ed.)', 'SkillVault Academic Press'],
    refs: [
      {
        title: 'Applying Cognitive Science to Classroom & Self-Directed Study',
        publisher: 'Learning Scientists',
        url: 'https://www.learningscientists.org/downloadable-materials',
        note: 'Research-backed guides on spaced practice, retrieval practice, elaboration, and interleaving.',
      },
      {
        title: 'MIT OpenCourseWare — Independent Study & Course Archives',
        publisher: 'Massachusetts Institute of Technology',
        url: 'https://ocw.mit.edu/',
        note: 'Open university syllabi, problem sets, and structured technical learning paths.',
      },
      {
        title: 'Purdue Online Writing Lab (OWL) — Academic & Technical Writing',
        publisher: 'Purdue University',
        url: 'https://owl.purdue.edu/',
        note: 'Authoritative guidance on research synthesis, structured essays, and clean citations.',
      },
      {
        title: 'Anki Spaced Repetition Documentation',
        publisher: 'Anki Manual',
        url: 'https://docs.ankiweb.net/',
        note: 'Technical principles behind active-recall flashcards and long-term memory retention.',
      },
    ],
    chapterPatterns: [
      (_topic, t1) => `Replacing Passive Re-Reading With ${t1}`,
      (_topic, _t1, t2) => `Structuring Syllabi, Notes, and Comprehension With ${t2}`,
      (_topic, _t1, _t2, t3) => `Active Recall, Retrieval Scheduling, and ${t3}`,
      (_topic, _t1, _t2, _t3, t4) => `Applied Problem Solving, Feedback Loops, and ${t4}`,
      () => `Managing Exam Pressure, Heavy Reading Loads, and Focus`,
      () => `Fixing False Fluency, Cramming, and Disorganized Notes`,
      () => `Turning Studied Material Into Durable Practical Skill`,
    ],
  },
  'communication-leadership-management': {
    code: 'I',
    name: 'Communication, Leadership & Management',
    coverImage: '/src/assets/images/cover_career_development_1796315019898.jpg',
    disclaimer: DISCLAIMERS.career,
    defaultPalette: 'charcoal',
    defaultTemplate: 'bold_headline',
    authors: ['SkillVault Leadership & Comms Lab', 'Femi Balogun & Editorial Desk', 'SkillVault Press'],
    refs: [
      {
        title: 'Plain Language Guidelines for Clear Professional Communication',
        publisher: 'PlainLanguage.gov',
        url: 'https://www.plainlanguage.gov/guidelines/',
        note: 'Practical structure for concise emails, executive briefs, policies, and reader-first writing.',
      },
      {
        title: 'Google re:Work — Guide to Effective Teams & Manager Feedback',
        publisher: 'Google re:Work',
        url: 'https://rework.withgoogle.com/',
        note: 'Empirical research on psychological safety, clear role expectations, and structured 1:1 check-ins.',
      },
      {
        title: 'Project Management Institute — Core Delivery Principles',
        publisher: 'PMI',
        url: 'https://www.pmi.org/',
        note: 'Scope clarity, stakeholder alignment, risk logs, and milestone governance.',
      },
      {
        title: 'Harvard Program on Negotiation — Principled Negotiation Basics',
        publisher: 'Harvard Law School PON',
        url: 'https://www.pon.harvard.edu/',
        note: 'Interest-based negotiation techniques, BATNA preparation, and fair agreement design.',
      },
    ],
    chapterPatterns: [
      (_topic, t1) => `Clarity Before Authority: Diagnosing Context With ${t1}`,
      (_topic, _t1, t2) => `Structuring Messages, Agendas, and Ownership Using ${t2}`,
      (_topic, _t1, _t2, t3) => `Running Constructive Conversations and ${t3}`,
      (_topic, _t1, _t2, _t3, t4) => `Accountability, Follow-Through, and ${t4}`,
      () => `Handling Disagreement, Defensive Reactions, and Ambiguity`,
      () => `Avoiding Micromanagement, Vague Requests, and Meeting Bloat`,
      () => `Building High-Trust Team Habits Over Time`,
    ],
  },
  'creative-skills-content-creation': {
    code: 'J',
    name: 'Creative Skills & Content Creation',
    coverImage: '/src/assets/images/cover_make_money_online_1796315020689.jpg',
    disclaimer: DISCLAIMERS.general,
    defaultPalette: 'gold',
    defaultTemplate: 'editorial_folio',
    authors: ['SkillVault Creative Studio', 'Zainab Musa & Editorial Press', 'SkillVault Press'],
    refs: [
      {
        title: 'YouTube Creator Academy & Channel Production Help',
        publisher: 'YouTube Help',
        url: 'https://support.google.com/youtube/',
        note: 'Technical workflow notes on retention pacing, audio clarity, thumbnails, and copyright safety.',
      },
      {
        title: 'Creative Commons Licensing Guide for Creators',
        publisher: 'Creative Commons',
        url: 'https://creativecommons.org/share-your-work/',
        note: 'Clear explanation of attribution, commercial rights, and safe media sourcing.',
      },
      {
        title: 'Web Content Accessibility & Contrast Standards (WCAG)',
        publisher: 'W3C WAI',
        url: 'https://www.w3.org/WAI/fundamentals/accessibility-intro/',
        note: 'Legible typography, color contrast, captioning, and inclusive visual layout principles.',
      },
      {
        title: 'Nielsen Norman Group — Digital Reading & Visual Hierarchy',
        publisher: 'NN/g',
        url: 'https://www.nngroup.com/',
        note: 'Research on scannable headlines, visual pacing, and reader comprehension online.',
      },
    ],
    chapterPatterns: [
      (_topic, t1) => `Finding a Clear Creative Direction and Setting Up ${t1}`,
      (_topic, _t1, t2) => `Developing Craft Fundamentals and Storytelling With ${t2}`,
      (_topic, _t1, _t2, t3) => `Building a Repeatable Production Pipeline Around ${t3}`,
      (_topic, _t1, _t2, _t3, t4) => `Editing, Polish, and Audience Packaging Using ${t4}`,
      () => `Publishing Consistently Without Sacrificing Originality`,
      () => `Overcoming Creative Blocks, Weak Hooks, and Burnout`,
      () => `Archiving Assets, Licensing Safely, and Growing an Audience`,
    ],
  },
  'lifestyle-organisation-practical-living': {
    code: 'K',
    name: 'Lifestyle, Personal Organisation & Practical Living',
    coverImage: '/src/assets/images/cover_personal_finance_1796315020382.jpg',
    disclaimer: DISCLAIMERS.general,
    defaultPalette: 'teal',
    defaultTemplate: 'minimal_studio',
    authors: ['SkillVault Practical Living Desk', 'Lara Ajayi & Editorial Team', 'SkillVault Press'],
    refs: [
      {
        title: 'Ready.gov — Household Preparedness & Essential Document Planning',
        publisher: 'U.S. Department of Homeland Security / Ready',
        url: 'https://www.ready.gov/',
        note: 'Practical checklists for household emergency kits, vital record backups, and contingency plans.',
      },
      {
        title: 'USDA / Nutrition.gov — Practical Meal Planning & Food Safety',
        publisher: 'Nutrition.gov',
        url: 'https://www.nutrition.gov/',
        note: 'Evidence-based guidance on balanced weekly meal prep, safe food storage, and grocery planning.',
      },
      {
        title: 'National Cyber Security Centre — Everyday Personal Digital Safety',
        publisher: 'NCSC UK',
        url: 'https://www.ncsc.gov.uk/section/information-for/individuals-families',
        note: 'Clear guidance on password managers, device backups, and household online security.',
      },
      {
        title: 'CDC Sleep & Daily Routine Health Basics',
        publisher: 'Centers for Disease Control and Prevention',
        url: 'https://www.cdc.gov/sleep/',
        note: 'Practical public health guidance on restorative sleep schedules and daily energy routines.',
      },
    ],
    chapterPatterns: [
      (_topic, t1) => `Clearing Friction in Daily Living With ${t1}`,
      (_topic, _t1, t2) => `Setting Up Simple Home and Digital Systems Using ${t2}`,
      (_topic, _t1, _t2, t3) => `Managing Weekly Routines, Purchases, and ${t3}`,
      (_topic, _t1, _t2, _t3, t4) => `Checklists, Safety Backups, and ${t4}`,
      () => `Coordinating Family, Travel, and Errands Smoothly`,
      () => `Fixing Clutter Relapses, Impulse Buying, and Overloaded Schedules`,
      () => `Seasonal Resets That Keep Life Calm and Predictable`,
    ],
  },
  'wealth-stories-billionaire-journeys': {
    code: 'L',
    name: 'Wealth Stories & Billionaire Journeys',
    coverImage: '/src/assets/images/cover_business_growth_1796315020818.jpg',
    disclaimer: DISCLAIMERS.wealth,
    defaultPalette: 'gold',
    defaultTemplate: 'editorial_folio',
    authors: ['SkillVault Wealth & Biography Desk', 'Adaora Nwosu & Business History Group', 'SkillVault Capital Research'],
    refs: [
      {
        title: 'SEC EDGAR Public Company Filings & Shareholder Letters',
        publisher: 'U.S. Securities and Exchange Commission',
        url: 'https://www.sec.gov/edgar/searchedgar/companysearch',
        note: 'Verified corporate histories, S-1 registration documents, capital structure milestones, and audited disclosures.',
      },
      {
        title: 'Berkshire Hathaway Annual Shareholder Letters (1977–Present)',
        publisher: 'Berkshire Hathaway Inc.',
        url: 'https://www.berkshirehathaway.com/letters/letters.html',
        note: 'Primary-source essays on capital allocation, competitive moats, compounding, and managerial discipline.',
      },
      {
        title: 'Harvard Business School — Business History & Entrepreneurship Archive',
        publisher: 'Harvard Business School',
        url: 'https://www.library.hbs.edu/find/databases/business-history',
        note: 'Historical analysis of industrial enterprises, founder governance transitions, and market scaling.',
      },
      {
        title: 'African Development Bank — Private Sector & Industrialization Reports',
        publisher: 'African Development Bank Group',
        url: 'https://www.afdb.org/en',
        note: 'Institutional context on manufacturing, supply-chain logistics, infrastructure, and regional market scale across Africa.',
      },
    ],
    chapterPatterns: [
      (_topic, t1) => `Early Foundations, Formative Context, and ${t1}`,
      (_topic, _t1, t2) => `First Breakthroughs: Turning ${t2} Into Tangible Momentum`,
      (_topic, _t1, _t2, t3) => `Scaling Through Inflection Points With ${t3}`,
      (_topic, _t1, _t2, _t3, t4) => `Capital Discipline, Reinvestment, and ${t4}`,
      () => `Navigating Crises, Critics, and Near-Failure Turning Points`,
      () => `Strategic Takeaways: Applying These Principles Without Survivorship Bias`,
      () => `30-Day Opportunity & Execution Blueprint for Everyday Builders`,
    ],
  },
};

function pickVariant<T>(list: T[], seed: number): T {
  return list[Math.abs(seed) % list.length];
}

function capitalize(str: string): string {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

export function buildBlueprintFromTopicSpec(spec: BookTopicSpec): GuideBlueprint {
  const meta = CATEGORY_META[spec.categorySlug] || CATEGORY_META['business-entrepreneurship'];
  const [t1, t2, t3, t4] = spec.tools;
  const seed = spec.guideNumber * 17;

  const isFree = Boolean(spec.isFree);
  const priceNgn = isFree ? 0 : spec.priceNgn ?? [3500, 4500, 5000, 6000, 7500][spec.guideNumber % 5];
  const priceUsd = isFree ? 0 : spec.priceUsd ?? Number((priceNgn / 1000 + 0.49).toFixed(2));
  const priceGbp = isFree ? 0 : spec.priceGbp ?? Number((priceUsd * 0.79).toFixed(2));

  const format: ProductFormat = spec.format || 'both';
  const coverPalette = spec.coverPalette || meta.defaultPalette;
  const coverTemplate = spec.coverTemplate || meta.defaultTemplate;
  const author = spec.author || pickVariant(meta.authors, spec.guideNumber);

  const chapterCount = spec.chapterTitles?.length
    ? spec.chapterTitles.length
    : spec.guideNumber % 3 === 0
      ? 6
      : 7;

  const chapterHeadings: string[] = spec.chapterTitles?.length
    ? spec.chapterTitles
    : meta.chapterPatterns.slice(0, chapterCount).map((fn) => fn(spec.topic, t1, t2, t3, t4));

  const introOpenings = [
    `Most people approaching ${spec.topic} run into the same frustrating gap: plenty of fragmented tips online, yet very little clear guidance on what to actually do first, what to measure, and how to avoid costly trial and error.`,
    `Whether you are working on ${spec.topic} for the first time or tightening an existing routine, clarity comes from breaking the work into concrete decisions rather than trying to master everything at once.`,
    `Practical competence in ${spec.topic} rarely requires expensive software or complicated theory. What makes the difference for ${spec.audience} is having an honest, step-by-step method that holds up during ordinary, busy weeks.`,
    `This edition on ${spec.topic} was written for ${spec.audience} who want straightforward explanations, real-world decision tables, and ready-to-use checklists instead of vague motivational slogans.`,
  ];

  const introSecondParas = [
    `Throughout ${spec.title}, you will work directly with four core tools and instruments—${t1}, ${t2}, ${t3}, and ${t4}—while learning how to spot and fix common failure points such as ${spec.mistakes[0].toLowerCase()} and ${spec.mistakes[1].toLowerCase()}.`,
    `Every section of ${spec.title} combines plain explanation with concrete verification criteria. Rather than rushing through features or isolated tricks, you will build step by step toward ${spec.outcomes[0].toLowerCase()} and ${spec.outcomes[1].toLowerCase()}.`,
    `Read ${spec.title} with a notepad or workspace open. Instead of trying to implement all stages in one sitting, test one adjustment per stage using ${t1} and ${t2}, verify the result on a small scale, and keep what proves reliable.`,
  ];

  const introduction = spec.customIntro || `${pickVariant(introOpenings, seed)}\n\n${pickVariant(introSecondParas, seed + 3)}`;

  const description = `${spec.subtitle}. Written specifically for ${spec.audience}, this edition examines ${spec.topic}, real-world trade-offs around ${t1} and ${t2}, historical lessons, and an actionable 30-day execution blueprint.`;

  const frameworkSteps = [
    { stage: 'Clarify Scope', detail: `Define measurable targets around ${t1} before committing resources.` },
    { stage: 'Build Core Asset', detail: `Assemble working structure with ${t2} and clear quality criteria.` },
    { stage: 'Execute & Verify', detail: `Run real-world cycles using ${t3} and inspect outputs against checklists.` },
    { stage: 'Refine & Maintain', detail: `Track ongoing performance via ${t4} and resolve friction early.` },
  ];

  const chapters = chapterHeadings.map((chTitle, idx) => {
    const chNum = idx + 1;
    const chSeed = seed + chNum * 31;
    const primaryTool = spec.tools[idx % 4];
    const secondaryTool = spec.tools[(idx + 1) % 4];
    const focusOutcome = spec.outcomes[idx % 4];
    const focusMistake = spec.mistakes[idx % 3];
    const override = spec.chapterNarratives?.[idx];

    const summaryAngles = [
      `How to structure ${chTitle.toLowerCase()} around ${primaryTool} with measurable checkpoints and realistic scope.`,
      `Practical mechanics for applying ${primaryTool} and ${secondaryTool} inside ${spec.topic} without unnecessary complexity.`,
      `Field rules, warning signs, and step-by-step execution standards for mastering ${chTitle.toLowerCase()}.`,
      `Moving from rough preparation to consistent results by pairing ${primaryTool} with honest quality review.`,
    ];

    const sec1ParaAOptions = [
      `When approaching "${chTitle}", the first priority is separating essential work from decorative busywork. For ${spec.audience}, progress depends heavily on getting ${primaryTool} right early: when inputs, boundaries, and expectations are written down plainly, downstream steps require far less rework. Start by identifying the exact decision this stage governs within ${spec.topic}—specifically how it supports ${focusOutcome.toLowerCase()}.`,
      `Strong performance in "${chTitle}" rests on clarity of sequence rather than speed alone. Before adjusting advanced settings or adding new commitments, look closely at how ${primaryTool} connects with ${secondaryTool} inside your everyday workflow. People who rush past this connection often spend twice as long later fixing avoidable mismatches that could have been spotted in ten minutes on paper.`,
      `To make "${chTitle}" actionable under real time and budget constraints, define what "finished and verified" looks like before you begin. Rather than judging effort by hours spent, measure tangible readiness around ${primaryTool}. Every clear artifact—whether a checklist, scope sheet, budget threshold, or quality rubric—reduces guesswork and creates momentum you can inspect calmly.`,
      `Inside ${spec.topic}, "${chTitle}" serves as a crucial bridge between planning and dependable execution. Pay special attention to the trade-offs between quality, turnaround time, and simplicity when deploying ${primaryTool}. A lightweight routine you actually repeat each week outperforms an overly intricate setup that gets abandoned as soon as your schedule becomes crowded.`,
    ];

    const sec1ParaBOptions = [
      `A useful way to diagnose your current baseline for ${chTitle.toLowerCase()} is to run a 20-minute friction audit using ${secondaryTool}. Write down the three points where tasks usually slow down, wait on unclear information, or generate unnecessary revisions. Once those bottlenecks are visible, tighten each handoff rule, set realistic minimums, and ensure every participant or stakeholder can verify what needs to happen next without guessing.`,
      `Notice how ${primaryTool} and ${secondaryTool} reinforce each other during this stage of ${spec.topic}. If ${primaryTool} captures the concrete targets and standards, ${secondaryTool} keeps daily execution honest by highlighting gaps before they affect outcomes. Keep your supporting notes concise—one structured page or spreadsheet tab is far easier to maintain accurately than scattered folders across five apps.`,
      `Real-world constraints matter here. Many guides assume unlimited time, dedicated assistants, or paid enterprise tools, whereas ${spec.audience} usually operate with tight schedules and lean budgets. Adapt ${primaryTool} cleanly to your current capacity: trim optional steps first, protect accuracy on core deliverables, and document simple pass/fail thresholds so quality stays steady even on hectic days.`,
    ];

    const sec2ParaAOptions = [
      `Turning concepts from "${chTitle}" into reliable practice starts with a controlled dry run. Pick one concrete task tied to ${focusOutcome.toLowerCase()}, walk it sequentially through ${primaryTool}, and note every point where instructions feel vague or slow. Fix those weak spots immediately inside your template or checklist before attempting larger batches, higher-stakes engagements, or faster turnaround targets.`,
      `Execution inside "${chTitle}" improves fastest when you standardize your review step right alongside production. After completing a draft or cycle using ${primaryTool}, pause for five minutes to inspect accuracy against ${secondaryTool}. Checking alignment while the context is fresh prevents cumulative errors, protects credibility, and steadily builds the practical judgment needed for harder scenarios in ${spec.topic}.`,
      `To apply "${chTitle}" consistently across changing weekly priorities, break the workflow into three explicit phases: preparation (gathering inputs into ${primaryTool}), active work (executing uninterrupted blocks), and closeout (logging lessons into ${secondaryTool}). Keeping preparation separate from active work eliminates constant context switching and makes complex parts of ${spec.topic} noticeably calmer to manage.`,
    ];

    const sec2ParaBOptions = [
      `Watch carefully for a common trap at this stage: ${focusMistake}. When that pattern appears, the fastest corrective move is to step back one checkpoint, simplify scope down to verifiable essentials, and confirm alignment using ${primaryTool} before adding new work. Treat unexpected snags as diagnostic signals showing exactly where a rule, template, or expectation needs sharpening.`,
      `Many readers underestimate how much durability comes from solving "${focusMistake}" early in ${spec.topic}. Instead of compensating with extra late-night hours, update your working protocol around ${secondaryTool} so the error becomes hard to repeat accidentally. Clear preventive rules save more energy over six months than any last-minute rescue effort.`,
      `Finally, evaluate "${chTitle}" against tangible evidence rather than mood. Ask whether another informed peer could inspect your work with ${primaryTool} and clearly confirm ${focusOutcome.toLowerCase()}. That external-clarity test keeps standards honest and prepares you smoothly for the next chapter of ${spec.title}.`,
    ];

    const tableRows = override?.tableRows || [
      [`Foundation & Setup (${primaryTool})`, 'Clear inputs, defined boundaries, zero guesswork', 'Rushing without written baseline criteria'],
      [`Active Execution (${secondaryTool})`, 'Focused step-by-step progress & tracked outputs', 'Multitasking and skipping verification steps'],
      [`Quality & Error Review`, `Catching issues like ${focusMistake.slice(0, 62)}`, 'Publishing or delivering without inspection'],
      [`Weekly Calibration`, `Updated notes feeding directly into ${focusOutcome.slice(0, 58)}`, 'Leaving lessons unrecorded between cycles'],
    ];

    const bulletPoints = [
      `Anchor ${chTitle.toLowerCase()} around concrete standards captured inside ${primaryTool}`,
      `Pair execution directly with ${secondaryTool} so progress stays measurable every week`,
      `Guard explicitly against ${focusMistake.toLowerCase()} during busy periods`,
      `Verify real progress through ${focusOutcome.toLowerCase()} before scaling volume`,
    ];

    const checklist = [
      `Set up and label your working copy of ${primaryTool} for this stage`,
      `Run one small, realistic test applying ${chTitle.toLowerCase()} end to end`,
      `Audit outputs against ${secondaryTool} and correct any gaps immediately`,
      `Record key edge cases and verify avoidance of: ${focusMistake}`,
    ];

    return {
      number: chNum,
      title: chTitle,
      summary: override?.summary || pickVariant(summaryAngles, chSeed),
      keyTakeaways: [
        `Use ${primaryTool} to establish clear, inspectable standards before accelerating output.`,
        `Combine ${secondaryTool} with scheduled review cycles to protect consistency.`,
        `Prevent ${focusMistake.toLowerCase()} by verifying deliverables on a small scale first.`,
      ],
      coreMechanism: override?.coreMechanism || pickVariant(sec1ParaAOptions, chSeed),
      implementationProtocol: override?.implementationProtocol || pickVariant(sec2ParaAOptions, chSeed + 1),
      extraParagraphs: override?.extraParagraphs || [
        pickVariant(sec1ParaBOptions, chSeed + 2),
        pickVariant(sec2ParaBOptions, chSeed + 3),
      ],
      bulletPoints,
      checklist,
      table: {
        headers: ['Stage / Component', 'Effective Standard', 'Common Pitfall to Avoid'],
        rows: tableRows,
      },
      callout: {
        title: override?.calloutTitle || `Practical Principle #${chNum}: Inspect Before Scaling`,
        body:
          override?.calloutBody ||
          `Within ${spec.topic}, small errors hidden inside ${primaryTool} compound rapidly when workload increases. Verify a single clean cycle on paper or screen before multiplying output.`,
      },
    };
  });

  const illustrativeCaseStudy = spec.customCaseStudy || {
    title: `Applied Walkthrough: Implementing ${capitalize(spec.topic)} in Four Focused Weeks`,
    context: `To illustrate how these principles work together without exaggerated claims, consider a realistic practice scenario involving someone representing ${spec.audience}. Starting with irregular results and scattered notes across disconnected files, the goal was to organize ${spec.topic} around simple, verifiable workflows using ${t1}, ${t2}, ${t3}, and ${t4}—without investing in expensive software suites or risky shortcuts.`,
    executionSteps: [
      `Week 1 — Baseline & Cleanup: Consolidated scattered rules into a clean working version of ${t1} and identified where ${spec.mistakes[0].toLowerCase()} had been slowing progress.`,
      `Week 2 — Pilot Cycle: Executed a single end-to-end cycle anchored by ${t2}, documenting each checkpoint and verifying quality before expanding workload.`,
      `Week 3 — Measurement & Tightening: Applied ${t3} to catch edge cases early and corrected workflow bottlenecks linked to ${spec.mistakes[1].toLowerCase()}.`,
      `Week 4 — Steady Operating Rhythm: Integrated ${t4} into a lightweight weekly review routine so standards remained stable alongside competing responsibilities.`,
    ],
    realisticOutcomes: `Within thirty days of disciplined execution (note: illustrative educational example rather than a guaranteed outcome), friction dropped markedly, turnaround predictability improved, and every core deliverable aligned cleanly with ${spec.outcomes[0].toLowerCase()}. The primary takeaway was that structured simplicity outperformed ambitious, unverified complexity.`,
  };

  const actionPlan30Days = [
    {
      week: 'Week 1: Audit & Setup',
      focus: `Establish your baseline around ${t1}`,
      tasks: [
        `Audit current gaps in ${spec.topic} and note recurring bottlenecks.`,
        `Create your clean template or workspace for ${t1}.`,
        `Define 2–3 clear success metrics linked to ${spec.outcomes[0].toLowerCase()}.`,
      ],
    },
    {
      week: 'Week 2: Small-Scale Pilot',
      focus: `Run first live cycle using ${t2}`,
      tasks: [
        `Complete one end-to-end sample or small engagement via ${t2}.`,
        `Check deliberately for signs of ${spec.mistakes[0].toLowerCase()}.`,
        `Refine instructions where any step caused hesitation or rework.`,
      ],
    },
    {
      week: 'Week 3: Verification & Quality Rules',
      focus: `Standardize review checkpoints with ${t3}`,
      tasks: [
        `Introduce ${t3} into your mid-cycle inspection habit.`,
        `Document clear pass/fail criteria supporting ${spec.outcomes[1].toLowerCase()}.`,
        `Eliminate unnecessary steps that add time without improving outcomes.`,
      ],
    },
    {
      week: 'Week 4: Review & Sustainable Rhythm',
      focus: `Lock in weekly cadence with ${t4}`,
      tasks: [
        `Conduct a full 30-day review using ${t4}.`,
        `Log adjustments addressing ${spec.mistakes[2].toLowerCase()}.`,
        `Plan next month's realistic targets based on measured capacity.`,
      ],
    },
  ];

  const conclusion = spec.customConclusion || `Lasting skill in ${spec.topic} is built through deliberate cycles of preparation, clean execution, honest inspection, and steady refinement. By centering your routine on tangible tools—${t1}, ${t2}, ${t3}, and ${t4}—and keeping clear guardrails against common pitfalls, you gain a dependable advantage that holds across changing tools and market conditions.\n\nRevisit individual chapter checklists whenever you take on a larger scope or notice old friction creeping back in. SkillVault editions are meant to serve as active desktop manuals: keep yours close to the work itself, test what you read on real problems, and build step by step.`;

  return {
    guideNumber: spec.guideNumber,
    slug: spec.slug,
    title: spec.title,
    subtitle: spec.subtitle,
    categorySlug: spec.categorySlug,
    categoryCode: meta.code,
    categoryName: meta.name,
    subcategory: spec.subcategory,
    productFormat: format,
    coverImage: meta.coverImage,
    coverPalette,
    coverTemplate,
    subcollection: spec.subcollection || 'classic',
    author,
    priceNgn,
    priceUsd,
    priceGbp,
    isFeatured: Boolean(spec.isFeatured),
    isFree,
    description,
    whatYouLearn: [...spec.outcomes],
    whoIsItFor: [
      capitalize(spec.audience),
      `Self-directed learners seeking clear, hype-free workflows on ${spec.topic}`,
      `Practitioners upgrading informal habits into documented systems using ${t1} and ${t2}`,
    ],
    disclaimer: meta.disclaimer,
    introduction,
    frameworkSteps,
    chapters,
    illustrativeCaseStudy,
    actionPlan30Days,
    conclusion,
    references: spec.customRefs?.length ? spec.customRefs : meta.refs,
  };
}
