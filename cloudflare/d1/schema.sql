-- SkillVault Production Schema for Cloudflare D1 (SQLite)
-- Apply via: npx wrangler d1 execute skillvault-db --remote --file=cloudflare/d1/schema.sql

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  nickname TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer',
  status TEXT NOT NULL DEFAULT 'active',
  preferred_currency TEXT NOT NULL DEFAULT 'NGN',
  email_verified INTEGER NOT NULL DEFAULT 1,
  reset_token_hash TEXT,
  reset_token_expires_at TEXT,
  reader_prefs_json TEXT NOT NULL DEFAULT '{"theme":"light","font_size":18,"line_height":1.75}',
  firebase_uid TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  cover_image TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_number INTEGER NOT NULL DEFAULT 0,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  tagline TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT 'SkillVault Editorial Team',
  category_slug TEXT NOT NULL,
  category_name TEXT NOT NULL,
  subcategory TEXT NOT NULL DEFAULT 'General',
  subcollection TEXT NOT NULL DEFAULT 'classic',
  description TEXT NOT NULL,
  what_you_learn TEXT NOT NULL DEFAULT '[]',
  who_is_it_for TEXT NOT NULL DEFAULT '[]',
  chapters_outline TEXT NOT NULL DEFAULT '[]',
  sample_preview_text TEXT NOT NULL DEFAULT '',
  price_ngn REAL NOT NULL DEFAULT 5000,
  price_usd REAL NOT NULL DEFAULT 5,
  price_gbp REAL NOT NULL DEFAULT 4,
  currency TEXT NOT NULL DEFAULT 'NGN',
  cover_image TEXT NOT NULL,
  cover_template TEXT NOT NULL DEFAULT 'editorial_folio',
  cover_palette TEXT NOT NULL DEFAULT 'emerald',
  pdf_filename TEXT NOT NULL DEFAULT '',
  pdf_storage_path TEXT NOT NULL DEFAULT '',
  pdf_size_bytes INTEGER NOT NULL DEFAULT 0,
  pdf_page_count INTEGER NOT NULL DEFAULT 0,
  pdf_sha256 TEXT NOT NULL DEFAULT '',
  pdf_verified INTEGER NOT NULL DEFAULT 0,
  product_format TEXT NOT NULL DEFAULT 'both',
  digital_content_json TEXT NOT NULL DEFAULT '',
  digital_filename TEXT NOT NULL DEFAULT '',
  digital_reading_enabled INTEGER NOT NULL DEFAULT 1,
  word_count INTEGER NOT NULL DEFAULT 0,
  publication_status TEXT NOT NULL DEFAULT 'draft',
  generation_status TEXT NOT NULL DEFAULT 'pending',
  upload_status TEXT NOT NULL DEFAULT 'pending',
  quality_status TEXT NOT NULL DEFAULT 'Draft',
  quality_report_json TEXT NOT NULL DEFAULT '{}',
  batch_number INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL DEFAULT '',
  content_rights_status TEXT NOT NULL DEFAULT 'owned',
  publication_year INTEGER,
  edition TEXT NOT NULL DEFAULT '1st Edition',
  course_tags TEXT NOT NULL DEFAULT '[]',
  is_archived INTEGER NOT NULL DEFAULT 0,
  download_verified_at TEXT,
  is_featured INTEGER NOT NULL DEFAULT 0,
  is_free INTEGER NOT NULL DEFAULT 0,
  disclaimer TEXT NOT NULL DEFAULT '',
  references_json TEXT NOT NULL DEFAULT '[]',
  deleted_at TEXT,
  deleted_by TEXT NOT NULL DEFAULT '',
  deleted_reason TEXT NOT NULL DEFAULT '',
  publisher_user_id INTEGER,
  publisher_status TEXT NOT NULL DEFAULT 'approved',
  firebase_storage_path TEXT NOT NULL DEFAULT '',
  firebase_download_url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  subscription_plan_id INTEGER,
  amount REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'NGN',
  base_amount_ngn REAL NOT NULL,
  discount_code TEXT,
  discount_amount REAL NOT NULL DEFAULT 0,
  payment_provider TEXT NOT NULL DEFAULT 'paystack',
  payment_reference TEXT NOT NULL UNIQUE,
  payment_status TEXT NOT NULL DEFAULT 'pending',
  referral_code TEXT,
  affiliate_id INTEGER,
  verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS library_access (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  order_id INTEGER,
  granted_at TEXT NOT NULL DEFAULT (datetime('now')),
  download_count INTEGER NOT NULL DEFAULT 0,
  last_downloaded_at TEXT,
  is_saved INTEGER NOT NULL DEFAULT 0,
  reading_progress_pct INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, product_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS saved_products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, product_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS affiliates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE,
  referral_code TEXT NOT NULL UNIQUE,
  country TEXT NOT NULL DEFAULT 'Nigeria',
  bank_name TEXT NOT NULL DEFAULT '',
  account_number TEXT NOT NULL DEFAULT '',
  account_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  custom_commission_pct REAL,
  total_clicks INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS referral_clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  affiliate_id INTEGER NOT NULL,
  referral_code TEXT NOT NULL,
  visitor_token TEXT NOT NULL,
  product_slug TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (affiliate_id) REFERENCES affiliates(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS affiliate_commissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  affiliate_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL UNIQUE,
  buyer_user_id INTEGER NOT NULL,
  order_amount_ngn REAL NOT NULL,
  commission_pct REAL NOT NULL,
  commission_amount_ngn REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (affiliate_id) REFERENCES affiliates(id) ON DELETE CASCADE,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payout_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  affiliate_id INTEGER NOT NULL,
  amount_ngn REAL NOT NULL,
  fee_ngn REAL NOT NULL DEFAULT 0,
  net_amount_ngn REAL NOT NULL DEFAULT 0,
  fee_pct REAL NOT NULL DEFAULT 0,
  withdrawal_ref TEXT NOT NULL DEFAULT '',
  payout_mode TEXT NOT NULL DEFAULT 'manual',
  manual_payment_ref TEXT NOT NULL DEFAULT '',
  bank_details_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  admin_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  processed_at TEXT,
  FOREIGN KEY (affiliate_id) REFERENCES affiliates(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS discounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  discount_pct REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  max_uses INTEGER NOT NULL DEFAULT 1000,
  uses_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
  comment TEXT NOT NULL,
  verified_purchase INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(product_id, user_id),
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  admin_reply TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS reading_progress (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  product_slug TEXT NOT NULL,
  current_page INTEGER NOT NULL DEFAULT 1,
  total_pages INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'reading',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, product_slug),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS digital_bookmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  product_slug TEXT NOT NULL,
  chapter_index INTEGER NOT NULL DEFAULT 0,
  section_id TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS storage_providers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  provider_type TEXT NOT NULL DEFAULT 'firebase_storage',
  root_path_or_bucket TEXT NOT NULL,
  endpoint_url TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT 'auto',
  env_secret_prefix TEXT NOT NULL DEFAULT 'FIREBASE',
  is_active INTEGER NOT NULL DEFAULT 1,
  is_default INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  last_verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_uid TEXT NOT NULL UNIQUE,
  product_id INTEGER UNIQUE,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/pdf',
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  page_count INTEGER NOT NULL DEFAULT 0,
  folder_shelf TEXT NOT NULL DEFAULT 'General_Knowledge',
  vault_relative_path TEXT NOT NULL DEFAULT '',
  legacy_storage_path TEXT NOT NULL DEFAULT '',
  storage_provider_id INTEGER,
  cover_relative_path TEXT NOT NULL DEFAULT '',
  preview_relative_path TEXT NOT NULL DEFAULT '',
  extracted_text_relative_path TEXT NOT NULL DEFAULT '',
  processing_status TEXT NOT NULL DEFAULT 'pending',
  extraction_method TEXT NOT NULL DEFAULT 'none',
  extracted_title TEXT NOT NULL DEFAULT '',
  extracted_author TEXT NOT NULL DEFAULT '',
  extracted_year INTEGER,
  is_scanned INTEGER NOT NULL DEFAULT 0,
  ocr_status TEXT NOT NULL DEFAULT 'not_needed',
  content_rights_status TEXT NOT NULL DEFAULT 'owned',
  academic_level TEXT NOT NULL DEFAULT '',
  course_subject TEXT NOT NULL DEFAULT '',
  duplicate_of_doc_id INTEGER,
  is_archived INTEGER NOT NULL DEFAULT 0,
  is_missing INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  deleted_by TEXT NOT NULL DEFAULT '',
  deleted_reason TEXT NOT NULL DEFAULT '',
  last_verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS extracted_text (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL,
  product_id INTEGER,
  page_number INTEGER NOT NULL,
  chapter_label TEXT NOT NULL DEFAULT '',
  text_content TEXT NOT NULL DEFAULT '',
  word_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(document_id, page_number),
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS universities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'Nigeria',
  is_official_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  university_id INTEGER,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  faculty TEXT NOT NULL,
  department TEXT NOT NULL,
  academic_level TEXT NOT NULL DEFAULT '100L',
  semester TEXT NOT NULL DEFAULT '1st',
  category_slug TEXT NOT NULL,
  is_official_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(university_id, code)
);

CREATE TABLE IF NOT EXISTS course_recommendations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  match_type TEXT NOT NULL DEFAULT 'curriculum_match',
  notes TEXT NOT NULL DEFAULT '',
  is_official_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(course_id, product_id)
);

CREATE TABLE IF NOT EXISTS reading_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  last_action TEXT NOT NULL DEFAULT 'viewed',
  last_page INTEGER NOT NULL DEFAULT 1,
  viewed_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, product_id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER,
  actor_role TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ledger_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'NGN',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tx_ref TEXT NOT NULL,
  account_code TEXT NOT NULL,
  entry_type TEXT NOT NULL,
  amount_ngn REAL NOT NULL,
  affiliate_id INTEGER,
  order_id INTEGER,
  payout_id INTEGER,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  event_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  reference TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'processed',
  payload_hash TEXT NOT NULL DEFAULT '',
  processed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS refunds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  refund_uid TEXT NOT NULL UNIQUE,
  order_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  amount_ngn REAL NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  provider_refund_ref TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'completed',
  affiliate_commission_reversed INTEGER NOT NULL DEFAULT 0,
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS subscription_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  interval TEXT NOT NULL DEFAULT 'monthly',
  price_ngn REAL NOT NULL,
  price_usd REAL NOT NULL,
  price_gbp REAL NOT NULL,
  paystack_plan_code TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  plan_id INTEGER NOT NULL,
  paystack_subscription_code TEXT NOT NULL DEFAULT '',
  paystack_customer_code TEXT NOT NULL DEFAULT '',
  payment_reference TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',
  current_period_start TEXT NOT NULL DEFAULT (datetime('now')),
  current_period_end TEXT NOT NULL,
  auto_renew INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS document_access_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  product_id INTEGER NOT NULL,
  access_method TEXT NOT NULL DEFAULT 'signed_pdf',
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS catalog_batches (
  batch_number INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  start_index INTEGER NOT NULL,
  end_index INTEGER NOT NULL,
  total_books INTEGER NOT NULL DEFAULT 0,
  completed_books INTEGER NOT NULL DEFAULT 0,
  failed_books INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  last_completed_slug TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS generation_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER,
  title TEXT NOT NULL,
  category_slug TEXT NOT NULL,
  topic TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'queued',
  status TEXT NOT NULL DEFAULT 'pending',
  progress_pct INTEGER NOT NULL DEFAULT 0,
  research_notes TEXT,
  outline_json TEXT,
  error_message TEXT,
  pdf_filename TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS authors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  bio TEXT NOT NULL DEFAULT '',
  credentials TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS document_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL,
  version_number INTEGER NOT NULL DEFAULT 1,
  original_filename TEXT NOT NULL,
  vault_relative_path TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  change_note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS storage_objects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL,
  provider_id INTEGER NOT NULL,
  object_key TEXT NOT NULL,
  object_kind TEXT NOT NULL DEFAULT 'pdf',
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'pending',
  last_verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(document_id, provider_id, object_kind),
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
  FOREIGN KEY (provider_id) REFERENCES storage_providers(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS document_processing_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER,
  product_id INTEGER,
  job_type TEXT NOT NULL DEFAULT 'extract_text',
  status TEXT NOT NULL DEFAULT 'queued',
  progress_pct INTEGER NOT NULL DEFAULT 0,
  pages_processed INTEGER NOT NULL DEFAULT 0,
  total_pages INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS export_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_uid TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL DEFAULT 'complete_library',
  status TEXT NOT NULL DEFAULT 'queued',
  progress_pct INTEGER NOT NULL DEFAULT 0,
  total_files INTEGER NOT NULL DEFAULT 0,
  processed_files INTEGER NOT NULL DEFAULT 0,
  succeeded_files INTEGER NOT NULL DEFAULT 0,
  failed_files INTEGER NOT NULL DEFAULT 0,
  volume_count INTEGER NOT NULL DEFAULT 1,
  volumes_json TEXT NOT NULL DEFAULT '[]',
  manifest_sha256 TEXT NOT NULL DEFAULT '',
  archive_path TEXT NOT NULL DEFAULT '',
  total_size_bytes INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  simulate_failure INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS backup_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  backup_uid TEXT NOT NULL UNIQUE,
  backup_type TEXT NOT NULL DEFAULT 'manual',
  schedule_tier TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'queued',
  target_provider_id INTEGER,
  archive_path TEXT NOT NULL DEFAULT '',
  db_snapshot_path TEXT NOT NULL DEFAULT '',
  manifest_sha256 TEXT NOT NULL DEFAULT '',
  file_count INTEGER NOT NULL DEFAULT 0,
  total_size_bytes INTEGER NOT NULL DEFAULT 0,
  verified_ok INTEGER NOT NULL DEFAULT 0,
  encrypted INTEGER NOT NULL DEFAULT 0,
  verification_report_json TEXT NOT NULL DEFAULT '{}',
  error_message TEXT,
  created_by TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS migration_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  migration_uid TEXT NOT NULL UNIQUE,
  source_provider_id INTEGER NOT NULL,
  target_provider_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  total_objects INTEGER NOT NULL DEFAULT 0,
  transferred_objects INTEGER NOT NULL DEFAULT 0,
  verified_objects INTEGER NOT NULL DEFAULT 0,
  failed_objects INTEGER NOT NULL DEFAULT 0,
  report_json TEXT NOT NULL DEFAULT '{}',
  error_message TEXT,
  created_by TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  product_id INTEGER,
  study_mode TEXT NOT NULL DEFAULT 'summary',
  prompt_excerpt TEXT NOT NULL DEFAULT '',
  citation_count INTEGER NOT NULL DEFAULT 0,
  model_used TEXT NOT NULL DEFAULT '',
  tokens_used INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'completed',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS content_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  product_id INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT 'other',
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  admin_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS managed_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_uid TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category_slug TEXT NOT NULL DEFAULT 'general-documents',
  file_format TEXT NOT NULL DEFAULT 'txt',
  mime_type TEXT NOT NULL DEFAULT 'text/plain',
  original_filename TEXT NOT NULL,
  storage_rel_path TEXT NOT NULL,
  editable_text_content TEXT NOT NULL DEFAULT '',
  can_edit_inline INTEGER NOT NULL DEFAULT 0,
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  publication_status TEXT NOT NULL DEFAULT 'published',
  is_deleted INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  deleted_by TEXT NOT NULL DEFAULT '',
  created_by_user_id INTEGER,
  firebase_storage_path TEXT NOT NULL DEFAULT '',
  firebase_download_url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS managed_document_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  managed_document_id INTEGER NOT NULL,
  version_number INTEGER NOT NULL DEFAULT 1,
  original_filename TEXT NOT NULL,
  archive_rel_path TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  change_note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (managed_document_id) REFERENCES managed_documents(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_products_pub_cat ON products(publication_status, category_slug, guide_number);
CREATE INDEX IF NOT EXISTS idx_products_subcat ON products(subcategory);
CREATE INDEX IF NOT EXISTS idx_products_format ON products(product_format);
CREATE INDEX IF NOT EXISTS idx_products_featured ON products(is_featured, guide_number);
CREATE INDEX IF NOT EXISTS idx_products_archived ON products(is_archived);
CREATE INDEX IF NOT EXISTS idx_products_deleted ON products(deleted_at);
CREATE INDEX IF NOT EXISTS idx_documents_uid ON documents(doc_uid);
CREATE INDEX IF NOT EXISTS idx_documents_sha ON documents(sha256);
CREATE INDEX IF NOT EXISTS idx_documents_shelf ON documents(folder_shelf);
CREATE INDEX IF NOT EXISTS idx_managed_docs_status ON managed_documents(is_deleted, publication_status, file_format);
CREATE INDEX IF NOT EXISTS idx_managed_docs_uid ON managed_documents(doc_uid);
CREATE INDEX IF NOT EXISTS idx_extracted_text_prod_page ON extracted_text(product_id, page_number);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_tx ON ledger_entries(tx_ref);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_aff ON ledger_entries(affiliate_id, account_code);
CREATE INDEX IF NOT EXISTS idx_user_subs_user ON user_subscriptions(user_id, status, current_period_end);
CREATE INDEX IF NOT EXISTS idx_doc_access_logs ON document_access_logs(product_id, created_at DESC);

-- Seed Ledger Accounts
INSERT OR IGNORE INTO ledger_accounts (code, name, account_type, currency) VALUES
  ('PLATFORM_GROSS', 'Customer Payments Clearing', 'asset', 'NGN'),
  ('PLATFORM_REVENUE_70', 'SkillVault Net Platform Share', 'revenue', 'NGN'),
  ('AFFILIATE_PENDING', 'Affiliate Commissions Pending Hold', 'liability', 'NGN'),
  ('AFFILIATE_AVAILABLE', 'Affiliate Payable Available Balance', 'liability', 'NGN'),
  ('AFFILIATE_HOLD', 'Affiliate Withdrawal Hold Reserve', 'liability', 'NGN'),
  ('AFFILIATE_PAID_CASH', 'Affiliate Bank Settlement Outflow', 'asset', 'NGN'),
  ('WITHDRAWAL_FEE_INCOME', 'Affiliate Withdrawal Processing Fee Income', 'revenue', 'NGN'),
  ('REFUND_REVERSAL', 'Customer Refunds & Reversals', 'contra_revenue', 'NGN');

-- Seed Subscription Plans
INSERT OR IGNORE INTO subscription_plans (slug, name, description, interval, price_ngn, price_usd, price_gbp, is_active) VALUES
  ('monthly-all-access', 'Monthly All-Access Scholar Pass', 'Unlimited online digital reading and protected PDF downloads across the entire 800+ SkillVault library.', 'monthly', 4500, 5, 4, 1),
  ('annual-all-access', 'Annual All-Access Mastery Pass', 'Full 12-month unlimited access to all 800+ digital books, PDFs, university study companions, and new releases.', 'annual', 40000, 42, 34, 1);
