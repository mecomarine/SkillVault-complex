import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { CURRENCIES, CURRENCY_CODES } from '../src/lib/currencies.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const DB_PATH = path.join(DATA_DIR, 'skillvault.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA busy_timeout = 15000;
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'customer',
    status TEXT NOT NULL DEFAULT 'active',
    preferred_currency TEXT NOT NULL DEFAULT 'NGN',
    email_verified INTEGER NOT NULL DEFAULT 1,
    reset_token_hash TEXT,
    reset_token_expires_at TEXT,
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
    category_slug TEXT NOT NULL,
    category_name TEXT NOT NULL,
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
    pdf_filename TEXT NOT NULL DEFAULT '',
    pdf_storage_path TEXT NOT NULL DEFAULT '',
    pdf_size_bytes INTEGER NOT NULL DEFAULT 0,
    pdf_page_count INTEGER NOT NULL DEFAULT 0,
    pdf_sha256 TEXT NOT NULL DEFAULT '',
    pdf_verified INTEGER NOT NULL DEFAULT 0,
    publication_status TEXT NOT NULL DEFAULT 'draft',
    generation_status TEXT NOT NULL DEFAULT 'pending',
    upload_status TEXT NOT NULL DEFAULT 'pending',
    download_verified_at TEXT,
    is_featured INTEGER NOT NULL DEFAULT 0,
    is_free INTEGER NOT NULL DEFAULT 0,
    disclaimer TEXT NOT NULL DEFAULT '',
    references_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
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
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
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
`);

function ensureColumnExists(tableName: string, colName: string, definition: string) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === colName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${colName} ${definition}`);
  }
}

// Safe additive schema migrations (preserves all existing records)
ensureColumnExists('users', 'nickname', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists(
  'users',
  'reader_prefs_json',
  `TEXT NOT NULL DEFAULT '{"theme":"light","font_size":18,"line_height":1.75}'`
);

ensureColumnExists('products', 'product_format', "TEXT NOT NULL DEFAULT 'both'");
ensureColumnExists('products', 'digital_content_json', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('products', 'digital_filename', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('products', 'digital_reading_enabled', 'INTEGER NOT NULL DEFAULT 1');
ensureColumnExists('products', 'word_count', 'INTEGER NOT NULL DEFAULT 0');
ensureColumnExists('products', 'tagline', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('products', 'subcollection', "TEXT NOT NULL DEFAULT 'classic'");
ensureColumnExists('products', 'cover_template', "TEXT NOT NULL DEFAULT 'editorial_folio'");
ensureColumnExists('products', 'cover_palette', "TEXT NOT NULL DEFAULT 'emerald'");
ensureColumnExists('products', 'author', "TEXT NOT NULL DEFAULT 'SkillVault Editorial Team'");
ensureColumnExists('products', 'subcategory', "TEXT NOT NULL DEFAULT 'General'");
ensureColumnExists('products', 'quality_status', "TEXT NOT NULL DEFAULT 'Draft'");
ensureColumnExists('products', 'quality_report_json', "TEXT NOT NULL DEFAULT '{}'");
ensureColumnExists('products', 'batch_number', 'INTEGER NOT NULL DEFAULT 0');
ensureColumnExists('products', 'content_hash', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('products', 'content_rights_status', "TEXT NOT NULL DEFAULT 'owned'");
ensureColumnExists('products', 'publication_year', 'INTEGER');
ensureColumnExists('products', 'edition', "TEXT NOT NULL DEFAULT '1st Edition'");
ensureColumnExists('products', 'course_tags', "TEXT NOT NULL DEFAULT '[]'");
ensureColumnExists('users', 'publisher_approved', 'INTEGER NOT NULL DEFAULT 0');
ensureColumnExists('users', 'publisher_commission_pct', 'REAL');
ensureColumnExists('products', 'is_archived', 'INTEGER NOT NULL DEFAULT 0');
ensureColumnExists('products', 'deleted_at', 'TEXT');
ensureColumnExists('products', 'deleted_by', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('products', 'deleted_reason', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('products', 'publisher_user_id', 'INTEGER');
ensureColumnExists('products', 'publisher_status', "TEXT NOT NULL DEFAULT 'admin_published'");
ensureColumnExists('orders', 'subscription_plan_id', 'INTEGER');
ensureColumnExists('payout_requests', 'withdrawal_ref', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('payout_requests', 'fee_ngn', 'REAL NOT NULL DEFAULT 0');
ensureColumnExists('payout_requests', 'net_amount_ngn', 'REAL NOT NULL DEFAULT 0');
ensureColumnExists('payout_requests', 'manual_payment_ref', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('payout_requests', 'payout_mode', "TEXT NOT NULL DEFAULT 'manual'");
ensureColumnExists('payout_requests', 'fee_pct', 'REAL NOT NULL DEFAULT 0');
ensureColumnExists('users', 'firebase_uid', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('products', 'firebase_storage_path', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('products', 'firebase_download_url', "TEXT NOT NULL DEFAULT ''");

// Central Document Vault, Storage Portability, Backups, Exports, PDF Intelligence, University & Governance tables
db.exec(`
  CREATE TABLE IF NOT EXISTS authors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    bio TEXT NOT NULL DEFAULT '',
    credentials TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS storage_providers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    provider_type TEXT NOT NULL DEFAULT 'local_vault',
    root_path_or_bucket TEXT NOT NULL,
    endpoint_url TEXT NOT NULL DEFAULT '',
    region TEXT NOT NULL DEFAULT '',
    env_secret_prefix TEXT NOT NULL DEFAULT '',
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
    duplicate_of_doc_id INTEGER,
    is_archived INTEGER NOT NULL DEFAULT 0,
    is_missing INTEGER NOT NULL DEFAULT 0,
    last_verified_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
    FOREIGN KEY (storage_provider_id) REFERENCES storage_providers(id) ON DELETE SET NULL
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
    FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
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
    UNIQUE(university_id, code),
    FOREIGN KEY (university_id) REFERENCES universities(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS course_recommendations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    match_type TEXT NOT NULL DEFAULT 'curriculum_match',
    notes TEXT NOT NULL DEFAULT '',
    is_official_verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(course_id, product_id),
    FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reading_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    last_action TEXT NOT NULL DEFAULT 'viewed',
    last_page INTEGER NOT NULL DEFAULT 1,
    viewed_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, product_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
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
    resolved_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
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
`);

// Performance indexes for 800+ book pagination, vault docs, extraction search & governance
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_products_pub_cat ON products(publication_status, category_slug, guide_number);
  CREATE INDEX IF NOT EXISTS idx_products_subcat ON products(subcategory);
  CREATE INDEX IF NOT EXISTS idx_products_quality ON products(quality_status);
  CREATE INDEX IF NOT EXISTS idx_products_format ON products(product_format);
  CREATE INDEX IF NOT EXISTS idx_products_featured ON products(is_featured, guide_number);
  CREATE INDEX IF NOT EXISTS idx_products_archived ON products(is_archived);
  CREATE INDEX IF NOT EXISTS idx_documents_uid ON documents(doc_uid);
  CREATE INDEX IF NOT EXISTS idx_documents_sha ON documents(sha256);
  CREATE INDEX IF NOT EXISTS idx_documents_shelf ON documents(folder_shelf);
  CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(processing_status, is_missing, is_archived);
  CREATE INDEX IF NOT EXISTS idx_storage_objects_doc ON storage_objects(document_id, provider_id);
  CREATE INDEX IF NOT EXISTS idx_extracted_text_prod_page ON extracted_text(product_id, page_number);
  CREATE INDEX IF NOT EXISTS idx_extracted_text_doc_page ON extracted_text(document_id, page_number);
  CREATE INDEX IF NOT EXISTS idx_reading_history_user ON reading_history(user_id, viewed_at DESC);
  CREATE INDEX IF NOT EXISTS idx_ai_usage_user_day ON ai_usage_logs(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
`);

ensureColumnExists('documents', 'academic_level', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('documents', 'course_subject', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('documents', 'deleted_at', 'TEXT');
ensureColumnExists('documents', 'deleted_by', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('documents', 'deleted_reason', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('backup_jobs', 'encrypted', 'INTEGER NOT NULL DEFAULT 0');
ensureColumnExists('backup_jobs', 'verification_report_json', "TEXT NOT NULL DEFAULT '{}'");

// Independent Document Library Management (PDF, DOCX, TXT, MD, JSON + versions + soft-delete trash)
db.exec(`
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

  CREATE INDEX IF NOT EXISTS idx_products_deleted ON products(deleted_at);
  CREATE INDEX IF NOT EXISTS idx_managed_docs_status ON managed_documents(is_deleted, publication_status, file_format);
  CREATE INDEX IF NOT EXISTS idx_managed_docs_uid ON managed_documents(doc_uid);
`);

ensureColumnExists('managed_documents', 'firebase_storage_path', "TEXT NOT NULL DEFAULT ''");
ensureColumnExists('managed_documents', 'firebase_download_url', "TEXT NOT NULL DEFAULT ''");

// Production Finance Ledger, Paystack Webhooks Idempotency, Refunds, Subscriptions & Document Access Logs
db.exec(`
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
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (account_code) REFERENCES ledger_accounts(code)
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
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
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
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (plan_id) REFERENCES subscription_plans(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS document_access_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    product_id INTEGER NOT NULL,
    access_method TEXT NOT NULL DEFAULT 'signed_pdf',
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_ledger_entries_tx ON ledger_entries(tx_ref);
  CREATE INDEX IF NOT EXISTS idx_ledger_entries_aff ON ledger_entries(affiliate_id, account_code);
  CREATE INDEX IF NOT EXISTS idx_user_subs_user ON user_subscriptions(user_id, status, current_period_end);
  CREATE INDEX IF NOT EXISTS idx_doc_access_logs ON document_access_logs(product_id, created_at DESC);
`);


export const CATEGORY_SEED = [
  {
    slug: 'business-entrepreneurship',
    code: 'A',
    name: 'Business & Entrepreneurship',
    description: 'Customer discovery, business validation, operations, small business finance, local enterprise, and sustainable growth.',
    cover_image: '/src/assets/images/cover_business_growth_1796315020818.jpg',
    sort_order: 1,
  },
  {
    slug: 'make-money-online',
    code: 'B',
    name: 'Making Money, Freelancing & Remote Work',
    description: 'Freelance service skills, client outreach, proposals, remote jobs, virtual operations, and practical online income models.',
    cover_image: '/src/assets/images/cover_make_money_online_1796315020689.jpg',
    sort_order: 2,
  },
  {
    slug: 'artificial-intelligence-technology',
    code: 'C',
    name: 'Technology, AI & Digital Skills',
    description: 'Practical AI workflows, prompt engineering, no-code web building, workplace automation, data literacy, and digital security.',
    cover_image: '/src/assets/images/cover_ai_technology_1796315020245.jpg',
    sort_order: 3,
  },
  {
    slug: 'marketing-sales-ecommerce',
    code: 'D',
    name: 'Marketing, Sales & E-commerce',
    description: 'Online store operations, copywriting, ethical sales conversations, email growth, social media systems, and customer retention.',
    cover_image: '/src/assets/images/cover_business_growth_1796315020818.jpg',
    sort_order: 4,
  },
  {
    slug: 'personal-development-productivity',
    code: 'E',
    name: 'Personal Development & Productivity',
    description: 'Time blocking, deep focus, realistic habit formation, goal execution, emotional resilience, and clear decision making.',
    cover_image: '/src/assets/images/cover_career_development_1796315019898.jpg',
    sort_order: 5,
  },
  {
    slug: 'personal-finance-productivity',
    code: 'F',
    name: 'Finance, Budgeting & Financial Literacy',
    description: 'Household budgeting, debt reduction, emergency funds, investing fundamentals, freelancer taxes, and financial scam protection.',
    cover_image: '/src/assets/images/cover_personal_finance_1796315020382.jpg',
    sort_order: 6,
  },
  {
    slug: 'career-professional-development',
    code: 'G',
    name: 'Career Development & Employment',
    description: 'CVs, cover letters, portfolio building, job interviews, salary negotiation, workplace effectiveness, and career transitions.',
    cover_image: '/src/assets/images/cover_career_development_1796315019898.jpg',
    sort_order: 7,
  },
  {
    slug: 'education-learning-study-skills',
    code: 'H',
    name: 'Education, Learning & Study Skills',
    description: 'Active recall, exam preparation, note-taking systems, critical reading, technical self-study, and workshop facilitation.',
    cover_image: '/src/assets/images/cover_ai_technology_1796315020245.jpg',
    sort_order: 8,
  },
  {
    slug: 'communication-leadership-management',
    code: 'I',
    name: 'Communication, Leadership & Management',
    description: 'Clear business writing, confident presentations, team delegation, feedback conversations, negotiation, and conflict resolution.',
    cover_image: '/src/assets/images/cover_career_development_1796315019898.jpg',
    sort_order: 9,
  },
  {
    slug: 'creative-skills-content-creation',
    code: 'J',
    name: 'Creative Skills & Content Creation',
    description: 'Writing, blogging, podcasting, video scripting, visual design principles, newsletter publishing, and creative consistency.',
    cover_image: '/src/assets/images/cover_make_money_online_1796315020689.jpg',
    sort_order: 10,
  },
  {
    slug: 'lifestyle-organisation-practical-living',
    code: 'K',
    name: 'Lifestyle, Personal Organisation & Practical Living',
    description: 'Home and digital decluttering, daily routines, sleep and energy habits, relocation logistics, and smart consumer decisions.',
    cover_image: '/src/assets/images/cover_personal_finance_1796315020382.jpg',
    sort_order: 11,
  },
  {
    slug: 'wealth-stories-billionaire-journeys',
    code: 'L',
    name: 'Wealth Stories & Billionaire Journeys',
    description: 'Historical wealth-building biographies, founder turning points, startup strategy, capital formation, and practical entrepreneurial lessons.',
    cover_image: '/src/assets/images/cover_business_growth_1796315020818.jpg',
    sort_order: 12,
  },
];

// Precomputed salted scrypt digest of the initial owner-supplied admin credential
const DEFAULT_INITIAL_ADMIN_HASH =
  '4619896fcf5e8bbe3488abd7e4f5214d:c5c0e029c399ae4e745a6c063c806282a89faaa19a2be61474c4d861cc46e3f99ddd5fb6ef9618e71c204e145acf4212bddafe5908900d719ccc59b32fb98647';

export function seedInitialMetadata() {
  const insertCat = db.prepare(`
    INSERT INTO categories (slug, code, name, description, cover_image, sort_order)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET
      code = excluded.code,
      name = excluded.name,
      description = excluded.description,
      cover_image = excluded.cover_image,
      sort_order = excluded.sort_order
  `);
  for (const cat of CATEGORY_SEED) {
    insertCat.run(cat.slug, cat.code, cat.name, cat.description, cat.cover_image, cat.sort_order);
  }

  const defaultRates: Record<string, number> = {};
  for (const code of CURRENCY_CODES) {
    defaultRates[code] = CURRENCIES[code].rateFromNgn;
  }

  const defaultSettings: Record<string, string> = {
    brand_name: 'SkillVault',
    tagline: 'No Knowledge Is a Waste',
    motto_heading: 'NO KNOWLEDGE IS A WASTE',
    motto_subheading: 'Learn Something. Build Something. Become Something.',
    default_currency: 'NGN',
    supported_currencies: JSON.stringify(CURRENCY_CODES),
    currency_rates: JSON.stringify(defaultRates),
    affiliate_commission_pct: '30',
    platform_share_pct: '70',
    affiliate_min_payout_ngn: '5000',
    affiliate_withdrawal_fee_pct: '1.5',
    affiliate_withdrawal_fee_flat_ngn: '100',
    affiliate_attribution_days: '30',
    paystack_mode: (process.env.PAYSTACK_MODE?.trim().toLowerCase() === 'live' ? 'live' : 'test'),
    paystack_live_confirmed: '0',
    paystack_transfers_enabled: '0',
    hero_headline: 'Practical knowledge. Built for real life.',
    hero_subheadline:
      'SkillVault curates deeply researched, structured PDF guides & digital books across income generation, AI engineering, business strategy, personal finance, and global career growth.',
    admin_passcode_hash: DEFAULT_INITIAL_ADMIN_HASH,
    ai_assistant_enabled: '1',
    ai_assistant_daily_limit: '25',
    ai_assistant_require_access: '1',
    backup_schedule_tier: 'weekly',
    last_backup_at: '',
    last_export_at: '',
    active_storage_provider_id: '1',
    allow_third_party_publishers: '0',
    last_restoration_test_at: '',
    last_restoration_test_status: 'never_run',
    last_restoration_test_summary: '{}',
  };

  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO platform_settings (key, value) VALUES (?, ?)
  `);
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v);
  }

  // Seed default double-entry ledger accounts
  const accounts: Array<[string, string, string]> = [
    ['PLATFORM_GROSS', 'Customer Payments Clearing', 'asset'],
    ['PLATFORM_REVENUE_70', 'SkillVault Net Platform Share', 'revenue'],
    ['AFFILIATE_PENDING', 'Affiliate Commissions Pending Hold', 'liability'],
    ['AFFILIATE_AVAILABLE', 'Affiliate Payable Available Balance', 'liability'],
    ['AFFILIATE_HOLD', 'Affiliate Withdrawal Hold Reserve', 'liability'],
    ['AFFILIATE_PAID_CASH', 'Affiliate Bank Settlement Outflow', 'asset'],
    ['WITHDRAWAL_FEE_INCOME', 'Affiliate Withdrawal Processing Fee Income', 'revenue'],
    ['REFUND_REVERSAL', 'Customer Refunds & Reversals', 'contra_revenue'],
  ];
  const insAcct = db.prepare(`
    INSERT OR IGNORE INTO ledger_accounts (code, name, account_type, currency)
    VALUES (?, ?, ?, 'NGN')
  `);
  for (const [code, name, accountType] of accounts) {
    insAcct.run(code, name, accountType);
  }

  // Seed All-Access Subscription Plans
  const insPlan = db.prepare(`
    INSERT OR IGNORE INTO subscription_plans (slug, name, description, interval, price_ngn, price_usd, price_gbp, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `);
  insPlan.run(
    'monthly-all-access',
    'Monthly All-Access Scholar Pass',
    'Unlimited online digital reading and protected PDF downloads across the entire 800+ SkillVault library.',
    'monthly',
    4500,
    5,
    4
  );
  insPlan.run(
    'annual-all-access',
    'Annual All-Access Mastery Pass',
    'Full 12-month unlimited access to all 800+ digital books, PDFs, university study companions, and new releases.',
    'annual',
    40000,
    42,
    34
  );

  // Remove legacy Supabase storage provider rows while preserving Local Vault, S3-compatible, and Cloudflare R2 providers
  db.exec("DELETE FROM storage_providers WHERE provider_type = 'supabase_storage'");
}

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  db.prepare(`
    INSERT INTO platform_settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value);
}

export function recordAuditLog(params: {
  actorUserId?: number | null;
  actorRole?: string;
  action: string;
  targetType?: string;
  targetId?: string | number;
  details?: Record<string, any>;
  ipAddress?: string;
}): void {
  try {
    db.prepare(`
      INSERT INTO audit_logs (actor_user_id, actor_role, action, target_type, target_id, details_json, ip_address)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      params.actorUserId ?? null,
      params.actorRole || 'system',
      params.action,
      params.targetType || '',
      params.targetId !== undefined ? String(params.targetId) : '',
      JSON.stringify(params.details || {}),
      params.ipAddress || ''
    );
  } catch {
    // Non-blocking audit logging
  }
}

seedInitialMetadata();

