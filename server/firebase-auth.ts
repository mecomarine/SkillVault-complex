import fs from 'fs';
import path from 'path';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

export interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket: string;
}

let cachedConfig: FirebaseAppletConfig | null = null;

export function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) {
    return {
      projectId: '',
      appId: '',
      apiKey: '',
      authDomain: '',
      firestoreDatabaseId: '',
      storageBucket: '',
    };
  }
  const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  if (!raw?.projectId || raw.projectId === 'remixed-project-id') {
    return {
      projectId: '',
      appId: '',
      apiKey: '',
      authDomain: '',
      firestoreDatabaseId: '',
      storageBucket: '',
    };
  }
  cachedConfig = {
    projectId: String(raw.projectId || ''),
    appId: String(raw.appId || ''),
    apiKey: String(raw.apiKey || ''),
    authDomain: String(raw.authDomain || ''),
    firestoreDatabaseId: String(raw.firestoreDatabaseId || ''),
    storageBucket: String(raw.storageBucket || ''),
  };
  return cachedConfig;
}

export function isFirebaseConfigured(): boolean {
  const cfg = loadFirebaseAppletConfig();
  return Boolean(cfg.projectId && cfg.firestoreDatabaseId && cfg.storageBucket);
}

function getFirebaseAdminApp(): App {
  const cfg = loadFirebaseAppletConfig();
  if (!cfg.projectId) {
    throw new Error('Firebase projectId is not configured in firebase-applet-config.json.');
  }
  return getApps().length ? getApp() : initializeApp({ projectId: cfg.projectId });
}

/**
 * Verifies a Firebase Auth ID token using projectId only (no IAM role required).
 */
export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedIdToken> {
  const trimmed = String(idToken || '').trim();
  if (!trimmed) {
    throw new Error('Missing Firebase ID token.');
  }
  const adminApp = getFirebaseAdminApp();
  return getAuth(adminApp).verifyIdToken(trimmed);
}

export function getFirebaseStatusSummary() {
  const cfg = loadFirebaseAppletConfig();
  return {
    configured: isFirebaseConfigured(),
    projectId: cfg.projectId,
    authDomain: cfg.authDomain,
    firestoreDatabaseId: cfg.firestoreDatabaseId,
    storageBucket: cfg.storageBucket,
  };
}
