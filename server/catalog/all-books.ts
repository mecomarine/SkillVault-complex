import { ALL_50_GUIDES } from './index.ts';
import { buildBlueprintFromTopicSpec, type BookTopicSpec } from './authoring-engine.ts';
import type { GuideBlueprint } from './types.ts';
import { CAT_01_BUSINESS_SPECS } from './topics/cat-01-business.ts';
import { CAT_02_MAKE_MONEY_SPECS } from './topics/cat-02-make-money.ts';
import { CAT_03_TECH_AI_SPECS } from './topics/cat-03-tech-ai.ts';
import { CAT_04_MARKETING_SPECS } from './topics/cat-04-marketing.ts';
import { CAT_05_PERSONAL_DEV_SPECS } from './topics/cat-05-personal-dev.ts';
import { CAT_06_FINANCE_SPECS } from './topics/cat-06-finance.ts';
import { CAT_07_CAREER_SPECS } from './topics/cat-07-career.ts';
import { CAT_08_EDUCATION_SPECS } from './topics/cat-08-education.ts';
import { CAT_09_COMMUNICATION_SPECS } from './topics/cat-09-communication.ts';
import { CAT_10_CREATIVE_SPECS } from './topics/cat-10-creative.ts';
import { CAT_11_LIFESTYLE_SPECS } from './topics/cat-11-lifestyle.ts';
import { CAT_WEALTH_STORIES_SPECS } from './topics/cat-wealth-stories.ts';
import { MASTER_SERIES_SPECS } from './topics/master-series.ts';

/**
 * Duplicate guides identified in the original 50-guide audit:
 * - #40 "Building a Sustainable Financial Future" overlaps substantially with #34 "Building Long-Term Wealth"
 * - #47 "Becoming a High-Value Virtual Assistant" overlaps substantially with #3 "Virtual Assistant Mastery"
 * - #49 "Building a Successful Freelance Career" overlaps substantially with #2 "Freelancing for Beginners: Getting Your First International Client"
 */
export const DUPLICATE_SLUG_MERGE_MAP: Record<string, string> = {
  'building-a-sustainable-financial-future': 'building-long-term-wealth',
  'becoming-a-high-value-virtual-assistant': 'virtual-assistant-mastery',
  'building-a-successful-freelance-career': 'freelancing-for-beginners-international-clients',
};

const EXCLUDED_ORIGINAL_NUMBERS = new Set([40, 47, 49]);

interface RetainedAssignment {
  categorySlug: string;
  categoryCode: string;
  categoryName: string;
  subcategory: string;
  palette: string;
  template: string;
  author: string;
}

const CAT_INFO: Record<string, { code: string; name: string }> = {
  'business-entrepreneurship': { code: 'A', name: 'Business & Entrepreneurship' },
  'make-money-online': { code: 'B', name: 'Making Money, Freelancing & Remote Work' },
  'artificial-intelligence-technology': { code: 'C', name: 'Technology, AI & Digital Skills' },
  'marketing-sales-ecommerce': { code: 'D', name: 'Marketing, Sales & E-commerce' },
  'personal-development-productivity': { code: 'E', name: 'Personal Development & Productivity' },
  'personal-finance-productivity': { code: 'F', name: 'Finance, Budgeting & Financial Literacy' },
  'career-professional-development': { code: 'G', name: 'Career Development & Employment' },
  'education-learning-study-skills': { code: 'H', name: 'Education, Learning & Study Skills' },
  'communication-leadership-management': { code: 'I', name: 'Communication, Leadership & Management' },
  'creative-skills-content-creation': { code: 'J', name: 'Creative Skills & Content Creation' },
  'lifestyle-organisation-practical-living': { code: 'K', name: 'Lifestyle, Personal Organisation & Practical Living' },
  'wealth-stories-billionaire-journeys': { code: 'L', name: 'Wealth Stories & Billionaire Journeys' },
};

function assign(
  categorySlug: string,
  subcategory: string,
  palette: string,
  template: string,
  author: string
): RetainedAssignment {
  const info = CAT_INFO[categorySlug];
  return {
    categorySlug,
    categoryCode: info.code,
    categoryName: info.name,
    subcategory,
    palette,
    template,
    author,
  };
}

const RETAINED_REMAP: Record<number, RetainedAssignment> = {
  // Cat 1: Business & Entrepreneurship (5 retained + 95 new = 100)
  21: assign('business-entrepreneurship', 'Small Business Planning & Execution', 'gold', 'bold_headline', 'SkillVault Business Desk'),
  22: assign('business-entrepreneurship', 'Small Business Planning & Execution', 'navy', 'editorial_folio', 'Amina Bello & SkillVault Press'),
  28: assign('business-entrepreneurship', 'Revenue Models & Sustainable Scaling', 'emerald', 'modern_geometry', 'SkillVault Business Desk'),
  29: assign('business-entrepreneurship', 'Customer Operations & Retention', 'teal', 'minimal_studio', 'Tunde Adeyemi, Small Enterprise Series'),
  30: assign('business-entrepreneurship', 'Operations, Systems & Lean Automation', 'charcoal', 'editorial_folio', 'SkillVault Business Desk'),

  // Cat 2: Making Money, Freelancing & Remote Work (11 retained + 89 new = 100)
  1: assign('make-money-online', 'Zero-Capital Online Income Foundations', 'emerald', 'editorial_folio', 'SkillVault Remote Work Lab'),
  2: assign('make-money-online', 'Global Freelancing & Client Acquisition', 'navy', 'bold_headline', 'Chinedu Okafor & Editorial Team'),
  3: assign('make-money-online', 'Virtual Assistance & Executive Support', 'teal', 'modern_geometry', 'SkillVault Freelance Press'),
  4: assign('make-money-online', 'Virtual Assistance & Executive Support', 'charcoal', 'minimal_studio', 'SkillVault Remote Work Lab'),
  5: assign('make-money-online', 'AI-Assisted Freelance & Digital Services', 'gold', 'editorial_folio', 'SkillVault Remote Work Lab'),
  6: assign('make-money-online', 'Digital Products, Guides & Templates', 'navy', 'bold_headline', 'Chinedu Okafor & Editorial Team'),
  7: assign('make-money-online', 'Digital Products, Guides & Templates', 'emerald', 'minimal_studio', 'SkillVault Freelance Press'),
  10: assign('make-money-online', 'Cross-Border Payments & Emerging Markets', 'gold', 'editorial_folio', 'Chinedu Okafor & Editorial Team'),
  27: assign('make-money-online', 'Freelance Positioning & Personal Reputation', 'charcoal', 'modern_geometry', 'SkillVault Freelance Press'),
  43: assign('make-money-online', 'Remote Jobs & Distributed Careers', 'teal', 'editorial_folio', 'SkillVault Remote Work Lab'),
  50: assign('make-money-online', 'Global Freelancing & Client Acquisition', 'emerald', 'bold_headline', 'Chinedu Okafor & Editorial Team'),

  // Cat 3: Technology, AI & Digital Skills (12 retained + 88 new = 100)
  11: assign('artificial-intelligence-technology', 'AI Literacy & Practical Reasoning', 'navy', 'modern_geometry', 'SkillVault Technology Desk'),
  12: assign('artificial-intelligence-technology', 'Workplace AI & Prompt Craft', 'teal', 'editorial_folio', 'Kemi Adebayo, Applied Tech Press'),
  13: assign('artificial-intelligence-technology', 'AI App Prototyping & No-Code Builders', 'emerald', 'bold_headline', 'SkillVault Technology Desk'),
  14: assign('artificial-intelligence-technology', 'No-Code Automation & Workflows', 'charcoal', 'minimal_studio', 'Ibrahim Musa, Systems Series'),
  15: assign('artificial-intelligence-technology', 'Workplace AI & Prompt Craft', 'gold', 'modern_geometry', 'Kemi Adebayo, Applied Tech Press'),
  16: assign('artificial-intelligence-technology', 'AI App Prototyping & No-Code Builders', 'navy', 'minimal_studio', 'SkillVault Technology Desk'),
  17: assign('artificial-intelligence-technology', 'AI App Prototyping & No-Code Builders', 'emerald', 'editorial_folio', 'Ibrahim Musa, Systems Series'),
  18: assign('artificial-intelligence-technology', 'Workplace AI & Prompt Craft', 'teal', 'bold_headline', 'Kemi Adebayo, Applied Tech Press'),
  19: assign('artificial-intelligence-technology', 'AI App Prototyping & No-Code Builders', 'gold', 'editorial_folio', 'SkillVault Technology Desk'),
  20: assign('artificial-intelligence-technology', 'AI Literacy & Practical Reasoning', 'charcoal', 'modern_geometry', 'Ibrahim Musa, Systems Series'),
  38: assign('artificial-intelligence-technology', 'Web3, Blockchain Literacy & Digital Safety', 'navy', 'minimal_studio', 'SkillVault Technology Desk'),
  48: assign('artificial-intelligence-technology', 'Modern Digital Fluency & Cloud Collaboration', 'teal', 'editorial_folio', 'Kemi Adebayo, Applied Tech Press'),

  // Cat 4: Marketing, Sales & E-commerce (6 retained + 74 new = 80)
  8: assign('marketing-sales-ecommerce', 'Affiliate Partnerships & Creator Commerce', 'emerald', 'editorial_folio', 'SkillVault Growth & Commerce Desk'),
  9: assign('marketing-sales-ecommerce', 'Social Media & Organic Distribution', 'teal', 'modern_geometry', 'Ngozi Eze, Marketing Press'),
  23: assign('marketing-sales-ecommerce', 'Digital Channels & Campaign Strategy', 'navy', 'bold_headline', 'SkillVault Growth & Commerce Desk'),
  24: assign('marketing-sales-ecommerce', 'Direct Sales & Client Conversion', 'gold', 'editorial_folio', 'Ngozi Eze, Marketing Press'),
  25: assign('marketing-sales-ecommerce', 'E-commerce Storefronts & Fulfillment', 'charcoal', 'minimal_studio', 'SkillVault Growth & Commerce Desk'),
  26: assign('marketing-sales-ecommerce', 'E-commerce Storefronts & Fulfillment', 'emerald', 'modern_geometry', 'Ngozi Eze, Marketing Press'),

  // Cat 5: Personal Development & Productivity (2 retained + 78 new = 80)
  35: assign('personal-development-productivity', 'Time Blocking & Attention Mastery', 'teal', 'minimal_studio', 'SkillVault Practical Habits Desk'),
  36: assign('personal-development-productivity', 'Habit Architecture & Daily Consistency', 'emerald', 'editorial_folio', 'Zainab Lawal, Focus Series'),

  // Cat 6: Finance, Budgeting & Financial Literacy (6 retained + 64 new = 70)
  31: assign('personal-finance-productivity', 'Household Budgeting & Cash Control', 'gold', 'editorial_folio', 'SkillVault Financial Literacy Press'),
  32: assign('personal-finance-productivity', 'Household Budgeting & Cash Control', 'emerald', 'minimal_studio', 'Damilola Ogunleye, Money Series'),
  33: assign('personal-finance-productivity', 'Investing Fundamentals & Risk Control', 'navy', 'modern_geometry', 'SkillVault Financial Literacy Press'),
  34: assign('personal-finance-productivity', 'Investing Fundamentals & Risk Control', 'charcoal', 'bold_headline', 'Damilola Ogunleye, Money Series'),
  37: assign('personal-finance-productivity', 'Young Adult Finance & Debt Recovery', 'teal', 'editorial_folio', 'SkillVault Financial Literacy Press'),
  39: assign('personal-finance-productivity', 'Freelancer Taxes, Invoicing & Reserves', 'gold', 'minimal_studio', 'Damilola Ogunleye, Money Series'),

  // Cat 7: Career Development & Employment (3 retained + 67 new = 70)
  41: assign('career-professional-development', 'CVs, Portfolios & Job Applications', 'navy', 'editorial_folio', 'SkillVault Career Advisory'),
  42: assign('career-professional-development', 'LinkedIn & Proactive Job Search', 'teal', 'modern_geometry', 'Sadiq Abdullahi, Career Press'),
  44: assign('career-professional-development', 'Interview Preparation & Negotiation', 'emerald', 'bold_headline', 'SkillVault Career Advisory'),

  // Cat 9: Communication, Leadership & Management (2 retained + 48 new = 50)
  45: assign('communication-leadership-management', 'Clear Business Writing & Executive Briefs', 'charcoal', 'editorial_folio', 'SkillVault Leadership Press'),
  46: assign('communication-leadership-management', 'Team Management, Delegation & Feedback', 'navy', 'modern_geometry', 'Bola Martins, Management Series'),
};

const RETAINED_ORIGINAL_BLUEPRINTS: GuideBlueprint[] = ALL_50_GUIDES.filter(
  (g) => !EXCLUDED_ORIGINAL_NUMBERS.has(g.guideNumber)
).map((g) => {
  const mapped = RETAINED_REMAP[g.guideNumber];
  if (!mapped) {
    throw new Error(`Missing retained category remap for guideNumber ${g.guideNumber}`);
  }
  return {
    ...g,
    categorySlug: mapped.categorySlug,
    categoryCode: mapped.categoryCode,
    categoryName: mapped.categoryName,
    subcategory: mapped.subcategory,
    productFormat: 'both',
    coverPalette: mapped.palette,
    coverTemplate: mapped.template,
    subcollection: g.guideNumber % 4 === 0 ? 'workbook' : 'flagship',
    author: mapped.author,
  };
});

const ALL_NEW_TOPIC_SPECS: BookTopicSpec[] = [
  ...CAT_01_BUSINESS_SPECS,
  ...CAT_02_MAKE_MONEY_SPECS,
  ...CAT_03_TECH_AI_SPECS,
  ...CAT_04_MARKETING_SPECS,
  ...CAT_05_PERSONAL_DEV_SPECS,
  ...CAT_06_FINANCE_SPECS,
  ...CAT_07_CAREER_SPECS,
  ...CAT_08_EDUCATION_SPECS,
  ...CAT_09_COMMUNICATION_SPECS,
  ...CAT_10_CREATIVE_SPECS,
  ...CAT_11_LIFESTYLE_SPECS,
  ...CAT_WEALTH_STORIES_SPECS,
  ...MASTER_SERIES_SPECS,
];

const EXPANDED_BLUEPRINTS: GuideBlueprint[] = ALL_NEW_TOPIC_SPECS.map((spec) =>
  buildBlueprintFromTopicSpec(spec)
);

export const ALL_CATALOG_BOOKS: GuideBlueprint[] = [
  ...RETAINED_ORIGINAL_BLUEPRINTS,
  ...EXPANDED_BLUEPRINTS,
];
