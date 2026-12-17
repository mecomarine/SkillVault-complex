export type CurrencyCode =
  | 'NGN'
  | 'USD'
  | 'GBP'
  | 'EUR'
  | 'CAD'
  | 'AUD'
  | 'GHS'
  | 'ZAR'
  | 'KES'
  | 'TZS'
  | 'XOF';

export interface CurrencyMeta {
  code: CurrencyCode;
  symbol: string;
  locale: string;
  name: string;
  countryLabel: string;
  rateFromNgn: number;
}

export interface Category {
  id: number;
  slug: string;
  code: string;
  name: string;
  description: string;
  cover_image: string;
  sort_order: number;
  product_count?: number;
  subcategories?: Array<{ name: string; count: number }>;
}

export interface ChapterOutlineItem {
  number: number;
  title: string;
  summary: string;
  keyTakeaways: string[];
}

export interface ReferenceItem {
  title: string;
  publisher: string;
  url: string;
  note?: string;
}

export type ProductFormat = 'pdf_guide' | 'digital_book' | 'both';

export type QualityStatus =
  | 'Draft'
  | 'Needs Review'
  | 'Ready to Publish'
  | 'Published'
  | 'Missing File'
  | 'Failed Validation';

export interface QualityReport {
  wordCount: number;
  chapterCount: number;
  pdfOk: boolean;
  digitalOk: boolean;
  uniqueParagraphRatio: number;
  issues: string[];
  warnings: string[];
  checkedAt: string;
}

export interface Product {
  id: number;
  guide_number: number;
  slug: string;
  title: string;
  subtitle: string;
  tagline?: string;
  author?: string;
  category_slug: string;
  category_name: string;
  subcategory?: string;
  subcollection?: string;
  description: string;
  what_you_learn: string[];
  who_is_it_for: string[];
  chapters_outline: ChapterOutlineItem[];
  sample_preview_text: string;
  price_ngn: number;
  price_usd: number;
  price_gbp: number;
  currency: string;
  cover_image: string;
  cover_template?: string;
  cover_palette?: string;
  pdf_filename: string;
  pdf_size_bytes: number;
  pdf_page_count: number;
  pdf_verified: boolean;
  has_pdf?: boolean;
  has_digital?: boolean;
  has_file?: boolean;
  product_format: ProductFormat;
  digital_filename?: string;
  digital_reading_enabled: boolean;
  word_count: number;
  publication_status: 'published' | 'draft' | 'generating' | 'failed';
  quality_status?: QualityStatus;
  quality_report?: QualityReport;
  batch_number?: number;
  generation_status: 'completed' | 'generating' | 'pending' | 'failed';
  upload_status: 'uploaded' | 'pending' | 'failed';
  download_verified_at: string | null;
  is_featured: boolean;
  is_free: boolean;
  disclaimer: string;
  references_list: ReferenceItem[];
  rating_avg?: number;
  rating_count?: number;
  disk_exists?: boolean;
  disk_verified?: boolean;
  content_rights_status?: 'owned' | 'licensed' | 'public_domain' | 'pending_verification';
  publication_year?: number | null;
  edition?: string;
  course_tags?: string[];
  is_archived?: boolean;
  doc_uid?: string;
  folder_shelf?: string;
  processing_status?: 'pending' | 'text_extracted' | 'ocr_needed' | 'failed';
  is_scanned?: boolean;
  ocr_status?: string;
  vault_sha256?: string;
  purchases_count?: number;
  downloads_count?: number;
  search_match?: { pageNumber: number; chapterLabel: string; snippet: string };
  created_at: string;
  updated_at: string;
}

export type UserRole = 'customer' | 'affiliate' | 'authorized_admin' | 'super_admin' | 'admin';

export interface AuthUser {
  id: number;
  name: string;
  nickname?: string;
  email: string;
  role: UserRole;
  status: 'active' | 'suspended';
  preferred_currency: CurrencyCode;
  email_verified: boolean;
  publisher_approved?: boolean | number;
  publisher_commission_pct?: number | null;
  created_at: string;
}

export interface LibraryItem {
  access_id: number;
  product_id: number;
  order_id: number | null;
  granted_at: string;
  download_count: number;
  last_downloaded_at: string | null;
  is_saved: boolean;
  reading_progress_pct: number;
  product: Product;
}

export interface OrderRecord {
  id: number;
  order_number: string;
  user_id: number;
  user_name?: string;
  user_email?: string;
  product_id: number;
  product_title?: string;
  product_slug?: string;
  amount: number;
  currency: string;
  base_amount_ngn: number;
  discount_code: string | null;
  discount_amount: number;
  payment_provider: string;
  payment_reference: string;
  payment_status: 'pending' | 'completed' | 'failed' | 'abandoned' | 'refunded';
  referral_code: string | null;
  affiliate_id: number | null;
  subscription_plan_id?: number | null;
  verified_at: string | null;
  created_at: string;
}

export interface AffiliateProfile {
  id: number;
  user_id: number;
  referral_code: string;
  country: string;
  bank_name: string;
  account_number: string;
  account_name: string;
  status: 'active' | 'suspended';
  commission_pct: number;
  total_clicks: number;
  created_at: string;
}

export interface CommissionRecord {
  id: number;
  affiliate_id: number;
  order_id: number;
  order_number?: string;
  product_title?: string;
  buyer_email?: string;
  order_amount_ngn: number;
  commission_pct: number;
  commission_amount_ngn: number;
  status: 'pending' | 'approved' | 'paid' | 'rejected' | 'reversed';
  created_at: string;
}

export interface PayoutRequest {
  id: number;
  affiliate_id: number;
  affiliate_code?: string;
  user_name?: string;
  user_email?: string;
  withdrawal_ref?: string;
  amount_ngn: number;
  fee_ngn?: number;
  fee_pct?: number;
  net_amount_ngn?: number;
  manual_payment_ref?: string;
  payout_mode?: 'manual_transfer' | 'paystack_transfer';
  bank_details: {
    bank_name: string;
    account_number: string;
    account_name: string;
    country: string;
  };
  status: 'pending' | 'approved' | 'paid' | 'rejected';
  admin_note: string | null;
  created_at: string;
  processed_at: string | null;
}

export interface GenerationJob {
  id: number;
  product_id: number | null;
  title: string;
  category_slug: string;
  topic: string;
  stage: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  progress_pct: number;
  research_notes: string | null;
  outline_json: string | null;
  error_message: string | null;
  pdf_filename: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportTicket {
  id: number;
  user_id: number | null;
  name: string;
  email: string;
  subject: string;
  category: 'download' | 'purchase' | 'affiliate' | 'general';
  message: string;
  status: 'open' | 'resolved';
  admin_reply: string | null;
  created_at: string;
}

export interface ReviewItem {
  id: number;
  product_id: number;
  user_id: number;
  user_name: string;
  rating: number;
  comment: string;
  verified_purchase: boolean;
  created_at: string;
}

export interface PlatformPublicSettings {
  brand_name: string;
  tagline: string;
  motto_heading?: string;
  motto_subheading?: string;
  default_currency: CurrencyCode;
  supported_currencies: CurrencyCode[];
  currency_rates: Record<CurrencyCode, number>;
  hero_headline: string;
  hero_subheadline: string;
  affiliate_commission_pct?: number;
  platform_share_pct?: number;
  paystack_enabled: boolean;
  paystack_public_key: string;
  paystack_mode?: 'test' | 'live';
}

export interface CatalogCounts {
  total: number;
  published: number;
  pdfGuides: number;
  digitalBooks: number;
  pdfOnlyCount?: number;
  digitalOnlyCount?: number;
  bothFormatsCount?: number;
  awaitingReview?: number;
  missingFilesCount: number;
  plannedLibraryTarget: number;
  standaloneDocuments?: number;
}

export interface DownloadHistoryItem {
  id: number;
  access_method: string;
  created_at: string;
  product_id: number;
  product_slug: string;
  product_title: string;
  pdf_filename?: string;
  category_name?: string;
}

export interface PaginatedProductsResponse {
  products: Product[];
  items: Product[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface CatalogBatchRecord {
  batch_number: number;
  title: string;
  target_count: number;
  completed_count: number;
  failed_count: number;
  status: string;
  started_at?: string | null;
  completed_at?: string | null;
}

export interface DigitalChapterContent {
  number: number;
  title: string;
  summary: string;
  paragraphs: string[];
  sections?: Array<{ id: string; heading: string; paragraphs: string[] }>;
  checklist?: string[];
  keyTakeaways?: string[];
}

export interface DigitalBookPackage {
  epigraph?: string;
  wordCount: number;
  readingMinutes: number;
  introduction?: string;
  whatYouLearn?: string[];
  whoIsItFor?: string[];
  chapters: DigitalChapterContent[];
  illustrativeCaseStudy?: {
    title: string;
    context: string;
    executionSteps: string[];
    realisticOutcomes: string;
  };
  actionPlan30Days?: Array<{
    week: string;
    focus: string;
    tasks: string[];
  }>;
  conclusion?: string;
  references?: ReferenceItem[];
}

export interface DigitalBookmarkItem {
  id: number;
  product_slug: string;
  chapter_index: number;
  section_id: string;
  note: string;
  excerpt: string;
  created_at: string;
}

export interface ReaderPreferences {
  theme: 'light' | 'sepia' | 'dark';
  font_size: number;
  line_height: number;
}

export interface VaultSummaryStats {
  totalDocuments: number;
  publishedDocuments: number;
  archivedDocuments: number;
  failedDocuments: number;
  missingDocuments: number;
  duplicateDocuments: number;
  extractedTextCount: number;
  ocrNeededCount: number;
  totalVaultBytes: number;
  totalLegacyPdfBytes: number;
  totalStorageUsedBytes: number;
  diskFreeBytes: number | null;
  diskTotalBytes: number | null;
  lastBackupAt: string | null;
  lastExportAt: string | null;
  shelfBreakdown: Array<{ shelf: string; count: number; totalBytes: number }>;
}

export interface VaultDocumentRecord {
  id: number;
  doc_uid: string;
  product_id: number;
  slug: string;
  title: string;
  author: string;
  category_slug: string;
  category_name: string;
  subcategory: string;
  product_format: ProductFormat;
  publication_status: string;
  cover_image: string;
  edition?: string;
  publication_year?: number | null;
  course_tags?: string;
  academic_level?: string;
  course_subject?: string;
  is_free: number | boolean;
  price_ngn: number;
  folder_shelf: string;
  original_filename: string;
  vault_relative_path: string;
  legacy_relative_path: string;
  file_size_bytes: number;
  page_count: number;
  sha256: string;
  processing_status: 'pending' | 'text_extracted' | 'ocr_needed' | 'failed';
  extraction_method: string;
  extracted_title: string;
  extracted_author: string;
  extracted_year: number | null;
  is_scanned: number | boolean;
  ocr_status: string;
  content_rights_status: 'owned' | 'licensed' | 'public_domain' | 'pending_verification';
  is_archived: number | boolean;
  is_missing: number | boolean;
  duplicate_of_doc_id: number | null;
  extracted_pages_count: number;
  version_count: number;
  provider_name?: string;
  provider_type?: string;
  updated_at: string;
}

export interface StorageProviderItem {
  id: number;
  name: string;
  provider_type: 'local_vault' | 'secondary_local' | 's3_compatible' | 'r2_bucket';
  root_path_or_bucket: string;
  endpoint_url: string;
  region: string;
  env_secret_prefix: string;
  is_active: boolean;
  is_default: boolean;
  status: string;
  last_verified_at: string | null;
  created_at: string;
}

export interface ExportVolumeInfo {
  partNumber: number;
  filename: string;
  archivePath: string;
  sizeBytes: number;
  sha256: string;
  entryCount?: number;
  fileCount?: number;
}

export interface ExportJobItem {
  id: number;
  job_uid: string;
  scope: 'complete_library' | 'single_document' | 'category' | 'selected_documents';
  status: 'pending' | 'running' | 'completed' | 'failed';
  total_items?: number;
  processed_items?: number;
  total_files?: number;
  processed_files?: number;
  progress_pct: number;
  archive_path?: string;
  total_bytes?: number;
  total_size_bytes?: number;
  checksum_sha256?: string;
  manifest_sha256?: string;
  volume_count: number;
  volumes: ExportVolumeInfo[];
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface BackupJobItem {
  id: number;
  backup_uid: string;
  backup_type: 'manual' | 'scheduled' | 'pre_restore';
  schedule_tier: string;
  status: 'running' | 'completed' | 'failed' | 'restored';
  archive_path: string;
  total_bytes: number;
  checksum_sha256: string;
  files_count: number;
  db_included: number | boolean;
  integrity_verified: number | boolean;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface MigrationJobItem {
  id: number;
  migration_uid: string;
  source_provider_id: number;
  target_provider_id: number;
  status: 'running' | 'completed' | 'completed_with_errors' | 'failed';
  total_files: number;
  migrated_files: number;
  verified_files: number;
  failed_files: number;
  total_bytes: number;
  report_json: string;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

export type StudyMode =
  | 'summary'
  | 'explain'
  | 'notes'
  | 'practice_questions'
  | 'mcq'
  | 'flashcards'
  | 'step_by_step'
  | 'study_guide'
  | 'exam_prep'
  | 'ask';

export interface StudyAssistantResult {
  mode: StudyMode;
  bookTitle: string;
  docUid: string;
  extractionMethod: string;
  documentGroundedAnswer: string;
  keyPoints: string[];
  citations: Array<{ pageNumber?: number; chapterLabel: string; quoteExcerpt: string }>;
  quizItems?: Array<{
    question: string;
    options?: string[];
    correctAnswer: string;
    explanation: string;
    citation?: string;
  }>;
  flashcards?: Array<{ front: string; back: string; citation?: string }>;
  generalKnowledgeSupplement: string;
  remainingDailyUses: number;
}

export interface UniversityItem {
  id: number;
  name: string;
  short_name: string;
  country: string;
  is_official_verified: boolean;
}

export interface CourseItem {
  id: number;
  university_id: number | null;
  university_name?: string;
  university_short?: string;
  university_country?: string;
  code: string;
  title: string;
  faculty: string;
  department: string;
  academic_level: string;
  semester: string;
  category_slug: string;
  is_official_verified: boolean;
  match_type?: string;
}

export interface TextSearchMatch {
  pageNumber: number;
  chapterLabel: string;
  snippet: string;
}

export interface ContentReportItem {
  id: number;
  user_id: number | null;
  product_id: number;
  product_title: string;
  product_slug: string;
  reporter_name?: string;
  reporter_email?: string;
  reason: string;
  details: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  admin_notes: string;
  created_at: string;
  resolved_at: string | null;
}

export interface AuditLogItem {
  id: number;
  actor_user_id: number | null;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string;
  details_json: string;
  ip_address: string;
  created_at: string;
}

export interface SubscriptionPlan {
  id: number;
  slug: string;
  name: string;
  description: string;
  interval: 'monthly' | 'annual';
  price_ngn: number;
  price_usd: number;
  price_gbp: number;
  paystack_plan_code: string;
  is_active: boolean;
}

export interface UserSubscription {
  id: number;
  user_id: number;
  plan_id: number;
  plan_slug?: string;
  plan_name?: string;
  plan_interval?: 'monthly' | 'annual';
  price_ngn?: number;
  paystack_subscription_code?: string;
  paystack_customer_code?: string;
  payment_reference: string;
  status: 'active' | 'cancelled' | 'expired' | 'past_due';
  current_period_start: string;
  current_period_end: string;
  auto_renew: number | boolean;
  created_at: string;
}

export interface FinancialSummary {
  grossRevenueNgn: number;
  totalPlatformShareNgn: number;
  totalAffiliateCommissionsNgn: number;
  outstandingAffiliateLiabilitiesNgn: number;
  totalWithdrawalsPaidNgn: number;
  withdrawalFeeIncomeNgn: number;
  refundsTotalNgn: number;
  refundsCount: number;
  failedOrdersCount: number;
  activeSubscriptionsCount: number;
  platformSharePct: number;
  affiliateCommissionPct: number;
  withdrawalFeePct: number;
  withdrawalFeeFlatNgn: number;
  minPayoutNgn: number;
  paystackConfig: {
    mode: 'test' | 'live';
    liveConfirmed: boolean;
    configured: boolean;
    businessMode: 'starter_manual' | 'registered_automated';
    transfersEnabled: boolean;
    warning?: string;
  };
}

export interface CloudflareQuotaStatus {
  d1Database: {
    currentBytes: number;
    freeLimitBytes: number;
    usagePct: number;
  };
  vaultStorage: {
    currentBytes: number;
    totalDocuments: number;
  };
  pagesLimits: {
    maxSingleStaticAssetBytes: number;
    largestPdfBytes: number;
    largestPdfTitle: string;
    workerFreeRequestsPerDay: number;
  };
  warnings: Array<{ level: 'info' | 'warning'; title: string; message: string }>;
}

export interface AdminPdfItem {
  id: number;
  guide_number: number;
  slug: string;
  title: string;
  subtitle: string;
  author: string;
  description: string;
  category_slug: string;
  category_name: string;
  cover_image: string;
  cover_template?: string;
  cover_palette?: string;
  pdf_filename: string;
  pdf_size_bytes: number;
  pdf_page_count: number;
  pdf_sha256: string;
  pdf_verified: number | boolean;
  publication_status: 'published' | 'draft';
  is_featured: number | boolean;
  is_free: number | boolean;
  price_ngn: number;
  price_usd: number;
  price_gbp: number;
  deleted_at: string | null;
  deleted_by: string;
  deleted_reason: string;
  created_at: string;
  updated_at: string;
  doc_uid: string;
  document_id: number | null;
  folder_shelf: string;
  purchases_count: number;
  downloads_count: number;
  version_count: number;
}

export interface PdfVersionItem {
  id: number;
  document_id: number;
  version_number: number;
  original_filename: string;
  vault_relative_path: string;
  file_size_bytes: number;
  sha256: string;
  change_note: string;
  created_by: string;
  created_at: string;
  has_archive_file: boolean;
}

export interface ManagedDocumentItem {
  id: number;
  doc_uid: string;
  title: string;
  description: string;
  category_slug: string;
  file_format: 'pdf' | 'docx' | 'doc' | 'txt' | 'md' | 'json';
  mime_type: string;
  original_filename: string;
  storage_rel_path: string;
  editable_text_content: string;
  can_edit_inline: number | boolean;
  file_size_bytes: number;
  sha256: string;
  publication_status: 'published' | 'draft';
  is_deleted: number | boolean;
  deleted_at: string | null;
  deleted_by: string;
  version_count?: number;
  created_at: string;
  updated_at: string;
}

export interface ManagedDocumentVersionItem {
  id: number;
  managed_document_id: number;
  version_number: number;
  original_filename: string;
  archive_rel_path: string;
  file_size_bytes: number;
  sha256: string;
  change_note: string;
  created_by: string;
  created_at: string;
}

export interface BackupTestReport {
  ok: boolean;
  backupUid: string;
  testedAt: string;
  verifiedFiles: number;
  checksumMismatches: number;
  missingManifestFiles: number;
  sqliteIntegrity: string;
  dbRowCounts: Record<string, number>;
  samplePdfsChecked: number;
  samplePdfsValid: number;
  error?: string;
}

export interface BackupStatusOverview {
  scheduleTier: string;
  lastBackupAt: string | null;
  lastBackupUid: string | null;
  lastBackupFilesCount: number;
  lastBackupSizeBytes: number;
  lastBackupVerified: boolean;
  lastBackupEncrypted: boolean;
  encryptionEnabledInEnv: boolean;
  overdueWarning: boolean;
  lastRestorationTestAt: string | null;
  lastRestorationTestStatus: 'never_run' | 'passed' | 'failed';
  lastRestorationTestSummary: BackupTestReport | null;
  alerts: Array<{ level: 'warning' | 'error' | 'info'; message: string }>;
}

