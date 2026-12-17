import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { auth, db, storage } from '../firebase.ts';
import { handleFirestoreError, OperationType } from './firestoreErrors.ts';
import type { CurrencyCode } from '../types.ts';

function sanitizeId(raw: string): string {
  return (
    String(raw || '')
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .slice(0, 128) || 'item'
  );
}

export async function syncFirebaseUserToFirestore(params: {
  uid: string;
  displayName: string;
  nickname: string;
  email: string;
  preferredCurrency: CurrencyCode;
  role: 'customer' | 'affiliate' | 'authorized_admin' | 'super_admin' | 'admin';
  providerId: string;
}): Promise<void> {
  const current = auth.currentUser;
  if (!current || current.uid !== params.uid || !current.emailVerified) return;

  const normalizedRole =
    params.role === 'admin'
      ? 'super_admin'
      : params.role === 'affiliate' || params.role === 'authorized_admin' || params.role === 'super_admin'
      ? params.role
      : 'customer';

  const pubPath = `users/${params.uid}/public/profile`;
  const privPath = `users/${params.uid}/private/info`;

  try {
    const pubSnap = await getDoc(doc(db, 'users', params.uid, 'public', 'profile'));
    if (!pubSnap.exists()) {
      await setDoc(doc(db, 'users', params.uid, 'public', 'profile'), {
        uid: params.uid,
        displayName: String(params.displayName || 'SkillVault Reader').slice(0, 120),
        nickname: String(params.nickname || 'Reader').slice(0, 40),
        preferredCurrency: params.preferredCurrency || 'NGN',
        role: 'customer',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        doc(db, 'users', params.uid, 'public', 'profile'),
        {
          displayName: String(params.displayName || pubSnap.data()?.displayName || 'SkillVault Reader').slice(0, 120),
          nickname: String(params.nickname || pubSnap.data()?.nickname || 'Reader').slice(0, 40),
          preferredCurrency: params.preferredCurrency || pubSnap.data()?.preferredCurrency || 'NGN',
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    const privSnap = await getDoc(doc(db, 'users', params.uid, 'private', 'info'));
    if (!privSnap.exists()) {
      await setDoc(doc(db, 'users', params.uid, 'private', 'info'), {
        uid: params.uid,
        email: String(params.email || '').slice(0, 160),
        status: 'active',
        firebaseProvider: String(params.providerId || 'google.com').slice(0, 64),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        doc(db, 'users', params.uid, 'private', 'info'),
        {
          email: String(params.email || privSnap.data()?.email || '').slice(0, 160),
          firebaseProvider: String(params.providerId || 'google.com').slice(0, 64),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    if (normalizedRole === 'super_admin' && current.email === 'egbosionuanthonia@gmail.com') {
      const adminDocRef = doc(db, 'admins', params.uid);
      const adminSnap = await getDoc(adminDocRef);
      if (!adminSnap.exists()) {
        await setDoc(adminDocRef, {
          uid: params.uid,
          email: String(params.email).slice(0, 160),
          role: 'super_admin',
          grantedBy: 'system-bootstrap',
          createdAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${pubPath} | ${privPath}`);
  }
}

export async function syncUserLibraryProgressToFirestore(params: {
  slug: string;
  title: string;
  accessType: 'saved' | 'free' | 'purchased' | 'subscription';
  readingProgressPct: number;
  lastPage: number;
}): Promise<void> {
  const current = auth.currentUser;
  if (!current || !current.emailVerified) return;
  const bookId = sanitizeId(params.slug);
  const path = `users/${current.uid}/library/${bookId}`;

  try {
    const refDoc = doc(db, 'users', current.uid, 'library', bookId);
    const snap = await getDoc(refDoc);
    if (!snap.exists()) {
      await setDoc(refDoc, {
        userId: current.uid,
        bookId,
        slug: bookId,
        title: String(params.title || bookId).slice(0, 200),
        accessType: params.accessType === 'free' ? 'free' : 'saved',
        readingProgressPct: Math.max(0, Math.min(100, Number(params.readingProgressPct || 0))),
        lastPage: Math.max(0, Number(params.lastPage || 1)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        refDoc,
        {
          readingProgressPct: Math.max(0, Math.min(100, Number(params.readingProgressPct || 0))),
          lastPage: Math.max(0, Number(params.lastPage || 1)),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchUserLibraryFromFirestore(uid: string) {
  const path = `users/${uid}/library`;
  try {
    const q = query(
      collection(db, 'users', uid, 'library'),
      where('userId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function syncCatalogBookToFirestore(book: {
  slug: string;
  title: string;
  author: string;
  categorySlug: string;
  categoryName: string;
  productFormat: 'pdf_guide' | 'digital_book' | 'both';
  priceNgn: number;
  isFree: boolean;
  publicationStatus: 'published' | 'draft';
  firebaseStoragePath: string;
  pdfSizeBytes: number;
  pdfPageCount: number;
}): Promise<void> {
  const current = auth.currentUser;
  if (!current || !current.emailVerified) return;
  const bookId = sanitizeId(book.slug);
  const path = `catalogBooks/${bookId}`;

  try {
    const refDoc = doc(db, 'catalogBooks', bookId);
    const existing = await getDoc(refDoc);
    if (!existing.exists()) {
      await setDoc(refDoc, {
        bookId,
        slug: bookId,
        title: String(book.title || bookId).slice(0, 200),
        author: String(book.author || 'SkillVault Editorial Team').slice(0, 160),
        categorySlug: String(book.categorySlug || 'general').slice(0, 100),
        categoryName: String(book.categoryName || 'General').slice(0, 120),
        productFormat: book.productFormat,
        priceNgn: Math.max(0, Number(book.priceNgn || 0)),
        isFree: Boolean(book.isFree),
        publicationStatus: book.publicationStatus,
        firebaseStoragePath: String(book.firebaseStoragePath || '').slice(0, 320),
        pdfSizeBytes: Math.max(0, Number(book.pdfSizeBytes || 0)),
        pdfPageCount: Math.max(0, Number(book.pdfPageCount || 0)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        refDoc,
        {
          title: String(book.title || bookId).slice(0, 200),
          author: String(book.author || 'SkillVault Editorial Team').slice(0, 160),
          categorySlug: String(book.categorySlug || 'general').slice(0, 100),
          categoryName: String(book.categoryName || 'General').slice(0, 120),
          productFormat: book.productFormat,
          priceNgn: Math.max(0, Number(book.priceNgn || 0)),
          isFree: Boolean(book.isFree),
          publicationStatus: book.publicationStatus,
          firebaseStoragePath: String(book.firebaseStoragePath || '').slice(0, 320),
          pdfSizeBytes: Math.max(0, Number(book.pdfSizeBytes || 0)),
          pdfPageCount: Math.max(0, Number(book.pdfPageCount || 0)),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncLibraryDocumentToFirestore(docRecord: {
  docUid: string;
  title: string;
  categorySlug: string;
  fileFormat: 'pdf' | 'docx' | 'doc' | 'txt' | 'md' | 'json';
  firebaseStoragePath: string;
  firebaseDownloadUrl: string;
  fileSizeBytes: number;
  sha256: string;
  publicationStatus: 'published' | 'draft';
}): Promise<void> {
  const current = auth.currentUser;
  if (!current || !current.emailVerified) return;
  const docId = sanitizeId(docRecord.docUid);
  const path = `libraryDocuments/${docId}`;

  try {
    const refDoc = doc(db, 'libraryDocuments', docId);
    const existing = await getDoc(refDoc);
    if (!existing.exists()) {
      await setDoc(refDoc, {
        docUid: docId,
        title: String(docRecord.title || docId).slice(0, 200),
        categorySlug: String(docRecord.categorySlug || 'general-documents').slice(0, 100),
        fileFormat: docRecord.fileFormat,
        firebaseStoragePath: String(docRecord.firebaseStoragePath || docId).slice(0, 320),
        firebaseDownloadUrl: String(docRecord.firebaseDownloadUrl || '').slice(0, 1024),
        fileSizeBytes: Math.max(0, Number(docRecord.fileSizeBytes || 0)),
        sha256: String(docRecord.sha256 || '').slice(0, 128),
        publicationStatus: docRecord.publicationStatus,
        createdByUid: current.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        refDoc,
        {
          title: String(docRecord.title || docId).slice(0, 200),
          categorySlug: String(docRecord.categorySlug || 'general-documents').slice(0, 100),
          fileFormat: docRecord.fileFormat,
          firebaseStoragePath: String(docRecord.firebaseStoragePath || docId).slice(0, 320),
          firebaseDownloadUrl: String(docRecord.firebaseDownloadUrl || '').slice(0, 1024),
          fileSizeBytes: Math.max(0, Number(docRecord.fileSizeBytes || 0)),
          sha256: String(docRecord.sha256 || '').slice(0, 128),
          publicationStatus: docRecord.publicationStatus,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function uploadAssetToFirebaseStorage(params: {
  storagePath: string;
  data: Blob | Uint8Array | ArrayBuffer;
  contentType: string;
}): Promise<{ uploaded: boolean; storagePath: string; downloadUrl: string; error?: string }> {
  const cleanPath = params.storagePath.replace(/^\/+/, '');
  try {
    const fileRef = ref(storage, cleanPath);
    await uploadBytes(fileRef, params.data, { contentType: params.contentType });
    const downloadUrl = await getDownloadURL(fileRef);
    return { uploaded: true, storagePath: cleanPath, downloadUrl };
  } catch (err: any) {
    return {
      uploaded: false,
      storagePath: cleanPath,
      downloadUrl: '',
      error: err?.message || 'Firebase Storage upload unavailable in current browser session.',
    };
  }
}

export async function getFirebaseAssetUrl(storagePath: string): Promise<string | null> {
  if (!storagePath) return null;
  try {
    return await getDownloadURL(ref(storage, storagePath));
  } catch {
    return null;
  }
}

export async function deleteFirebaseAsset(storagePath: string): Promise<void> {
  if (!storagePath) return;
  try {
    await deleteObject(ref(storage, storagePath));
  } catch {
    // non-fatal if object absent or Storage not yet provisioned on billing plan
  }
}
