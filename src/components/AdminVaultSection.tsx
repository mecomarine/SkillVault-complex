import React, { useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  CloudCog,
  Cpu,
  Download,
  Edit3,
  FileArchive,
  FileSearch,
  FolderOpen,
  GraduationCap,
  HardDrive,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiRequest,
  downloadProtectedBlob,
  fetchAdminBackupStatus,
  fetchAdminVaultDocuments,
  fetchAdminVaultOverview,
  fetchCloudflareStatus,
  fetchUniversitiesAndCourses,
  importVaultPdfZip,
  runBackupTestRestore,
  uploadVaultPdfBatch,
} from '../lib/api.ts';
import type {
  AuditLogItem,
  BackupJobItem,
  BackupStatusOverview,
  Category,
  CloudflareQuotaStatus,
  ContentReportItem,
  CourseItem,
  ExportJobItem,
  MigrationJobItem,
  StorageProviderItem,
  UniversityItem,
  VaultDocumentRecord,
  VaultSummaryStats,
} from '../types.ts';

interface AdminVaultSectionProps {
  mode: 'vault' | 'governance';
  categories: Category[];
  onCatalogUpdated: () => void;
}

const SHELVES = [
  'Business_Finance',
  'Wealth_Stories',
  'Technology_Programming',
  'Engineering_Sciences',
  'Academic_Textbooks',
  'Career_Skills',
  'Personal_Development',
  'Marketing_Sales',
  'General_Knowledge',
];

function formatBytes(bytes: number | null | undefined): string {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const AdminVaultSection: React.FC<AdminVaultSectionProps> = ({
  mode,
  categories,
  onCatalogUpdated,
}) => {
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Vault Overview state
  const [stats, setStats] = useState<VaultSummaryStats | null>(null);
  const [providers, setProviders] = useState<StorageProviderItem[]>([]);
  const [exportJobs, setExportJobs] = useState<ExportJobItem[]>([]);
  const [backupJobs, setBackupJobs] = useState<BackupJobItem[]>([]);
  const [migrationJobs, setMigrationJobs] = useState<MigrationJobItem[]>([]);
  const [backupScheduleTier, setBackupScheduleTier] = useState('weekly');
  const [aiSettings, setAiSettings] = useState({ enabled: true, dailyLimit: 25, requireAccess: true });
  const [openReportsCount, setOpenReportsCount] = useState(0);
  const [aiQueries24h, setAiQueries24h] = useState(0);

  // Vault Documents Explorer
  const [docs, setDocs] = useState<VaultDocumentRecord[]>([]);
  const [docPage, setDocPage] = useState(1);
  const [docTotal, setDocTotal] = useState(0);
  const [docTotalPages, setDocTotalPages] = useState(1);
  const [docSearch, setDocSearch] = useState('');
  const [shelfFilter, setShelfFilter] = useState('all');
  const [processingFilter, setProcessingFilter] = useState('all');
  const [rightsFilter, setRightsFilter] = useState('all');
  const [missingOnly, setMissingOnly] = useState(false);
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);
  const [archivedOnly, setArchivedOnly] = useState(false);

  // Modals & action states
  const [editingDoc, setEditingDoc] = useState<VaultDocumentRecord | null>(null);
  const [editShelf, setEditShelf] = useState('');
  const [editRights, setEditRights] = useState('owned');
  const [editEdition, setEditEdition] = useState('1st Edition');
  const [editYear, setEditYear] = useState('');
  const [editCourseTags, setEditCourseTags] = useState('');
  const [editAcademicLevel, setEditAcademicLevel] = useState('');
  const [editCourseSubject, setEditCourseSubject] = useState('');
  const [editFilename, setEditFilename] = useState('');
  const [replacingDoc, setReplacingDoc] = useState<VaultDocumentRecord | null>(null);
  const [replacePdfBase64, setReplacePdfBase64] = useState('');
  const [replaceFilename, setReplaceFilename] = useState('');
  const [replaceNote, setReplaceNote] = useState('');
  const [deletingDoc, setDeletingDoc] = useState<VaultDocumentRecord | null>(null);
  const [deleteDiskConfirm, setDeleteDiskConfirm] = useState(false);

  // Export & Backup actions
  const [exportScope, setExportScope] = useState<'complete_library' | 'category' | 'selected_documents'>('complete_library');
  const [exportCatSlug, setExportCatSlug] = useState(categories[0]?.slug || '');
  const [exportIncludeUnpublished, setExportIncludeUnpublished] = useState(true);
  const [selectedDocProductIds, setSelectedDocProductIds] = useState<number[]>([]);
  const [exportSplitMb, setExportSplitMb] = useState('0');
  const [exportRunning, setExportRunning] = useState(false);
  const [backupRunning, setBackupRunning] = useState(false);
  const [restoreConfirmBackup, setRestoreConfirmBackup] = useState<BackupJobItem | null>(null);
  const [importingZip, setImportingZip] = useState(false);

  // Batch PDF Upload & ZIP PDF Ingestion
  const [showBatchPdfModal, setShowBatchPdfModal] = useState(false);
  const [batchFiles, setBatchFiles] = useState<File[]>([]);
  const [batchCategorySlug, setBatchCategorySlug] = useState(categories[0]?.slug || 'education-learning-study-skills');
  const [batchAcademicLevel, setBatchAcademicLevel] = useState('');
  const [batchCourseSubject, setBatchCourseSubject] = useState('');
  const [batchPriceNgn, setBatchPriceNgn] = useState(3500);
  const [batchAutoPublish, setBatchAutoPublish] = useState(true);
  const [batchUploading, setBatchUploading] = useState(false);
  const [batchResults, setBatchResults] = useState<any[] | null>(null);

  const [showZipPdfModal, setShowZipPdfModal] = useState(false);
  const [zipPdfFile, setZipPdfFile] = useState<File | null>(null);
  const [zipPdfResults, setZipPdfResults] = useState<any[] | null>(null);
  const [zipPdfUploading, setZipPdfUploading] = useState(false);

  // Cloudflare Quota & Storage Provider actions
  const [cloudflareStatus, setCloudflareStatus] = useState<CloudflareQuotaStatus | null>(null);
  const [newProvName, setNewProvName] = useState('');
  const [newProvType, setNewProvType] = useState<'secondary_local' | 'r2_bucket' | 's3_compatible'>('secondary_local');
  const [newProvBucket, setNewProvBucket] = useState('');
  const [newProvEndpoint, setNewProvEndpoint] = useState('');
  const [newProvRegion, setNewProvRegion] = useState('auto');
  const [newProvSecretPrefix, setNewProvSecretPrefix] = useState('S3_VAULT');
  const [sourceProvId, setSourceProvId] = useState<number>(1);
  const [targetProvId, setTargetProvId] = useState<number>(0);
  const [migrating, setMigrating] = useState(false);
  const [batchExtracting, setBatchExtracting] = useState(false);

  // Governance data
  const [reports, setReports] = useState<ContentReportItem[]>([]);
  const [reportDraftNotes, setReportDraftNotes] = useState<Record<number, string>>({});
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [aiLogs, setAiLogs] = useState<any[]>([]);
  const [universities, setUniversities] = useState<UniversityItem[]>([]);
  const [courses, setCourses] = useState<CourseItem[]>([]);
  const [newCourseUnivId, setNewCourseUnivId] = useState('');
  const [newCourseCode, setNewCourseCode] = useState('');
  const [newCourseTitle, setNewCourseTitle] = useState('');
  const [newCourseLevel, setNewCourseLevel] = useState('100L / Year 1');
  const [newCourseCat, setNewCourseCat] = useState(categories[0]?.slug || 'business-entrepreneurship');
  const [backupStatus, setBackupStatus] = useState<BackupStatusOverview | null>(null);
  const [testingRestore, setTestingRestore] = useState(false);

  const loadOverview = async () => {
    const [ov, cf, bStat] = await Promise.all([
      fetchAdminVaultOverview(),
      fetchCloudflareStatus().catch(() => null),
      fetchAdminBackupStatus().catch(() => null),
    ]);
    setStats(ov.stats);
    setProviders(ov.providers);
    setExportJobs(ov.exportJobs);
    setBackupJobs(ov.backupJobs);
    setMigrationJobs(ov.migrationJobs);
    setBackupScheduleTier(ov.backupScheduleTier);
    setAiSettings(ov.aiSettings);
    setOpenReportsCount(ov.openReportsCount);
    setAiQueries24h(ov.aiQueries24h);
    if (cf) setCloudflareStatus(cf);
    if (bStat) setBackupStatus(bStat);
    const activeProv = ov.providers.find((p) => p.is_default) || ov.providers[0];
    if (activeProv) setSourceProvId(activeProv.id);
    const altProv = ov.providers.find((p) => p.id !== activeProv?.id && p.is_active);
    if (altProv && !targetProvId) setTargetProvId(altProv.id);
  };

  const loadDocs = async (p = docPage) => {
    const res = await fetchAdminVaultDocuments({
      page: p,
      limit: 20,
      search: docSearch,
      shelf: shelfFilter,
      processingStatus: processingFilter,
      rightsStatus: rightsFilter,
      missingOnly,
      duplicatesOnly,
      archivedOnly,
    });
    setDocs(res.documents);
    setDocTotal(res.total);
    setDocTotalPages(res.totalPages);
  };

  const loadGovernance = async () => {
    const [repRes, audRes, univRes] = await Promise.all([
      apiRequest<{ reports: ContentReportItem[] }>('/api/admin/reports', { isAdmin: true }),
      apiRequest<{ logs: AuditLogItem[]; aiLogs: any[] }>('/api/admin/audit-logs', { isAdmin: true }),
      fetchUniversitiesAndCourses(),
    ]);
    setReports(repRes.reports || []);
    setAuditLogs(audRes.logs || []);
    setAiLogs(audRes.aiLogs || []);
    setUniversities(univRes.universities || []);
    setCourses(univRes.courses || []);
  };

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      await loadOverview();
      if (mode === 'vault') {
        await loadDocs(docPage);
      } else {
        await loadGovernance();
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load vault workspace.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [mode]);

  useEffect(() => {
    if (mode === 'vault') {
      loadDocs(docPage).catch(() => {});
    }
  }, [docPage, docSearch, shelfFilter, processingFilter, rightsFilter, missingOnly, duplicatesOnly, archivedOnly]);

  // Poll running export jobs automatically
  useEffect(() => {
    const hasRunning = exportJobs.some((j) => j.status === 'running' || j.status === 'pending');
    if (!hasRunning) return;
    const t = setInterval(() => {
      loadOverview().catch(() => {});
    }, 1800);
    return () => clearInterval(t);
  }, [exportJobs]);

  const readFileBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = reject;
      r.readAsDataURL(file);
    });

  const handleStartExport = async (simulateFailure = false) => {
    if (exportScope === 'selected_documents' && selectedDocProductIds.length === 0) {
      setError('Select one or more documents in the Central Document Vault table below first.');
      return;
    }
    setExportRunning(true);
    setError(null);
    setNotice(null);
    try {
      const splitBytes = Number(exportSplitMb) > 0 ? Math.round(Number(exportSplitMb) * 1024 * 1024) : undefined;
      const res = await apiRequest<{ job: ExportJobItem }>('/api/admin/vault/export', {
        method: 'POST',
        isAdmin: true,
        body: JSON.stringify({
          scope: exportScope,
          categorySlug: exportScope === 'category' ? exportCatSlug : undefined,
          selectedProductIds: exportScope === 'selected_documents' ? selectedDocProductIds : undefined,
          includeUnpublished: exportIncludeUnpublished,
          maxVolumeBytes: splitBytes,
          simulateFailure,
          wait: false,
        }),
      });
      setNotice(`Export job ${res.job.job_uid} started (${res.job.status}).`);
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Failed to launch export.');
      await loadOverview().catch(() => {});
    } finally {
      setExportRunning(false);
    }
  };

  const handleRetryExport = async (jobUid: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ job: ExportJobItem }>(`/api/admin/vault/export/${encodeURIComponent(jobUid)}/retry`, {
        method: 'POST',
        isAdmin: true,
      });
      setNotice(`Export ${res.job.job_uid} retried and completed (${res.job.volume_count} ZIP file(s)).`);
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Export retry failed.');
    }
  };

  const handleCreateBackup = async () => {
    setBackupRunning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ backup: BackupJobItem }>('/api/admin/vault/backups', {
        method: 'POST',
        isAdmin: true,
      });
      setNotice(`Backup ${res.backup.backup_uid} created (${formatBytes(res.backup.total_bytes)}) and SHA-256 verified.`);
      await loadOverview();
    } catch (err: any) {
      setError(err?.message || 'Backup creation failed.');
    } finally {
      setBackupRunning(false);
    }
  };

  const handleImportZipFile = async (file: File) => {
    setImportingZip(true);
    setError(null);
    setNotice(null);
    try {
      const zipBase64 = await readFileBase64(file);
      const res = await apiRequest<any>('/api/admin/vault/backups/import-zip', {
        method: 'POST',
        isAdmin: true,
        body: JSON.stringify({ zipBase64, confirmOverwrite: true }),
      });
      setNotice(`Imported archive cleanly: ${res.restoredFiles} files restored, pre-restore snapshot ${res.preRestoreBackupUid}.`);
      await loadAll();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'ZIP import failed.');
    } finally {
      setImportingZip(false);
    }
  };

  if (loading && !stats) {
    return <div className="h-64 animate-pulse rounded-2xl border border-[#E6DFD3] bg-white" />;
  }

  return (
    <div className="space-y-6">
      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">{error}</div>}
      {notice && <div className="rounded-xl border border-[#0D7A5F] bg-[#EAF4F0] p-4 text-xs text-[#085340]">{notice}</div>}

      {mode === 'vault' ? (
        <>
          {/* Vault Metrics Strip */}
          {stats && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { label: 'Vault Documents', value: stats.totalDocuments.toLocaleString(), sub: `${stats.publishedDocuments} live · ${stats.archivedDocuments} archived` },
                { label: 'Storage Used', value: formatBytes(stats.totalStorageUsedBytes), sub: stats.diskFreeBytes ? `${formatBytes(stats.diskFreeBytes)} disk free` : 'Local Vault' },
                { label: 'Text Extracted', value: stats.extractedTextCount.toLocaleString(), sub: `${stats.ocrNeededCount} scanned / OCR needed` },
                { label: 'Missing / Failed', value: `${stats.missingDocuments} / ${stats.failedDocuments}`, sub: `${stats.duplicateDocuments} duplicate SHA-256` },
                { label: 'Last Backup', value: stats.lastBackupAt ? new Date(stats.lastBackupAt).toLocaleDateString() : 'None yet', sub: `Schedule: ${backupScheduleTier}` },
                { label: 'Last ZIP Export', value: stats.lastExportAt ? new Date(stats.lastExportAt).toLocaleDateString() : 'None yet', sub: `${exportJobs.length} recent job(s)` },
              ].map((kpi) => (
                <div key={kpi.label} className="rounded-xl border border-[#E6DFD3] bg-white p-4">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#5A6577]">{kpi.label}</p>
                  <p className="mt-1 font-mono text-lg font-bold text-[#111B2E]">{kpi.value}</p>
                  <p className="mt-0.5 text-[11px] text-[#4A5568]">{kpi.sub}</p>
                </div>
              ))}
            </div>
          )}

          {/* Export Complete Library & Backups Card Row */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Complete Library ZIP Export */}
            <div className="lg:col-span-6 rounded-2xl border border-[#DFC793] bg-white p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-wider text-[#9A6D1C]">
                    Full Ownership &amp; Portability
                  </p>
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">
                    Export Complete Library (ZIP)
                  </h2>
                  <p className="mt-1 text-xs text-[#4A5568]">
                    Packages all PDFs, digital manuscripts, book covers, JSON metadata manifests, and SHA-256 verification checksums. Auto-splits into numbered parts when a max volume size is set.
                  </p>
                </div>
                <FileArchive className="h-6 w-6 text-[#9A6D1C] shrink-0" />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <select
                  value={exportScope}
                  onChange={(e) => setExportScope(e.target.value as any)}
                  aria-label="Export scope"
                  className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 font-semibold"
                >
                  <option value="complete_library">Complete Library</option>
                  <option value="category">Single Category</option>
                  <option value="selected_documents">
                    Selected Documents ({selectedDocProductIds.length})
                  </option>
                </select>
                {exportScope === 'category' ? (
                  <select
                    value={exportCatSlug}
                    onChange={(e) => setExportCatSlug(e.target.value)}
                    aria-label="Export category"
                    className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5"
                  >
                    {categories.map((c) => (
                      <option key={c.slug} value={c.slug}>{c.name}</option>
                    ))}
                  </select>
                ) : (
                  <select
                    value={exportSplitMb}
                    onChange={(e) => setExportSplitMb(e.target.value)}
                    aria-label="Volume split size"
                    className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5"
                  >
                    <option value="0">Single Archive (Default 500MB limit)</option>
                    <option value="25">Split Every 25 MB</option>
                    <option value="10">Split Every 10 MB</option>
                    <option value="2">Split Every 2 MB (Multi-Part Test)</option>
                  </select>
                )}
                <button
                  type="button"
                  disabled={exportRunning}
                  onClick={() => handleStartExport(false)}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[#0D7A5F] px-3 text-xs font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{exportRunning ? 'Packaging...' : 'Run ZIP Export'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#111B2E]">
                  <input
                    type="checkbox"
                    checked={exportIncludeUnpublished}
                    onChange={(e) => setExportIncludeUnpublished(e.target.checked)}
                    className="accent-[#0D7A5F]"
                  />
                  <span>Include unpublished &amp; archived drafts</span>
                </label>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleStartExport(true)}
                    className="font-mono text-[#718096] underline hover:text-[#111B2E]"
                  >
                    Failure Test
                  </button>
                  <button
                    type="button"
                    onClick={() => loadOverview()}
                    className="inline-flex items-center gap-1 font-semibold text-[#0D7A5F]"
                  >
                    <RefreshCw className="h-3 w-3" /> Refresh
                  </button>
                </div>
              </div>

              <div className="max-h-56 space-y-2 overflow-y-auto">
                {exportJobs.map((job) => {
                  const processedCount = job.processed_files ?? job.processed_items ?? 0;
                  const totalCount = job.total_files ?? job.total_items ?? 0;
                  const totalSize = job.total_size_bytes ?? job.total_bytes ?? 0;
                  const jobSha = job.manifest_sha256 ?? job.checksum_sha256 ?? '';
                  return (
                    <div key={job.job_uid} className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-3 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#111B2E]">
                          {job.job_uid} · {job.scope} ({processedCount}/{totalCount})
                        </span>
                        <span
                          className={`font-mono uppercase font-semibold ${
                            job.status === 'completed'
                              ? 'text-[#0D7A5F]'
                              : job.status === 'failed'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {job.status} ({job.progress_pct}%)
                        </span>
                      </div>
                      {job.error_message && <p className="text-red-700">{job.error_message}</p>}
                      {job.status === 'failed' && (
                        <button
                          type="button"
                          onClick={() => handleRetryExport(job.job_uid)}
                          className="inline-flex items-center gap-1 rounded border border-[#111B2E] bg-white px-2.5 py-1 text-[11px] font-semibold"
                        >
                          <RotateCcw className="h-3 w-3" /> Retry Export
                        </button>
                      )}
                      {job.status === 'completed' && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {(job.volumes?.length ? job.volumes : [{ partNumber: 1, filename: 'SKILLVAULT_COMPLETE_BACKUP.zip', sizeBytes: totalSize, sha256: jobSha }]).map((vol: any) => (
                            <button
                              key={vol.partNumber}
                              type="button"
                              onClick={() =>
                                downloadProtectedBlob(
                                  `/api/admin/vault/export/${encodeURIComponent(job.job_uid)}/download?part=${vol.partNumber}`,
                                  vol.filename,
                                  true
                                )
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#111B2E] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0D7A5F]"
                            >
                              <Download className="h-3 w-3" />
                              <span>
                                {job.volume_count > 1 ? `Part ${vol.partNumber}/${job.volume_count}` : 'Download ZIP'} ({formatBytes(vol.sizeBytes)})
                              </span>
                            </button>
                          ))}
                          {jobSha && (
                            <span className="font-mono text-[10px] text-[#5A6577]">
                              SHA-256: {jobSha.slice(0, 16)}…
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Automated & Manual Backups + ZIP Restore */}
            <div className="lg:col-span-6 rounded-2xl border border-[#E6DFD3] bg-white p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-wider text-[#0D7A5F]">
                    Database &amp; Document Recovery
                  </p>
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">
                    Backups, Scheduler &amp; ZIP Restore
                  </h2>
                  <p className="mt-1 text-xs text-[#4A5568]">
                    Creates an atomic SQLite snapshot + full vault ZIP archive with SHA-256 checksums. Restores automatically take a pre-restore safety snapshot first.
                  </p>
                </div>
                <History className="h-6 w-6 text-[#0D7A5F] shrink-0" />
              </div>

              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <button
                  type="button"
                  disabled={backupRunning}
                  onClick={handleCreateBackup}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#111B2E] px-3.5 font-semibold text-white hover:bg-[#0D7A5F] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{backupRunning ? 'Creating Backup...' : 'Create Manual Backup Now'}</span>
                </button>

                <button
                  type="button"
                  disabled={testingRestore}
                  onClick={async () => {
                    setTestingRestore(true);
                    setError(null);
                    setNotice(null);
                    try {
                      const rep = await runBackupTestRestore();
                      setNotice(
                        rep.ok
                          ? `Test Restore PASSED (${rep.backupUid}): ${rep.verifiedFiles} SHA-256 files verified, SQLite integrity "${rep.sqliteIntegrity}", ${rep.samplePdfsValid}/${rep.samplePdfsChecked} PDFs checked.`
                          : `Test Restore FAILED (${rep.backupUid}): ${rep.error || `${rep.checksumMismatches} checksum mismatches`}`
                      );
                      await loadOverview();
                    } catch (err: any) {
                      setError(err?.message || 'Test restore verification failed.');
                    } finally {
                      setTestingRestore(false);
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#0D7A5F] bg-[#EAF4F0] px-3.5 font-semibold text-[#0D7A5F] hover:bg-[#0D7A5F] hover:text-white disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>{testingRestore ? 'Verifying in Sandbox...' : 'Test Restore'}</span>
                </button>

                <select
                  value={backupScheduleTier}
                  onChange={async (e) => {
                    const prevTier = backupScheduleTier;
                    const tier = e.target.value;
                    setBackupScheduleTier(tier);
                    setError(null);
                    try {
                      await apiRequest('/api/admin/vault/backups/schedule', {
                        method: 'PATCH',
                        isAdmin: true,
                        body: JSON.stringify({ scheduleTier: tier }),
                      });
                      setNotice(`Automated backup schedule set to "${tier}".`);
                    } catch (err: any) {
                      setBackupScheduleTier(prevTier);
                      setError(err?.message || 'Failed to update backup schedule.');
                    }
                  }}
                  aria-label="Backup schedule"
                  className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 font-semibold"
                >
                  <option value="manual">Schedule: Manual Only</option>
                  <option value="daily">Schedule: Automated Daily</option>
                  <option value="weekly">Schedule: Automated Weekly</option>
                  <option value="monthly">Schedule: Automated Monthly</option>
                </select>

                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 font-semibold text-[#111B2E] hover:border-[#0D7A5F]">
                  <Upload className="h-3.5 w-3.5 text-[#0D7A5F]" />
                  <span>{importingZip ? 'Importing ZIP...' : 'Import Backup ZIP'}</span>
                  <input
                    type="file"
                    accept=".zip,application/zip"
                    disabled={importingZip}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleImportZipFile(f);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              {backupStatus && (
                <div className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-3.5 space-y-2 text-xs">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <p className="font-mono text-[10px] uppercase text-[#5A6577]">Last Verified Backup</p>
                      <p className="font-mono font-semibold text-[#111B2E]">
                        {backupStatus.lastBackupAt ? new Date(backupStatus.lastBackupAt).toLocaleDateString() : 'None yet'}
                      </p>
                    </div>
                    <div>
                      <p className="font-mono text-[10px] uppercase text-[#5A6577]">Files &amp; Archive Size</p>
                      <p className="font-mono font-semibold text-[#111B2E]">
                        {backupStatus.lastBackupFilesCount} files ({formatBytes(backupStatus.lastBackupSizeBytes)})
                      </p>
                    </div>
                    <div>
                      <p className="font-mono text-[10px] uppercase text-[#5A6577]">At-Rest Encryption</p>
                      <p className="font-mono font-semibold text-[#111B2E]">
                        {backupStatus.encryptionEnabledInEnv ? 'AES-256-GCM Active' : 'Standard ZIP'}
                      </p>
                    </div>
                    <div>
                      <p className="font-mono text-[10px] uppercase text-[#5A6577]">Test Restore Check</p>
                      <p
                        className={`font-mono font-bold uppercase ${
                          backupStatus.lastRestorationTestStatus === 'passed'
                            ? 'text-[#0D7A5F]'
                            : backupStatus.lastRestorationTestStatus === 'failed'
                              ? 'text-red-700'
                              : 'text-amber-800'
                        }`}
                      >
                        {backupStatus.lastRestorationTestStatus.replace('_', ' ')}
                      </p>
                    </div>
                  </div>
                  {backupStatus.alerts.length > 0 && (
                    <div className="space-y-1 border-t border-[#E6DFD3] pt-2">
                      {backupStatus.alerts.map((al, i) => (
                        <p
                          key={i}
                          className={
                            al.level === 'error'
                              ? 'text-red-800 font-semibold'
                              : al.level === 'warning'
                                ? 'text-amber-800 font-medium'
                                : 'text-[#4A5568]'
                          }
                        >
                          • {al.message}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {restoreConfirmBackup && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs space-y-2">
                  <p className="font-semibold text-amber-950">
                    Confirm Restore from {restoreConfirmBackup.backup_uid}?
                  </p>
                  <p className="text-amber-900">
                    This verifies the archive SHA-256 checksum, takes a safety snapshot of current state, and restores files into the active vault.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await apiRequest<any>(
                            `/api/admin/vault/backups/${encodeURIComponent(restoreConfirmBackup.backup_uid)}/restore`,
                            {
                              method: 'POST',
                              isAdmin: true,
                              body: JSON.stringify({ confirmOverwrite: true }),
                            }
                          );
                          setRestoreConfirmBackup(null);
                          setNotice(`Restored ${res.restoredFiles} files (pre-restore snapshot: ${res.preRestoreBackupUid}).`);
                          await loadAll();
                          onCatalogUpdated();
                        } catch (err: any) {
                          setError(err?.message || 'Restore failed.');
                        }
                      }}
                      className="rounded-lg bg-amber-800 px-3 py-1.5 font-semibold text-white"
                    >
                      Confirm Restore
                    </button>
                    <button
                      type="button"
                      onClick={() => setRestoreConfirmBackup(null)}
                      className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 font-semibold"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div className="max-h-56 space-y-2 overflow-y-auto">
                {backupJobs.map((b) => (
                  <div key={b.backup_uid} className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-3 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-mono font-semibold text-[#111B2E]">
                        {b.backup_uid} · {b.backup_type} ({formatBytes(b.total_bytes)})
                      </p>
                      <p className="text-[11px] text-[#5A6577]">
                        {b.files_count} files · SHA-256: {b.checksum_sha256.slice(0, 14)}… · {new Date(b.created_at).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          downloadProtectedBlob(
                            `/api/admin/vault/backups/${encodeURIComponent(b.backup_uid)}/download`,
                            `${b.backup_uid}.zip`,
                            true
                          )
                        }
                        className="rounded-lg border border-[#DCD4C6] bg-white px-2.5 py-1 font-semibold hover:border-[#0D7A5F]"
                      >
                        Download
                      </button>
                      <button
                        type="button"
                        onClick={() => setRestoreConfirmBackup(b)}
                        className="rounded-lg border border-[#111B2E] bg-white px-2.5 py-1 font-semibold hover:bg-[#111B2E] hover:text-white"
                      >
                        Restore
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Storage Portability & Provider Migration */}
          <div className="rounded-2xl border border-[#E6DFD3] bg-white p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-[#0D7A5F]">
                  Vendor-Neutral Storage Adapter Layer
                </p>
                <h2 className="font-display text-xl font-bold text-[#111B2E]">
                  Storage Portability &amp; Non-Destructive Migration
                </h2>
                <p className="mt-1 text-xs text-[#4A5568]">
                  Configure additional storage backends (Secondary Local Mirror, Cloudflare R2, or S3-Compatible Object Storage). Credentials stay strictly in server environment variables; migrations copy and SHA-256 verify objects before any cutover.
                </p>
              </div>
              <CloudCog className="h-6 w-6 text-[#0D7A5F]" />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Configured Providers List */}
              <div className="lg:col-span-7 space-y-2.5">
                {providers.map((prov) => (
                  <div
                    key={prov.id}
                    className={`rounded-xl border p-3.5 text-xs flex flex-wrap items-center justify-between gap-3 ${
                      prov.is_default ? 'border-[#0D7A5F] bg-[#F4FAF7]' : 'border-[#E6DFD3] bg-[#FAF7F2]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <HardDrive className="h-4 w-4 text-[#0D7A5F]" />
                        <span className="font-semibold text-[#111B2E]">{prov.name}</span>
                        {prov.is_default && (
                          <span className="font-mono text-[10px] font-bold uppercase text-[#0D7A5F]">ACTIVE DEFAULT</span>
                        )}
                        {!prov.is_active && (
                          <span className="font-mono text-[10px] uppercase text-[#718096]">DEACTIVATED</span>
                        )}
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-[#4A5568]">
                        {prov.provider_type} · target: {prov.root_path_or_bucket}
                        {prov.env_secret_prefix ? ` · env prefix: ${prov.env_secret_prefix}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const r = await apiRequest<{ health: { ok: boolean; message: string } }>(
                              `/api/admin/vault/providers/${prov.id}/test`,
                              { method: 'POST', isAdmin: true }
                            );
                            if (r.health.ok) setNotice(`Provider "${prov.name}": ${r.health.message}`);
                            else setError(`Provider "${prov.name}": ${r.health.message}`);
                            await loadOverview();
                          } catch (err: any) {
                            setError(err?.message || 'Test failed.');
                          }
                        }}
                        className="rounded border border-[#DCD4C6] bg-white px-2.5 py-1 font-semibold hover:border-[#0D7A5F]"
                      >
                        Test
                      </button>
                      {!prov.is_default && prov.is_active && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await apiRequest(`/api/admin/vault/providers/${prov.id}/cutover`, {
                                  method: 'POST',
                                  isAdmin: true,
                                });
                                setNotice(`Active storage switched to "${prov.name}".`);
                                await loadOverview();
                              } catch (err: any) {
                                setError(err?.message || 'Cutover failed — run verified migration first.');
                              }
                            }}
                            className="rounded bg-[#111B2E] px-2.5 py-1 font-semibold text-white hover:bg-[#0D7A5F]"
                          >
                            Switch Default
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              setError(null);
                              try {
                                await apiRequest(`/api/admin/vault/providers/${prov.id}/deactivate`, {
                                  method: 'POST',
                                  isAdmin: true,
                                });
                                setNotice(`Provider "${prov.name}" deactivated safely; files remain untouched.`);
                                await loadOverview();
                              } catch (err: any) {
                                setError(err?.message || 'Failed to deactivate storage provider.');
                              }
                            }}
                            className="rounded border border-red-200 bg-white px-2.5 py-1 text-red-700"
                          >
                            Deactivate
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}

                {/* Migration Runner */}
                <div className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-3.5 space-y-2.5 text-xs">
                  <p className="font-semibold text-[#111B2E]">Run Verified Object Migration</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={sourceProvId}
                      onChange={(e) => setSourceProvId(Number(e.target.value))}
                      aria-label="Source provider"
                      className="h-9 rounded-lg border border-[#DCD4C6] bg-white px-2.5"
                    >
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>From: {p.name}</option>
                      ))}
                    </select>
                    <select
                      value={targetProvId}
                      onChange={(e) => setTargetProvId(Number(e.target.value))}
                      aria-label="Target provider"
                      className="h-9 rounded-lg border border-[#DCD4C6] bg-white px-2.5"
                    >
                      <option value={0}>Select target provider...</option>
                      {providers
                        .filter((p) => p.id !== sourceProvId && p.is_active)
                        .map((p) => (
                          <option key={p.id} value={p.id}>To: {p.name}</option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={migrating || !targetProvId}
                      onClick={async () => {
                        setMigrating(true);
                        setError(null);
                        setNotice(null);
                        try {
                          const r = await apiRequest<{ migration: MigrationJobItem }>('/api/admin/vault/migrate', {
                            method: 'POST',
                            isAdmin: true,
                            body: JSON.stringify({ sourceProviderId: sourceProvId, targetProviderId: targetProvId }),
                          });
                          setNotice(
                            `Migration ${r.migration.migration_uid} (${r.migration.status}): ${r.migration.verified_files}/${r.migration.total_files} SHA-256 verified.`
                          );
                          await loadOverview();
                        } catch (err: any) {
                          setError(err?.message || 'Migration failed.');
                        } finally {
                          setMigrating(false);
                        }
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0D7A5F] px-3.5 font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
                    >
                      {migrating ? 'Migrating & Verifying...' : 'Copy & Verify Objects'}
                    </button>
                  </div>
                  {migrationJobs.slice(0, 3).map((mj) => (
                    <p key={mj.migration_uid} className="font-mono text-[11px] text-[#4A5568]">
                      {mj.migration_uid}: {mj.status} · {mj.verified_files}/{mj.total_files} verified · {mj.failed_files} failed ({formatBytes(mj.total_bytes)})
                    </p>
                  ))}
                </div>
              </div>

              {/* Add Provider Form */}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  setNotice(null);
                  try {
                    const res = await apiRequest<{ provider: StorageProviderItem; health: { ok: boolean; message: string } }>(
                      '/api/admin/vault/providers',
                      {
                        method: 'POST',
                        isAdmin: true,
                        body: JSON.stringify({
                          name: newProvName,
                          providerType: newProvType,
                          rootPathOrBucket: newProvBucket,
                          endpointUrl: newProvEndpoint,
                          region: newProvRegion,
                          envSecretPrefix: newProvSecretPrefix,
                        }),
                      }
                    );
                    setNotice(`Added "${res.provider.name}": ${res.health.message}`);
                    setNewProvName('');
                    setNewProvBucket('');
                    setTargetProvId(res.provider.id);
                    await loadOverview();
                  } catch (err: any) {
                    setError(err?.message || 'Could not add provider.');
                  }
                }}
                className="lg:col-span-5 rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-4 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-[#111B2E]">Add Destination Storage Provider</p>
                </div>
                <input
                  type="text"
                  required
                  value={newProvName}
                  onChange={(e) => setNewProvName(e.target.value)}
                  placeholder="Provider Name (e.g. Local Mirror or S3 Bucket)"
                  className="h-9 w-full rounded-lg border border-[#DCD4C6] bg-white px-3"
                />
                <select
                  value={newProvType}
                  onChange={(e) => {
                    const nextType = e.target.value as 'secondary_local' | 'r2_bucket' | 's3_compatible';
                    setNewProvType(nextType);
                    if (nextType === 'r2_bucket') {
                      setNewProvRegion('auto');
                      setNewProvSecretPrefix('R2_VAULT');
                    } else if (nextType === 's3_compatible') {
                      setNewProvSecretPrefix('S3_VAULT');
                    }
                  }}
                  className="h-9 w-full rounded-lg border border-[#DCD4C6] bg-white px-3"
                >
                  <option value="secondary_local">Secondary Local Mirror Folder</option>
                  <option value="r2_bucket">Cloudflare R2 Object Bucket (S3 API)</option>
                  <option value="s3_compatible">S3-Compatible Object Storage (AWS S3 / MinIO)</option>
                </select>
                <input
                  type="text"
                  required
                  value={newProvBucket}
                  onChange={(e) => setNewProvBucket(e.target.value)}
                  placeholder={
                    newProvType === 'secondary_local'
                      ? 'Subfolder under storage_mirrors/ (e.g. vault_mirror)'
                      : newProvType === 'r2_bucket'
                        ? 'R2 Bucket Name (e.g. skillvault-library)'
                        : 'Bucket Name'
                  }
                  className="h-9 w-full rounded-lg border border-[#DCD4C6] bg-white px-3 font-mono"
                />
                {(newProvType === 's3_compatible' || newProvType === 'r2_bucket') && (
                  <>
                    <input
                      type="url"
                      value={newProvEndpoint}
                      onChange={(e) => setNewProvEndpoint(e.target.value)}
                      placeholder={
                        newProvType === 'r2_bucket'
                          ? 'https://<ACCOUNT_ID>.r2.cloudflarestorage.com'
                          : 'S3 Endpoint URL (https://s3.us-east-1.amazonaws.com)'
                      }
                      className="h-9 w-full rounded-lg border border-[#DCD4C6] bg-white px-3 font-mono"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={newProvRegion}
                        onChange={(e) => setNewProvRegion(e.target.value)}
                        placeholder="Region (auto / us-east-1)"
                        className="h-9 rounded-lg border border-[#DCD4C6] bg-white px-3 font-mono"
                      />
                      <input
                        type="text"
                        value={newProvSecretPrefix}
                        onChange={(e) => setNewProvSecretPrefix(e.target.value.toUpperCase())}
                        placeholder={newProvType === 'r2_bucket' ? 'ENV Prefix (R2_VAULT)' : 'ENV Prefix (S3_VAULT)'}
                        className="h-9 rounded-lg border border-[#DCD4C6] bg-white px-3 font-mono"
                      />
                    </div>
                    <p className="text-[11px] text-[#5A6577]">
                      Server reads <code className="font-mono">{newProvSecretPrefix}_ACCESS_KEY_ID</code> &amp; <code className="font-mono">{newProvSecretPrefix}_SECRET_ACCESS_KEY</code> from environment Secrets.
                    </p>
                  </>
                )}
                <button
                  type="submit"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#111B2E] px-4 font-semibold text-white hover:bg-[#0D7A5F]"
                >
                  <Plus className="h-3.5 w-3.5" /> Add &amp; Test Provider
                </button>
              </form>
            </div>

            {cloudflareStatus && (
              <div className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-bold uppercase text-[#111B2E]">
                    Database &amp; Vault Capacity Monitor
                  </span>
                  <span className="font-mono text-[#0D7A5F]">
                    {cloudflareStatus.vaultStorage.totalDocuments.toLocaleString()} Registered Documents
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="rounded-lg border border-[#E6DFD3] bg-white p-3">
                    <p className="font-mono text-[10px] uppercase text-[#5A6577]">Database Size</p>
                    <p className="font-mono font-bold text-[#111B2E] mt-1">
                      {formatBytes(cloudflareStatus.d1Database.currentBytes)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#E6DFD3] bg-white p-3">
                    <p className="font-mono text-[10px] uppercase text-[#5A6577]">Central Vault Storage</p>
                    <p className="font-mono font-bold text-[#111B2E] mt-1">
                      {formatBytes(cloudflareStatus.vaultStorage.currentBytes)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#E6DFD3] bg-white p-3">
                    <p className="font-mono text-[10px] uppercase text-[#5A6577]">Largest PDF Asset</p>
                    <p className="font-mono font-bold text-[#111B2E] mt-1">
                      {formatBytes(cloudflareStatus.pagesLimits.largestPdfBytes)}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Central Library Document Manager */}
          <div className="rounded-2xl border border-[#E6DFD3] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold text-[#111B2E]">
                  Central Document Vault ({docTotal.toLocaleString()} Documents)
                </h2>
                <p className="text-xs text-[#4A5568]">
                  Search by title, unique document ID (<code className="font-mono">SVDOC-...</code>), filename, course tags, or extracted full text.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBatchResults(null);
                    setShowBatchPdfModal(true);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#0D7A5F] bg-[#EAF4F0] px-3 text-xs font-semibold text-[#0D7A5F] hover:bg-[#0D7A5F] hover:text-white"
                >
                  <Upload className="h-3.5 w-3.5" /> Upload Multiple PDFs
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZipPdfResults(null);
                    setShowZipPdfModal(true);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#111B2E] bg-white px-3 text-xs font-semibold text-[#111B2E] hover:bg-[#111B2E] hover:text-white"
                >
                  <FileArchive className="h-3.5 w-3.5" /> Import PDFs ZIP
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setError(null);
                    try {
                      const r = await apiRequest<any>('/api/admin/vault/reconcile', { method: 'POST', isAdmin: true });
                      setNotice(`Reconciled vault: ${r.result.synced} documents verified (${r.result.missing} missing, ${r.result.duplicates} duplicates).`);
                      await loadAll();
                    } catch (err: any) {
                      setError(err?.message || 'Vault reconciliation failed.');
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 text-xs font-semibold hover:border-[#0D7A5F]"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Reconcile Integrity
                </button>
                <button
                  type="button"
                  disabled={batchExtracting}
                  onClick={async () => {
                    setBatchExtracting(true);
                    setError(null);
                    try {
                      const r = await apiRequest<any>('/api/admin/vault/extract-batch', {
                        method: 'POST',
                        isAdmin: true,
                        body: JSON.stringify({ limit: 30 }),
                      });
                      setNotice(`Extracted text for ${r.summary.processed} books (${r.summary.extracted} text layers, ${r.summary.ocrNeeded} scanned).`);
                      await loadAll();
                    } catch (err: any) {
                      setError(err?.message || 'Batch text extraction failed.');
                    } finally {
                      setBatchExtracting(false);
                    }
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0D7A5F] px-3 text-xs font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
                >
                  <FileSearch className="h-3.5 w-3.5" />
                  <span>{batchExtracting ? 'Extracting Text...' : 'Batch Extract Text (Next 30)'}</span>
                </button>
              </div>
            </div>

            {/* Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
              <input
                type="search"
                value={docSearch}
                onChange={(e) => {
                  setDocSearch(e.target.value);
                  setDocPage(1);
                }}
                placeholder="Search title, SVDOC ID, filename, or PDF content..."
                className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 lg:col-span-2"
              />
              <select
                value={shelfFilter}
                onChange={(e) => {
                  setShelfFilter(e.target.value);
                  setDocPage(1);
                }}
                className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5"
              >
                <option value="all">All Subject Shelves</option>
                {SHELVES.map((s) => (
                  <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                ))}
              </select>
              <select
                value={processingFilter}
                onChange={(e) => {
                  setProcessingFilter(e.target.value);
                  setDocPage(1);
                }}
                className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5"
              >
                <option value="all">All Extraction States</option>
                <option value="text_extracted">Text Extracted</option>
                <option value="pending">Pending Extraction</option>
                <option value="ocr_needed">Scanned / OCR Needed</option>
                <option value="failed">Extraction Failed</option>
              </select>
              <select
                value={rightsFilter}
                onChange={(e) => {
                  setRightsFilter(e.target.value);
                  setDocPage(1);
                }}
                className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5"
              >
                <option value="all">All Rights Statuses</option>
                <option value="owned">Owned / Original</option>
                <option value="licensed">Licensed Distribution</option>
                <option value="public_domain">Open / Public Domain</option>
                <option value="pending_verification">Pending Verification</option>
              </select>
            </div>

            <div className="flex flex-wrap gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={missingOnly} onChange={(e) => { setMissingOnly(e.target.checked); setDocPage(1); }} />
                <span>Missing Files Only</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={duplicatesOnly} onChange={(e) => { setDuplicatesOnly(e.target.checked); setDocPage(1); }} />
                <span>Duplicate Hashes Only</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={archivedOnly} onChange={(e) => { setArchivedOnly(e.target.checked); setDocPage(1); }} />
                <span>Archived Only</span>
              </label>
            </div>

            {/* Documents Table */}
            <div className="overflow-x-auto rounded-xl border border-[#E6DFD3]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[#4A5568]">
                  <tr>
                    <th className="px-3 py-2.5">Select</th>
                    <th className="px-3 py-2.5">Doc ID &amp; Title</th>
                    <th className="px-3 py-2.5">Shelf &amp; File</th>
                    <th className="px-3 py-2.5">Extraction</th>
                    <th className="px-3 py-2.5">Rights &amp; State</th>
                    <th className="px-3 py-2.5">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {docs.map((d) => (
                    <tr key={d.id} className={d.is_archived ? 'bg-[#FAF7F2] opacity-75' : ''}>
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={selectedDocProductIds.includes(d.product_id)}
                          onChange={(e) => {
                            setSelectedDocProductIds((prev) =>
                              e.target.checked
                                ? [...new Set([...prev, d.product_id])]
                                : prev.filter((id) => id !== d.product_id)
                            );
                          }}
                          className="accent-[#0D7A5F]"
                        />
                      </td>
                      <td className="px-3 py-2.5 max-w-xs">
                        <p className="font-mono text-[10px] font-semibold text-[#0D7A5F]">{d.doc_uid} · v{d.version_count || 1}</p>
                        <p className="font-semibold text-[#111B2E] truncate">{d.title}</p>
                        <p className="text-[11px] text-[#5A6577] truncate">
                          {d.author} · {d.edition || '1st Ed.'}
                          {d.academic_level ? ` · ${d.academic_level}` : ''}
                        </p>
                      </td>
                      <td className="px-3 py-2.5">
                        <p className="inline-flex items-center gap-1 font-mono text-[11px] text-[#111B2E]">
                          <FolderOpen className="h-3 w-3 text-[#0D7A5F]" /> {d.folder_shelf}
                        </p>
                        <p className="font-mono text-[10px] text-[#5A6577] truncate max-w-[180px]">{d.original_filename}</p>
                        <p className="font-mono text-[10px] text-[#718096]">
                          {formatBytes(d.file_size_bytes)} · {d.page_count || 0}p · {d.sha256 ? d.sha256.slice(0, 10) : 'no hash'}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">
                        <span
                          className={
                            d.processing_status === 'text_extracted'
                              ? 'text-[#0D7A5F] font-semibold'
                              : d.processing_status === 'ocr_needed'
                              ? 'text-amber-700 font-semibold'
                              : 'text-[#5A6577]'
                          }
                        >
                          {d.processing_status}
                        </span>
                        {d.extracted_pages_count > 0 && (
                          <p className="text-[10px] text-[#5A6577]">{d.extracted_pages_count} indexed units</p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">
                        <p>{d.content_rights_status || 'owned'}</p>
                        {Boolean(d.is_archived) && <p className="text-amber-700 font-semibold">ARCHIVED</p>}
                        {Boolean(d.is_missing) && <p className="text-red-700 font-semibold">MISSING FILE</p>}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              downloadProtectedBlob(
                                `/api/admin/vault/documents/${encodeURIComponent(d.doc_uid)}/download`,
                                d.original_filename || `${d.slug}.pdf`,
                                true
                              )
                            }
                            title="Download original unaltered file"
                            className="rounded border border-[#DCD4C6] px-2 py-1 hover:border-[#0D7A5F]"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              setError(null);
                              try {
                                const r = await apiRequest<any>(`/api/admin/vault/extract/${d.product_id}`, {
                                  method: 'POST',
                                  isAdmin: true,
                                });
                                setNotice(`Extracted ${d.title}: ${r.result.status} (${r.result.totalWords} words).`);
                                await loadDocs(docPage);
                              } catch (err: any) {
                                setError(err?.message || 'Extraction failed.');
                              }
                            }}
                            title="Run PDF Text Extraction"
                            className="rounded border border-[#DCD4C6] px-2 py-1 hover:border-[#0D7A5F]"
                          >
                            <FileSearch className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingDoc(d);
                              setEditShelf(d.folder_shelf);
                              setEditRights(d.content_rights_status || 'owned');
                              setEditEdition(d.edition || '1st Edition');
                              setEditYear(d.publication_year ? String(d.publication_year) : '');
                              setEditAcademicLevel(d.academic_level || '');
                              setEditCourseSubject(d.course_subject || '');
                              try {
                                const parsed = JSON.parse(d.course_tags || '[]');
                                setEditCourseTags(Array.isArray(parsed) ? parsed.join(', ') : '');
                              } catch {
                                setEditCourseTags('');
                              }
                              setEditFilename(d.original_filename || '');
                            }}
                            title="Edit shelf, filename, rights & course tags"
                            className="rounded border border-[#DCD4C6] px-2 py-1 hover:border-[#0D7A5F]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setReplacingDoc(d);
                              setReplacePdfBase64('');
                              setReplaceFilename(d.original_filename || `${d.slug}.pdf`);
                              setReplaceNote('');
                            }}
                            title="Upload replacement PDF (new version)"
                            className="rounded border border-[#DCD4C6] px-2 py-1 hover:border-[#0D7A5F]"
                          >
                            <Upload className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              setError(null);
                              try {
                                const nextArchived = !Boolean(d.is_archived);
                                await apiRequest(`/api/admin/vault/documents/${d.product_id}/archive`, {
                                  method: 'POST',
                                  isAdmin: true,
                                  body: JSON.stringify({ archived: nextArchived }),
                                });
                                setNotice(
                                  nextArchived
                                    ? `Archived "${d.title}" from storefront; original file preserved in Vault.`
                                    : `Restored "${d.title}" to active library.`
                                );
                                await loadAll();
                                onCatalogUpdated();
                              } catch (err: any) {
                                setError(err?.message || 'Failed to update archive status.');
                              }
                            }}
                            title={d.is_archived ? 'Restore from Archive' : 'Archive without deleting file'}
                            className="rounded border border-[#DCD4C6] px-2 py-1 hover:border-amber-600"
                          >
                            <Archive className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeletingDoc(d);
                              setDeleteDiskConfirm(false);
                            }}
                            title="Permanent Delete (Safe confirmation)"
                            className="rounded border border-red-200 px-2 py-1 text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {docTotalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-[#4A5568]">
                <span>Page {docPage} of {docTotalPages}</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={docPage <= 1}
                    onClick={() => setDocPage((p) => Math.max(1, p - 1))}
                    className="rounded border border-[#DCD4C6] px-3 py-1 disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={docPage >= docTotalPages}
                    onClick={() => setDocPage((p) => Math.min(docTotalPages, p + 1))}
                    className="rounded border border-[#DCD4C6] px-3 py-1 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Edit Vault Metadata Modal */}
          {editingDoc && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  try {
                    await apiRequest(`/api/admin/vault/documents/${editingDoc.product_id}`, {
                      method: 'PATCH',
                      isAdmin: true,
                      body: JSON.stringify({
                        folderShelf: editShelf,
                        contentRightsStatus: editRights,
                        edition: editEdition,
                        publicationYear: editYear ? Number(editYear) : undefined,
                        courseTags: editCourseTags,
                        academicLevel: editAcademicLevel,
                        courseSubject: editCourseSubject,
                        renameFilename: editFilename,
                      }),
                    });
                    setNotice(`Updated vault metadata for ${editingDoc.doc_uid}.`);
                    setEditingDoc(null);
                    await loadAll();
                    onCatalogUpdated();
                  } catch (err: any) {
                    setError(err?.message || 'Failed to update vault metadata.');
                  }
                }}
                className="w-full max-w-lg rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-4 text-xs shadow-xl"
              >
                <div className="flex items-center justify-between border-b border-[#E6DFD3] pb-3">
                  <h3 className="font-display text-lg font-bold text-[#111B2E]">
                    Edit Vault Record — {editingDoc.doc_uid}
                  </h3>
                  <button type="button" onClick={() => setEditingDoc(null)}><X className="h-4 w-4" /></button>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold">Vault Shelf</label>
                    <select value={editShelf} onChange={(e) => setEditShelf(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5">
                      {SHELVES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold">Rights Verification Status</label>
                    <select value={editRights} onChange={(e) => setEditRights(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5">
                      <option value="owned">Owned / Original</option>
                      <option value="licensed">Licensed Distribution</option>
                      <option value="public_domain">Public Domain / Open</option>
                      <option value="pending_verification">Pending Verification</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold">Edition</label>
                    <input type="text" value={editEdition} onChange={(e) => setEditEdition(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5" />
                  </div>
                  <div>
                    <label className="font-semibold">Publication Year</label>
                    <input type="number" value={editYear} onChange={(e) => setEditYear(e.target.value)} placeholder="2026" className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5" />
                  </div>
                  <div>
                    <label className="font-semibold">Academic Level</label>
                    <input type="text" value={editAcademicLevel} onChange={(e) => setEditAcademicLevel(e.target.value)} placeholder="e.g. 200L / Year 2" className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5" />
                  </div>
                  <div>
                    <label className="font-semibold">Course / Subject</label>
                    <input type="text" value={editCourseSubject} onChange={(e) => setEditCourseSubject(e.target.value)} placeholder="e.g. Computer Science" className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5" />
                  </div>
                </div>
                <div>
                  <label className="font-semibold">Original Filename</label>
                  <input type="text" value={editFilename} onChange={(e) => setEditFilename(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 font-mono" />
                </div>
                <div>
                  <label className="font-semibold">Course Tags (comma-separated, e.g. ENT 201, CSC 201)</label>
                  <input type="text" value={editCourseTags} onChange={(e) => setEditCourseTags(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5" />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setEditingDoc(null)} className="rounded-lg border border-[#DCD4C6] px-4 py-2 font-semibold">Cancel</button>
                  <button type="submit" className="rounded-lg bg-[#0D7A5F] px-5 py-2 font-semibold text-white">Save Changes</button>
                </div>
              </form>
            </div>
          )}

          {/* Batch Multi-PDF Upload Modal */}
          {showBatchPdfModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (batchFiles.length === 0) return;
                  const selectedSlice = batchFiles.slice(0, 25);
                  const totalBytes = selectedSlice.reduce((sum, f) => sum + f.size, 0);
                  if (totalBytes > 85 * 1024 * 1024) {
                    setError(`Selected batch is ${formatBytes(totalBytes)}. Please keep each upload batch under 85 MB.`);
                    return;
                  }
                  setBatchUploading(true);
                  setError(null);
                  try {
                    const encoded = await Promise.all(
                      selectedSlice.map(async (f) => ({
                        filename: f.name,
                        pdfBase64: await readFileBase64(f),
                      }))
                    );
                    const r = await uploadVaultPdfBatch({
                      files: encoded,
                      categorySlug: batchCategorySlug,
                      academicLevel: batchAcademicLevel,
                      courseSubject: batchCourseSubject,
                      priceNgn: batchPriceNgn,
                      autoPublish: batchAutoPublish,
                    });
                    setBatchResults(r.results);
                    setNotice(`Batch upload finished: ${r.succeeded}/${r.totalSubmitted} PDFs verified and stored in Vault.`);
                    await loadAll();
                    onCatalogUpdated();
                  } catch (err: any) {
                    setError(err?.message || 'Batch PDF upload failed.');
                  } finally {
                    setBatchUploading(false);
                  }
                }}
                className="w-full max-w-lg rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-4 text-xs shadow-xl"
              >
                <div className="flex items-center justify-between border-b border-[#E6DFD3] pb-3">
                  <h3 className="font-display text-lg font-bold text-[#111B2E]">Upload Multiple PDFs to Vault</h3>
                  <button type="button" onClick={() => setShowBatchPdfModal(false)}><X className="h-4 w-4" /></button>
                </div>
                <input
                  type="file"
                  multiple
                  required
                  accept="application/pdf"
                  onChange={(e) => setBatchFiles(Array.from(e.target.files || []))}
                  className="w-full"
                />
                {batchFiles.length > 0 && (
                  <p className="font-mono text-[#0D7A5F]">{batchFiles.length} PDF file(s) selected (max 25 per batch)</p>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold">Category</label>
                    <select value={batchCategorySlug} onChange={(e) => setBatchCategorySlug(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5">
                      {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold">Default Price (NGN)</label>
                    <input type="number" min={0} value={batchPriceNgn} onChange={(e) => setBatchPriceNgn(Number(e.target.value))} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 font-mono" />
                  </div>
                  <div>
                    <label className="font-semibold">Academic Level</label>
                    <input type="text" value={batchAcademicLevel} onChange={(e) => setBatchAcademicLevel(e.target.value)} placeholder="e.g. 100L / Year 1" className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5" />
                  </div>
                  <div>
                    <label className="font-semibold">Course / Subject</label>
                    <input type="text" value={batchCourseSubject} onChange={(e) => setBatchCourseSubject(e.target.value)} placeholder="e.g. Financial Accounting" className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5" />
                  </div>
                </div>
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={batchAutoPublish} onChange={(e) => setBatchAutoPublish(e.target.checked)} className="accent-[#0D7A5F]" />
                  <span>Auto-publish verified PDFs immediately</span>
                </label>
                {batchResults && (
                  <div className="max-h-36 overflow-y-auto rounded-lg border border-[#E6DFD3] bg-[#FAF7F2] p-2.5 space-y-1 font-mono text-[11px]">
                    {batchResults.map((res, idx) => (
                      <p key={idx} className={res.ok ? 'text-[#0D7A5F]' : 'text-red-700'}>
                        {res.filename}: {res.ok ? `${res.docUid} stored` : res.error}
                      </p>
                    ))}
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setShowBatchPdfModal(false)} className="rounded-lg border border-[#DCD4C6] px-4 py-2">Close</button>
                  <button type="submit" disabled={batchUploading || batchFiles.length === 0} className="rounded-lg bg-[#0D7A5F] px-5 py-2 font-semibold text-white disabled:opacity-40">
                    {batchUploading ? 'Uploading PDFs...' : 'Upload & Index PDFs'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* ZIP PDF Archive Ingestion Modal */}
          {showZipPdfModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!zipPdfFile) return;
                  if (zipPdfFile.size > 85 * 1024 * 1024) {
                    setError(`ZIP archive is ${formatBytes(zipPdfFile.size)}. Please upload ZIP archives under 85 MB per batch.`);
                    return;
                  }
                  setZipPdfUploading(true);
                  setError(null);
                  try {
                    const zipBase64 = await readFileBase64(zipPdfFile);
                    const r = await importVaultPdfZip({
                      zipBase64,
                      categorySlug: batchCategorySlug,
                      academicLevel: batchAcademicLevel,
                      courseSubject: batchCourseSubject,
                      priceNgn: batchPriceNgn,
                      autoPublish: batchAutoPublish,
                    });
                    setZipPdfResults(r.results);
                    setNotice(`Imported ${r.succeeded}/${r.pdfsFound} PDFs from ZIP archive cleanly.`);
                    await loadAll();
                    onCatalogUpdated();
                  } catch (err: any) {
                    setError(err?.message || 'ZIP PDF ingestion failed.');
                  } finally {
                    setZipPdfUploading(false);
                  }
                }}
                className="w-full max-w-lg rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-4 text-xs shadow-xl"
              >
                <div className="flex items-center justify-between border-b border-[#E6DFD3] pb-3">
                  <h3 className="font-display text-lg font-bold text-[#111B2E]">Import PDFs from ZIP Archive</h3>
                  <button type="button" onClick={() => setShowZipPdfModal(false)}><X className="h-4 w-4" /></button>
                </div>
                <input
                  type="file"
                  required
                  accept=".zip,application/zip"
                  onChange={(e) => setZipPdfFile(e.target.files?.[0] || null)}
                  className="w-full"
                />
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold">Category</label>
                    <select value={batchCategorySlug} onChange={(e) => setBatchCategorySlug(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5">
                      {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold">Default Price (NGN)</label>
                    <input type="number" min={0} value={batchPriceNgn} onChange={(e) => setBatchPriceNgn(Number(e.target.value))} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 font-mono" />
                  </div>
                </div>
                {zipPdfResults && (
                  <div className="max-h-36 overflow-y-auto rounded-lg border border-[#E6DFD3] bg-[#FAF7F2] p-2.5 space-y-1 font-mono text-[11px]">
                    {zipPdfResults.map((res, idx) => (
                      <p key={idx} className={res.ok ? 'text-[#0D7A5F]' : 'text-red-700'}>
                        {res.archiveEntry}: {res.ok ? `${res.docUid} stored` : res.error}
                      </p>
                    ))}
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setShowZipPdfModal(false)} className="rounded-lg border border-[#DCD4C6] px-4 py-2">Close</button>
                  <button type="submit" disabled={zipPdfUploading || !zipPdfFile} className="rounded-lg bg-[#0D7A5F] px-5 py-2 font-semibold text-white disabled:opacity-40">
                    {zipPdfUploading ? 'Extracting & Importing...' : 'Import PDFs from ZIP'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Replace PDF Version Modal */}
          {replacingDoc && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  try {
                    await apiRequest(`/api/admin/vault/documents/${replacingDoc.product_id}/replace-pdf`, {
                      method: 'POST',
                      isAdmin: true,
                      body: JSON.stringify({
                        pdfBase64: replacePdfBase64,
                        originalFilename: replaceFilename,
                        changeNote: replaceNote,
                      }),
                    });
                    setNotice(`Uploaded verified PDF version for "${replacingDoc.title}".`);
                    setReplacingDoc(null);
                    await loadAll();
                    onCatalogUpdated();
                  } catch (err: any) {
                    setError(err?.message || 'Failed to upload replacement PDF.');
                  }
                }}
                className="w-full max-w-md rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-4 text-xs shadow-xl"
              >
                <div className="flex items-center justify-between border-b border-[#E6DFD3] pb-3">
                  <h3 className="font-display text-lg font-bold text-[#111B2E]">Replace PDF ({replacingDoc.doc_uid})</h3>
                  <button type="button" onClick={() => setReplacingDoc(null)}><X className="h-4 w-4" /></button>
                </div>
                <input
                  type="file"
                  required
                  accept="application/pdf"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setReplaceFilename(f.name);
                      setReplacePdfBase64(await readFileBase64(f));
                    }
                  }}
                  className="w-full"
                />
                <input
                  type="text"
                  value={replaceFilename}
                  onChange={(e) => setReplaceFilename(e.target.value)}
                  placeholder="Preserved Filename"
                  className="h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 font-mono"
                />
                <input
                  type="text"
                  value={replaceNote}
                  onChange={(e) => setReplaceNote(e.target.value)}
                  placeholder="Version note (e.g. Updated 2026 edition)"
                  className="h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setReplacingDoc(null)} className="rounded-lg border border-[#DCD4C6] px-4 py-2">Cancel</button>
                  <button type="submit" disabled={!replacePdfBase64} className="rounded-lg bg-[#0D7A5F] px-5 py-2 font-semibold text-white disabled:opacity-40">
                    Upload &amp; Verify PDF
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Safe Permanent Delete Warning Modal */}
          {deletingDoc && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
              <div className="w-full max-w-md rounded-2xl border border-red-300 bg-white p-6 space-y-4 text-xs shadow-xl">
                <div className="flex items-center gap-2 text-red-700 font-bold text-sm">
                  <ShieldAlert className="h-5 w-5" />
                  <span>Safe Deletion Check — {deletingDoc.doc_uid}</span>
                </div>
                <p className="text-[#334155]">
                  Removing <strong>{deletingDoc.title}</strong> permanently deletes its catalog record. If you simply want to hide it from the storefront while preserving your files, click <strong>Archive Instead</strong>. Make sure you have downloaded a backup ZIP first.
                </p>
                <label className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-red-900">
                  <input type="checkbox" checked={deleteDiskConfirm} onChange={(e) => setDeleteDiskConfirm(e.target.checked)} />
                  <span>Also delete underlying PDF file from disk storage</span>
                </label>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setDeletingDoc(null)}
                    className="rounded-lg border border-[#DCD4C6] px-3 py-2 font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setError(null);
                      try {
                        await apiRequest(`/api/admin/vault/documents/${deletingDoc.product_id}/permanent`, {
                          method: 'DELETE',
                          isAdmin: true,
                          body: JSON.stringify({ confirmPermanentDelete: true, deleteDiskFiles: deleteDiskConfirm }),
                        });
                        setNotice(`Permanently removed "${deletingDoc.title}".`);
                        setDeletingDoc(null);
                        await loadAll();
                        onCatalogUpdated();
                      } catch (err: any) {
                        setError(err?.message || 'Failed to delete document.');
                      }
                    }}
                    className="rounded-lg bg-red-700 px-4 py-2 font-semibold text-white"
                  >
                    Confirm Permanent Delete
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        /* GOVERNANCE TAB: AI STUDY SETTINGS, REPORTS, UNIVERSITY COURSES & AUDIT LOGS */
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* AI Study Assistant Controls */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                try {
                  await apiRequest('/api/admin/ai-settings', {
                    method: 'PATCH',
                    isAdmin: true,
                    body: JSON.stringify(aiSettings),
                  });
                  setNotice('SkillVault AI Study Assistant settings updated.');
                } catch (err: any) {
                  setError(err?.message || 'Failed to save AI policy.');
                }
              }}
              className="lg:col-span-5 rounded-2xl border border-[#E6DFD3] bg-white p-5 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">AI Study Assistant Policy</h2>
                  <p className="text-[#5A6577]">{aiQueries24h} queries in last 24h</p>
                </div>
                <Cpu className="h-5 w-5 text-[#0D7A5F]" />
              </div>

              <label className="flex items-center justify-between rounded-lg border border-[#E6DFD3] bg-[#FAF7F2] p-3 font-semibold">
                <span>Enable AI Study Assistant for Students</span>
                <input
                  type="checkbox"
                  checked={aiSettings.enabled}
                  onChange={(e) => setAiSettings({ ...aiSettings, enabled: e.target.checked })}
                />
              </label>

              <label className="flex items-center justify-between rounded-lg border border-[#E6DFD3] bg-[#FAF7F2] p-3 font-semibold">
                <span>Require Purchased / Unlocked Book Access</span>
                <input
                  type="checkbox"
                  checked={aiSettings.requireAccess}
                  onChange={(e) => setAiSettings({ ...aiSettings, requireAccess: e.target.checked })}
                />
              </label>

              <div>
                <label className="font-semibold">Daily Study Queries Per User</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={aiSettings.dailyLimit}
                  onChange={(e) => setAiSettings({ ...aiSettings, dailyLimit: Number(e.target.value) })}
                  className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 font-mono"
                />
              </div>

              <button type="submit" className="rounded-lg bg-[#0D7A5F] px-4 py-2 font-semibold text-white">
                Save AI Policy
              </button>
            </form>

            {/* Content & Rights Reports Queue */}
            <div className="lg:col-span-7 rounded-2xl border border-[#E6DFD3] bg-white p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">
                    Content &amp; Rights Reports ({openReportsCount} Open)
                  </h2>
                  <p className="text-xs text-[#5A6577]">Review broken PDF, accuracy, or copyright reports submitted by readers.</p>
                </div>
                <ShieldCheck className="h-5 w-5 text-[#0D7A5F]" />
              </div>

              {reports.length === 0 ? (
                <p className="text-xs text-[#5A6577]">No content reports submitted yet.</p>
              ) : (
                <div className="max-h-72 space-y-2.5 overflow-y-auto text-xs">
                  {reports.map((rep) => (
                    <div key={rep.id} className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-3 space-y-2">
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-semibold text-[#111B2E]">{rep.product_title}</span>
                        <span className="font-mono uppercase text-[#0D7A5F]">{rep.reason} · {rep.status}</span>
                      </div>
                      <p className="text-[#334155]">{rep.details}</p>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={reportDraftNotes[rep.id] ?? rep.admin_notes ?? ''}
                          onChange={(e) => setReportDraftNotes({ ...reportDraftNotes, [rep.id]: e.target.value })}
                          placeholder="Resolution note..."
                          className="flex-1 rounded border border-[#DCD4C6] bg-white px-2.5 py-1"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            setError(null);
                            try {
                              await apiRequest(`/api/admin/reports/${rep.id}`, {
                                method: 'PATCH',
                                isAdmin: true,
                                body: JSON.stringify({
                                  status: 'resolved',
                                  adminNotes: reportDraftNotes[rep.id] ?? 'Reviewed and resolved by Admin.',
                                }),
                              });
                              setNotice(`Report #${rep.id} marked resolved.`);
                              await loadGovernance();
                            } catch (err: any) {
                              setError(err?.message || 'Failed to resolve report.');
                            }
                          }}
                          className="rounded bg-[#0D7A5F] px-3 py-1 font-semibold text-white"
                        >
                          Resolve
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* University & Course Verification Manager */}
          <div className="rounded-2xl border border-[#E6DFD3] bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-xl font-bold text-[#111B2E]">
                  University &amp; Course Curriculum Alignment
                </h2>
                <p className="text-xs text-[#5A6577]">
                  Courses default to Curriculum Match recommendations until explicitly verified against an official university syllabus.
                </p>
              </div>
              <GraduationCap className="h-5 w-5 text-[#0D7A5F]" />
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                try {
                  await apiRequest('/api/admin/universities/courses', {
                    method: 'POST',
                    isAdmin: true,
                    body: JSON.stringify({
                      action: 'create_course',
                      universityId: newCourseUnivId ? Number(newCourseUnivId) : null,
                      code: newCourseCode,
                      title: newCourseTitle,
                      academicLevel: newCourseLevel,
                      categorySlug: newCourseCat,
                    }),
                  });
                  setNotice(`Course ${newCourseCode} added.`);
                  setNewCourseCode('');
                  setNewCourseTitle('');
                  await loadGovernance();
                } catch (err: any) {
                  setError(err?.message || 'Failed to create course.');
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-6 gap-2 text-xs"
            >
              <select
                value={newCourseUnivId}
                onChange={(e) => setNewCourseUnivId(e.target.value)}
                className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5"
              >
                <option value="">General Curriculum</option>
                {universities.map((u) => <option key={u.id} value={u.id}>{u.short_name}</option>)}
              </select>
              <input
                type="text"
                required
                value={newCourseCode}
                onChange={(e) => setNewCourseCode(e.target.value)}
                placeholder="Code (e.g. CSC 301)"
                className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 font-mono uppercase"
              />
              <input
                type="text"
                required
                value={newCourseTitle}
                onChange={(e) => setNewCourseTitle(e.target.value)}
                placeholder="Course Title"
                className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5"
              />
              <select value={newCourseLevel} onChange={(e) => setNewCourseLevel(e.target.value)} className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5">
                <option value="100L / Year 1">100L / Year 1</option>
                <option value="200L / Year 2">200L / Year 2</option>
                <option value="300L / Year 3">300L / Year 3</option>
                <option value="400L / Final Year">400L / Final Year</option>
              </select>
              <select value={newCourseCat} onChange={(e) => setNewCourseCat(e.target.value)} className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5">
                {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
              </select>
              <button type="submit" className="h-9 rounded-lg bg-[#111B2E] font-semibold text-white hover:bg-[#0D7A5F]">
                Add Course
              </button>
            </form>

            <div className="overflow-x-auto rounded-xl border border-[#E6DFD3]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[#4A5568]">
                  <tr>
                    <th className="px-3 py-2">Code &amp; Title</th>
                    <th className="px-3 py-2">Institution</th>
                    <th className="px-3 py-2">Level</th>
                    <th className="px-3 py-2">Alignment Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {courses.map((c) => (
                    <tr key={c.id}>
                      <td className="px-3 py-2 font-semibold text-[#111B2E]">{c.code} — {c.title}</td>
                      <td className="px-3 py-2">{c.university_short || 'Cross-Institution'}</td>
                      <td className="px-3 py-2 font-mono">{c.academic_level}</td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          onClick={async () => {
                            setError(null);
                            try {
                              await apiRequest('/api/admin/universities/courses', {
                                method: 'POST',
                                isAdmin: true,
                                body: JSON.stringify({
                                  action: 'verify_course',
                                  courseId: c.id,
                                  verified: !c.is_official_verified,
                                }),
                              });
                              await loadGovernance();
                            } catch (err: any) {
                              setError(err?.message || 'Failed to update course verification.');
                            }
                          }}
                          className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-mono text-[10px] font-semibold ${
                            c.is_official_verified
                              ? 'bg-[#EAF4F0] text-[#0D7A5F]'
                              : 'border border-[#DCD4C6] bg-[#FAF7F2] text-[#4A5568]'
                          }`}
                        >
                          {c.is_official_verified ? <CheckCircle2 className="h-3 w-3" /> : null}
                          <span>{c.is_official_verified ? 'Officially Verified List' : 'Curriculum Match (Click to Verify)'}</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Audit Logs & Recent AI Usage */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-[#E6DFD3] bg-white p-5 space-y-3">
              <h3 className="font-display text-lg font-bold text-[#111B2E]">Platform Audit Trail</h3>
              <div className="max-h-64 space-y-1.5 overflow-y-auto font-mono text-[11px]">
                {auditLogs.map((l) => (
                  <div key={l.id} className="rounded-lg border border-[#F2ECE1] bg-[#FAF7F2] px-3 py-2">
                    <span className="font-semibold text-[#0D7A5F]">{l.action}</span> · {l.target_type} #{l.target_id} ·{' '}
                    <span className="text-[#5A6577]">{new Date(l.created_at).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-[#E6DFD3] bg-white p-5 space-y-3">
              <h3 className="font-display text-lg font-bold text-[#111B2E]">Recent AI Study Activity</h3>
              <div className="max-h-64 space-y-1.5 overflow-y-auto font-mono text-[11px]">
                {aiLogs.length === 0 ? (
                  <p className="text-[#5A6577]">No AI study queries logged yet.</p>
                ) : (
                  aiLogs.map((al) => (
                    <div key={al.id} className="rounded-lg border border-[#F2ECE1] bg-[#FAF7F2] px-3 py-2">
                      <span className="font-semibold text-[#111B2E]">{al.mode}</span> · {al.product_title || `Book #${al.product_id}`} · {al.status}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
