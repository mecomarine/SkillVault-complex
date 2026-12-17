let memoryUserToken: string | null = null;
let memoryAdminToken: string | null = null;

export function setMemoryUserToken(token: string | null) {
  memoryUserToken = token;
}

export function setMemoryAdminToken(token: string | null) {
  memoryAdminToken = token;
}

export async function apiRequest<T = any>(
  url: string,
  options: RequestInit & { isAdmin?: boolean } = {}
): Promise<T> {
  const { isAdmin, headers, ...rest } = options;
  const reqHeaders = new Headers(headers || {});
  reqHeaders.set('X-Requested-With', 'SkillVault');

  if (rest.body && typeof rest.body === 'string' && !reqHeaders.has('Content-Type')) {
    reqHeaders.set('Content-Type', 'application/json');
  }
  if (memoryUserToken && !isAdmin && !reqHeaders.has('Authorization')) {
    reqHeaders.set('Authorization', `Bearer ${memoryUserToken}`);
  }
  if (isAdmin && memoryAdminToken && !reqHeaders.has('X-Admin-Token')) {
    reqHeaders.set('X-Admin-Token', memoryAdminToken);
  }

  const res = await fetch(url, {
    ...rest,
    headers: reqHeaders,
    credentials: 'include',
  });

  const text = await res.text();
  let data: any = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }

  return data as T;
}

export async function downloadProtectedPdf(slug: string, filename: string): Promise<void> {
  const signedRes = await apiRequest<{ url: string; filename?: string }>(
    `/api/library/signed-url/${encodeURIComponent(slug)}`
  );

  const reqHeaders = new Headers({ 'X-Requested-With': 'SkillVault' });
  if (memoryUserToken) {
    reqHeaders.set('Authorization', `Bearer ${memoryUserToken}`);
  } else if (memoryAdminToken) {
    reqHeaders.set('X-Admin-Token', memoryAdminToken);
  }

  const res = await fetch(signedRes.url, {
    method: 'GET',
    headers: reqHeaders,
    credentials: 'include',
  });

  if (!res.ok) {
    let msg = 'Could not download PDF.';
    try {
      const errData = await res.json();
      msg = errData.error || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = signedRes.filename || filename || `${slug}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
}

export async function fetchAdminPdfBlobUrl(productId: number): Promise<string> {
  return fetchAdminProtectedBlobUrl(`/api/admin/products/${productId}/preview`);
}

export async function fetchAdminProtectedBlobUrl(url: string): Promise<string> {
  const reqHeaders = new Headers({ 'X-Requested-With': 'SkillVault' });
  if (memoryAdminToken) {
    reqHeaders.set('X-Admin-Token', memoryAdminToken);
  }
  const res = await fetch(url, {
    method: 'GET',
    headers: reqHeaders,
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error('Could not load protected preview.');
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

import type {
  CatalogBatchRecord,
  DigitalBookPackage,
  DigitalChapterContent,
  PaginatedProductsResponse,
  Product,
} from '../types.ts';

export async function fetchPaginatedProducts(params: {
  page?: number;
  limit?: number;
  category?: string;
  subcategory?: string;
  format?: string;
  sort?: string;
  featured?: boolean;
  freeOnly?: boolean;
  search?: string;
  courseId?: number | null;
  academicLevel?: string;
}): Promise<PaginatedProductsResponse> {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.category && params.category !== 'all') qs.set('category', params.category);
  if (params.subcategory && params.subcategory !== 'all') qs.set('subcategory', params.subcategory);
  if (params.format && params.format !== 'all') qs.set('format', params.format);
  if (params.sort) qs.set('sort', params.sort);
  if (params.featured) qs.set('featured', '1');
  if (params.freeOnly) qs.set('freeOnly', '1');
  if (params.courseId) qs.set('courseId', String(params.courseId));
  if (params.academicLevel && params.academicLevel !== 'all') qs.set('academicLevel', params.academicLevel);
  if (params.search && params.search.trim()) qs.set('search', params.search.trim());
  return apiRequest<PaginatedProductsResponse>(`/api/products?${qs.toString()}`);
}

export async function fetchAdminProductsPage(params: {
  page?: number;
  limit?: number;
  search?: string;
  category?: string;
  format?: string;
  filter?: string;
  qualityStatus?: string;
}): Promise<PaginatedProductsResponse> {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.search && params.search.trim()) qs.set('search', params.search.trim());
  if (params.category && params.category !== 'all') qs.set('category', params.category);
  if (params.format && params.format !== 'all') qs.set('format', params.format);
  if (params.filter && params.filter !== 'all') qs.set('filter', params.filter);
  if (params.qualityStatus && params.qualityStatus !== 'all') qs.set('qualityStatus', params.qualityStatus);
  return apiRequest<PaginatedProductsResponse>(`/api/admin/products?${qs.toString()}`, { isAdmin: true });
}

export async function fetchAdminBatches(): Promise<{
  batches: CatalogBatchRecord[];
  catalogTargetCount: number;
}> {
  return apiRequest('/api/admin/catalog/batches', { isAdmin: true });
}

export async function runAdminBatch(batchNumber: number | 'all', forceRegenerate = false): Promise<{
  summary?: any;
  result?: any;
  batches: CatalogBatchRecord[];
}> {
  return apiRequest('/api/admin/catalog/run-batch', {
    method: 'POST',
    isAdmin: true,
    body: JSON.stringify({ batchNumber, forceRegenerate }),
  });
}

export async function validateAllAdminCatalog(): Promise<{
  totalChecked: number;
  summary: Record<string, number>;
}> {
  return apiRequest('/api/admin/catalog/validate-all', {
    method: 'POST',
    isAdmin: true,
  });
}

export async function importBulkAdminBooks(rows: any[], autoPublish = true): Promise<{
  importedCount: number;
  totalSubmitted: number;
  results: Array<{ index: number; title: string; slug: string; status: string; message: string }>;
}> {
  return apiRequest('/api/admin/catalog/import-bulk', {
    method: 'POST',
    isAdmin: true,
    body: JSON.stringify({ rows, autoPublish }),
  });
}

export async function fetchAdminDigitalBook(productId: number): Promise<{
  product: Product;
  content: DigitalBookPackage;
}> {
  return apiRequest(`/api/admin/products/${productId}/digital`, { isAdmin: true });
}

export async function saveAdminDigitalChapters(
  productId: number,
  payload: {
    epigraph?: string;
    introduction?: string;
    conclusion?: string;
    chapters: DigitalChapterContent[];
    regeneratePdf?: boolean;
  }
): Promise<{
  product: Product;
  content: DigitalBookPackage;
  validation: any;
}> {
  return apiRequest(`/api/admin/products/${productId}/digital-chapters`, {
    method: 'PUT',
    isAdmin: true,
    body: JSON.stringify(payload),
  });
}

export async function downloadProtectedBlob(url: string, fallbackFilename: string, isAdmin = false): Promise<void> {
  const reqHeaders = new Headers({ 'X-Requested-With': 'SkillVault' });
  if (isAdmin && memoryAdminToken) {
    reqHeaders.set('X-Admin-Token', memoryAdminToken);
  } else if (memoryUserToken) {
    reqHeaders.set('Authorization', `Bearer ${memoryUserToken}`);
  } else if (memoryAdminToken) {
    reqHeaders.set('X-Admin-Token', memoryAdminToken);
  }

  const res = await fetch(url, { method: 'GET', headers: reqHeaders, credentials: 'include' });
  if (!res.ok) {
    let msg = 'Download failed.';
    try {
      const errData = await res.json();
      msg = errData.error || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const disp = res.headers.get('Content-Disposition') || '';
  const match = disp.match(/filename="([^"]+)"/i);
  const filename = match?.[1] || fallbackFilename;
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
}

export async function searchProductExtractedText(slug: string, query: string) {
  return apiRequest<{
    query: string;
    processingStatus: string;
    isScanned: boolean;
    ocrStatus: string;
    matches: import('../types.ts').TextSearchMatch[];
    totalMatches: number;
  }>(`/api/products/${encodeURIComponent(slug)}/search-text?q=${encodeURIComponent(query)}`);
}

export async function fetchUniversitiesAndCourses(params?: {
  universityId?: number | null;
  academicLevel?: string;
  courseId?: number | null;
  search?: string;
}) {
  const qs = new URLSearchParams();
  if (params?.universityId) qs.set('universityId', String(params.universityId));
  if (params?.academicLevel && params.academicLevel !== 'all') qs.set('academicLevel', params.academicLevel);
  if (params?.courseId) qs.set('courseId', String(params.courseId));
  if (params?.search) qs.set('search', params.search);
  return apiRequest<{
    universities: import('../types.ts').UniversityItem[];
    courses: import('../types.ts').CourseItem[];
    academicLevels: string[];
    recommendations: any[];
  }>(`/api/universities?${qs.toString()}`);
}

export async function queryStudyAssistant(payload: {
  productId: number;
  mode: import('../types.ts').StudyMode;
  prompt?: string;
  chapterOrTopic?: string;
}) {
  return apiRequest<import('../types.ts').StudyAssistantResult>('/api/study-assistant', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function submitContentReport(payload: { productId: number; reason: string; details: string }) {
  return apiRequest<{ ok: boolean; reportId: number }>('/api/reports', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchAdminVaultOverview() {
  return apiRequest<{
    stats: import('../types.ts').VaultSummaryStats;
    providers: import('../types.ts').StorageProviderItem[];
    exportJobs: import('../types.ts').ExportJobItem[];
    backupJobs: import('../types.ts').BackupJobItem[];
    migrationJobs: import('../types.ts').MigrationJobItem[];
    openReportsCount: number;
    aiQueries24h: number;
    backupScheduleTier: string;
    aiSettings: { enabled: boolean; dailyLimit: number; requireAccess: boolean };
  }>('/api/admin/vault/overview', { isAdmin: true });
}

export async function fetchAdminVaultDocuments(params: {
  page?: number;
  limit?: number;
  search?: string;
  shelf?: string;
  processingStatus?: string;
  rightsStatus?: string;
  missingOnly?: boolean;
  duplicatesOnly?: boolean;
  archivedOnly?: boolean;
}) {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.search) qs.set('search', params.search);
  if (params.shelf && params.shelf !== 'all') qs.set('shelf', params.shelf);
  if (params.processingStatus && params.processingStatus !== 'all') qs.set('processingStatus', params.processingStatus);
  if (params.rightsStatus && params.rightsStatus !== 'all') qs.set('rightsStatus', params.rightsStatus);
  if (params.missingOnly) qs.set('missingOnly', '1');
  if (params.duplicatesOnly) qs.set('duplicatesOnly', '1');
  if (params.archivedOnly) qs.set('archivedOnly', '1');
  return apiRequest<{
    documents: import('../types.ts').VaultDocumentRecord[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  }>(`/api/admin/vault/documents?${qs.toString()}`, { isAdmin: true });
}

export async function fetchSubscriptionPlans() {
  return apiRequest<{ plans: import('../types.ts').SubscriptionPlan[] }>('/api/subscriptions/plans');
}

export async function fetchMySubscription() {
  return apiRequest<{
    hasActiveSubscription: boolean;
    activeSubscription: import('../types.ts').UserSubscription | null;
    history: import('../types.ts').UserSubscription[];
  }>('/api/subscriptions/me');
}

export async function initializeSubscriptionCheckout(planId: number, currency: import('../types.ts').CurrencyCode) {
  return apiRequest<{
    authorizationUrl: string;
    reference: string;
    publicKey: string;
    mode: 'test' | 'live';
    plan: import('../types.ts').SubscriptionPlan;
  }>('/api/subscriptions/initialize', {
    method: 'POST',
    body: JSON.stringify({ planId, currency }),
  });
}

export async function verifySubscriptionCheckout(reference: string) {
  return apiRequest<{ verified: boolean; subscription: import('../types.ts').UserSubscription | null }>(
    `/api/subscriptions/verify/${encodeURIComponent(reference)}`
  );
}

export async function fetchAdminFinanceSummary() {
  return apiRequest<{
    summary: import('../types.ts').FinancialSummary;
    recentLedger: any[];
    refunds: any[];
    webhookEvents: any[];
    subscriptions: any[];
    plans: import('../types.ts').SubscriptionPlan[];
    banks: string[];
  }>('/api/admin/finance/summary', { isAdmin: true });
}

export async function refundAdminOrder(orderId: number, reason: string, callPaystackRefundApi = true) {
  return apiRequest<{ ok: boolean; refund: any; summary: import('../types.ts').FinancialSummary }>(
    `/api/admin/orders/${orderId}/refund`,
    {
      method: 'POST',
      isAdmin: true,
      body: JSON.stringify({ reason, callPaystackRefundApi }),
    }
  );
}

export async function updatePaystackMode(payload: {
  mode: 'test' | 'live';
  confirmLive: boolean;
  paystackTransfersEnabled?: boolean;
}) {
  return apiRequest<{ ok: boolean; paystack: any }>('/api/admin/settings/paystack-mode', {
    method: 'PATCH',
    isAdmin: true,
    body: JSON.stringify(payload),
  });
}

export async function updateSubscriptionPlan(
  planId: number,
  payload: { priceNgn?: number; priceUsd?: number; priceGbp?: number; paystackPlanCode?: string; isActive?: boolean }
) {
  return apiRequest<{ ok: boolean; plan: import('../types.ts').SubscriptionPlan }>(
    `/api/admin/subscriptions/plans/${planId}`,
    {
      method: 'PATCH',
      isAdmin: true,
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchCloudflareStatus() {
  return apiRequest<import('../types.ts').CloudflareQuotaStatus>('/api/admin/cloudflare/status', { isAdmin: true });
}

export async function uploadVaultPdfBatch(payload: {
  files: Array<{
    filename: string;
    pdfBase64: string;
    title?: string;
    categorySlug?: string;
    academicLevel?: string;
    courseSubject?: string;
    priceNgn?: number;
  }>;
  categorySlug: string;
  academicLevel?: string;
  courseSubject?: string;
  priceNgn?: number;
  autoPublish?: boolean;
}) {
  return apiRequest<{
    ok: boolean;
    totalSubmitted: number;
    succeeded: number;
    failed: number;
    results: Array<{ filename: string; ok: boolean; docUid?: string; title?: string; error?: string }>;
  }>('/api/admin/vault/upload-batch', {
    method: 'POST',
    isAdmin: true,
    body: JSON.stringify(payload),
  });
}

export async function importVaultPdfZip(payload: {
  zipBase64: string;
  categorySlug: string;
  academicLevel?: string;
  courseSubject?: string;
  priceNgn?: number;
  autoPublish?: boolean;
}) {
  return apiRequest<{
    ok: boolean;
    pdfsFound: number;
    succeeded: number;
    failed: number;
    results: Array<{ archiveEntry: string; ok: boolean; docUid?: string; title?: string; error?: string }>;
  }>('/api/admin/vault/import-pdfs-zip', {
    method: 'POST',
    isAdmin: true,
    body: JSON.stringify(payload),
  });
}

// Admin PDF Library Management (Priority 2)
export async function fetchAdminPdfLibrary(params: {
  trash?: boolean;
  category?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params.trash) qs.set('trash', '1');
  if (params.category && params.category !== 'all') qs.set('category', params.category);
  if (params.status && params.status !== 'all') qs.set('status', params.status);
  if (params.search) qs.set('search', params.search);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return apiRequest<{
    items: import('../types.ts').AdminPdfItem[];
    total: number;
    trashCount: number;
    page: number;
    limit: number;
    totalPages: number;
  }>(`/api/admin/pdfs?${qs.toString()}`, { isAdmin: true });
}

export async function createAdminPdfItem(payload: {
  title: string;
  subtitle?: string;
  author?: string;
  categorySlug: string;
  description: string;
  publicationStatus?: 'published' | 'draft';
  isFeatured?: boolean;
  isFree?: boolean;
  priceNgn?: number;
  priceUsd?: number;
  priceGbp?: number;
  pdfBase64: string;
  pdfFilename: string;
  coverBase64?: string;
}) {
  return apiRequest<{ item: import('../types.ts').AdminPdfItem }>('/api/admin/pdfs', {
    method: 'POST',
    isAdmin: true,
    body: JSON.stringify(payload),
  });
}

export async function updateAdminPdfItem(
  productId: number,
  payload: {
    title?: string;
    subtitle?: string;
    author?: string;
    categorySlug?: string;
    description?: string;
    publicationStatus?: 'published' | 'draft';
    isFeatured?: boolean;
    isFree?: boolean;
    priceNgn?: number;
    priceUsd?: number;
    priceGbp?: number;
    coverBase64?: string;
  }
) {
  return apiRequest<{ item: import('../types.ts').AdminPdfItem }>(`/api/admin/pdfs/${productId}`, {
    method: 'PATCH',
    isAdmin: true,
    body: JSON.stringify(payload),
  });
}

export async function replaceAdminPdfFile(
  productId: number,
  payload: { pdfBase64: string; pdfFilename: string; changeNote?: string }
) {
  return apiRequest<{ ok: boolean; sizeBytes?: number; pageCount?: number; sha256?: string }>(
    `/api/admin/pdfs/${productId}/replace`,
    {
      method: 'POST',
      isAdmin: true,
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchAdminPdfVersions(productId: number) {
  return apiRequest<{ doc_uid: string; versions: import('../types.ts').PdfVersionItem[] }>(
    `/api/admin/pdfs/${productId}/versions`,
    { isAdmin: true }
  );
}

export async function restoreAdminPdfVersion(productId: number, versionId: number) {
  return apiRequest<{ ok: boolean; restoredVersion: number }>(
    `/api/admin/pdfs/${productId}/versions/${versionId}/restore`,
    { method: 'POST', isAdmin: true }
  );
}

export async function softDeleteAdminPdf(productId: number, reason?: string) {
  return apiRequest<{ ok: boolean }>(`/api/admin/pdfs/${productId}/soft-delete`, {
    method: 'POST',
    isAdmin: true,
    body: JSON.stringify({ reason }),
  });
}

export async function restoreAdminPdf(productId: number) {
  return apiRequest<{ ok: boolean }>(`/api/admin/pdfs/${productId}/restore`, {
    method: 'POST',
    isAdmin: true,
  });
}

export async function permanentDeleteAdminPdf(productId: number) {
  return apiRequest<{ ok: boolean }>(`/api/admin/pdfs/${productId}/permanent?confirm=1`, {
    method: 'DELETE',
    isAdmin: true,
  });
}

export async function bulkActionAdminPdfs(
  action: 'publish' | 'unpublish' | 'soft_delete' | 'restore' | 'feature' | 'unfeature',
  productIds: number[]
) {
  return apiRequest<{ ok: boolean; affected: number }>('/api/admin/pdfs/bulk', {
    method: 'POST',
    isAdmin: true,
    body: JSON.stringify({ action, productIds }),
  });
}

// Admin Document Library Management (Priority 3)
export async function fetchAdminDocuments(params: {
  trash?: boolean;
  format?: string;
  category?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  const qs = new URLSearchParams();
  if (params.trash) qs.set('trash', '1');
  if (params.format && params.format !== 'all') qs.set('format', params.format);
  if (params.category && params.category !== 'all') qs.set('category', params.category);
  if (params.status && params.status !== 'all') qs.set('status', params.status);
  if (params.search) qs.set('search', params.search);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return apiRequest<{
    items: import('../types.ts').ManagedDocumentItem[];
    total: number;
    trashCount: number;
    page: number;
    limit: number;
    totalPages: number;
  }>(`/api/admin/documents?${qs.toString()}`, { isAdmin: true });
}

export async function createAdminDocument(payload: {
  title: string;
  description?: string;
  categorySlug?: string;
  publicationStatus?: 'published' | 'draft';
  fileFormat?: 'pdf' | 'docx' | 'doc' | 'txt' | 'md' | 'json';
  filename?: string;
  fileBase64?: string;
  textContent?: string;
}) {
  return apiRequest<{ item: import('../types.ts').ManagedDocumentItem }>('/api/admin/documents', {
    method: 'POST',
    isAdmin: true,
    body: JSON.stringify(payload),
  });
}

export async function fetchAdminDocumentDetail(id: number) {
  return apiRequest<{
    item: import('../types.ts').ManagedDocumentItem;
    versions: import('../types.ts').ManagedDocumentVersionItem[];
  }>(`/api/admin/documents/${id}`, { isAdmin: true });
}

export async function previewAdminDocument(id: number) {
  return apiRequest<{
    id: number;
    doc_uid: string;
    title: string;
    file_format: string;
    can_edit_inline: boolean;
    textContent?: string;
    note?: string;
    original_filename?: string;
    file_size_bytes?: number;
  }>(`/api/admin/documents/${id}/preview`, { isAdmin: true });
}

export async function updateAdminDocument(
  id: number,
  payload: {
    title?: string;
    description?: string;
    categorySlug?: string;
    publicationStatus?: 'published' | 'draft';
    textContent?: string;
    changeNote?: string;
  }
) {
  return apiRequest<{ item: import('../types.ts').ManagedDocumentItem }>(`/api/admin/documents/${id}`, {
    method: 'PATCH',
    isAdmin: true,
    body: JSON.stringify(payload),
  });
}

export async function replaceAdminDocumentFile(
  id: number,
  payload: { fileBase64: string; filename: string; fileFormat?: string; changeNote?: string }
) {
  return apiRequest<{ item: import('../types.ts').ManagedDocumentItem }>(`/api/admin/documents/${id}/replace`, {
    method: 'POST',
    isAdmin: true,
    body: JSON.stringify(payload),
  });
}

export async function softDeleteAdminDocument(id: number) {
  return apiRequest<{ ok: boolean }>(`/api/admin/documents/${id}/soft-delete`, { method: 'POST', isAdmin: true });
}

export async function restoreAdminDocument(id: number) {
  return apiRequest<{ ok: boolean }>(`/api/admin/documents/${id}/restore`, { method: 'POST', isAdmin: true });
}

export async function permanentDeleteAdminDocument(id: number) {
  return apiRequest<{ ok: boolean }>(`/api/admin/documents/${id}/permanent?confirm=1`, {
    method: 'DELETE',
    isAdmin: true,
  });
}

export async function exportAdminDocumentLibrary() {
  return apiRequest<{ ok: boolean; filename: string; count: number; sizeBytes: number; downloadUrl: string }>(
    '/api/admin/documents/export',
    { method: 'POST', isAdmin: true }
  );
}

// Backup Status & Non-Destructive Verification
export async function fetchAdminBackupStatus() {
  return apiRequest<import('../types.ts').BackupStatusOverview>('/api/admin/vault/backup-status', { isAdmin: true });
}

export async function runBackupTestRestore(backupUid?: string) {
  const url = backupUid
    ? `/api/admin/vault/backups/${encodeURIComponent(backupUid)}/test-restore`
    : '/api/admin/vault/backups/test-latest';
  return apiRequest<import('../types.ts').BackupTestReport>(url, { method: 'POST', isAdmin: true });
}

export async function updateAdminUserRole(userId: number, role: import('../types.ts').UserRole) {
  return apiRequest<{ ok: boolean; role: import('../types.ts').UserRole }>(`/api/admin/users/${userId}/role`, {
    method: 'PATCH',
    isAdmin: true,
    body: JSON.stringify({ role }),
  });
}

export async function loginWithFirebaseIdToken(
  idToken: string,
  preferredCurrency?: import('../types.ts').CurrencyCode,
  rememberMe = true
) {
  return apiRequest<{ user: import('../types.ts').AuthUser; token: string }>('/api/auth/firebase', {
    method: 'POST',
    body: JSON.stringify({ idToken, preferredCurrency, rememberMe }),
  });
}

export async function adminLoginWithFirebaseIdToken(idToken: string) {
  return apiRequest<{
    ok: boolean;
    adminToken: string;
    user: { id: number; name: string; email: string; role: import('../types.ts').UserRole };
  }>('/api/admin/firebase-login', {
    method: 'POST',
    body: JSON.stringify({ idToken }),
  });
}

export async function linkAdminPdfFirebase(
  productId: number,
  payload: { firebaseStoragePath: string; firebaseDownloadUrl: string }
) {
  return apiRequest<{ ok: boolean; firebaseStoragePath: string; firebaseDownloadUrl: string }>(
    `/api/admin/pdfs/${productId}/firebase-link`,
    {
      method: 'POST',
      isAdmin: true,
      body: JSON.stringify(payload),
    }
  );
}

export async function linkAdminDocumentFirebase(
  id: number,
  payload: { firebaseStoragePath: string; firebaseDownloadUrl: string }
) {
  return apiRequest<{ ok: boolean; firebaseStoragePath: string; firebaseDownloadUrl: string }>(
    `/api/admin/documents/${id}/firebase-link`,
    {
      method: 'POST',
      isAdmin: true,
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchPublicDocuments(params: {
  page?: number;
  limit?: number;
  format?: string;
  category?: string;
  search?: string;
}) {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.format && params.format !== 'all') qs.set('format', params.format);
  if (params.category && params.category !== 'all') qs.set('category', params.category);
  if (params.search && params.search.trim()) qs.set('search', params.search.trim());
  return apiRequest<{
    items: import('../types.ts').ManagedDocumentItem[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    formatStats: Array<{ file_format: string; count: number }>;
  }>(`/api/documents?${qs.toString()}`);
}

export async function previewPublicDocument(docUid: string) {
  return apiRequest<{
    document: import('../types.ts').ManagedDocumentItem & { fileExists: boolean };
    previewExcerpt: string;
  }>(`/api/documents/${encodeURIComponent(docUid)}/preview`);
}

export async function downloadMemberDocument(docUid: string, filename: string): Promise<void> {
  return downloadProtectedBlob(`/api/documents/${encodeURIComponent(docUid)}/download`, filename, false);
}

export async function fetchAffiliateCatalog(params: {
  page?: number;
  limit?: number;
  category?: string;
  search?: string;
}) {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.category && params.category !== 'all') qs.set('category', params.category);
  if (params.search && params.search.trim()) qs.set('search', params.search.trim());
  return apiRequest<{
    items: Array<
      Product & {
        commission_pct: number;
        estimated_commission_ngn: number;
        referral_path: string;
      }
    >;
    total: number;
    page: number;
    totalPages: number;
    commissionPct: number;
    referralCode: string | null;
  }>(`/api/affiliate/catalog?${qs.toString()}`);
}

export async function createAdminCategory(payload: { name: string; description: string; coverImage?: string }) {
  return apiRequest<{ category: import('../types.ts').Category }>('/api/admin/categories', {
    method: 'POST',
    isAdmin: true,
    body: JSON.stringify(payload),
  });
}

export async function downloadAdminInventory(format: 'csv' | 'json'): Promise<void> {
  const filename = format === 'json' ? 'skillvault-catalog-inventory.json' : 'skillvault-catalog-inventory.csv';
  return downloadProtectedBlob(`/api/admin/vault/export-inventory?format=${format}`, filename, true);
}

