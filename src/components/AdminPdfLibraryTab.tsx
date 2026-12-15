import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileText,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { auth } from '../firebase.ts';
import {
  apiRequest,
  bulkActionAdminPdfs,
  createAdminPdfItem,
  downloadProtectedBlob,
  fetchAdminPdfLibrary,
  fetchAdminPdfVersions,
  fetchAdminProtectedBlobUrl,
  linkAdminPdfFirebase,
  permanentDeleteAdminPdf,
  replaceAdminPdfFile,
  restoreAdminPdf,
  restoreAdminPdfVersion,
  softDeleteAdminPdf,
  updateAdminPdfItem,
} from '../lib/api.ts';
import { syncCatalogBookToFirestore, uploadAssetToFirebaseStorage } from '../lib/firebaseSync.ts';
import type { AdminPdfItem, Category, PdfVersionItem } from '../types.ts';
import { BookCoverArt } from './BookCoverArt.tsx';

interface AdminPdfLibraryTabProps {
  categories: Category[];
  onCatalogUpdated: () => void;
}

function formatBytes(bytes: number | null | undefined): string {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

function base64DataUrlToBytes(input: string): Uint8Array {
  const cleaned = input.includes(',') ? input.split(',')[1] : input;
  const bin = atob(cleaned);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export const AdminPdfLibraryTab: React.FC<AdminPdfLibraryTabProps> = ({
  categories,
  onCatalogUpdated,
}) => {
  const [items, setItems] = useState<AdminPdfItem[]>([]);
  const [total, setTotal] = useState(0);
  const [trashCount, setTrashCount] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  const [trashView, setTrashView] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Preview Modal
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState('');

  // Upload New PDF Modal
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [upTitle, setUpTitle] = useState('');
  const [upSubtitle, setUpSubtitle] = useState('');
  const [upAuthor, setUpAuthor] = useState('SkillVault Editorial Team');
  const [upCategory, setUpCategory] = useState(categories[0]?.slug || 'business-entrepreneurship');
  const [upDesc, setUpDesc] = useState('');
  const [upStatus, setUpStatus] = useState<'published' | 'draft'>('published');
  const [upFeatured, setUpFeatured] = useState(false);
  const [upFree, setUpFree] = useState(false);
  const [upPriceNgn, setUpPriceNgn] = useState(5000);
  const [upPriceUsd, setUpPriceUsd] = useState(5);
  const [upPriceGbp, setUpPriceGbp] = useState(4);
  const [upPdfBase64, setUpPdfBase64] = useState('');
  const [upPdfFilename, setUpPdfFilename] = useState('');
  const [upCoverBase64, setUpCoverBase64] = useState('');
  const [upCoverFilename, setUpCoverFilename] = useState('');
  const [uploading, setUploading] = useState(false);

  // Edit Metadata Modal
  const [editTarget, setEditTarget] = useState<AdminPdfItem | null>(null);
  const [edTitle, setEdTitle] = useState('');
  const [edSubtitle, setEdSubtitle] = useState('');
  const [edAuthor, setEdAuthor] = useState('');
  const [edCategory, setEdCategory] = useState('');
  const [edDesc, setEdDesc] = useState('');
  const [edStatus, setEdStatus] = useState<'published' | 'draft'>('published');
  const [edFeatured, setEdFeatured] = useState(false);
  const [edFree, setEdFree] = useState(false);
  const [edPriceNgn, setEdPriceNgn] = useState(0);
  const [edPriceUsd, setEdPriceUsd] = useState(0);
  const [edPriceGbp, setEdPriceGbp] = useState(0);
  const [edCoverBase64, setEdCoverBase64] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Replace & Versions Modal
  const [versionTarget, setVersionTarget] = useState<AdminPdfItem | null>(null);
  const [versions, setVersions] = useState<PdfVersionItem[]>([]);
  const [repBase64, setRepBase64] = useState('');
  const [repFilename, setRepFilename] = useState('');
  const [repNote, setRepNote] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [exportingLibrary, setExportingLibrary] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 280);
    return () => clearTimeout(t);
  }, [search]);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAdminPdfLibrary({
        trash: trashView,
        category: categoryFilter,
        status: statusFilter,
        search: debouncedSearch,
        page,
        limit: 25,
      });
      setItems(data.items || []);
      setTotal(data.total || 0);
      setTrashCount(data.trashCount || 0);
      setTotalPages(data.totalPages || 1);
      setSelectedIds([]);
    } catch (err: any) {
      setError(err?.message || 'Unable to load PDF library.');
    } finally {
      setLoading(false);
    }
  }, [trashView, categoryFilter, statusFilter, debouncedSearch, page]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    return () => {
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
    };
  }, [previewBlobUrl]);

  const openPreview = async (item: AdminPdfItem) => {
    setError(null);
    try {
      const url = await fetchAdminProtectedBlobUrl(`/api/admin/pdfs/${item.id}/preview`);
      if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
      setPreviewBlobUrl(url);
      setPreviewTitle(`${item.title} (${item.doc_uid || `#${item.id}`})`);
    } catch (err: any) {
      setError(err?.message || 'Preview failed.');
    }
  };

  const openEditModal = (item: AdminPdfItem) => {
    setEditTarget(item);
    setEdTitle(item.title);
    setEdSubtitle(item.subtitle || '');
    setEdAuthor(item.author || 'SkillVault Editorial Team');
    setEdCategory(item.category_slug);
    setEdDesc(item.description || '');
    setEdStatus(item.publication_status);
    setEdFeatured(Boolean(item.is_featured));
    setEdFree(Boolean(item.is_free));
    setEdPriceNgn(Number(item.price_ngn || 0));
    setEdPriceUsd(Number(item.price_usd || 0));
    setEdPriceGbp(Number(item.price_gbp || 0));
    setEdCoverBase64('');
  };

  const openVersionsModal = async (item: AdminPdfItem) => {
    setVersionTarget(item);
    setRepBase64('');
    setRepFilename('');
    setRepNote('');
    try {
      const vRes = await fetchAdminPdfVersions(item.id);
      setVersions(vRes.versions || []);
    } catch (err: any) {
      setError(err?.message || 'Could not load version history.');
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setUploading(true);
    try {
      const created = await createAdminPdfItem({
        title: upTitle,
        subtitle: upSubtitle,
        author: upAuthor,
        categorySlug: upCategory,
        description: upDesc || upTitle,
        publicationStatus: upStatus,
        isFeatured: upFeatured,
        isFree: upFree,
        priceNgn: upPriceNgn,
        priceUsd: upPriceUsd,
        priceGbp: upPriceGbp,
        pdfBase64: upPdfBase64,
        pdfFilename: upPdfFilename || 'document.pdf',
        coverBase64: upCoverBase64 || undefined,
      });

      const item = created?.item;
      if (item && upPdfBase64) {
        const storagePath = `vault/pdfs/${item.slug || item.id}.pdf`;
        (async () => {
          try {
            const bytes = base64DataUrlToBytes(upPdfBase64);
            const up = await uploadAssetToFirebaseStorage({
              storagePath,
              data: bytes,
              contentType: 'application/pdf',
            });
            if (up.uploaded) {
              await linkAdminPdfFirebase(item.id, {
                firebaseStoragePath: up.storagePath,
                firebaseDownloadUrl: up.downloadUrl,
              }).catch(() => {});
            }
            if (auth.currentUser) {
              await syncCatalogBookToFirestore({
                slug: item.slug,
                title: item.title,
                author: item.author || upAuthor,
                categorySlug: item.category_slug,
                categoryName: item.category_name || item.category_slug,
                productFormat: 'pdf_guide',
                priceNgn: Number(item.price_ngn || 0),
                isFree: Boolean(item.is_free),
                publicationStatus: item.publication_status,
                firebaseStoragePath: up.uploaded ? up.storagePath : storagePath,
                pdfSizeBytes: Number(item.pdf_size_bytes || bytes.length),
                pdfPageCount: Number(item.pdf_page_count || 1),
              }).catch(() => {});
            }
          } catch {
            // Non-fatal if browser Firebase Storage/Firestore session is inactive
          }
        })();
      }

      setShowUploadModal(false);
      setUpTitle('');
      setUpSubtitle('');
      setUpDesc('');
      setUpPdfBase64('');
      setUpPdfFilename('');
      setUpCoverBase64('');
      setUpCoverFilename('');
      setNotice('New PDF book uploaded, verified, and registered in Central Document Vault.');
      await loadList();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'PDF upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    setError(null);
    try {
      await updateAdminPdfItem(editTarget.id, {
        title: edTitle,
        subtitle: edSubtitle,
        author: edAuthor,
        categorySlug: edCategory,
        description: edDesc,
        publicationStatus: edStatus,
        isFeatured: edFeatured,
        isFree: edFree,
        priceNgn: edPriceNgn,
        priceUsd: edPriceUsd,
        priceGbp: edPriceGbp,
        coverBase64: edCoverBase64 || undefined,
      });
      setEditTarget(null);
      setNotice(`Updated metadata for "${edTitle}".`);
      await loadList();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'Could not update PDF metadata.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleReplacePdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!versionTarget || !repBase64) return;
    setReplacing(true);
    setError(null);
    try {
      const replaced = await replaceAdminPdfFile(versionTarget.id, {
        pdfBase64: repBase64,
        pdfFilename: repFilename || versionTarget.pdf_filename,
        changeNote: repNote || 'Replaced active PDF (prior version archived)',
      });
      const targetSnapshot = versionTarget;
      const base64Snapshot = repBase64;
      const storagePath = `vault/pdfs/${targetSnapshot.slug || targetSnapshot.id}.pdf`;
      (async () => {
        try {
          const bytes = base64DataUrlToBytes(base64Snapshot);
          const up = await uploadAssetToFirebaseStorage({
            storagePath,
            data: bytes,
            contentType: 'application/pdf',
          });
          if (up.uploaded) {
            await linkAdminPdfFirebase(targetSnapshot.id, {
              firebaseStoragePath: up.storagePath,
              firebaseDownloadUrl: up.downloadUrl,
            }).catch(() => {});
          }
          if (auth.currentUser) {
            await syncCatalogBookToFirestore({
              slug: targetSnapshot.slug,
              title: targetSnapshot.title,
              author: targetSnapshot.author || 'SkillVault Editorial Team',
              categorySlug: targetSnapshot.category_slug,
              categoryName: targetSnapshot.category_name || targetSnapshot.category_slug,
              productFormat: 'pdf_guide',
              priceNgn: Number(targetSnapshot.price_ngn || 0),
              isFree: Boolean(targetSnapshot.is_free),
              publicationStatus: targetSnapshot.publication_status,
              firebaseStoragePath: up.uploaded ? up.storagePath : storagePath,
              pdfSizeBytes: Number(replaced?.sizeBytes || bytes.length),
              pdfPageCount: Number(replaced?.pageCount || targetSnapshot.pdf_page_count || 1),
            }).catch(() => {});
          }
        } catch {
          // non-blocking
        }
      })();
      setNotice(`Replaced PDF for "${versionTarget.title}". Previous revision archived cleanly with persistent doc_uid ${versionTarget.doc_uid}.`);
      setRepBase64('');
      setRepFilename('');
      setRepNote('');
      const vRes = await fetchAdminPdfVersions(versionTarget.id);
      setVersions(vRes.versions || []);
      await loadList();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'Failed to replace PDF.');
    } finally {
      setReplacing(false);
    }
  };

  const handleBulkAction = async (action: 'publish' | 'unpublish' | 'soft_delete' | 'restore' | 'feature' | 'unfeature') => {
    if (selectedIds.length === 0) return;
    setError(null);
    try {
      const res = await bulkActionAdminPdfs(action, selectedIds);
      setNotice(`Bulk action "${action}" applied to ${res.affected} PDF(s).`);
      await loadList();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'Bulk action failed.');
    }
  };

  const handleExportLibrary = async () => {
    setExportingLibrary(true);
    setError(null);
    try {
      const res = await apiRequest<{ job: { job_uid: string } }>('/api/admin/vault/export', {
        method: 'POST',
        isAdmin: true,
        body: JSON.stringify({ scope: 'complete_library', includeUnpublished: true }),
      });
      setNotice(`Library export job ${res.job.job_uid} started. Open "Central Vault, ZIP & Backups" tab to download parts once finished.`);
    } catch (err: any) {
      setError(err?.message || 'Could not start library export.');
    } finally {
      setExportingLibrary(false);
    }
  };

  const toggleAllVisible = () => {
    if (selectedIds.length === items.length && items.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((x) => x.id));
    }
  };

  return (
    <div className="space-y-5">
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)}><X className="h-4 w-4" /></button>
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-[#0D7A5F] bg-[#EAF4F0] px-4 py-3 text-xs text-[#085340] flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}><X className="h-4 w-4" /></button>
        </div>
      )}

      {/* Header Controls */}
      <div className="rounded-xl border border-[#E6DFD3] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#0D7A5F]">
              Dedicated PDF Operations Center
            </p>
            <h2 className="font-display text-2xl font-bold text-[#111B2E]">
              PDF Library Management ({total.toLocaleString()} {trashView ? 'in Trash' : 'Active PDFs'})
            </h2>
            <p className="text-xs text-[#4A5568]">
              Upload, edit metadata/pricing, replace files with automatic version archiving, inspect real purchase &amp; download metrics, or move to Recycle Bin.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTrashView(false);
                setPage(1);
              }}
              className={`h-9 rounded-lg px-3.5 text-xs font-semibold border ${
                !trashView ? 'border-[#0D7A5F] bg-[#EAF4F0] text-[#0D7A5F]' : 'border-[#DCD4C6] bg-[#FAF7F2] text-[#4A5568]'
              }`}
            >
              Active Library
            </button>
            <button
              type="button"
              onClick={() => {
                setTrashView(true);
                setPage(1);
              }}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold border ${
                trashView ? 'border-amber-600 bg-amber-50 text-amber-900' : 'border-[#DCD4C6] bg-[#FAF7F2] text-[#4A5568]'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Recycle Bin ({trashCount})</span>
            </button>
            <button
              type="button"
              disabled={exportingLibrary}
              onClick={handleExportLibrary}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3.5 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
            >
              <Archive className="h-3.5 w-3.5 text-[#0D7A5F]" />
              <span>{exportingLibrary ? 'Exporting...' : 'Export PDF Library'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowUploadModal(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0D7A5F] px-4 text-xs font-semibold text-white hover:bg-[#095C47]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Upload New PDF</span>
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[#F0EAE0]">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#64748B]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, author, category, filename, SVDOC ID..."
              className="h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] pl-9 pr-3 text-xs"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 text-xs"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c.slug} value={c.slug}>{c.name}</option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 text-xs"
          >
            <option value="all">All Statuses</option>
            <option value="published">Published Only</option>
            <option value="draft">Draft / Unpublished</option>
            <option value="featured">Featured Only</option>
          </select>
          <button
            type="button"
            onClick={loadList}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-white px-3 text-xs font-semibold text-[#111B2E]"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>

        {/* Multi-select Bulk Actions */}
        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#0D7A5F] bg-[#EAF4F0] px-4 py-2.5 text-xs">
            <span className="font-semibold text-[#085340]">{selectedIds.length} PDF(s) selected</span>
            <div className="flex flex-wrap gap-1.5">
              {!trashView ? (
                <>
                  <button type="button" onClick={() => handleBulkAction('publish')} className="rounded bg-[#0D7A5F] px-2.5 py-1 font-semibold text-white">Publish</button>
                  <button type="button" onClick={() => handleBulkAction('unpublish')} className="rounded border border-[#DCD4C6] bg-white px-2.5 py-1 font-semibold text-[#111B2E]">Unpublish</button>
                  <button type="button" onClick={() => handleBulkAction('feature')} className="rounded border border-[#DCD4C6] bg-white px-2.5 py-1 font-semibold text-[#111B2E]">Feature</button>
                  <button type="button" onClick={() => handleBulkAction('soft_delete')} className="rounded bg-amber-700 px-2.5 py-1 font-semibold text-white">Move to Trash</button>
                </>
              ) : (
                <button type="button" onClick={() => handleBulkAction('restore')} className="rounded bg-[#0D7A5F] px-2.5 py-1 font-semibold text-white">Restore Selected</button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="rounded-xl border border-[#E6DFD3] bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[11px] text-[#4A5568]">
            <tr>
              <th className="px-3 py-3 w-8">
                <input
                  type="checkbox"
                  checked={items.length > 0 && selectedIds.length === items.length}
                  onChange={toggleAllVisible}
                  className="accent-[#0D7A5F]"
                />
              </th>
              <th className="px-3 py-3">Cover &amp; Title</th>
              <th className="px-3 py-3">Category</th>
              <th className="px-3 py-3">File Size &amp; Date</th>
              <th className="px-3 py-3">Price &amp; Status</th>
              <th className="px-3 py-3">Sales / Downloads</th>
              <th className="px-3 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F2ECE1]">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-[#64748B]">Loading PDF library...</td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-[#64748B]">
                  {trashView ? 'Recycle Bin is empty.' : 'No PDFs match your filter.'}
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const checked = selectedIds.includes(item.id);
                return (
                  <tr key={item.id} className="hover:bg-[#FAF7F2]/60">
                    <td className="px-3 py-3 align-top">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedIds((prev) =>
                            prev.includes(item.id) ? prev.filter((x) => x !== item.id) : [...prev, item.id]
                          )
                        }
                        className="accent-[#0D7A5F]"
                      />
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-start gap-3">
                        <div className="h-14 w-10 shrink-0 overflow-hidden rounded border border-[#E6DFD3] bg-[#F4EFE6]">
                          <BookCoverArt
                            product={{
                              title: item.title,
                              category_name: item.category_name,
                              category_slug: item.category_slug,
                              cover_image: item.cover_image,
                              cover_template: item.cover_template,
                              cover_palette: item.cover_palette,
                              author: item.author,
                              guide_number: item.guide_number,
                            }}
                            className="h-full w-full"
                          />
                        </div>
                        <div className="min-w-0 max-w-xs">
                          <p className="font-semibold text-[#111B2E] line-clamp-1">{item.title}</p>
                          <p className="text-[11px] text-[#5A6577] truncate">by {item.author || 'SkillVault Editorial'}</p>
                          <p className="font-mono text-[10px] text-[#0D7A5F] mt-0.5">
                            {item.doc_uid || `#${item.id}`} · v{Math.max(1, Number(item.version_count || 1))}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-[#4A5568]">
                      <span className="block font-medium text-[#111B2E]">{item.category_name}</span>
                      <span className="font-mono text-[10px] text-[#64748B]">{item.folder_shelf}</span>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-[#4A5568]">
                      <span className="block text-[#111B2E]">
                        {formatBytes(item.pdf_size_bytes)} · {item.pdf_page_count || 0}p
                      </span>
                      <span className="text-[10px] text-[#64748B]">
                        {new Date(item.updated_at || item.created_at).toLocaleDateString()}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <span className="block font-mono font-semibold text-[#111B2E]">
                        {item.is_free ? 'FREE' : `₦${Number(item.price_ngn).toLocaleString()} / $${item.price_usd}`}
                      </span>
                      <div className="mt-1 flex items-center gap-1.5">
                        <span
                          className={`inline-flex rounded px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                            item.publication_status === 'published'
                              ? 'bg-[#EAF4F0] text-[#0D7A5F]'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {item.publication_status}
                        </span>
                        {Boolean(item.is_featured) && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-[#FBF6EC] px-1.5 py-0.5 font-mono text-[10px] text-[#9A6D1C]">
                            <Star className="h-2.5 w-2.5" /> Featured
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-[#111B2E]">
                      <span>{item.purchases_count} sales</span>
                      <span className="block text-[#5A6577]">{item.downloads_count} downloads</span>
                    </td>
                    <td className="px-3 py-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1">
                        <button
                          type="button"
                          title="Preview PDF"
                          onClick={() => openPreview(item)}
                          className="rounded border border-[#DCD4C6] bg-white p-1.5 text-[#111B2E] hover:border-[#0D7A5F]"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Download PDF"
                          onClick={() => downloadProtectedBlob(`/api/admin/pdfs/${item.id}/download`, item.pdf_filename || `${item.slug}.pdf`, true)}
                          className="rounded border border-[#DCD4C6] bg-white p-1.5 text-[#111B2E] hover:border-[#0D7A5F]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        {!trashView ? (
                          <>
                            <button
                              type="button"
                              title="Edit Metadata & Price"
                              onClick={() => openEditModal(item)}
                              className="rounded border border-[#DCD4C6] bg-white p-1.5 text-[#111B2E] hover:border-[#0D7A5F]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Replace File & Version History"
                              onClick={() => openVersionsModal(item)}
                              className="rounded border border-[#DCD4C6] bg-white p-1.5 text-[#0D7A5F] hover:border-[#0D7A5F]"
                            >
                              <History className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Move to Recycle Bin"
                              onClick={async () => {
                                await softDeleteAdminPdf(item.id);
                                setNotice(`Moved "${item.title}" to Recycle Bin.`);
                                await loadList();
                                onCatalogUpdated();
                              }}
                              className="rounded border border-amber-300 bg-amber-50 p-1.5 text-amber-800 hover:bg-amber-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                await restoreAdminPdf(item.id);
                                setNotice(`Restored "${item.title}" to Active PDF Library.`);
                                await loadList();
                                onCatalogUpdated();
                              }}
                              className="inline-flex items-center gap-1 rounded bg-[#0D7A5F] px-2 py-1 text-[11px] font-semibold text-white"
                            >
                              <RotateCcw className="h-3 w-3" /> Restore
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await permanentDeleteAdminPdf(item.id);
                                setNotice(`Permanently deleted "${item.title}".`);
                                await loadList();
                                onCatalogUpdated();
                              }}
                              className="rounded bg-red-700 px-2 py-1 text-[11px] font-semibold text-white"
                            >
                              Delete Permanently
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-[#4A5568]">
          <span>Page {page} of {totalPages} ({total.toLocaleString()} items)</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-[#DCD4C6] bg-white px-3 py-1.5 font-semibold disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-lg border border-[#DCD4C6] bg-white px-3 py-1.5 font-semibold disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Preview Modal */}
      {previewBlobUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#E6DFD3] bg-white">
            <div className="flex items-center justify-between border-b border-[#E6DFD3] bg-[#FAF7F2] px-5 py-3">
              <p className="font-display text-base font-bold text-[#111B2E]">{previewTitle}</p>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(previewBlobUrl);
                  setPreviewBlobUrl(null);
                }}
                className="rounded-lg border border-[#DCD4C6] bg-white px-3 py-1 text-xs font-semibold"
              >
                Close
              </button>
            </div>
            <iframe title={previewTitle} src={previewBlobUrl} className="h-full w-full flex-1" />
          </div>
        </div>
      )}

      {/* Upload New PDF Modal */}
      {showUploadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4">
          <form onSubmit={handleUploadSubmit} className="w-full max-w-2xl rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-[#F0EAE0] pb-3">
              <h3 className="font-display text-xl font-bold text-[#111B2E]">Upload New PDF Book</h3>
              <button type="button" onClick={() => setShowUploadModal(false)}><X className="h-5 w-5" /></button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#111B2E]">Title *</label>
                <input type="text" required value={upTitle} onChange={(e) => setUpTitle(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3" />
              </div>
              <div>
                <label className="block font-semibold text-[#111B2E]">Author</label>
                <input type="text" value={upAuthor} onChange={(e) => setUpAuthor(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3" />
              </div>
              <div>
                <label className="block font-semibold text-[#111B2E]">Subtitle</label>
                <input type="text" value={upSubtitle} onChange={(e) => setUpSubtitle(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3" />
              </div>
              <div>
                <label className="block font-semibold text-[#111B2E]">Category</label>
                <select value={upCategory} onChange={(e) => setUpCategory(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3">
                  {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                </select>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-[#111B2E]">Description</label>
              <textarea rows={3} required value={upDesc} onChange={(e) => setUpDesc(e.target.value)} className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] p-2.5" />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold">NGN Price</label>
                <input type="number" disabled={upFree} value={upPriceNgn} onChange={(e) => setUpPriceNgn(Number(e.target.value))} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 font-mono" />
              </div>
              <div>
                <label className="block font-semibold">USD Price</label>
                <input type="number" disabled={upFree} value={upPriceUsd} onChange={(e) => setUpPriceUsd(Number(e.target.value))} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 font-mono" />
              </div>
              <div>
                <label className="block font-semibold">GBP Price</label>
                <input type="number" disabled={upFree} value={upPriceGbp} onChange={(e) => setUpPriceGbp(Number(e.target.value))} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 font-mono" />
              </div>
              <div>
                <label className="block font-semibold">Status</label>
                <select value={upStatus} onChange={(e) => setUpStatus(e.target.value as any)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5">
                  <option value="published">Published</option>
                  <option value="draft">Draft</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-5">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={upFree} onChange={(e) => setUpFree(e.target.checked)} className="accent-[#0D7A5F]" />
                <span>Free Edition</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={upFeatured} onChange={(e) => setUpFeatured(e.target.checked)} className="accent-[#0D7A5F]" />
                <span>Featured on Homepage</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex cursor-pointer flex-col gap-1 rounded-xl border border-dashed border-[#0D7A5F] bg-[#EAF4F0]/50 p-3">
                <span className="font-semibold text-[#0D7A5F] flex items-center gap-1.5"><FileText className="h-4 w-4" /> Select PDF File *</span>
                <span className="font-mono text-[11px] text-[#4A5568] truncate">{upPdfFilename || 'Choose .pdf (max 50 MB)'}</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  required
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setUpPdfFilename(f.name);
                      setUpPdfBase64(await readFileAsBase64(f));
                    }
                  }}
                  className="hidden"
                />
              </label>

              <label className="flex cursor-pointer flex-col gap-1 rounded-xl border border-dashed border-[#DCD4C6] bg-[#FAF7F2] p-3">
                <span className="font-semibold text-[#111B2E] flex items-center gap-1.5"><Upload className="h-4 w-4" /> Optional Cover Image</span>
                <span className="font-mono text-[11px] text-[#4A5568] truncate">{upCoverFilename || 'PNG / JPEG / WebP'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setUpCoverFilename(f.name);
                      setUpCoverBase64(await readFileAsBase64(f));
                    }
                  }}
                  className="hidden"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowUploadModal(false)} className="rounded-lg border border-[#DCD4C6] px-4 py-2 font-semibold">Cancel</button>
              <button type="submit" disabled={uploading || !upPdfBase64} className="rounded-lg bg-[#0D7A5F] px-5 py-2 font-semibold text-white disabled:opacity-50">
                {uploading ? 'Verifying & Uploading...' : 'Upload & Publish PDF'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Metadata Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4">
          <form onSubmit={handleSaveEdit} className="w-full max-w-2xl rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-[#F0EAE0] pb-3">
              <h3 className="font-display text-xl font-bold text-[#111B2E]">Edit PDF Metadata ({editTarget.doc_uid || `#${editTarget.id}`})</h3>
              <button type="button" onClick={() => setEditTarget(null)}><X className="h-5 w-5" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold">Title</label>
                <input type="text" required value={edTitle} onChange={(e) => setEdTitle(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3" />
              </div>
              <div>
                <label className="block font-semibold">Author</label>
                <input type="text" value={edAuthor} onChange={(e) => setEdAuthor(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3" />
              </div>
              <div>
                <label className="block font-semibold">Subtitle</label>
                <input type="text" value={edSubtitle} onChange={(e) => setEdSubtitle(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3" />
              </div>
              <div>
                <label className="block font-semibold">Category</label>
                <select value={edCategory} onChange={(e) => setEdCategory(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3">
                  {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="block font-semibold">Description</label>
              <textarea rows={3} value={edDesc} onChange={(e) => setEdDesc(e.target.value)} className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] p-2.5" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-semibold">NGN Price</label>
                <input type="number" disabled={edFree} value={edPriceNgn} onChange={(e) => setEdPriceNgn(Number(e.target.value))} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 font-mono" />
              </div>
              <div>
                <label className="block font-semibold">USD Price</label>
                <input type="number" disabled={edFree} value={edPriceUsd} onChange={(e) => setEdPriceUsd(Number(e.target.value))} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 font-mono" />
              </div>
              <div>
                <label className="block font-semibold">GBP Price</label>
                <input type="number" disabled={edFree} value={edPriceGbp} onChange={(e) => setEdPriceGbp(Number(e.target.value))} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 font-mono" />
              </div>
              <div>
                <label className="block font-semibold">Status</label>
                <select value={edStatus} onChange={(e) => setEdStatus(e.target.value as any)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5">
                  <option value="published">Published</option>
                  <option value="draft">Draft</option>
                </select>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-5">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={edFree} onChange={(e) => setEdFree(e.target.checked)} className="accent-[#0D7A5F]" />
                <span>Free Edition</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={edFeatured} onChange={(e) => setEdFeatured(e.target.checked)} className="accent-[#0D7A5F]" />
                <span>Featured</span>
              </label>
              <label className="cursor-pointer rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-1.5 font-semibold">
                Replace Cover Image
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) setEdCoverBase64(await readFileAsBase64(f));
                  }}
                  className="hidden"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditTarget(null)} className="rounded-lg border border-[#DCD4C6] px-4 py-2 font-semibold">Cancel</button>
              <button type="submit" disabled={savingEdit} className="rounded-lg bg-[#0D7A5F] px-5 py-2 font-semibold text-white">
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Replace File & Version History Modal */}
      {versionTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-5 text-xs">
            <div className="flex items-center justify-between border-b border-[#F0EAE0] pb-3">
              <div>
                <h3 className="font-display text-xl font-bold text-[#111B2E]">Replace PDF &amp; Version History</h3>
                <p className="font-mono text-[11px] text-[#0D7A5F]">
                  {versionTarget.title} · Persistent ID: {versionTarget.doc_uid}
                </p>
              </div>
              <button type="button" onClick={() => setVersionTarget(null)}><X className="h-5 w-5" /></button>
            </div>

            <form onSubmit={handleReplacePdf} className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-4 space-y-3">
              <p className="font-semibold text-[#111B2E]">
                Upload Replacement PDF (preserves doc_uid, existing customer access &amp; affiliate tracking; archives previous file)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex cursor-pointer flex-col gap-1 rounded-lg border border-dashed border-[#0D7A5F] bg-white p-2.5">
                  <span className="font-semibold text-[#0D7A5F]">Choose Replacement PDF *</span>
                  <span className="font-mono text-[11px] text-[#4A5568] truncate">{repFilename || 'Select .pdf file'}</span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    required
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        setRepFilename(f.name);
                        setRepBase64(await readFileAsBase64(f));
                      }
                    }}
                    className="hidden"
                  />
                </label>
                <input
                  type="text"
                  value={repNote}
                  onChange={(e) => setRepNote(e.target.value)}
                  placeholder="Revision note (e.g. Updated 2026 edition)"
                  className="h-12 rounded-lg border border-[#DCD4C6] bg-white px-3"
                />
              </div>
              <button type="submit" disabled={replacing || !repBase64} className="rounded-lg bg-[#0D7A5F] px-4 py-2 font-semibold text-white disabled:opacity-50">
                {replacing ? 'Replacing & Archiving Prior Version...' : 'Replace PDF Safely'}
              </button>
            </form>

            <div className="space-y-2">
              <p className="font-semibold text-[#111B2E]">Stored Revision History ({versions.length})</p>
              <div className="max-h-56 overflow-y-auto space-y-2">
                {versions.map((v) => (
                  <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E6DFD3] bg-[#FAF7F2] p-3">
                    <div>
                      <p className="font-mono font-semibold text-[#111B2E]">
                        v{v.version_number} · {v.original_filename} ({formatBytes(v.file_size_bytes)})
                      </p>
                      <p className="text-[11px] text-[#5A6577]">
                        {v.change_note} · SHA-256: {v.sha256.slice(0, 14)}… · {new Date(v.created_at).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {v.has_archive_file ? (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              downloadProtectedBlob(
                                `/api/admin/pdfs/${versionTarget.id}/versions/${v.id}/download`,
                                `v${v.version_number}_${v.original_filename}`,
                                true
                              )
                            }
                            className="rounded border border-[#DCD4C6] bg-white px-2.5 py-1 font-semibold"
                          >
                            Download
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await restoreAdminPdfVersion(versionTarget.id, v.id);
                              setNotice(`Rolled back "${versionTarget.title}" to Version ${v.version_number}.`);
                              const refreshed = await fetchAdminPdfVersions(versionTarget.id);
                              setVersions(refreshed.versions || []);
                              await loadList();
                              onCatalogUpdated();
                            }}
                            className="rounded bg-[#111B2E] px-2.5 py-1 font-semibold text-white hover:bg-[#0D7A5F]"
                          >
                            Restore Version
                          </button>
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#0D7A5F]">
                          <CheckCircle2 className="h-3 w-3" /> Active Version
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
