import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Download,
  Edit3,
  Eye,
  FileCode2,
  FilePlus2,
  FileText,
  History,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { auth } from '../firebase.ts';
import {
  createAdminDocument,
  downloadProtectedBlob,
  exportAdminDocumentLibrary,
  fetchAdminDocumentDetail,
  fetchAdminDocuments,
  fetchAdminProtectedBlobUrl,
  linkAdminDocumentFirebase,
  permanentDeleteAdminDocument,
  previewAdminDocument,
  replaceAdminDocumentFile,
  restoreAdminDocument,
  softDeleteAdminDocument,
  updateAdminDocument,
} from '../lib/api.ts';
import { syncLibraryDocumentToFirestore, uploadAssetToFirebaseStorage } from '../lib/firebaseSync.ts';
import type { ManagedDocumentItem, ManagedDocumentVersionItem } from '../types.ts';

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
    reader.onerror = () => reject(new Error('Failed to read document file.'));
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

function mirrorManagedDocToFirebase(
  docItem: ManagedDocumentItem,
  bytes: Uint8Array,
  contentType: string
) {
  const storagePath = `vault/documents/${docItem.doc_uid}_${docItem.original_filename}`;
  (async () => {
    try {
      const up = await uploadAssetToFirebaseStorage({
        storagePath,
        data: bytes,
        contentType,
      });
      if (up.uploaded) {
        await linkAdminDocumentFirebase(docItem.id, {
          firebaseStoragePath: up.storagePath,
          firebaseDownloadUrl: up.downloadUrl,
        }).catch(() => {});
      }
      if (auth.currentUser) {
        await syncLibraryDocumentToFirestore({
          docUid: docItem.doc_uid,
          title: docItem.title,
          categorySlug: docItem.category_slug || 'general-documents',
          fileFormat: docItem.file_format,
          firebaseStoragePath: up.uploaded ? up.storagePath : storagePath,
          firebaseDownloadUrl: up.downloadUrl || '',
          fileSizeBytes: Number(docItem.file_size_bytes || bytes.length),
          sha256: docItem.sha256 || '',
          publicationStatus: docItem.publication_status,
        }).catch(() => {});
      }
    } catch {
      // non-blocking
    }
  })();
}

export const AdminDocumentLibraryTab: React.FC = () => {
  const [items, setItems] = useState<ManagedDocumentItem[]>([]);
  const [total, setTotal] = useState(0);
  const [trashCount, setTrashCount] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  const [trashView, setTrashView] = useState(false);
  const [formatFilter, setFormatFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Create/Upload modal
  const [modalMode, setModalMode] = useState<'create' | 'upload' | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docDesc, setDocDesc] = useState('');
  const [docCat, setDocCat] = useState('general-documents');
  const [docStatus, setDocStatus] = useState<'published' | 'draft'>('published');
  const [docFormat, setDocFormat] = useState<'md' | 'txt' | 'json'>('md');
  const [docText, setDocText] = useState('# New SkillVault Document\n\n');
  const [upBase64, setUpBase64] = useState('');
  const [upFilename, setUpFilename] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Preview modal
  const [previewDoc, setPreviewDoc] = useState<{
    item: ManagedDocumentItem;
    textContent?: string;
    pdfUrl?: string;
    note?: string;
  } | null>(null);

  // Edit / Inline Edit / Versions modal
  const [editTarget, setEditTarget] = useState<ManagedDocumentItem | null>(null);
  const [editVersions, setEditVersions] = useState<ManagedDocumentVersionItem[]>([]);
  const [edTitle, setEdTitle] = useState('');
  const [edDesc, setEdDesc] = useState('');
  const [edCat, setEdCat] = useState('');
  const [edStatus, setEdStatus] = useState<'published' | 'draft'>('published');
  const [edText, setEdText] = useState('');
  const [edNote, setEdNote] = useState('');
  const [repBase64, setRepBase64] = useState('');
  const [repFilename, setRepFilename] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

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
      const res = await fetchAdminDocuments({
        trash: trashView,
        format: formatFilter,
        status: statusFilter,
        search: debouncedSearch,
        page,
        limit: 25,
      });
      setItems(res.items || []);
      setTotal(res.total || 0);
      setTrashCount(res.trashCount || 0);
      setTotalPages(res.totalPages || 1);
    } catch (err: any) {
      setError(err?.message || 'Unable to load Document Library.');
    } finally {
      setLoading(false);
    }
  }, [trashView, formatFilter, statusFilter, debouncedSearch, page]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    return () => {
      if (previewDoc?.pdfUrl) URL.revokeObjectURL(previewDoc.pdfUrl);
    };
  }, [previewDoc]);

  const handleOpenPreview = async (item: ManagedDocumentItem) => {
    setError(null);
    try {
      if (item.file_format === 'pdf') {
        const url = await fetchAdminProtectedBlobUrl(`/api/admin/documents/${item.id}/preview?raw=1`);
        setPreviewDoc({ item, pdfUrl: url });
      } else {
        const data = await previewAdminDocument(item.id);
        setPreviewDoc({ item, textContent: data.textContent, note: data.note });
      }
    } catch (err: any) {
      setError(err?.message || 'Could not preview document.');
    }
  };

  const handleOpenEdit = async (item: ManagedDocumentItem) => {
    setError(null);
    try {
      const detail = await fetchAdminDocumentDetail(item.id);
      const full = detail.item;
      setEditTarget(full);
      setEditVersions(detail.versions || []);
      setEdTitle(full.title);
      setEdDesc(full.description || '');
      setEdCat(full.category_slug || 'general-documents');
      setEdStatus(full.publication_status);
      setEdText(full.editable_text_content || '');
      setEdNote('');
      setRepBase64('');
      setRepFilename('');
    } catch (err: any) {
      setError(err?.message || 'Could not load document details.');
    }
  };

  const handleCreateOrUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (modalMode === 'create') {
        const res = await createAdminDocument({
          title: docTitle,
          description: docDesc,
          categorySlug: docCat,
          publicationStatus: docStatus,
          fileFormat: docFormat,
          textContent: docText,
        });
        if (res?.item) {
          const mime =
            docFormat === 'json'
              ? 'application/json'
              : docFormat === 'md'
              ? 'text/markdown'
              : 'text/plain';
          mirrorManagedDocToFirebase(res.item, new TextEncoder().encode(docText), mime);
        }
        setNotice(`Created .${docFormat.toUpperCase()} document "${docTitle}".`);
      } else {
        const res = await createAdminDocument({
          title: docTitle,
          description: docDesc,
          categorySlug: docCat,
          publicationStatus: docStatus,
          filename: upFilename,
          fileBase64: upBase64,
        });
        if (res?.item && upBase64) {
          mirrorManagedDocToFirebase(
            res.item,
            base64DataUrlToBytes(upBase64),
            res.item.mime_type || 'application/octet-stream'
          );
        }
        setNotice(`Uploaded "${upFilename}" to Document Library.`);
      }
      setModalMode(null);
      setDocTitle('');
      setDocDesc('');
      setUpBase64('');
      setUpFilename('');
      await loadList();
    } catch (err: any) {
      setError(err?.message || 'Document creation/upload failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    setError(null);
    try {
      const payload: any = {
        title: edTitle,
        description: edDesc,
        categorySlug: edCat,
        publicationStatus: edStatus,
        changeNote: edNote || 'Metadata / text update',
      };
      if (Boolean(editTarget.can_edit_inline)) {
        payload.textContent = edText;
      }
      const updated = await updateAdminDocument(editTarget.id, payload);
      let latestItem = updated?.item;
      if (repBase64) {
        const repRes = await replaceAdminDocumentFile(editTarget.id, {
          fileBase64: repBase64,
          filename: repFilename || editTarget.original_filename,
          changeNote: edNote || 'File replaced via Document Library',
        });
        latestItem = repRes?.item || latestItem;
        if (latestItem) {
          mirrorManagedDocToFirebase(
            latestItem,
            base64DataUrlToBytes(repBase64),
            latestItem.mime_type || 'application/octet-stream'
          );
        }
      } else if (latestItem && Boolean(editTarget.can_edit_inline)) {
        mirrorManagedDocToFirebase(
          latestItem,
          new TextEncoder().encode(edText),
          latestItem.mime_type || 'text/plain'
        );
      }
      setEditTarget(null);
      setNotice(`Saved changes for "${edTitle}".`);
      await loadList();
    } catch (err: any) {
      setError(err?.message || 'Failed to save document changes.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleExportDocuments = async () => {
    setExporting(true);
    setError(null);
    try {
      const res = await exportAdminDocumentLibrary();
      setNotice(`Document Library archive created (${res.count} documents, ${formatBytes(res.sizeBytes)}). Downloading...`);
      await downloadProtectedBlob(res.downloadUrl, res.filename, true);
    } catch (err: any) {
      setError(err?.message || 'Export failed.');
    } finally {
      setExporting(false);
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

      <div className="rounded-xl border border-[#E6DFD3] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#0D7A5F]">
              Multi-Format Document Repository (.PDF · .DOCX · .DOC · .TXT · .MD · .JSON)
            </p>
            <h2 className="font-display text-2xl font-bold text-[#111B2E]">
              Document Library Management ({total.toLocaleString()} {trashView ? 'in Trash' : 'Active Documents'})
            </h2>
            <p className="text-xs text-[#4A5568]">
              Create or inline-edit Markdown, Text &amp; JSON documents, manage PDF, DOCX &amp; DOC files with version archiving, or export the repository.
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
              Active Docs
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
              <Trash2 className="h-3.5 w-3.5" /> Recycle Bin ({trashCount})
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={handleExportDocuments}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3.5 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
            >
              <Archive className="h-3.5 w-3.5 text-[#0D7A5F]" />
              <span>{exporting ? 'Exporting...' : 'Export ZIP'}</span>
            </button>
            <button
              type="button"
              onClick={() => setModalMode('create')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#0D7A5F] bg-[#EAF4F0] px-3.5 text-xs font-semibold text-[#0D7A5F]"
            >
              <FilePlus2 className="h-3.5 w-3.5" /> Create Text / MD / JSON
            </button>
            <button
              type="button"
              onClick={() => setModalMode('upload')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0D7A5F] px-4 text-xs font-semibold text-white hover:bg-[#095C47]"
            >
              <Upload className="h-3.5 w-3.5" /> Upload Document
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[#F0EAE0]">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#64748B]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, description, filename, SVGDOC ID..."
              className="h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] pl-9 pr-3 text-xs"
            />
          </div>
          <select
            value={formatFilter}
            onChange={(e) => {
              setFormatFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 text-xs font-mono uppercase"
          >
            <option value="all">All Formats</option>
            <option value="pdf">.PDF</option>
            <option value="docx">.DOCX</option>
            <option value="doc">.DOC</option>
            <option value="md">.MD</option>
            <option value="txt">.TXT</option>
            <option value="json">.JSON</option>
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
            <option value="published">Published</option>
            <option value="draft">Draft</option>
          </select>
          <button type="button" onClick={loadList} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-white px-3 text-xs font-semibold">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-[#E6DFD3] bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[11px] text-[#4A5568]">
            <tr>
              <th className="px-4 py-3">Document</th>
              <th className="px-4 py-3">Format &amp; Mode</th>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3">Size &amp; Updated</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F2ECE1]">
            {loading ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-[#64748B]">Loading documents...</td></tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-[#64748B]">
                  {trashView ? 'Document Recycle Bin is empty.' : 'No standalone documents yet. Click "Create Text / MD / JSON" or "Upload Document".'}
                </td>
              </tr>
            ) : (
              items.map((doc) => (
                <tr key={doc.id} className="hover:bg-[#FAF7F2]/60">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-[#111B2E]">{doc.title}</p>
                    <p className="font-mono text-[10px] text-[#0D7A5F]">
                      {doc.doc_uid} · {doc.original_filename}
                      {Number(doc.version_count || 0) > 0 ? ` · ${doc.version_count} archived rev(s)` : ''}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex rounded bg-[#111B2E] px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-white">
                      .{doc.file_format}
                    </span>
                    <span className="mt-1 block text-[10px] text-[#5A6577]">
                      {doc.can_edit_inline ? 'Inline Text Editable' : 'Binary (Metadata + Replace)'}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-[#4A5568]">{doc.category_slug}</td>
                  <td className="px-4 py-3 font-mono text-[11px] text-[#4A5568]">
                    <span className="block text-[#111B2E]">{formatBytes(doc.file_size_bytes)}</span>
                    <span className="text-[10px]">{new Date(doc.updated_at).toLocaleDateString()}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded px-2 py-0.5 font-mono text-[10px] uppercase ${
                        doc.publication_status === 'published' ? 'bg-[#EAF4F0] text-[#0D7A5F]' : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {doc.publication_status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1">
                      <button type="button" title="Preview" onClick={() => handleOpenPreview(doc)} className="rounded border border-[#DCD4C6] bg-white p-1.5 hover:border-[#0D7A5F]">
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Download"
                        onClick={() => downloadProtectedBlob(`/api/admin/documents/${doc.id}/download`, doc.original_filename, true)}
                        className="rounded border border-[#DCD4C6] bg-white p-1.5 hover:border-[#0D7A5F]"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      {!trashView ? (
                        <>
                          <button type="button" title="Edit / Replace / Versions" onClick={() => handleOpenEdit(doc)} className="rounded border border-[#DCD4C6] bg-white p-1.5 text-[#0D7A5F] hover:border-[#0D7A5F]">
                            {doc.can_edit_inline ? <Edit3 className="h-3.5 w-3.5" /> : <History className="h-3.5 w-3.5" />}
                          </button>
                          <button
                            type="button"
                            title="Move to Recycle Bin"
                            onClick={async () => {
                              await softDeleteAdminDocument(doc.id);
                              setNotice(`Moved "${doc.title}" to Recycle Bin.`);
                              await loadList();
                            }}
                            className="rounded border border-amber-300 bg-amber-50 p-1.5 text-amber-800"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              await restoreAdminDocument(doc.id);
                              setNotice(`Restored "${doc.title}".`);
                              await loadList();
                            }}
                            className="inline-flex items-center gap-1 rounded bg-[#0D7A5F] px-2 py-1 text-[11px] font-semibold text-white"
                          >
                            <RotateCcw className="h-3 w-3" /> Restore
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await permanentDeleteAdminDocument(doc.id);
                              setNotice(`Permanently deleted "${doc.title}".`);
                              await loadList();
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
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-[#4A5568]">
          <span>Page {page} of {totalPages}</span>
          <div className="flex gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded border border-[#DCD4C6] bg-white px-3 py-1 disabled:opacity-40">Previous</button>
            <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded border border-[#DCD4C6] bg-white px-3 py-1 disabled:opacity-40">Next</button>
          </div>
        </div>
      )}

      {/* Create / Upload Modal */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4">
          <form onSubmit={handleCreateOrUpload} className="w-full max-w-2xl rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-[#F0EAE0] pb-3">
              <h3 className="font-display text-xl font-bold text-[#111B2E]">
                {modalMode === 'create' ? 'Create Text / Markdown / JSON Document' : 'Upload Document (.PDF, .DOCX, .DOC, .TXT, .MD, .JSON)'}
              </h3>
              <button type="button" onClick={() => setModalMode(null)}><X className="h-5 w-5" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold">Title *</label>
                <input type="text" required value={docTitle} onChange={(e) => setDocTitle(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3" />
              </div>
              <div>
                <label className="block font-semibold">Category</label>
                <input type="text" value={docCat} onChange={(e) => setDocCat(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 font-mono" />
              </div>
            </div>
            <div>
              <label className="block font-semibold">Description</label>
              <input type="text" value={docDesc} onChange={(e) => setDocDesc(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold">Status</label>
                <select value={docStatus} onChange={(e) => setDocStatus(e.target.value as any)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3">
                  <option value="published">Published</option>
                  <option value="draft">Draft</option>
                </select>
              </div>
              {modalMode === 'create' && (
                <div>
                  <label className="block font-semibold">Format</label>
                  <select value={docFormat} onChange={(e) => setDocFormat(e.target.value as any)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 font-mono uppercase">
                    <option value="md">Markdown (.md)</option>
                    <option value="txt">Plain Text (.txt)</option>
                    <option value="json">Structured JSON (.json)</option>
                  </select>
                </div>
              )}
            </div>
            {modalMode === 'create' ? (
              <div>
                <label className="block font-semibold">Document Body</label>
                <textarea rows={10} required value={docText} onChange={(e) => setDocText(e.target.value)} className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] p-3 font-mono text-xs" />
              </div>
            ) : (
              <label className="flex cursor-pointer flex-col gap-1 rounded-xl border border-dashed border-[#0D7A5F] bg-[#EAF4F0]/50 p-4">
                <span className="font-semibold text-[#0D7A5F] flex items-center gap-1.5"><FileText className="h-4 w-4" /> Choose File (.pdf, .docx, .doc, .txt, .md, .json)</span>
                <span className="font-mono text-[11px] text-[#4A5568]">{upFilename || 'Max 50 MB'}</span>
                <input
                  type="file"
                  accept=".pdf,.docx,.doc,.txt,.md,.json,application/pdf,application/json,text/plain,text/markdown,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  required
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setUpFilename(f.name);
                      setUpBase64(await readFileAsBase64(f));
                    }
                  }}
                  className="hidden"
                />
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalMode(null)} className="rounded-lg border border-[#DCD4C6] px-4 py-2 font-semibold">Cancel</button>
              <button type="submit" disabled={submitting || (modalMode === 'upload' && !upBase64)} className="rounded-lg bg-[#0D7A5F] px-5 py-2 font-semibold text-white disabled:opacity-50">
                {submitting ? 'Saving...' : 'Save Document'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Preview Modal */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#E6DFD3] bg-white">
            <div className="flex items-center justify-between border-b border-[#E6DFD3] bg-[#FAF7F2] px-5 py-3">
              <div>
                <p className="font-display text-base font-bold text-[#111B2E]">{previewDoc.item.title}</p>
                <p className="font-mono text-[11px] text-[#5A6577]">{previewDoc.item.doc_uid} · .{previewDoc.item.file_format.toUpperCase()}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (previewDoc.pdfUrl) URL.revokeObjectURL(previewDoc.pdfUrl);
                  setPreviewDoc(null);
                }}
                className="rounded-lg border border-[#DCD4C6] bg-white px-3 py-1 text-xs font-semibold"
              >
                Close
              </button>
            </div>
            {previewDoc.pdfUrl ? (
              <iframe title={previewDoc.item.title} src={previewDoc.pdfUrl} className="h-[75vh] w-full" />
            ) : previewDoc.textContent !== undefined ? (
              <pre className="flex-1 overflow-auto bg-[#FAF7F2] p-5 font-mono text-xs text-[#111B2E] whitespace-pre-wrap">
                {previewDoc.textContent}
              </pre>
            ) : (
              <div className="p-6 space-y-3 text-xs text-[#4A5568]">
                <p>{previewDoc.note || 'Binary document preview is not available inline.'}</p>
                <button
                  type="button"
                  onClick={() => downloadProtectedBlob(`/api/admin/documents/${previewDoc.item.id}/download`, previewDoc.item.original_filename, true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D7A5F] px-4 py-2 font-semibold text-white"
                >
                  <Download className="h-3.5 w-3.5" /> Download {previewDoc.item.original_filename}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Edit / Replace / Versions Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4">
          <form onSubmit={handleSaveEdit} className="w-full max-w-3xl rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-[#F0EAE0] pb-3">
              <div>
                <h3 className="font-display text-xl font-bold text-[#111B2E]">Edit Document &amp; Versions</h3>
                <p className="font-mono text-[11px] text-[#0D7A5F]">{editTarget.doc_uid} · .{editTarget.file_format.toUpperCase()}</p>
              </div>
              <button type="button" onClick={() => setEditTarget(null)}><X className="h-5 w-5" /></button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold">Title</label>
                <input type="text" required value={edTitle} onChange={(e) => setEdTitle(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3" />
              </div>
              <div>
                <label className="block font-semibold">Category</label>
                <input type="text" value={edCat} onChange={(e) => setEdCat(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 font-mono" />
              </div>
              <div>
                <label className="block font-semibold">Status</label>
                <select value={edStatus} onChange={(e) => setEdStatus(e.target.value as any)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3">
                  <option value="published">Published</option>
                  <option value="draft">Draft</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-semibold">Description</label>
              <input type="text" value={edDesc} onChange={(e) => setEdDesc(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3" />
            </div>

            {Boolean(editTarget.can_edit_inline) ? (
              <div>
                <label className="block font-semibold flex items-center gap-1.5">
                  <FileCode2 className="h-3.5 w-3.5 text-[#0D7A5F]" /> Inline Document Editor (.{editTarget.file_format})
                </label>
                <textarea rows={9} value={edText} onChange={(e) => setEdText(e.target.value)} className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] p-3 font-mono text-xs" />
              </div>
            ) : (
              <div className="rounded-xl border border-[#DFC793] bg-[#FBF6EC] p-3 text-[#111B2E]">
                Binary <strong>.{editTarget.file_format.toUpperCase()}</strong> files are not modified via plain text editors. Update metadata above or upload a verified replacement file below (the previous file will be archived automatically).
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-3">
              <label className="flex cursor-pointer flex-col gap-1">
                <span className="font-semibold text-[#0D7A5F]">Optional: Replace Underlying File</span>
                <span className="font-mono text-[11px] text-[#4A5568] truncate">{repFilename || 'Choose replacement file...'}</span>
                <input
                  type="file"
                  accept=".pdf,.docx,.doc,.txt,.md,.json"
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
                value={edNote}
                onChange={(e) => setEdNote(e.target.value)}
                placeholder="Revision note (optional)"
                className="h-9 self-center rounded-lg border border-[#DCD4C6] bg-white px-3"
              />
            </div>

            {editVersions.length > 0 && (
              <div className="space-y-1.5">
                <p className="font-semibold text-[#111B2E]">Archived Revisions ({editVersions.length})</p>
                <div className="max-h-32 overflow-y-auto space-y-1.5">
                  {editVersions.map((v) => (
                    <div key={v.id} className="flex items-center justify-between rounded border border-[#E6DFD3] bg-[#FAF7F2] px-3 py-1.5">
                      <span className="font-mono text-[11px]">
                        v{v.version_number} · {v.original_filename} ({formatBytes(v.file_size_bytes)}) · {v.change_note}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          downloadProtectedBlob(
                            `/api/admin/documents/${editTarget.id}/versions/${v.id}/download`,
                            `v${v.version_number}_${v.original_filename}`,
                            true
                          )
                        }
                        className="rounded border border-[#DCD4C6] bg-white px-2 py-0.5 text-[10px] font-semibold"
                      >
                        Download
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditTarget(null)} className="rounded-lg border border-[#DCD4C6] px-4 py-2 font-semibold">Cancel</button>
              <button type="submit" disabled={savingEdit} className="rounded-lg bg-[#0D7A5F] px-5 py-2 font-semibold text-white">
                {savingEdit ? 'Saving...' : 'Save Document'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
