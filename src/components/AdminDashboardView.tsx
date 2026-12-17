import React, { useEffect, useState } from 'react';
import { signInWithPopup, signOut } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  ImagePlus,
  KeyRound,
  Layers,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { auth, googleProvider } from '../firebase.ts';
import {
  adminLoginWithFirebaseIdToken,
  apiRequest,
  createAdminCategory,
  downloadAdminInventory,
  downloadProtectedBlob,
  fetchAdminBatches,
  fetchAdminDigitalBook,
  fetchAdminFinanceSummary,
  fetchAdminPdfBlobUrl,
  fetchAdminProductsPage,
  importBulkAdminBooks,
  refundAdminOrder,
  runAdminBatch,
  saveAdminDigitalChapters,
  setMemoryAdminToken,
  updateAdminUserRole,
  updateSubscriptionPlan,
  validateAllAdminCatalog,
} from '../lib/api.ts';
import { syncFirebaseUserToFirestore } from '../lib/firebaseSync.ts';
import type {
  CatalogBatchRecord,
  Category,
  DigitalChapterContent,
  FinancialSummary,
  GenerationJob,
  Product,
  ProductFormat,
  SubscriptionPlan,
  SupportTicket,
  UserRole,
} from '../types.ts';
import { BookCoverArt, COVER_PALETTES } from './BookCoverArt.tsx';
import { AdminVaultSection } from './AdminVaultSection.tsx';
import { AdminPdfLibraryTab } from './AdminPdfLibraryTab.tsx';
import { AdminDocumentLibraryTab } from './AdminDocumentLibraryTab.tsx';

interface AdminDashboardViewProps {
  categories: Category[];
  adminConfiguredInitial: boolean;
  onCatalogUpdated: () => void;
  onNavigate: (path: string) => void;
}

type AdminTab =
  | 'overview'
  | 'library'
  | 'pdfs'
  | 'documents'
  | 'vault'
  | 'governance'
  | 'ai'
  | 'users'
  | 'orders'
  | 'affiliates'
  | 'settings';
type LibraryFilter = 'all' | 'published' | 'draft' | 'failed' | 'missing_files';

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  categories,
  adminConfiguredInitial,
  onCatalogUpdated,
  onNavigate,
}) => {
  const [configured, setConfigured] = useState(adminConfiguredInitial);
  const [authenticated, setAuthenticated] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);

  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [tab, setTab] = useState<AdminTab>('overview');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [overview, setOverview] = useState<any>(null);
  const [products, setProducts] = useState<any[]>([]);
  const [batches, setBatches] = useState<CatalogBatchRecord[]>([]);
  const [jobs, setJobs] = useState<GenerationJob[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [affiliates, setAffiliates] = useState<any[]>([]);
  const [payouts, setPayouts] = useState<any[]>([]);
  const [discounts, setDiscounts] = useState<any[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [settingsForm, setSettingsForm] = useState<any>(null);
  const [integrations, setIntegrations] = useState<any>(null);

  // Paginated library filters
  const [libraryPage, setLibraryPage] = useState(1);
  const [libraryTotal, setLibraryTotal] = useState(0);
  const [libraryTotalPages, setLibraryTotalPages] = useState(1);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [librarySearch, setLibrarySearch] = useState('');
  const [debouncedLibSearch, setDebouncedLibSearch] = useState('');
  const [libraryCategory, setLibraryCategory] = useState('all');
  const [libraryFormat, setLibraryFormat] = useState('all');
  const [libraryQualityFilter, setLibraryQualityFilter] = useState('all');
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [batchRunningNum, setBatchRunningNum] = useState<number | 'all' | null>(null);
  const [validatingAll, setValidatingAll] = useState(false);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [issuedResetCode, setIssuedResetCode] = useState<{ email: string; code: string } | null>(null);

  // Create new book modal state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSubtitle, setNewSubtitle] = useState('');
  const [newAuthor, setNewAuthor] = useState('SkillVault Editorial');
  const [newCatSlug, setNewCatSlug] = useState(categories[0]?.slug || 'make-money-online');
  const [newSubcategory, setNewSubcategory] = useState('General');
  const [newFormat, setNewFormat] = useState<ProductFormat>('both');
  const [newPalette, setNewPalette] = useState('emerald');
  const [newDesc, setNewDesc] = useState('');
  const [newPriceNgn, setNewPriceNgn] = useState(5000);
  const [newPriceUsd, setNewPriceUsd] = useState(5);
  const [newPriceGbp, setNewPriceGbp] = useState(4);
  const [newIsFree, setNewIsFree] = useState(false);
  const [newIsFeatured, setNewIsFeatured] = useState(false);
  const [newDigitalEnabled, setNewDigitalEnabled] = useState(true);
  const [newPdfBase64, setNewPdfBase64] = useState('');
  const [newPdfName, setNewPdfName] = useState('');
  const [newDigitalBase64, setNewDigitalBase64] = useState('');
  const [newDigitalName, setNewDigitalName] = useState('');
  const [newCoverBase64, setNewCoverBase64] = useState('');
  const [newCoverName, setNewCoverName] = useState('');
  const [savingNew, setSavingNew] = useState(false);

  // Edit existing book modal state
  const [editingBook, setEditingBook] = useState<any | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editSubtitle, setEditSubtitle] = useState('');
  const [editAuthor, setEditAuthor] = useState('');
  const [editCatSlug, setEditCatSlug] = useState('');
  const [editSubcategory, setEditSubcategory] = useState('General');
  const [editFormat, setEditFormat] = useState<ProductFormat>('both');
  const [editPalette, setEditPalette] = useState('emerald');
  const [editDesc, setEditDesc] = useState('');
  const [editPriceNgn, setEditPriceNgn] = useState(0);
  const [editPriceUsd, setEditPriceUsd] = useState(0);
  const [editPriceGbp, setEditPriceGbp] = useState(0);
  const [editIsFree, setEditIsFree] = useState(false);
  const [editIsFeatured, setEditIsFeatured] = useState(false);
  const [editDigitalEnabled, setEditDigitalEnabled] = useState(true);
  const [editStatus, setEditStatus] = useState<'published' | 'draft'>('published');
  const [savingEdit, setSavingEdit] = useState(false);

  // Bulk Import modal state
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [bulkRawText, setBulkRawText] = useState('');
  const [bulkAutoPublish, setBulkAutoPublish] = useState(true);
  const [bulkImporting, setBulkImporting] = useState(false);
  const [bulkResults, setBulkResults] = useState<
    Array<{ index: number; title: string; slug: string; status: string; message: string }> | null
  >(null);

  // Digital Chapter Editor modal state
  const [chapterEditorBook, setChapterEditorBook] = useState<any | null>(null);
  const [chapterEpigraph, setChapterEpigraph] = useState('');
  const [chapterIntro, setChapterIntro] = useState('');
  const [chapterConclusion, setChapterConclusion] = useState('');
  const [chapterItems, setChapterItems] = useState<DigitalChapterContent[]>([]);
  const [chapterRegenPdf, setChapterRegenPdf] = useState(false);
  const [loadingChapters, setLoadingChapters] = useState(false);
  const [savingChapters, setSavingChapters] = useState(false);

  // AI Studio form
  const [aiTopic, setAiTopic] = useState('');
  const [aiCatSlug, setAiCatSlug] = useState('artificial-intelligence-technology');
  const [aiPriceNgn, setAiPriceNgn] = useState(5500);
  const [aiFormat, setAiFormat] = useState<ProductFormat>('both');
  const [aiAutoPublish, setAiAutoPublish] = useState(true);
  const [aiRunning, setAiRunning] = useState(false);

  // Add Product Category modal state
  const [showAddCategory, setShowAddCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDesc, setNewCategoryDesc] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);

  // Admin password change
  const [currAdminPw, setCurrAdminPw] = useState('');
  const [newAdminPw, setNewAdminPw] = useState('');
  const [confirmNewAdminPw, setConfirmNewAdminPw] = useState('');
  const [changingPw, setChangingPw] = useState(false);

  // Discount creation
  const [promoCode, setPromoCode] = useState('');
  const [promoPct, setPromoPct] = useState(20);

  // Support replies
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});

  // Financial Control Centre, Refunds, Manual Settlement & Paystack Mode
  const [financeSummary, setFinanceSummary] = useState<FinancialSummary | null>(null);
  const [subscriptionPlans, setSubscriptionPlans] = useState<SubscriptionPlan[]>([]);
  const [refundOrderTarget, setRefundOrderTarget] = useState<any | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundProcessing, setRefundProcessing] = useState(false);

  const [payingPayoutTarget, setPayingPayoutTarget] = useState<any | null>(null);
  const [manualPaymentRefInput, setManualPaymentRefInput] = useState('');
  const [payoutAdminNoteInput, setPayoutAdminNoteInput] = useState('');

  const checkStatus = async () => {
    setCheckingAuth(true);
    try {
      const status = await apiRequest<{ configured: boolean; authenticated: boolean; isSuperAdmin?: boolean }>('/api/admin/status');
      setConfigured(status.configured);
      setAuthenticated(status.authenticated);
      setIsSuperAdmin(Boolean(status.isSuperAdmin));
    } catch {
      // ignore
    } finally {
      setCheckingAuth(false);
    }
  };

  useEffect(() => {
    checkStatus();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedLibSearch(librarySearch);
      setLibraryPage(1);
    }, 240);
    return () => clearTimeout(t);
  }, [librarySearch]);

  const loadLibraryPage = async (targetPage = libraryPage) => {
    if (!authenticated) return;
    setLibraryLoading(true);
    try {
      const pr = await fetchAdminProductsPage({
        page: targetPage,
        limit: 40,
        search: debouncedLibSearch,
        category: libraryCategory,
        format: libraryFormat,
        filter: libraryFilter,
        qualityStatus: libraryQualityFilter,
      });
      setProducts(pr.products || []);
      setLibraryTotal(pr.total || 0);
      setLibraryTotalPages(pr.totalPages || 1);
    } catch (err: any) {
      setError(err?.message || 'Unable to load catalog page.');
    } finally {
      setLibraryLoading(false);
    }
  };

  const loadAllAdminData = async () => {
    setError(null);
    try {
      const results = await Promise.allSettled([
        apiRequest<any>('/api/admin/overview', { isAdmin: true }),
        fetchAdminBatches(),
        apiRequest<any>('/api/admin/queue', { isAdmin: true }),
        apiRequest<any>('/api/admin/users', { isAdmin: true }),
        apiRequest<any>('/api/admin/orders', { isAdmin: true }),
        apiRequest<any>('/api/admin/affiliates', { isAdmin: true }),
        apiRequest<any>('/api/admin/discounts', { isAdmin: true }),
        apiRequest<any>('/api/admin/support', { isAdmin: true }),
        apiRequest<any>('/api/admin/settings', { isAdmin: true }),
        fetchAdminFinanceSummary(),
      ]);

      const failures: string[] = [];
      const [ov, bt, qu, us, or, af, di, su, se, fin] = results;

      if (ov.status === 'fulfilled') setOverview(ov.value);
      else failures.push(`Overview: ${ov.reason?.message || 'failed'}`);

      if (bt.status === 'fulfilled') setBatches(bt.value.batches || []);
      else failures.push(`Batches: ${bt.reason?.message || 'failed'}`);

      if (qu.status === 'fulfilled') setJobs(qu.value.jobs || []);
      if (us.status === 'fulfilled') setUsers(us.value.users || []);
      if (or.status === 'fulfilled') setOrders(or.value.orders || []);

      if (af.status === 'fulfilled') {
        setAffiliates(af.value.affiliates || []);
        setPayouts(af.value.payouts || []);
      }

      if (di.status === 'fulfilled') setDiscounts(di.value.discounts || []);
      if (su.status === 'fulfilled') setTickets(su.value.tickets || []);

      if (se.status === 'fulfilled') {
        setSettingsForm(se.value.settings);
        setIntegrations(se.value.integrations);
      }

      if (fin.status === 'fulfilled' && fin.value) {
        setFinanceSummary(fin.value.summary);
        setSubscriptionPlans(fin.value.plans || []);
      }

      await loadLibraryPage(libraryPage);

      if (failures.length > 0) {
        setError(`Some admin panels could not refresh: ${failures.join(' · ')}`);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load admin workspace.');
    }
  };

  useEffect(() => {
    if (authenticated) {
      loadAllAdminData();
    }
  }, [authenticated]);

  useEffect(() => {
    if (authenticated) {
      loadLibraryPage(libraryPage);
    }
  }, [authenticated, libraryPage, debouncedLibSearch, libraryCategory, libraryFormat, libraryFilter, libraryQualityFilter]);

  const handleFirstSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await apiRequest<{ ok: boolean; adminToken: string }>('/api/admin/first-setup', {
        method: 'POST',
        body: JSON.stringify({ passcode, confirmPasscode }),
      });
      setMemoryAdminToken(res.adminToken);
      setConfigured(true);
      setAuthenticated(true);
      setPasscode('');
      setConfirmPasscode('');
      onNavigate('/admin');
    } catch (err: any) {
      setAuthError(err?.message || 'Setup failed.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await apiRequest<{ ok: boolean; adminToken: string }>('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ passcode }),
      });
      setMemoryAdminToken(res.adminToken);
      setAuthenticated(true);
      setPasscode('');
      onNavigate('/admin');
    } catch (err: any) {
      setAuthError(err?.message || 'Invalid administrator password.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleFirebaseAdminLogin = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const idToken = await cred.user.getIdToken();
      const res = await adminLoginWithFirebaseIdToken(idToken);
      setMemoryAdminToken(res.adminToken);
      setIsSuperAdmin(res.user?.role === 'super_admin');
      syncFirebaseUserToFirestore({
        uid: cred.user.uid,
        displayName: res.user?.name || cred.user.displayName || 'SkillVault Owner',
        nickname: (res.user?.name || 'Owner').split(' ')[0],
        email: res.user?.email || cred.user.email || '',
        preferredCurrency: 'NGN',
        role: res.user?.role || 'super_admin',
        providerId: cred.providerId || 'google.com',
      }).catch(() => {});
      setAuthenticated(true);
      onNavigate('/admin');
    } catch (err: any) {
      if (err?.code !== 'auth/popup-closed-by-user') {
        setAuthError(err?.message || 'Google administrator verification failed.');
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleAdminLogout = async () => {
    try {
      await apiRequest('/api/admin/logout', { method: 'POST', isAdmin: true });
    } catch {
      // ignore
    }
    signOut(auth).catch(() => {});
    setMemoryAdminToken(null);
    setAuthenticated(false);
    onNavigate('/admin-login');
  };

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSavingNew(true);
    try {
      await apiRequest('/api/admin/products', {
        method: 'POST',
        isAdmin: true,
        body: JSON.stringify({
          title: newTitle,
          subtitle: newSubtitle,
          author: newAuthor,
          categorySlug: newCatSlug,
          subcategory: newSubcategory || 'General',
          productFormat: newFormat,
          coverPalette: newPalette,
          description: newDesc,
          priceNgn: newPriceNgn,
          priceUsd: newPriceUsd,
          priceGbp: newPriceGbp,
          isFree: newIsFree,
          isFeatured: newIsFeatured,
          digitalReadingEnabled: newDigitalEnabled,
          pdfBase64: newPdfBase64 || undefined,
          digitalBase64: newDigitalBase64 || undefined,
          coverBase64: newCoverBase64 || undefined,
        }),
      });
      setNotice('Book created and connected to catalog.');
      setShowCreateForm(false);
      setNewTitle('');
      setNewSubtitle('');
      setNewSubcategory('General');
      setNewDesc('');
      setNewPdfBase64('');
      setNewPdfName('');
      setNewDigitalBase64('');
      setNewDigitalName('');
      setNewCoverBase64('');
      setNewCoverName('');
      await loadAllAdminData();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'Could not create book.');
    } finally {
      setSavingNew(false);
    }
  };

  const openEditModal = (p: any) => {
    setEditingBook(p);
    setEditTitle(p.title || '');
    setEditSubtitle(p.subtitle || '');
    setEditAuthor(p.author || 'SkillVault Editorial');
    setEditCatSlug(p.category_slug || categories[0]?.slug || 'make-money-online');
    setEditSubcategory(p.subcategory || 'General');
    setEditFormat((p.product_format as ProductFormat) || 'both');
    setEditPalette(p.cover_palette || 'emerald');
    setEditDesc(p.description || '');
    setEditPriceNgn(Number(p.price_ngn || 0));
    setEditPriceUsd(Number(p.price_usd || 0));
    setEditPriceGbp(Number(p.price_gbp || 0));
    setEditIsFree(Boolean(p.is_free));
    setEditIsFeatured(Boolean(p.is_featured));
    setEditDigitalEnabled(Boolean(p.digital_reading_enabled));
    setEditStatus(p.publication_status === 'published' ? 'published' : 'draft');
  };

  const handleSaveEditBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBook) return;
    setSavingEdit(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/api/admin/products/${editingBook.id}`, {
        method: 'PATCH',
        isAdmin: true,
        body: JSON.stringify({
          title: editTitle,
          subtitle: editSubtitle,
          author: editAuthor,
          categorySlug: editCatSlug,
          subcategory: editSubcategory || 'General',
          productFormat: editFormat,
          coverPalette: editPalette,
          description: editDesc,
          priceNgn: editPriceNgn,
          priceUsd: editPriceUsd,
          priceGbp: editPriceGbp,
          isFree: editIsFree,
          isFeatured: editIsFeatured,
          digitalReadingEnabled: editDigitalEnabled,
          publicationStatus: editStatus,
        }),
      });
      setNotice(`Saved changes to "${editTitle}".`);
      setEditingBook(null);
      await loadAllAdminData();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'Could not save edits.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleUploadAsset = async (
    productId: number,
    assetType: 'pdf' | 'digital' | 'cover',
    file: File
  ) => {
    setError(null);
    setNotice(null);
    try {
      const b64 = await readFileAsBase64(file);
      const payload =
        assetType === 'pdf'
          ? { pdfBase64: b64 }
          : assetType === 'digital'
          ? { digitalBase64: b64 }
          : { coverBase64: b64 };
      await apiRequest(`/api/admin/products/${productId}/upload`, {
        method: 'POST',
        isAdmin: true,
        body: JSON.stringify(payload),
      });
      const label = assetType === 'pdf' ? 'PDF file' : assetType === 'digital' ? 'Digital manuscript' : 'Cover image';
      setNotice(`${label} uploaded and connected.`);
      await loadAllAdminData();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || `${assetType} upload failed.`);
    }
  };

  const handleRegeneratePdf = async (productId: number) => {
    setError(null);
    setNotice('Rebuilding PDF & digital edition...');
    try {
      await apiRequest(`/api/admin/products/${productId}/regenerate`, {
        method: 'POST',
        isAdmin: true,
      });
      setNotice('Book files regenerated and verified on disk.');
      await loadAllAdminData();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'Regeneration failed.');
    }
  };

  const handleToggleProductField = async (product: Product, patch: Record<string, any>) => {
    setError(null);
    try {
      await apiRequest(`/api/admin/products/${product.id}`, {
        method: 'PATCH',
        isAdmin: true,
        body: JSON.stringify(patch),
      });
      await loadAllAdminData();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'Update failed.');
    }
  };

  const handleDeleteBook = async (productId: number) => {
    setError(null);
    try {
      await apiRequest(`/api/admin/products/${productId}`, {
        method: 'DELETE',
        isAdmin: true,
      });
      setConfirmDeleteId(null);
      setNotice('Book removed from library.');
      await loadAllAdminData();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'Delete failed.');
    }
  };

  const handlePreviewPdf = async (product: Product) => {
    setError(null);
    try {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const url = await fetchAdminPdfBlobUrl(product.id);
      setPreviewTitle(product.title);
      setPreviewUrl(url);
    } catch (err: any) {
      setError(err?.message || 'Could not preview PDF.');
    }
  };

  const handleRunBatch = async (batchNum: number | 'all', forceRegenerate = false) => {
    setError(null);
    setBatchRunningNum(batchNum);
    setNotice(
      batchNum === 'all'
        ? 'Generating & validating all remaining catalog batches...'
        : `Running catalog Batch #${batchNum}...`
    );
    try {
      const res = await runAdminBatch(batchNum, forceRegenerate);
      if (res.batches) setBatches(res.batches);
      setNotice(
        batchNum === 'all'
          ? `Full catalog sync complete: ${res.summary?.published ?? 0}/${res.summary?.total ?? 0} verified & published.`
          : `Batch #${batchNum} complete: ${res.result?.published ?? 0} published, ${res.result?.failed ?? 0} failed.`
      );
      await loadAllAdminData();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'Batch execution failed.');
    } finally {
      setBatchRunningNum(null);
    }
  };

  const handleValidateAll = async () => {
    setError(null);
    setValidatingAll(true);
    setNotice('Running quality & file validation across entire library...');
    try {
      const res = await validateAllAdminCatalog();
      setNotice(
        `Quality audit finished (${res.totalChecked} books): ${res.summary.Published || 0} Published, ${
          res.summary['Needs Review'] || 0
        } Needs Review, ${res.summary['Missing File'] || 0} Missing File, ${res.summary['Failed Validation'] || 0} Failed.`
      );
      await loadAllAdminData();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'Validation pass failed.');
    } finally {
      setValidatingAll(false);
    }
  };

  const parseCsvRows = (raw: string): any[] => {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return [];
    const splitCsvLine = (line: string) => {
      const out: string[] = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (ch === ',' && !inQuotes) {
          out.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      out.push(cur.trim());
      return out;
    };
    const headers = splitCsvLine(lines[0]);
    return lines.slice(1).map((line) => {
      const cols = splitCsvLine(line);
      const obj: Record<string, any> = {};
      headers.forEach((h, idx) => {
        obj[h] = cols[idx] ?? '';
      });
      return obj;
    });
  };

  const handleBulkImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBulkResults(null);
    const trimmed = bulkRawText.trim();
    if (!trimmed) {
      setError('Paste or upload a JSON array or CSV table first.');
      return;
    }

    let rows: any[] = [];
    try {
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        const parsed = JSON.parse(trimmed);
        rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed.rows) ? parsed.rows : [parsed];
      } else {
        rows = parseCsvRows(trimmed);
      }
    } catch (err: any) {
      setError(`Could not parse JSON/CSV payload: ${err?.message || 'Invalid syntax'}`);
      return;
    }

    if (rows.length === 0) {
      setError('No valid rows detected in payload.');
      return;
    }

    setBulkImporting(true);
    try {
      const res = await importBulkAdminBooks(rows, bulkAutoPublish);
      setBulkResults(res.results || []);
      setNotice(`Bulk import processed ${res.totalSubmitted ?? rows.length} row(s): ${res.importedCount} imported.`);
      await loadAllAdminData();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'Bulk import failed.');
    } finally {
      setBulkImporting(false);
    }
  };

  const openChapterEditor = async (p: any) => {
    setChapterEditorBook(p);
    setLoadingChapters(true);
    setError(null);
    try {
      const res = await fetchAdminDigitalBook(p.id);
      setChapterEpigraph(res.content?.epigraph || p.subtitle || p.title);
      setChapterIntro(res.content?.introduction || '');
      setChapterConclusion(res.content?.conclusion || '');
      setChapterItems(res.content?.chapters || []);
      setChapterRegenPdf(p.product_format !== 'digital_book');
    } catch (err: any) {
      setError(err?.message || 'Could not load digital chapters.');
      setChapterEditorBook(null);
    } finally {
      setLoadingChapters(false);
    }
  };

  const handleSaveChapterEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chapterEditorBook) return;
    setSavingChapters(true);
    setError(null);
    setNotice(null);
    try {
      const res = await saveAdminDigitalChapters(chapterEditorBook.id, {
        epigraph: chapterEpigraph,
        introduction: chapterIntro,
        conclusion: chapterConclusion,
        chapters: chapterItems,
        regeneratePdf: chapterRegenPdf,
      });
      setNotice(
        `Saved ${res.content.chapters.length} chapters (${res.content.wordCount.toLocaleString()} words) · Quality: ${
          res.validation?.status || 'Updated'
        }.`
      );
      setChapterEditorBook(null);
      await loadAllAdminData();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'Could not save chapters.');
    } finally {
      setSavingChapters(false);
    }
  };

  const handleAiGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setAiRunning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ product: Product }>('/api/admin/ai/generate', {
        method: 'POST',
        isAdmin: true,
        body: JSON.stringify({
          topic: aiTopic,
          categorySlug: aiCatSlug,
          productFormat: aiFormat,
          priceNgn: aiPriceNgn,
          priceUsd: Number((aiPriceNgn / 1000).toFixed(2)),
          priceGbp: Number((aiPriceNgn / 1200).toFixed(2)),
          autoPublish: aiAutoPublish,
        }),
      });
      setAiTopic('');
      setNotice(
        `AI Guide "${res.product.title}" generated (${res.product.pdf_page_count || 0} PDF pages, ${res.product.word_count || 0} words) and verified on disk.`
      );
      await loadAllAdminData();
      onCatalogUpdated();
    } catch (err: any) {
      setError(err?.message || 'AI generation failed.');
    } finally {
      setAiRunning(false);
    }
  };

  const handleChangeAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (newAdminPw.length < 8) {
      setError('New administrator password must be at least 8 characters long.');
      return;
    }
    if (newAdminPw !== confirmNewAdminPw) {
      setError('New password confirmation does not match.');
      return;
    }
    setChangingPw(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/admin/change-password', {
        method: 'POST',
        isAdmin: true,
        body: JSON.stringify({
          currentPassword: currAdminPw,
          newPassword: newAdminPw,
          confirmPassword: confirmNewAdminPw,
        }),
      });
      setCurrAdminPw('');
      setNewAdminPw('');
      setConfirmNewAdminPw('');
      setNotice(res.message || 'Administrator password updated cleanly.');
    } catch (err: any) {
      setError(err?.message || 'Password update failed.');
    } finally {
      setChangingPw(false);
    }
  };

  const libraryStats = {
    total: overview?.productsTotal ?? libraryTotal,
    published: overview?.productsPublished ?? 0,
    draft: overview?.productsDraft ?? 0,
    failed: overview?.productsFailed ?? 0,
    needsReview: overview?.productsNeedsReview ?? 0,
    bothFormats: overview?.bothFormatsCount ?? 0,
    pdfOnly: overview?.pdfOnlyCount ?? 0,
    digitalOnly: overview?.digitalOnlyCount ?? 0,
    plannedTarget: overview?.plannedLibraryTarget ?? 805,
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] px-4 py-16">
        <div className="mx-auto max-w-md h-48 animate-pulse rounded-2xl border border-[#E6DFD3] bg-white" />
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] px-4 py-16">
        <div className="mx-auto max-w-md">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="mb-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#4A5568] hover:text-[#111B2E]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to SkillVault Storefront
          </button>

          <div className="rounded-2xl border border-[#E6DFD3] bg-white p-8 shadow-sm">
            <p className="font-mono text-xs uppercase tracking-widest text-[#0D7A5F]">
              Restricted Operations Portal
            </p>
            <h1 className="mt-2 font-display text-2xl font-bold text-[#111B2E]">
              {configured ? 'Administrator Sign In' : 'Initial Administrator Setup'}
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-[#4A5568]">
              {configured
                ? 'Enter your case-sensitive SkillVault administrator password to manage books, PDFs, digital editions, users, orders, and security.'
                : 'No administrator password has been configured yet. Claim this portal by setting a strong 8+ character password.'}
            </p>

            {authError && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                {authError}
              </div>
            )}

            {!configured ? (
              <form onSubmit={handleFirstSetup} className="mt-6 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[#111B2E]">
                    Set Administrator Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111B2E]">
                    Confirm Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPasscode}
                    onChange={(e) => setConfirmPasscode(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2.5 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full rounded-lg bg-[#0D7A5F] py-3 text-sm font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
                >
                  {authLoading ? 'Claiming Portal...' : 'Claim & Open Admin Console'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleAdminLogin} className="mt-6 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[#111B2E]">
                    Administrator Password
                  </label>
                  <input
                    type="password"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Enter administrator password"
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2.5 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full rounded-lg bg-[#111B2E] py-3 text-sm font-semibold text-white hover:bg-[#0D7A5F] disabled:opacity-50"
                >
                  {authLoading ? 'Verifying...' : 'Sign In to Admin Console'}
                </button>
                <div className="space-y-3 pt-1">
                  <div className="relative flex items-center justify-center text-[11px] uppercase tracking-wider text-[#8A94A6]">
                    <span className="h-px flex-1 bg-[#EAE3D7]" />
                    <span className="px-3">or</span>
                    <span className="h-px flex-1 bg-[#EAE3D7]" />
                  </div>
                  <button
                    type="button"
                    disabled={authLoading}
                    onClick={handleFirebaseAdminLogin}
                    className="inline-flex h-11 w-full items-center justify-center gap-2.5 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-4 text-xs sm:text-sm font-semibold text-[#111B2E] hover:border-[#0D7A5F] hover:bg-white disabled:opacity-50"
                  >
                    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                      />
                    </svg>
                    <span>Sign in with Google (Firebase Admin)</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF7F2]">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-8 space-y-6">
        {/* Top Bar */}
        <div className="rounded-2xl border border-[#1E2B45] bg-[#111B2E] text-white p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-widest text-[#E8C574]">
              SkillVault Operations Console
            </p>
            <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold">
              Library, Publishing &amp; Revenue Control Centre
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Storefront</span>
            </button>
            <button
              type="button"
              onClick={loadAllAdminData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleAdminLogout}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Lock Portal</span>
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1 border-b border-[#E6DFD3]">
          {[
            { id: 'overview', label: 'Overview & Batches' },
            { id: 'library', label: `Books & Files (${libraryStats.total})` },
            { id: 'pdfs', label: 'PDF Library Management' },
            { id: 'documents', label: 'Document Library Management' },
            { id: 'vault', label: 'Central Vault, ZIP & Backups' },
            { id: 'governance', label: 'Courses, AI & Reports' },
            { id: 'ai', label: 'AI PDF Studio' },
            { id: 'users', label: `Users (${users.length})` },
            { id: 'orders', label: `Orders (${orders.length})` },
            { id: 'affiliates', label: 'Affiliates & Promos' },
            { id: 'settings', label: 'Password, Support & Settings' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as AdminTab)}
              className={`px-4 py-2.5 text-xs sm:text-sm font-medium border-b-2 transition-colors ${
                tab === t.id
                  ? 'border-[#0D7A5F] text-[#0D7A5F]'
                  : 'border-transparent text-[#4A5568] hover:text-[#111B2E]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">{error}</div>
        )}
        {notice && (
          <div className="rounded-xl border border-[#0D7A5F] bg-[#EAF4F0] p-4 text-sm text-[#085340]">{notice}</div>
        )}

        {/* PDF Preview Modal */}
        {previewUrl && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <div className="w-full max-w-5xl rounded-2xl bg-white border border-[#E6DFD3] flex flex-col h-[85vh] overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#E6DFD3] px-5 py-3">
                <span className="font-display text-lg font-bold text-[#111B2E] truncate">
                  PDF Preview — {previewTitle}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    URL.revokeObjectURL(previewUrl);
                    setPreviewUrl(null);
                  }}
                  className="rounded-lg border border-[#111B2E] px-3 py-1 text-xs font-semibold text-[#111B2E]"
                >
                  Close Preview
                </button>
              </div>
              <iframe title={previewTitle} src={previewUrl} className="w-full flex-1 border-0" />
            </div>
          </div>
        )}

        {/* Edit Book Modal */}
        {editingBook && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
            <form
              onSubmit={handleSaveEditBook}
              className="my-8 w-full max-w-2xl rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-4 shadow-xl"
            >
              <div className="flex items-center justify-between border-b border-[#F0EAE0] pb-3">
                <div>
                  <p className="font-mono text-[11px] uppercase text-[#0D7A5F]">Edit Book Record #{editingBook.guide_number}</p>
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">{editingBook.title}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingBook(null)}
                  className="rounded-lg p-1.5 text-[#4A5568] hover:bg-[#FAF7F2]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-semibold text-[#111B2E]">Title</label>
                  <input
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#111B2E]">Author</label>
                  <input
                    type="text"
                    value={editAuthor}
                    onChange={(e) => setEditAuthor(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-[#111B2E]">Subtitle / Tagline</label>
                  <input
                    type="text"
                    value={editSubtitle}
                    onChange={(e) => setEditSubtitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#111B2E]">Category</label>
                  <select
                    value={editCatSlug}
                    onChange={(e) => setEditCatSlug(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  >
                    {categories.map((c) => (
                      <option key={c.slug} value={c.slug}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[#111B2E]">Subcategory / Topic Shelf</label>
                  <input
                    type="text"
                    value={editSubcategory}
                    onChange={(e) => setEditSubcategory(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#111B2E]">Format Type</label>
                  <select
                    value={editFormat}
                    onChange={(e) => setEditFormat(e.target.value as ProductFormat)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  >
                    <option value="both">PDF Guide + Digital Book</option>
                    <option value="pdf_guide">PDF Guide Only</option>
                    <option value="digital_book">Digital Book Only</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[#111B2E]">Cover Spine Palette</label>
                  <select
                    value={editPalette}
                    onChange={(e) => setEditPalette(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  >
                    {Object.entries(COVER_PALETTES).map(([k, v]) => (
                      <option key={k} value={k}>{v.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-[#111B2E]">Availability Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as 'published' | 'draft')}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  >
                    <option value="published">Published (Live in Storefront)</option>
                    <option value="draft">Draft (Hidden from Storefront)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-[#111B2E]">Price (NGN)</label>
                  <input
                    type="number"
                    min={0}
                    disabled={editIsFree}
                    value={editIsFree ? 0 : editPriceNgn}
                    onChange={(e) => setEditPriceNgn(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-sm disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#111B2E]">Price (USD)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    disabled={editIsFree}
                    value={editIsFree ? 0 : editPriceUsd}
                    onChange={(e) => setEditPriceUsd(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-sm disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#111B2E]">Price (GBP)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    disabled={editIsFree}
                    value={editIsFree ? 0 : editPriceGbp}
                    onChange={(e) => setEditPriceGbp(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-sm disabled:opacity-50"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#111B2E]">Description</label>
                <textarea
                  rows={3}
                  required
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                />
              </div>

              <div className="flex flex-wrap gap-5 text-xs text-[#111B2E]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={editIsFree} onChange={(e) => setEditIsFree(e.target.checked)} className="accent-[#0D7A5F]" />
                  <span>Free Access Book</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={editIsFeatured} onChange={(e) => setEditIsFeatured(e.target.checked)} className="accent-[#0D7A5F]" />
                  <span>Featured on Homepage</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={editDigitalEnabled} onChange={(e) => setEditDigitalEnabled(e.target.checked)} className="accent-[#0D7A5F]" />
                  <span>Enable Online Digital Reading</span>
                </label>
              </div>

              <div className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-3.5 space-y-2 text-xs">
                <p className="font-semibold text-[#111B2E]">Replace Book Files or Cover Image Immediately</p>
                <div className="flex flex-wrap gap-2">
                  <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-white px-3 py-1.5 font-medium hover:border-[#0D7A5F]">
                    <Upload className="h-3.5 w-3.5 text-[#0D7A5F]" />
                    <span>Upload PDF</span>
                    <input
                      type="file"
                      accept="application/pdf"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) await handleUploadAsset(editingBook.id, 'pdf', f);
                      }}
                    />
                  </label>
                  <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-white px-3 py-1.5 font-medium hover:border-[#0D7A5F]">
                    <BookOpen className="h-3.5 w-3.5 text-[#0D7A5F]" />
                    <span>Upload Digital (.json/.md/.txt)</span>
                    <input
                      type="file"
                      accept=".json,.md,.txt,application/json,text/plain,text/markdown"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) await handleUploadAsset(editingBook.id, 'digital', f);
                      }}
                    />
                  </label>
                  <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-white px-3 py-1.5 font-medium hover:border-[#0D7A5F]">
                    <ImagePlus className="h-3.5 w-3.5 text-[#0D7A5F]" />
                    <span>Upload Cover (.png/.jpg/.webp)</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) await handleUploadAsset(editingBook.id, 'cover', f);
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = editingBook;
                    setEditingBook(null);
                    openChapterEditor(target);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#111B2E] px-3.5 py-2 text-xs font-semibold text-[#111B2E] hover:bg-[#111B2E] hover:text-white"
                >
                  <Layers className="h-3.5 w-3.5" />
                  Open Digital Chapter Editor
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingBook(null)}
                    className="rounded-lg border border-[#DCD4C6] px-4 py-2 text-xs font-semibold text-[#4A5568]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="rounded-lg bg-[#0D7A5F] px-5 py-2 text-xs font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
                  >
                    {savingEdit ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}

        {/* Digital Chapter Editor Modal */}
        {chapterEditorBook && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 overflow-y-auto">
            <form
              onSubmit={handleSaveChapterEditor}
              className="my-6 w-full max-w-4xl rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between border-b border-[#F0EAE0] pb-3">
                <div>
                  <p className="font-mono text-[11px] uppercase text-[#0D7A5F]">
                    Digital Chapter Editor · #{String(chapterEditorBook.guide_number).padStart(3, '0')}
                  </p>
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">{chapterEditorBook.title}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setChapterEditorBook(null)}
                  className="rounded-lg p-1.5 text-[#4A5568] hover:bg-[#FAF7F2]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {loadingChapters ? (
                <div className="h-48 animate-pulse rounded-xl bg-[#FAF7F2]" />
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 text-xs">
                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-[#111B2E]">Epigraph / Tagline</label>
                      <input
                        type="text"
                        value={chapterEpigraph}
                        onChange={(e) => setChapterEpigraph(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#111B2E]">Introduction</label>
                      <textarea
                        rows={3}
                        value={chapterIntro}
                        onChange={(e) => setChapterIntro(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#111B2E]">Conclusion</label>
                      <textarea
                        rows={3}
                        value={chapterConclusion}
                        onChange={(e) => setChapterConclusion(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <p className="font-mono text-xs font-semibold uppercase text-[#111B2E]">
                        Chapters ({chapterItems.length})
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setChapterItems((prev) => [
                            ...prev,
                            {
                              number: prev.length + 1,
                              title: `New Chapter ${prev.length + 1}`,
                              summary: '',
                              paragraphs: [''],
                              keyTakeaways: [],
                            },
                          ])
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-[#0D7A5F] px-3 py-1 text-xs font-semibold text-[#0D7A5F] hover:bg-[#EAF4F0]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Chapter
                      </button>
                    </div>

                    {chapterItems.map((ch, idx) => {
                      const flatParagraphs = [
                        ...(ch.paragraphs || []),
                        ...(ch.sections || []).flatMap((s) => [`## ${s.heading}`, ...(s.paragraphs || [])]),
                      ].join('\n\n');

                      return (
                        <div key={idx} className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-4 space-y-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-[#0D7A5F]">CH {String(idx + 1).padStart(2, '0')}</span>
                            {chapterItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setChapterItems((prev) => prev.filter((_, cIdx) => cIdx !== idx))}
                                className="text-red-700 hover:underline"
                              >
                                Remove Chapter
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            required
                            value={ch.title}
                            onChange={(e) =>
                              setChapterItems((prev) =>
                                prev.map((item, cIdx) => (cIdx === idx ? { ...item, title: e.target.value } : item))
                              )
                            }
                            placeholder="Chapter title"
                            className="w-full rounded-lg border border-[#DCD4C6] bg-white px-3 py-2 font-semibold text-[#111B2E]"
                          />
                          <input
                            type="text"
                            value={ch.summary}
                            onChange={(e) =>
                              setChapterItems((prev) =>
                                prev.map((item, cIdx) => (cIdx === idx ? { ...item, summary: e.target.value } : item))
                              )
                            }
                            placeholder="Short chapter summary"
                            className="w-full rounded-lg border border-[#DCD4C6] bg-white px-3 py-1.5"
                          />
                          <textarea
                            rows={5}
                            value={flatParagraphs}
                            onChange={(e) => {
                              const rawBlocks = e.target.value
                                .split(/\n{2,}/)
                                .map((b) => b.trim())
                                .filter(Boolean);
                              const nextParagraphs: string[] = [];
                              const nextSections: Array<{ id: string; heading: string; paragraphs: string[] }> = [];
                              let currentSec: { id: string; heading: string; paragraphs: string[] } | null = null;
                              for (const blk of rawBlocks) {
                                if (blk.startsWith('## ')) {
                                  if (currentSec) nextSections.push(currentSec);
                                  currentSec = {
                                    id: `ch-${idx + 1}-sec-${nextSections.length + 1}`,
                                    heading: blk.slice(3).trim(),
                                    paragraphs: [],
                                  };
                                } else if (currentSec) {
                                  currentSec.paragraphs.push(blk);
                                } else {
                                  nextParagraphs.push(blk);
                                }
                              }
                              if (currentSec) nextSections.push(currentSec);
                              setChapterItems((prev) =>
                                prev.map((item, cIdx) =>
                                  cIdx === idx
                                    ? {
                                        ...item,
                                        number: idx + 1,
                                        paragraphs: nextParagraphs,
                                        sections: nextSections,
                                      }
                                    : item
                                )
                              );
                            }}
                            placeholder="Chapter paragraphs separated by blank lines (use ## Subheading for named sections)..."
                            className="w-full rounded-lg border border-[#DCD4C6] bg-white p-3 font-sans leading-relaxed"
                          />
                        </div>
                      );
                    })}
                  </div>

                  {chapterEditorBook.product_format !== 'digital_book' && (
                    <label className="flex items-center gap-2 text-xs font-medium text-[#111B2E]">
                      <input
                        type="checkbox"
                        checked={chapterRegenPdf}
                        onChange={(e) => setChapterRegenPdf(e.target.checked)}
                        className="accent-[#0D7A5F]"
                      />
                      <span>Re-render PDF edition from updated chapters &amp; re-validate quality</span>
                    </label>
                  )}

                  <div className="flex justify-end gap-2 border-t border-[#F0EAE0] pt-3">
                    <button
                      type="button"
                      onClick={() => setChapterEditorBook(null)}
                      className="rounded-lg border border-[#DCD4C6] px-4 py-2 text-xs font-semibold text-[#4A5568]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingChapters}
                      className="rounded-lg bg-[#0D7A5F] px-5 py-2 text-xs font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
                    >
                      {savingChapters ? 'Saving & Validating...' : 'Save Chapters & Validate'}
                    </button>
                  </div>
                </>
              )}
            </form>
          </div>
        )}

        {/* Bulk Import Modal */}
        {showBulkImport && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 overflow-y-auto">
            <form
              onSubmit={handleBulkImportSubmit}
              className="my-6 w-full max-w-3xl rounded-2xl border border-[#E6DFD3] bg-white p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between border-b border-[#F0EAE0] pb-3">
                <div>
                  <p className="font-mono text-[11px] uppercase text-[#0D7A5F]">Bulk Catalog Import</p>
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">
                    Import Books via JSON Array or CSV
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBulkImport(false)}
                  className="rounded-lg p-1.5 text-[#4A5568] hover:bg-[#FAF7F2]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <p className="text-xs leading-relaxed text-[#4A5568]">
                Upload a <code>.json</code> array or <code>.csv</code> file (max 200 rows per batch). Supported keys:{' '}
                <code>title</code>, <code>subtitle</code>, <code>categorySlug</code>, <code>subcategory</code>,{' '}
                <code>productFormat</code> (<code>both</code> | <code>pdf_guide</code> | <code>digital_book</code>),{' '}
                <code>priceNgn</code>, <code>description</code>, and <code>chapters</code> / <code>digitalText</code>.
              </p>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-semibold hover:border-[#0D7A5F]">
                  <Upload className="h-3.5 w-3.5 text-[#0D7A5F]" />
                  <span>Load .json or .csv file</span>
                  <input
                    type="file"
                    accept=".json,.csv,application/json,text/csv"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        setBulkRawText(await f.text());
                      }
                    }}
                  />
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bulkAutoPublish}
                    onChange={(e) => setBulkAutoPublish(e.target.checked)}
                    className="accent-[#0D7A5F]"
                  />
                  <span>Auto-publish rows that pass quality validation</span>
                </label>
              </div>

              <textarea
                rows={10}
                value={bulkRawText}
                onChange={(e) => setBulkRawText(e.target.value)}
                placeholder={'[{"title":"Example Guide","subtitle":"Practical manual","categorySlug":"business-entrepreneurship","subcategory":"Operations","productFormat":"digital_book","priceNgn":4500,"description":"Clear practical description at least 40 chars long."}]'}
                className="w-full rounded-xl border border-[#DCD4C6] bg-[#FAF7F2] p-3 font-mono text-xs text-[#111B2E]"
              />

              {bulkResults && (
                <div className="max-h-48 overflow-y-auto rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-3 text-xs space-y-1.5">
                  {bulkResults.map((r) => (
                    <div key={r.index} className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-[#111B2E]">
                        #{r.index} {r.title}
                      </span>
                      <span
                        className={`shrink-0 font-mono ${
                          r.status === 'skipped' ? 'text-amber-700' : 'text-[#0D7A5F]'
                        }`}
                      >
                        {r.status} · {r.message}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowBulkImport(false)}
                  className="rounded-lg border border-[#DCD4C6] px-4 py-2 text-xs font-semibold text-[#4A5568]"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={bulkImporting}
                  className="rounded-lg bg-[#0D7A5F] px-5 py-2 text-xs font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
                >
                  {bulkImporting ? 'Importing & Validating...' : 'Run Bulk Import'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* TAB: OVERVIEW */}
        {tab === 'overview' && overview && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  label: 'Published Connected Books',
                  value: `${overview.productsPublished} / ${overview.productsTotal}`,
                  sub: `${libraryStats.bothFormats} Both · ${libraryStats.pdfOnly} PDF Only · ${libraryStats.digitalOnly} Digital Only`,
                },
                {
                  label: '800+ Book Target Progress',
                  value: `${overview.productsPublished} / ${overview.plannedLibraryTarget || 805}`,
                  sub: `${Math.max(0, (overview.plannedLibraryTarget || 805) - overview.productsPublished)} remaining to verify`,
                },
                {
                  label: 'Quality Review & Failed',
                  value: (overview.productsNeedsReview || 0) + (overview.productsFailed || 0),
                  sub: `${overview.productsNeedsReview || 0} Needs Review · ${overview.productsFailed || 0} Failed/Missing`,
                },
                {
                  label: 'Verified Revenue (NGN)',
                  value: `₦${Number(overview.revenueNgn).toLocaleString()}`,
                  sub: `${overview.ordersCompleted} completed · ${overview.ordersPending} pending · ${overview.ordersFailed || 0} failed`,
                },
                {
                  label: `Platform Share (${overview.platformSharePct ?? 70}%)`,
                  value: `₦${Number(overview.platformShareNgn || 0).toLocaleString()}`,
                  sub: `Paystack: ${(overview.paystackMode || 'test').toUpperCase()} · ${overview.refundsCount || 0} refunds`,
                },
                {
                  label: 'Affiliate Liabilities',
                  value: `₦${Number(overview.outstandingAffiliateLiabilitiesNgn || 0).toLocaleString()}`,
                  sub: `₦${Number(overview.totalWithdrawalsPaidNgn || 0).toLocaleString()} paid · ₦${Number(overview.withdrawalFeeIncomeNgn || 0).toLocaleString()} fees`,
                },
                {
                  label: 'Customers & Subscriptions',
                  value: `${overview.usersTotal} / ${overview.activeSubscriptionsCount || 0} Pass`,
                  sub: `${overview.usersActive} active accounts · ${overview.affiliatesTotal} affiliates`,
                },
                {
                  label: 'Support & Payout Queue',
                  value: `${overview.ticketsOpenCount} / ${overview.payoutsPendingCount}`,
                  sub: `${overview.ticketsOpenCount} open tickets · ${overview.payoutsPendingCount} pending payouts`,
                },
              ].map((card) => (
                <div key={card.label} className="rounded-xl border border-[#E6DFD3] bg-white p-5">
                  <p className="font-mono text-[11px] uppercase tracking-wider text-[#64748B]">{card.label}</p>
                  <p className="numeric mt-2 font-mono text-2xl font-bold text-[#111B2E]">{card.value}</p>
                  <p className="mt-1 text-xs text-[#4A5568]">{card.sub}</p>
                </div>
              ))}
            </div>

            {/* Batch Generation & Quality Validation Panel */}
            <div className="rounded-xl border border-[#E6DFD3] bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#111B2E]">
                    Resumable 8-Batch Publishing &amp; Quality Validation Pipeline
                  </h2>
                  <p className="mt-1 text-xs text-[#4A5568]">
                    Run any catalog batch (up to ~101 books per batch) or audit word depth, uniqueness, and disk integrity across all books.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={validatingAll}
                    onClick={handleValidateAll}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#111B2E] px-3.5 py-2 text-xs font-semibold text-[#111B2E] hover:bg-[#111B2E] hover:text-white disabled:opacity-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>{validatingAll ? 'Validating All...' : 'Validate All Books'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={batchRunningNum !== null}
                    onClick={() => handleRunBatch('all', false)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D7A5F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>{batchRunningNum === 'all' ? 'Syncing All Batches...' : 'Sync All Pending Batches'}</span>
                  </button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {batches.map((b) => {
                  const pct = b.target_count > 0 ? Math.min(100, Math.round((b.completed_count / b.target_count) * 100)) : 0;
                  return (
                    <div key={b.batch_number} className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-[#111B2E]">Batch {b.batch_number}</span>
                        <span
                          className={`font-mono text-[10px] uppercase font-semibold ${
                            b.status === 'completed' && b.completed_count >= b.target_count
                              ? 'text-[#0D7A5F]'
                              : 'text-amber-700'
                          }`}
                        >
                          {b.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#4A5568] line-clamp-1">{b.title}</p>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E6DFD3]">
                        <div className="h-full bg-[#0D7A5F]" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        <span className="font-mono text-[11px] text-[#5A6577]">
                          {b.completed_count}/{b.target_count} verified
                        </span>
                        <button
                          type="button"
                          disabled={batchRunningNum !== null}
                          onClick={() => handleRunBatch(b.batch_number, false)}
                          className="rounded border border-[#DCD4C6] bg-white px-2.5 py-1 text-[10px] font-semibold text-[#111B2E] hover:border-[#0D7A5F] disabled:opacity-40"
                        >
                          {batchRunningNum === b.batch_number ? 'Running...' : 'Run Batch'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* TAB: BOOKS & FILES MANAGER */}
        {tab === 'library' && (
          <div className="space-y-5">
            <div className="rounded-xl border border-[#E6DFD3] bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">
                    Complete Library, Upload &amp; Quality Manager
                  </h2>
                  <p className="text-xs text-[#4A5568]">
                    Paginated management across all {libraryStats.total.toLocaleString()} titles. Edit chapters, upload real PDFs/JSON/covers, or bulk import.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={validatingAll}
                    onClick={handleValidateAll}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#0D7A5F] bg-[#EAF4F0] px-3.5 py-2 text-xs font-semibold text-[#0D7A5F] hover:bg-[#0D7A5F] hover:text-white disabled:opacity-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>{validatingAll ? 'Auditing...' : 'Validate All'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadAdminInventory('csv')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-white px-3 py-2 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
                  >
                    <Download className="h-3.5 w-3.5 text-[#0D7A5F]" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadAdminInventory('json')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD4C6] bg-white px-3 py-2 text-xs font-semibold text-[#111B2E] hover:border-[#0D7A5F]"
                  >
                    <Download className="h-3.5 w-3.5 text-[#0D7A5F]" />
                    <span>JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddCategory((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFC793] bg-[#FBF6EC] px-3 py-2 text-xs font-semibold text-[#9A6D1C] hover:border-[#9A6D1C]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Category</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBulkImport(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#111B2E] bg-white px-3.5 py-2 text-xs font-semibold text-[#111B2E] hover:bg-[#111B2E] hover:text-white"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    <span>Bulk Import (JSON/CSV)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCreateForm(!showCreateForm)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D7A5F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#095C47]"
                  >
                    <FilePlus2 className="h-3.5 w-3.5" />
                    <span>{showCreateForm ? 'Close Form' : 'Add New Book'}</span>
                  </button>
                </div>
              </div>

              {showAddCategory && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setSavingCategory(true);
                    setError(null);
                    try {
                      const res = await createAdminCategory({
                        name: newCategoryName,
                        description: newCategoryDesc,
                      });
                      setNotice(`Category "${res.category?.name}" created cleanly.`);
                      setNewCategoryName('');
                      setNewCategoryDesc('');
                      setShowAddCategory(false);
                      onCatalogUpdated();
                    } catch (err: any) {
                      setError(err?.message || 'Unable to create category.');
                    } finally {
                      setSavingCategory(false);
                    }
                  }}
                  className="rounded-xl border border-[#DFC793] bg-[#FBF6EC] p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end text-xs"
                >
                  <div className="md:col-span-4">
                    <label className="block font-semibold text-[#111B2E]">Category Name *</label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={newCategoryName}
                      onChange={(e) => setNewCategoryName(e.target.value)}
                      placeholder="e.g. Engineering & Applied Sciences"
                      className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-white px-3"
                    />
                  </div>
                  <div className="md:col-span-6">
                    <label className="block font-semibold text-[#111B2E]">Category Description *</label>
                    <input
                      type="text"
                      required
                      minLength={8}
                      value={newCategoryDesc}
                      onChange={(e) => setNewCategoryDesc(e.target.value)}
                      placeholder="Concise description shown across catalog filters..."
                      className="mt-1 h-9 w-full rounded-lg border border-[#DCD4C6] bg-white px-3"
                    />
                  </div>
                  <div className="md:col-span-2 flex gap-2">
                    <button
                      type="submit"
                      disabled={savingCategory}
                      className="h-9 flex-1 rounded-lg bg-[#0D7A5F] px-3 font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
                    >
                      {savingCategory ? 'Saving...' : 'Create'}
                    </button>
                  </div>
                </form>
              )}

              <div className="grid gap-3 md:grid-cols-12 border-t border-[#F0EAE0] pt-4">
                <div className="relative md:col-span-4">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#718096]" />
                  <input
                    type="text"
                    value={librarySearch}
                    onChange={(e) => setLibrarySearch(e.target.value)}
                    placeholder="Search title, slug, subcategory, author..."
                    className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] py-2 pl-9 pr-3 text-xs text-[#111B2E] focus:border-[#0D7A5F] focus:outline-none"
                  />
                </div>
                <div className="md:col-span-3">
                  <select
                    value={libraryCategory}
                    onChange={(e) => {
                      setLibraryCategory(e.target.value);
                      setLibraryPage(1);
                    }}
                    className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-xs font-semibold text-[#111B2E]"
                  >
                    <option value="all">All Categories ({categories.length})</option>
                    {categories.map((c) => (
                      <option key={c.slug} value={c.slug}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <select
                    value={libraryFormat}
                    onChange={(e) => {
                      setLibraryFormat(e.target.value);
                      setLibraryPage(1);
                    }}
                    className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-xs font-semibold text-[#111B2E]"
                  >
                    <option value="all">All Formats</option>
                    <option value="both">PDF + Digital</option>
                    <option value="pdf_guide">PDF Only</option>
                    <option value="digital_book">Digital Only</option>
                  </select>
                </div>
                <div className="md:col-span-3">
                  <select
                    value={libraryQualityFilter}
                    onChange={(e) => {
                      setLibraryQualityFilter(e.target.value);
                      setLibraryPage(1);
                    }}
                    className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-xs font-semibold text-[#111B2E]"
                  >
                    <option value="all">All Quality Statuses</option>
                    <option value="Published">Quality: Published</option>
                    <option value="Needs Review">Quality: Needs Review</option>
                    <option value="Draft">Quality: Draft</option>
                    <option value="Missing File">Quality: Missing File</option>
                    <option value="Failed Validation">Quality: Failed Validation</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {[
                    { id: 'all', label: `All (${libraryStats.total})` },
                    { id: 'published', label: `Published (${libraryStats.published})` },
                    { id: 'draft', label: `Draft (${libraryStats.draft})` },
                    { id: 'failed', label: `Failed (${libraryStats.failed})` },
                    { id: 'missing_files', label: 'Missing Files' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setLibraryFilter(f.id as LibraryFilter);
                        setLibraryPage(1);
                      }}
                      className={`rounded-lg px-3 py-1.5 font-medium border transition-colors ${
                        libraryFilter === f.id
                          ? 'border-[#0D7A5F] bg-[#0D7A5F] text-white'
                          : 'border-[#DCD4C6] bg-[#FAF7F2] text-[#111B2E] hover:border-[#0D7A5F]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <span className="font-mono text-xs text-[#5A6577]">
                  Showing {products.length} of {libraryTotal} matched · Page {libraryPage}/{libraryTotalPages}
                </span>
              </div>
            </div>

            {showCreateForm && (
              <form onSubmit={handleCreateProduct} className="rounded-xl border border-[#E6DFD3] bg-white p-6 space-y-4">
                <h3 className="font-display text-lg font-bold text-[#111B2E]">Add New Book &amp; Upload Assets</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block font-semibold text-[#111B2E]">Book Title</label>
                    <input
                      type="text"
                      required
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="e.g. Export Logistics for West African Businesses"
                      className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#111B2E]">Subtitle / Tagline</label>
                    <input
                      type="text"
                      value={newSubtitle}
                      onChange={(e) => setNewSubtitle(e.target.value)}
                      placeholder="Short practical subtitle"
                      className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#111B2E]">Author</label>
                    <input
                      type="text"
                      value={newAuthor}
                      onChange={(e) => setNewAuthor(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#111B2E]">Category</label>
                    <select
                      value={newCatSlug}
                      onChange={(e) => setNewCatSlug(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                    >
                      {categories.map((c) => (
                        <option key={c.slug} value={c.slug}>{c.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-[#111B2E]">Subcategory / Topic Shelf</label>
                    <input
                      type="text"
                      value={newSubcategory}
                      onChange={(e) => setNewSubcategory(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#111B2E]">Format</label>
                    <select
                      value={newFormat}
                      onChange={(e) => setNewFormat(e.target.value as ProductFormat)}
                      className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                    >
                      <option value="both">PDF Guide + Digital Book</option>
                      <option value="pdf_guide">PDF Guide Only</option>
                      <option value="digital_book">Digital Book Only</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-[#111B2E]">Cover Spine Palette</label>
                    <select
                      value={newPalette}
                      onChange={(e) => setNewPalette(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                    >
                      {Object.entries(COVER_PALETTES).map(([k, v]) => (
                        <option key={k} value={k}>{v.label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-2 grid grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-[#111B2E]">Price (NGN)</label>
                      <input
                        type="number"
                        min={0}
                        disabled={newIsFree}
                        value={newIsFree ? 0 : newPriceNgn}
                        onChange={(e) => setNewPriceNgn(Number(e.target.value))}
                        className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#111B2E]">Price (USD)</label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        disabled={newIsFree}
                        value={newIsFree ? 0 : newPriceUsd}
                        onChange={(e) => setNewPriceUsd(Number(e.target.value))}
                        className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#111B2E]">Price (GBP)</label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        disabled={newIsFree}
                        value={newIsFree ? 0 : newPriceGbp}
                        onChange={(e) => setNewPriceGbp(Number(e.target.value))}
                        className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-sm"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#111B2E]">Book Description</label>
                  <textarea
                    rows={3}
                    required
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="Detailed description of what readers learn..."
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-4 text-xs">
                  <label className="block space-y-1">
                    <span className="font-semibold text-[#111B2E]">Attach PDF (.pdf)</span>
                    <input
                      type="file"
                      accept="application/pdf"
                      className="block w-full text-[11px]"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          setNewPdfBase64(await readFileAsBase64(f));
                          setNewPdfName(f.name);
                        }
                      }}
                    />
                    {newPdfName && <span className="block text-[#0D7A5F] font-mono">{newPdfName}</span>}
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-[#111B2E]">Attach Digital Book (.json/.md/.txt)</span>
                    <input
                      type="file"
                      accept=".json,.md,.txt,application/json,text/plain,text/markdown"
                      className="block w-full text-[11px]"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          setNewDigitalBase64(await readFileAsBase64(f));
                          setNewDigitalName(f.name);
                        }
                      }}
                    />
                    {newDigitalName && <span className="block text-[#0D7A5F] font-mono">{newDigitalName}</span>}
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-[#111B2E]">Cover Image (.png/.jpg/.webp)</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="block w-full text-[11px]"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          setNewCoverBase64(await readFileAsBase64(f));
                          setNewCoverName(f.name);
                        }
                      }}
                    />
                    {newCoverName && <span className="block text-[#0D7A5F] font-mono">{newCoverName}</span>}
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-6 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={newIsFree} onChange={(e) => setNewIsFree(e.target.checked)} className="accent-[#0D7A5F]" />
                    <span>Mark as Free Access</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={newIsFeatured} onChange={(e) => setNewIsFeatured(e.target.checked)} className="accent-[#0D7A5F]" />
                    <span>Feature on Homepage</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={newDigitalEnabled} onChange={(e) => setNewDigitalEnabled(e.target.checked)} className="accent-[#0D7A5F]" />
                    <span>Enable Online Digital Reading</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={savingNew}
                  className="rounded-lg bg-[#0D7A5F] px-6 py-2.5 text-xs font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
                >
                  {savingNew ? 'Saving Book...' : 'Save & Publish Book'}
                </button>
              </form>
            )}

            <div className="rounded-xl border border-[#E6DFD3] bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[#4A5568]">
                  <tr>
                    <th className="px-3 py-3">Book</th>
                    <th className="px-3 py-3">Pricing</th>
                    <th className="px-3 py-3">Files &amp; Verification</th>
                    <th className="px-3 py-3">Availability</th>
                    <th className="px-3 py-3">Upload / Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {libraryLoading ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-[#64748B]">
                        Loading catalog page...
                      </td>
                    </tr>
                  ) : products.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-[#64748B]">
                        No books matched the selected filter or search.
                      </td>
                    </tr>
                  ) : (
                    products.map((p) => (
                      <tr key={p.id} className="hover:bg-[#FAF7F2]/50">
                        <td className="px-3 py-3 max-w-xs">
                          <div className="flex items-start gap-3">
                            <div className="w-10 aspect-[3/4] shrink-0 overflow-hidden rounded">
                              <BookCoverArt product={p} className="h-full w-full" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-mono text-[10px] text-[#0D7A5F]">
                                #{String(p.guide_number).padStart(3, '0')} · {p.category_name}
                              </p>
                              <p className="font-semibold text-[#111B2E] line-clamp-2">{p.title}</p>
                              <p className="text-[11px] text-[#64748B]">
                                {p.product_format === 'digital_book'
                                  ? 'Digital Only'
                                  : p.product_format === 'pdf_guide'
                                  ? 'PDF Only'
                                  : 'PDF + Digital'}
                                {p.doc_uid ? ` · ${p.doc_uid}` : ''}
                              </p>
                              <p className="font-mono text-[10px] text-[#4A5568]">
                                {Number(p.purchases_count || 0)} sales · {Number(p.downloads_count || 0)} downloads
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 font-mono whitespace-nowrap">
                          {p.is_free ? (
                            <span className="font-semibold text-[#0D7A5F]">FREE</span>
                          ) : (
                            <>
                              <span className="block font-semibold text-[#111B2E]">₦{Number(p.price_ngn).toLocaleString()}</span>
                              <span className="block text-[10px] text-[#64748B]">${p.price_usd} · £{p.price_gbp}</span>
                            </>
                          )}
                        </td>
                        <td className="px-3 py-3 font-mono space-y-1">
                          <div className="flex items-center gap-1.5">
                            <FileText className="h-3.5 w-3.5 shrink-0 text-[#4A5568]" />
                            {p.has_pdf ? (
                              <span className="text-[#0D7A5F]">
                                PDF: {p.pdf_page_count}p · {(p.pdf_size_bytes / 1024).toFixed(0)} KB
                              </span>
                            ) : (
                              <span className="text-amber-700">No PDF</span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <BookOpen className="h-3.5 w-3.5 shrink-0 text-[#4A5568]" />
                            {p.has_digital ? (
                              <span className={p.digital_reading_enabled ? 'text-[#0D7A5F]' : 'text-[#64748B]'}>
                                Digital: {(p.word_count / 1000).toFixed(1)}k words {p.digital_reading_enabled ? '(Reader On)' : '(Reader Off)'}
                              </span>
                            ) : (
                              <span className="text-amber-700">No Digital</span>
                            )}
                          </div>
                          {(p.missing_file || !p.has_file) && (
                            <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                              <AlertTriangle className="h-3 w-3" /> Missing Required File
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 font-mono uppercase space-y-1">
                          <span
                            className={`block font-semibold ${
                              p.publication_status === 'published' ? 'text-[#0D7A5F]' : 'text-amber-700'
                            }`}
                          >
                            {p.publication_status}
                          </span>
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            <button
                              type="button"
                              onClick={() =>
                                handleToggleProductField(p, {
                                  publicationStatus: p.publication_status === 'published' ? 'draft' : 'published',
                                })
                              }
                              className="rounded border border-[#DCD4C6] px-2 py-0.5 text-[10px] hover:border-[#0D7A5F]"
                            >
                              {p.publication_status === 'published' ? 'Set Draft' : 'Publish'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleProductField(p, { isFeatured: !p.is_featured })}
                              className={`rounded border px-2 py-0.5 text-[10px] ${
                                p.is_featured ? 'border-[#B68425] bg-[#FBF6EC] text-[#9A6D1C]' : 'border-[#DCD4C6]'
                              }`}
                            >
                              {p.is_featured ? 'Featured' : 'Feature'}
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              title="Edit details, price, category & availability"
                              className="inline-flex items-center gap-1 rounded border border-[#111B2E] px-2 py-1 text-[11px] font-semibold text-[#111B2E] hover:bg-[#111B2E] hover:text-white"
                            >
                              <Edit3 className="h-3 w-3" />
                              Edit
                            </button>

                            {p.has_pdf && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handlePreviewPdf(p)}
                                  title="Preview PDF"
                                  className="rounded border border-[#DCD4C6] px-2 py-1 hover:border-[#0D7A5F]"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    downloadProtectedBlob(
                                      `/api/admin/products/${p.id}/download`,
                                      p.pdf_filename || `${p.slug}.pdf`,
                                      true
                                    )
                                  }
                                  title="Download PDF"
                                  className="rounded border border-[#DCD4C6] px-2 py-1 hover:border-[#0D7A5F]"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}

                            {p.has_digital && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openChapterEditor(p)}
                                  title="Edit Digital Chapters"
                                  className="inline-flex items-center gap-1 rounded border border-[#DCD4C6] px-2 py-1 text-[11px] font-semibold hover:border-[#0D7A5F]"
                                >
                                  <Layers className="h-3 w-3" />
                                  Chapters
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onNavigate(`/read/${p.slug}`)}
                                  title="Open Digital Reader"
                                  className="rounded border border-[#DCD4C6] px-2 py-1 hover:border-[#0D7A5F]"
                                >
                                  <BookOpen className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}

                            <label
                              title="Upload PDF (.pdf)"
                              className="cursor-pointer rounded border border-[#DCD4C6] px-2 py-1 hover:border-[#0D7A5F]"
                            >
                              <Upload className="h-3.5 w-3.5" />
                              <input
                                type="file"
                                accept="application/pdf"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) handleUploadAsset(p.id, 'pdf', f);
                                }}
                              />
                            </label>

                            <label
                              title="Upload Cover (.png/.jpg/.webp)"
                              className="cursor-pointer rounded border border-[#DCD4C6] px-2 py-1 hover:border-[#0D7A5F]"
                            >
                              <ImagePlus className="h-3.5 w-3.5" />
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) handleUploadAsset(p.id, 'cover', f);
                                }}
                              />
                            </label>

                            <button
                              type="button"
                              onClick={() => handleRegeneratePdf(p.id)}
                              title="Rebuild PDF & Digital files"
                              className="rounded border border-[#DCD4C6] px-2 py-1 hover:border-[#0D7A5F]"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                            </button>

                            {confirmDeleteId === p.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteBook(p.id)}
                                  className="rounded bg-red-600 px-2 py-1 text-[10px] font-semibold text-white"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="rounded border border-[#DCD4C6] px-2 py-1 text-[10px]"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(p.id)}
                                title="Delete Book"
                                className="rounded border border-red-200 px-2 py-1 text-red-700 hover:bg-red-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {libraryTotalPages > 1 && (
              <div className="flex items-center justify-between rounded-xl border border-[#E6DFD3] bg-white px-4 py-3 text-xs">
                <span className="font-mono text-[#5A6577]">
                  Page {libraryPage} of {libraryTotalPages} ({libraryTotal} total)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={libraryPage <= 1}
                    onClick={() => setLibraryPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#DCD4C6] px-3 py-1.5 font-semibold disabled:opacity-40"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={libraryPage >= libraryTotalPages}
                    onClick={() => setLibraryPage((p) => Math.min(libraryTotalPages, p + 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#DCD4C6] px-3 py-1.5 font-semibold disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB: AI PDF STUDIO */}
        {tab === 'ai' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form onSubmit={handleAiGenerate} className="lg:col-span-5 rounded-xl border border-[#E6DFD3] bg-white p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-[#0D7A5F]" />
                <h2 className="font-display text-xl font-bold text-[#111B2E]">
                  AI PDF Research &amp; Publishing Studio
                </h2>
              </div>
              <p className="text-xs leading-relaxed text-[#4A5568]">
                Researches verifiable references server-side via Gemini, writes an 8-chapter handbook, compiles the multi-page PDF, verifies it on disk, and publishes it to the catalog.
              </p>
              <div>
                <label className="block text-xs font-semibold text-[#111B2E]">Book / Guide Topic</label>
                <input
                  type="text"
                  required
                  value={aiTopic}
                  onChange={(e) => setAiTopic(e.target.value)}
                  placeholder="e.g. Technical Writing for SaaS & Developer Docs"
                  className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#111B2E]">Category</label>
                <select
                  value={aiCatSlug}
                  onChange={(e) => setAiCatSlug(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.slug} value={c.slug}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#111B2E]">Edition Format</label>
                  <select
                    value={aiFormat}
                    onChange={(e) => setAiFormat(e.target.value as ProductFormat)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  >
                    <option value="both">PDF + Digital Book</option>
                    <option value="pdf_guide">PDF Manual Only</option>
                    <option value="digital_book">Digital Book Only</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111B2E]">Price (NGN)</label>
                  <input
                    type="number"
                    value={aiPriceNgn}
                    onChange={(e) => setAiPriceNgn(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-[#4A5568]">
                <input
                  type="checkbox"
                  checked={aiAutoPublish}
                  onChange={(e) => setAiAutoPublish(e.target.checked)}
                />
                <span>Publish immediately after verification passes</span>
              </label>
              <button
                type="submit"
                disabled={aiRunning}
                className="w-full rounded-lg bg-[#0D7A5F] py-3 text-sm font-semibold text-white hover:bg-[#095C47] disabled:opacity-50"
              >
                {aiRunning ? 'Researching & Rendering PDF...' : 'Research & Generate Verified PDF'}
              </button>
            </form>

            <div className="lg:col-span-7 rounded-xl border border-[#E6DFD3] bg-white overflow-x-auto">
              <div className="border-b border-[#E6DFD3] px-4 py-3 font-display text-lg font-bold text-[#111B2E]">
                Generation &amp; Verification Queue ({jobs.length})
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[#4A5568]">
                  <tr>
                    <th className="px-3 py-2.5">Guide Title</th>
                    <th className="px-3 py-2.5">Stage</th>
                    <th className="px-3 py-2.5">Progress</th>
                    <th className="px-3 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {jobs.slice(0, 30).map((j) => (
                    <tr key={j.id}>
                      <td className="px-3 py-2.5 font-medium text-[#111B2E]">{j.title}</td>
                      <td className="px-3 py-2.5 font-mono uppercase">{j.stage}</td>
                      <td className="px-3 py-2.5 font-mono">{j.progress_pct}%</td>
                      <td className="px-3 py-2.5 font-mono uppercase">
                        <span
                          className={
                            j.status === 'completed'
                              ? 'text-[#0D7A5F] font-semibold'
                              : j.status === 'failed'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }
                        >
                          {j.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB: USERS */}
        {tab === 'users' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search customers by name or email..."
                className="w-full max-w-sm rounded-lg border border-[#DCD4C6] bg-white px-3 py-2 text-sm"
              />
              {issuedResetCode && (
                <div className="rounded-lg border border-[#0D7A5F] bg-[#EAF4F0] px-4 py-2 text-xs text-[#085340]">
                  One-time recovery code for <strong>{issuedResetCode.email}</strong>:{' '}
                  <span className="font-mono font-bold">{issuedResetCode.code}</span>
                </div>
              )}
            </div>
            <div className="rounded-xl border border-[#E6DFD3] bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[#4A5568]">
                  <tr>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Orders</th>
                    <th className="px-4 py-3">Library Books</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {users
                    .filter((u) => {
                      const q = userSearch.trim().toLowerCase();
                      if (!q) return true;
                      return u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
                    })
                    .map((u) => (
                      <tr key={u.id}>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-[#111B2E]">{u.name}</p>
                          <p className="text-[#64748B]">{u.email}</p>
                        </td>
                        <td className="px-4 py-3">
                          {isSuperAdmin ? (
                            <select
                              value={u.role || 'customer'}
                              onChange={async (e) => {
                                const nextRole = e.target.value as UserRole;
                                setError(null);
                                try {
                                  await updateAdminUserRole(u.id, nextRole);
                                  setNotice(`Updated ${u.email} role to ${nextRole}.`);
                                  await loadAllAdminData();
                                } catch (err: any) {
                                  setError(err?.message || 'Role update failed.');
                                }
                              }}
                              className="rounded border border-[#DCD4C6] bg-[#FAF7F2] px-2 py-1 font-mono text-[11px]"
                            >
                              <option value="customer">customer</option>
                              <option value="affiliate">affiliate</option>
                              <option value="authorized_admin">authorized_admin</option>
                              <option value="super_admin">super_admin</option>
                            </select>
                          ) : (
                            <span className="font-mono uppercase text-[11px] text-[#4A5568]">{u.role || 'customer'}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono">{u.orders_count}</td>
                        <td className="px-4 py-3 font-mono">{u.library_count}</td>
                        <td className="px-4 py-3 font-mono uppercase">
                          <span className={u.status === 'active' ? 'text-[#0D7A5F]' : 'text-red-700'}>
                            {u.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 space-x-2">
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/admin/users/${u.id}/status`, {
                                method: 'PATCH',
                                isAdmin: true,
                                body: JSON.stringify({
                                  status: u.status === 'active' ? 'suspended' : 'active',
                                }),
                              });
                              await loadAllAdminData();
                            }}
                            className="rounded border border-[#DCD4C6] px-2.5 py-1 text-[11px] hover:border-[#111B2E]"
                          >
                            {u.status === 'active' ? 'Suspend' : 'Restore'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await apiRequest<{ email: string; resetCode: string }>(
                                `/api/admin/users/${u.id}/reset-token`,
                                { method: 'POST', isAdmin: true }
                              );
                              setIssuedResetCode({ email: res.email, code: res.resetCode });
                            }}
                            className="inline-flex items-center gap-1 rounded border border-[#DCD4C6] px-2.5 py-1 text-[11px] hover:border-[#0D7A5F]"
                          >
                            <KeyRound className="h-3 w-3" />
                            <span>Issue Reset Code</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB: ORDERS */}
        {tab === 'orders' && (
          <div className="space-y-4">
            {refundOrderTarget && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setRefundProcessing(true);
                  setError(null);
                  try {
                    await refundAdminOrder(refundOrderTarget.id, refundReason || 'Customer refund requested');
                    setNotice(`Order ${refundOrderTarget.order_number} refunded, affiliate commission reversed, and book access revoked.`);
                    setRefundOrderTarget(null);
                    setRefundReason('');
                    await loadAllAdminData();
                  } catch (err: any) {
                    setError(err?.message || 'Refund failed.');
                  } finally {
                    setRefundProcessing(false);
                  }
                }}
                className="rounded-xl border border-red-200 bg-red-50 p-4 flex flex-wrap items-center gap-3 text-xs"
              >
                <span className="font-semibold text-red-900">
                  Refund {refundOrderTarget.order_number} ({refundOrderTarget.currency} {Number(refundOrderTarget.amount).toLocaleString()}):
                </span>
                <input
                  type="text"
                  required
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="Reason for refund & commission reversal..."
                  className="flex-1 min-w-[220px] rounded-lg border border-red-300 bg-white px-3 py-1.5"
                />
                <button
                  type="submit"
                  disabled={refundProcessing}
                  className="rounded-lg bg-red-700 px-3.5 py-1.5 font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                >
                  {refundProcessing ? 'Refunding...' : 'Confirm Refund & Reversal'}
                </button>
                <button
                  type="button"
                  onClick={() => setRefundOrderTarget(null)}
                  className="rounded-lg border border-red-300 bg-white px-3 py-1.5 font-semibold"
                >
                  Cancel
                </button>
              </form>
            )}

            <div className="rounded-xl border border-[#E6DFD3] bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[#4A5568]">
                  <tr>
                    <th className="px-4 py-3">Order #</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Edition</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Reference</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {orders.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-[#64748B]">
                        No checkout orders placed yet.
                      </td>
                    </tr>
                  ) : (
                    orders.map((o) => (
                      <tr key={o.id}>
                        <td className="px-4 py-3 font-mono font-semibold">{o.order_number}</td>
                        <td className="px-4 py-3">{o.user_email}</td>
                        <td className="px-4 py-3">{o.product_title}</td>
                        <td className="px-4 py-3 font-mono">
                          {o.currency} {Number(o.amount).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 font-mono">{o.payment_reference}</td>
                        <td className="px-4 py-3 font-mono uppercase">
                          <span
                            className={
                              o.payment_status === 'completed'
                                ? 'text-[#0D7A5F] font-semibold'
                                : o.payment_status === 'refunded' || o.payment_status === 'failed'
                                ? 'text-red-700 font-semibold'
                                : 'text-amber-700'
                            }
                          >
                            {o.payment_status}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {o.payment_status === 'completed' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setRefundOrderTarget(o);
                                setRefundReason('');
                              }}
                              className="rounded border border-red-200 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                            >
                              Refund &amp; Reverse
                            </button>
                          ) : o.payment_status !== 'refunded' ? (
                            <button
                              type="button"
                              onClick={async () => {
                                setError(null);
                                try {
                                  await apiRequest(`/api/admin/orders/${o.id}/verify-paystack`, {
                                    method: 'POST',
                                    isAdmin: true,
                                  });
                                  setNotice(`Order ${o.order_number} verified via Paystack.`);
                                  await loadAllAdminData();
                                } catch (err: any) {
                                  setError(err?.message || 'Verification failed.');
                                }
                              }}
                              className="rounded border border-[#0D7A5F] px-2.5 py-1 text-[11px] font-semibold text-[#0D7A5F]"
                            >
                              Verify Paystack
                            </button>
                          ) : (
                            <span className="font-mono text-[10px] text-[#718096]">Reversed</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB: AFFILIATES */}
        {tab === 'affiliates' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-[#E6DFD3] bg-white p-5 space-y-4">
              <h2 className="font-display text-lg font-bold text-[#111B2E]">Promo Discount Codes</h2>
              <div className="flex flex-wrap gap-3">
                <input
                  type="text"
                  value={promoCode}
                  onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                  placeholder="CODE (e.g. LAUNCH20)"
                  className="rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-xs uppercase"
                />
                <input
                  type="number"
                  value={promoPct}
                  onChange={(e) => setPromoPct(Number(e.target.value))}
                  placeholder="% Off"
                  className="w-24 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    setError(null);
                    try {
                      await apiRequest('/api/admin/discounts', {
                        method: 'POST',
                        isAdmin: true,
                        body: JSON.stringify({ code: promoCode, discountPct: promoPct }),
                      });
                      setPromoCode('');
                      setNotice('Promo code created.');
                      await loadAllAdminData();
                    } catch (err: any) {
                      setError(err?.message || 'Could not create promo code.');
                    }
                  }}
                  className="rounded-lg bg-[#0D7A5F] px-4 py-2 text-xs font-semibold text-white"
                >
                  Create Code
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {discounts.map((d) => (
                  <div key={d.id} className="flex items-center gap-2 rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-1.5 font-mono text-xs">
                    <span>{d.code} ({d.discount_pct}% off · {d.uses_count}/{d.max_uses})</span>
                    <button
                      type="button"
                      onClick={async () => {
                        setError(null);
                        try {
                          await apiRequest(`/api/admin/discounts/${d.id}`, { method: 'DELETE', isAdmin: true });
                          await loadAllAdminData();
                        } catch (err: any) {
                          setError(err?.message || 'Could not remove promo code.');
                        }
                      }}
                      className="text-red-700 font-bold"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[#E6DFD3] bg-white overflow-x-auto">
              <div className="border-b border-[#E6DFD3] px-4 py-3 font-display text-lg font-bold text-[#111B2E]">
                Registered Affiliates ({affiliates.length})
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[#4A5568]">
                  <tr>
                    <th className="px-4 py-2.5">Partner</th>
                    <th className="px-4 py-2.5">Code</th>
                    <th className="px-4 py-2.5">Clicks / Conv.</th>
                    <th className="px-4 py-2.5">Earned (NGN)</th>
                    <th className="px-4 py-2.5">Available / Paid</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {affiliates.map((a) => (
                    <tr key={a.id}>
                      <td className="px-4 py-2.5">{a.user_name} ({a.user_email})</td>
                      <td className="px-4 py-2.5 font-mono font-semibold">{a.referral_code}</td>
                      <td className="px-4 py-2.5 font-mono">{a.total_clicks} / {a.conversions_count}</td>
                      <td className="px-4 py-2.5 font-mono">₦{Number(a.earned_ngn).toLocaleString()}</td>
                      <td className="px-4 py-2.5 font-mono">
                        <span className="text-[#0D7A5F]">₦{Number(a.ledger?.availableNgn || 0).toLocaleString()}</span>
                        {' / '}
                        <span className="text-[#4A5568]">₦{Number(a.ledger?.paidNgn || 0).toLocaleString()}</span>
                      </td>
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={async () => {
                            setError(null);
                            const nextStatus = a.status === 'active' ? 'suspended' : 'active';
                            try {
                              await apiRequest(`/api/admin/affiliates/${a.id}/status`, {
                                method: 'PATCH',
                                isAdmin: true,
                                body: JSON.stringify({ status: nextStatus }),
                              });
                              setNotice(`Affiliate ${a.user_name} set to ${nextStatus}.`);
                              await loadAllAdminData();
                            } catch (err: any) {
                              setError(err?.message || 'Failed to update affiliate status.');
                            }
                          }}
                          className="rounded border border-[#DCD4C6] px-2 py-1 font-mono uppercase text-[10px]"
                        >
                          {a.status}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {payingPayoutTarget && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  try {
                    await apiRequest(`/api/admin/payouts/${payingPayoutTarget.id}`, {
                      method: 'PATCH',
                      isAdmin: true,
                      body: JSON.stringify({
                        status: 'paid',
                        manualPaymentRef: manualPaymentRefInput,
                        adminNote: payoutAdminNoteInput,
                      }),
                    });
                    setNotice(`Payout ${payingPayoutTarget.withdrawal_ref || payingPayoutTarget.id} settled (Ref: ${manualPaymentRefInput}).`);
                    setPayingPayoutTarget(null);
                    setManualPaymentRefInput('');
                    setPayoutAdminNoteInput('');
                    await loadAllAdminData();
                  } catch (err: any) {
                    setError(err?.message || 'Could not settle payout.');
                  }
                }}
                className="rounded-xl border border-[#0D7A5F] bg-[#EAF4F0] p-4 space-y-3 text-xs"
              >
                <p className="font-semibold text-[#085340]">
                  Record Manual Bank Settlement — {payingPayoutTarget.withdrawal_ref || `#${payingPayoutTarget.id}`} · Net ₦{Number(payingPayoutTarget.net_amount_ngn ?? payingPayoutTarget.amount_ngn).toLocaleString()} to {payingPayoutTarget.bank_details.bank_name} ({payingPayoutTarget.bank_details.account_number} · {payingPayoutTarget.bank_details.account_name})
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    required
                    value={manualPaymentRefInput}
                    onChange={(e) => setManualPaymentRefInput(e.target.value)}
                    placeholder="Bank / NIP Transfer Reference (required, min 4 chars)"
                    className="flex-1 min-w-[220px] rounded-lg border border-[#0D7A5F] bg-white px-3 py-1.5 font-mono"
                  />
                  <input
                    type="text"
                    value={payoutAdminNoteInput}
                    onChange={(e) => setPayoutAdminNoteInput(e.target.value)}
                    placeholder="Settlement note (optional)"
                    className="flex-1 min-w-[180px] rounded-lg border border-[#DCD4C6] bg-white px-3 py-1.5"
                  />
                  <button type="submit" className="rounded-lg bg-[#0D7A5F] px-4 py-1.5 font-semibold text-white">
                    Confirm Paid
                  </button>
                  <button type="button" onClick={() => setPayingPayoutTarget(null)} className="rounded-lg border border-[#DCD4C6] bg-white px-3 py-1.5 font-semibold">
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="rounded-xl border border-[#E6DFD3] bg-white overflow-x-auto">
              <div className="border-b border-[#E6DFD3] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-lg font-bold text-[#111B2E]">
                  Payout Requests ({payouts.length})
                </h3>
                <span className="font-mono text-[11px] text-[#5A6577]">
                  {financeSummary?.paystackConfig.businessMode === 'starter_manual'
                    ? 'Starter Business Mode: Manual NUBAN Transfer + Reference Required'
                    : 'Registered Business Mode'}
                </span>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E6DFD3] bg-[#FAF7F2] font-mono uppercase text-[#4A5568]">
                  <tr>
                    <th className="px-4 py-2.5">Ref &amp; Partner</th>
                    <th className="px-4 py-2.5">Bank Destination</th>
                    <th className="px-4 py-2.5">Gross / Net</th>
                    <th className="px-4 py-2.5">Status &amp; Ref</th>
                    <th className="px-4 py-2.5">Process</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE1]">
                  {payouts.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5">
                        <p className="font-mono text-[10px] font-bold text-[#0D7A5F]">{p.withdrawal_ref || `#${p.id}`}</p>
                        <p>{p.user_name} ({p.affiliate_code})</p>
                      </td>
                      <td className="px-4 py-2.5">
                        {p.bank_details.bank_name} · {p.bank_details.account_number} ({p.bank_details.account_name})
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        <span className="font-semibold block">₦{Number(p.amount_ngn).toLocaleString()}</span>
                        {p.net_amount_ngn !== undefined && (
                          <span className="text-[10px] text-[#0D7A5F]">
                            Net ₦{Number(p.net_amount_ngn).toLocaleString()} (Fee ₦{Number(p.fee_ngn || 0).toLocaleString()})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        <span className="uppercase font-semibold">{p.status}</span>
                        {p.manual_payment_ref && (
                          <span className="block text-[10px] text-[#0D7A5F]">Ref: {p.manual_payment_ref}</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 space-x-1.5">
                        {p.status !== 'paid' && p.status !== 'rejected' && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                setError(null);
                                try {
                                  await apiRequest(`/api/admin/payouts/${p.id}`, {
                                    method: 'PATCH',
                                    isAdmin: true,
                                    body: JSON.stringify({ status: 'approved' }),
                                  });
                                  setNotice('Payout approved for settlement.');
                                  await loadAllAdminData();
                                } catch (err: any) {
                                  setError(err?.message || 'Could not approve payout.');
                                }
                              }}
                              className="rounded border border-[#DCD4C6] px-2 py-1 font-mono text-[10px] uppercase hover:border-[#0D7A5F]"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPayingPayoutTarget(p);
                                setManualPaymentRefInput(p.manual_payment_ref || '');
                                setPayoutAdminNoteInput(p.admin_note || '');
                              }}
                              className="rounded border border-[#0D7A5F] bg-[#EAF4F0] px-2 py-1 font-mono text-[10px] uppercase font-semibold text-[#0D7A5F]"
                            >
                              Mark Paid
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                setError(null);
                                try {
                                  await apiRequest(`/api/admin/payouts/${p.id}`, {
                                    method: 'PATCH',
                                    isAdmin: true,
                                    body: JSON.stringify({ status: 'rejected' }),
                                  });
                                  setNotice('Payout rejected and balance restored.');
                                  await loadAllAdminData();
                                } catch (err: any) {
                                  setError(err?.message || 'Could not reject payout.');
                                }
                              }}
                              className="rounded border border-red-200 px-2 py-1 font-mono text-[10px] uppercase text-red-700"
                            >
                              Reject
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB: PASSWORD, SUPPORT & SETTINGS */}
        {tab === 'settings' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 space-y-6">
              {/* Change Admin Password */}
              <form onSubmit={handleChangeAdminPassword} className="rounded-xl border border-[#E6DFD3] bg-white p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <Lock className="h-5 w-5 text-[#0D7A5F]" />
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">
                    Change Administrator Password
                  </h2>
                </div>
                <p className="text-xs text-[#4A5568]">
                  Enter your current password and choose a strong new case-sensitive password (minimum 8 characters). Changing it invalidates all other active admin sessions.
                </p>
                <div>
                  <label className="block text-xs font-semibold text-[#111B2E]">Current Password</label>
                  <input
                    type="password"
                    required
                    value={currAdminPw}
                    onChange={(e) => setCurrAdminPw(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111B2E]">New Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newAdminPw}
                    onChange={(e) => setNewAdminPw(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#111B2E]">Confirm New Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmNewAdminPw}
                    onChange={(e) => setConfirmNewAdminPw(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={changingPw}
                  className="rounded-lg bg-[#111B2E] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#0D7A5F] disabled:opacity-50"
                >
                  {changingPw ? 'Updating Password...' : 'Update Administrator Password'}
                </button>
              </form>

              {settingsForm && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setError(null);
                    try {
                      await apiRequest('/api/admin/settings', {
                        method: 'PATCH',
                        isAdmin: true,
                        body: JSON.stringify(settingsForm),
                      });
                      setNotice('Platform settings saved.');
                      onCatalogUpdated();
                    } catch (err: any) {
                      setError(err?.message || 'Could not save platform settings.');
                    }
                  }}
                  className="rounded-xl border border-[#E6DFD3] bg-white p-6 space-y-4"
                >
                  <h2 className="font-display text-xl font-bold text-[#111B2E]">
                    Platform &amp; Commission Settings
                  </h2>
                  <div>
                    <label className="block text-xs font-semibold">Brand Tagline</label>
                    <input
                      type="text"
                      value={settingsForm.tagline}
                      onChange={(e) => setSettingsForm({ ...settingsForm, tagline: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold">Hero Headline</label>
                    <input
                      type="text"
                      value={settingsForm.hero_headline}
                      onChange={(e) => setSettingsForm({ ...settingsForm, hero_headline: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold">Affiliate Share (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={80}
                        value={settingsForm.affiliate_commission_pct}
                        onChange={(e) => {
                          const affPct = Number(e.target.value);
                          setSettingsForm({
                            ...settingsForm,
                            affiliate_commission_pct: affPct,
                            platform_share_pct: Number((100 - affPct).toFixed(2)),
                          });
                        }}
                        className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold">Platform Share (%)</label>
                      <input
                        type="number"
                        min={20}
                        max={100}
                        value={settingsForm.platform_share_pct ?? 70}
                        onChange={(e) => {
                          const plat = Number(e.target.value);
                          setSettingsForm({
                            ...settingsForm,
                            platform_share_pct: plat,
                            affiliate_commission_pct: Number((100 - plat).toFixed(2)),
                          });
                        }}
                        className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold">Min Payout (NGN)</label>
                      <input
                        type="number"
                        value={settingsForm.affiliate_min_payout_ngn}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            affiliate_min_payout_ngn: Number(e.target.value),
                          })
                        }
                        className="mt-1 w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold">Withdrawal Fee (% / Flat NGN)</label>
                      <div className="mt-1 grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          step="0.1"
                          value={settingsForm.affiliate_withdrawal_fee_pct ?? 1.5}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              affiliate_withdrawal_fee_pct: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 py-2 font-mono text-sm"
                        />
                        <input
                          type="number"
                          value={settingsForm.affiliate_withdrawal_fee_flat_ngn ?? 100}
                          onChange={(e) =>
                            setSettingsForm({
                              ...settingsForm,
                              affiliate_withdrawal_fee_flat_ngn: Number(e.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-[#DCD4C6] bg-[#FAF7F2] px-2.5 py-2 font-mono text-sm"
                        />
                      </div>
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#0D7A5F] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#095C47]"
                  >
                    Save Platform Configuration
                  </button>
                </form>
              )}

              {/* All-Access Subscription Plans */}
              {subscriptionPlans.length > 0 && (
                <div className="rounded-xl border border-[#E6DFD3] bg-white p-6 space-y-3 text-xs">
                  <h3 className="font-display text-lg font-bold text-[#111B2E]">
                    All-Access Subscription Plans
                  </h3>
                  <div className="space-y-2.5">
                    {subscriptionPlans.map((pl) => (
                      <div key={pl.id} className="rounded-lg border border-[#F2ECE1] bg-[#FAF7F2] p-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-[#111B2E]">{pl.name} ({pl.interval})</p>
                          <p className="font-mono text-[11px] text-[#5A6577]">
                            ₦{Number(pl.price_ngn).toLocaleString()} · ${pl.price_usd} · £{pl.price_gbp}
                            {pl.paystack_plan_code ? ` · ${pl.paystack_plan_code}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            setError(null);
                            try {
                              await updateSubscriptionPlan(pl.id, { isActive: !pl.is_active });
                              setNotice(`Subscription plan "${pl.name}" ${!pl.is_active ? 'activated' : 'paused'}.`);
                              await loadAllAdminData();
                            } catch (err: any) {
                              setError(err?.message || 'Failed to update subscription plan.');
                            }
                          }}
                          className="rounded border border-[#DCD4C6] bg-white px-2.5 py-1 font-mono text-[11px]"
                        >
                          {pl.is_active ? 'Active' : 'Paused'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {integrations && (
                <div className="rounded-xl border border-[#E6DFD3] bg-white p-6 space-y-3">
                  <h3 className="font-display text-lg font-bold text-[#111B2E]">
                    Server Secrets &amp; Integrations Status
                  </h3>
                  <div className="space-y-2 pt-2 text-xs">
                    {[
                      {
                        name: `Firebase Project (${integrations.firebaseProjectId || 'not set'})`,
                        ok: Boolean(integrations.firebaseConfigured),
                      },
                      {
                        name: `Cloud Firestore (${integrations.firestoreDatabaseId || 'default'})`,
                        ok: Boolean(integrations.firebaseConfigured && integrations.firestoreDatabaseId),
                      },
                      {
                        name: `Firebase Storage (${integrations.firebaseStorageBucket || 'not set'})`,
                        ok: Boolean(integrations.firebaseConfigured && integrations.firebaseStorageBucket),
                      },
                      { name: 'PAYSTACK_PUBLIC_KEY', ok: integrations.paystackPublicKeyConfigured },
                      { name: 'PAYSTACK_SECRET_KEY', ok: integrations.paystackSecretKeyConfigured },
                      { name: 'SESSION_SECRET (Token Signing)', ok: integrations.sessionSecretConfigured },
                      { name: 'BACKUP_ENCRYPTION_KEY (AES-256-GCM)', ok: integrations.backupEncryptionConfigured },
                      { name: 'GEMINI_API_KEY (AI Study Studio)', ok: integrations.geminiConfigured },
                      { name: 'ADMIN_PASSCODE Environment Override', ok: integrations.adminEnvPasscodeConfigured },
                    ].map((item) => (
                      <div
                        key={item.name}
                        className="flex items-center justify-between rounded-lg border border-[#F2ECE1] px-3 py-2"
                      >
                        <span className="font-mono text-[#111B2E]">{item.name}</span>
                        {item.ok ? (
                          <span className="inline-flex items-center gap-1 font-mono text-[#0D7A5F] font-semibold">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Configured
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-mono text-amber-700">
                            <ShieldAlert className="h-3.5 w-3.5" /> Not Set
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-6 rounded-xl border border-[#E6DFD3] bg-white p-6 space-y-4">
              <h2 className="font-display text-xl font-bold text-[#111B2E]">
                Support Tickets ({tickets.length})
              </h2>
              {tickets.length === 0 ? (
                <p className="text-sm text-[#64748B]">No customer support tickets yet.</p>
              ) : (
                <div className="space-y-4">
                  {tickets.map((t) => (
                    <div key={t.id} className="rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-4 space-y-2 text-xs">
                      <div className="flex justify-between">
                        <span className="font-semibold text-[#111B2E]">
                          [{t.category.toUpperCase()}] {t.subject}
                        </span>
                        <span className="font-mono uppercase text-[#0D7A5F]">{t.status}</span>
                      </div>
                      <p className="text-[#4A5568]">
                        From: {t.name} ({t.email})
                      </p>
                      <p className="text-[#111B2E]">{t.message}</p>
                      <div className="flex gap-2 pt-2">
                        <input
                          type="text"
                          value={replyDrafts[t.id] ?? t.admin_reply ?? ''}
                          onChange={(e) => setReplyDrafts({ ...replyDrafts, [t.id]: e.target.value })}
                          placeholder="Admin note or reply..."
                          className="flex-1 rounded-lg border border-[#DCD4C6] bg-white px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            setError(null);
                            try {
                              await apiRequest(`/api/admin/support/${t.id}`, {
                                method: 'PATCH',
                                isAdmin: true,
                                body: JSON.stringify({
                                  status: 'resolved',
                                  adminReply: replyDrafts[t.id] ?? t.admin_reply ?? 'Resolved',
                                }),
                              });
                              setNotice(`Support ticket #${t.id} marked resolved.`);
                              await loadAllAdminData();
                            } catch (err: any) {
                              setError(err?.message || 'Could not resolve support ticket.');
                            }
                          }}
                          className="rounded-lg bg-[#0D7A5F] px-3 py-1.5 text-xs font-semibold text-white"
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
        )}

        {tab === 'pdfs' && (
          <AdminPdfLibraryTab
            categories={categories}
            onCatalogUpdated={() => {
              loadAllAdminData();
              onCatalogUpdated();
            }}
          />
        )}

        {tab === 'documents' && <AdminDocumentLibraryTab />}

        {(tab === 'vault' || tab === 'governance') && (
          <AdminVaultSection
            mode={tab}
            categories={categories}
            onCatalogUpdated={() => {
              loadAllAdminData();
              onCatalogUpdated();
            }}
          />
        )}
      </div>
    </div>
  );
};
