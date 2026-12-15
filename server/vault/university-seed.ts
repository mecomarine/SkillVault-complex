import { db } from '../db.ts';

export function ensureUniversityCurriculumSeeded(): void {
  const existingUni = (db.prepare('SELECT COUNT(*) as cnt FROM universities').get() as { cnt: number }).cnt;
  if (existingUni > 0) return;

  const uniSeeds = [
    { slug: 'unilag', name: 'University of Lagos', short_name: 'UNILAG', country: 'Nigeria', is_official_verified: 0 },
    { slug: 'ui-ibadan', name: 'University of Ibadan', short_name: 'UI', country: 'Nigeria', is_official_verified: 0 },
    { slug: 'oau-ife', name: 'Obafemi Awolowo University', short_name: 'OAU', country: 'Nigeria', is_official_verified: 0 },
    { slug: 'ug-legon', name: 'University of Ghana', short_name: 'UG Legon', country: 'Ghana', is_official_verified: 0 },
    { slug: 'uon-nairobi', name: 'University of Nairobi', short_name: 'UoN', country: 'Kenya', is_official_verified: 0 },
    { slug: 'global-open-curriculum', name: 'Global Self-Paced University Track', short_name: 'Global Track', country: 'International', is_official_verified: 0 },
  ];

  const insertUni = db.prepare(`
    INSERT OR IGNORE INTO universities (slug, name, short_name, country, is_official_verified)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const u of uniSeeds) {
    insertUni.run(u.slug, u.name, u.short_name, u.country, u.is_official_verified);
  }

  const uniMap = new Map<string, number>(
    (db.prepare('SELECT id, slug FROM universities').all() as Array<{ id: number; slug: string }>).map((r) => [r.slug, r.id])
  );

  const courseSeeds = [
    {
      uniSlug: 'unilag',
      code: 'CSC 101',
      title: 'Introduction to Computing, AI Literacy & Digital Systems',
      faculty: 'Faculty of Science',
      department: 'Computer Science',
      academic_level: '100L / Year 1',
      semester: '1st',
      category_slug: 'artificial-intelligence-technology',
      notes: 'Curriculum Match for introductory computing, digital workflow, and prompt engineering foundations.',
    },
    {
      uniSlug: 'unilag',
      code: 'BUS 204',
      title: 'Principles of Entrepreneurship & Small Business Management',
      faculty: 'Faculty of Management Sciences',
      department: 'Business Administration',
      academic_level: '200L / Year 2',
      semester: '2nd',
      category_slug: 'business-entrepreneurship',
      notes: 'Curriculum Match covering customer discovery, unit economics, and operational execution.',
    },
    {
      uniSlug: 'ui-ibadan',
      code: 'ECO 202',
      title: 'Personal Finance, Budgeting & Applied Microeconomics',
      faculty: 'Faculty of Economics',
      department: 'Economics & Finance',
      academic_level: '200L / Year 2',
      semester: '2nd',
      category_slug: 'personal-finance-productivity',
      notes: 'Curriculum Match supporting household finance, cash-flow planning, and risk protection.',
    },
    {
      uniSlug: 'oau-ife',
      code: 'MKT 301',
      title: 'Digital Marketing, E-Commerce & Consumer Persuasion',
      faculty: 'Faculty of Administration',
      department: 'Management & Marketing',
      academic_level: '300L / Year 3',
      semester: '1st',
      category_slug: 'marketing-sales-ecommerce',
      notes: 'Curriculum Match covering conversion copywriting, storefront funnel analytics, and retention.',
    },
    {
      uniSlug: 'ug-legon',
      code: 'EDU 105',
      title: 'Academic Study Skills, Active Recall & Exam Mastery',
      faculty: 'School of Education',
      department: 'Educational Studies',
      academic_level: '100L / Year 1',
      semester: '1st',
      category_slug: 'education-learning-study-skills',
      notes: 'Curriculum Match for structured exam preparation, spaced repetition, and technical note-taking.',
    },
    {
      uniSlug: 'uon-nairobi',
      code: 'COM 310',
      title: 'Leadership Communication, Negotiation & Workplace Writing',
      faculty: 'Faculty of Arts & Social Sciences',
      department: 'Communication & Leadership',
      academic_level: '300L / Year 3',
      semester: '2nd',
      category_slug: 'communication-leadership-management',
      notes: 'Curriculum Match covering structured presentations, stakeholder writing, and conflict management.',
    },
    {
      uniSlug: 'global-open-curriculum',
      code: 'CAR 401',
      title: 'Final-Year Career Transition, CV Engineering & Freelancing',
      faculty: 'Career & Employability Centre',
      department: 'Professional Readiness',
      academic_level: '400L / Final Year',
      semester: '1st',
      category_slug: 'career-professional-development',
      notes: 'Curriculum Match for final-year graduates preparing technical CVs, interviews, and remote income.',
    },
    {
      uniSlug: 'global-open-curriculum',
      code: 'FRE 305',
      title: 'Remote Operations, Freelance Consulting & Digital Service Design',
      faculty: 'School of Digital Economy',
      department: 'Remote Work & Entrepreneurship',
      academic_level: '300L / Year 3',
      semester: 'Full Year',
      category_slug: 'make-money-online',
      notes: 'Curriculum Match covering freelance proposals, client retention, and remote delivery.',
    },
  ];

  const insertCourse = db.prepare(`
    INSERT OR IGNORE INTO courses (
      university_id, code, title, faculty, department, academic_level, semester, category_slug, is_official_verified
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
  `);

  for (const cs of courseSeeds) {
    const uid = uniMap.get(cs.uniSlug) || null;
    insertCourse.run(uid, cs.code, cs.title, cs.faculty, cs.department, cs.academic_level, cs.semester, cs.category_slug);
  }

  // Link top books from matching category cleanly into course_recommendations
  const courses = db.prepare('SELECT id, category_slug FROM courses').all() as Array<{ id: number; category_slug: string }>;
  const insertRec = db.prepare(`
    INSERT OR IGNORE INTO course_recommendations (course_id, product_id, match_type, notes, is_official_verified)
    VALUES (?, ?, 'curriculum_match', ?, 0)
  `);

  for (const c of courses) {
    const books = db
      .prepare(`
        SELECT id FROM products
        WHERE category_slug = ? AND publication_status = 'published' AND COALESCE(is_archived, 0) = 0
        ORDER BY is_featured DESC, guide_number ASC
        LIMIT 8
      `)
      .all(c.category_slug) as Array<{ id: number }>;

    for (const b of books) {
      insertRec.run(c.id, b.id, 'Recommended curriculum alignment (unverified by university registrar; admin may verify officially).');
    }
  }
}
