import crypto from 'node:crypto';
import { onRequest, type Env as WorkerEnv } from '../../functions/api/[[path]].ts';

interface SqlPrepared {
  bind(...values: any[]): SqlPrepared;
  first<T = any>(colName?: string): Promise<T | null>;
  all<T = any>(): Promise<{ results: T[]; success: boolean }>;
  run(): Promise<{ success: boolean; meta: { last_row_id?: number; changes?: number } }>;
}

interface SqlDatabase {
  prepare(query: string): SqlPrepared;
  batch<T = any>(statements: SqlPrepared[]): Promise<T[]>;
}

const BOOTSTRAP_OWNER_EMAIL = 'egbosionuanthonia@gmail.com';
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

function getEnvVar(name: string): string {
  return String(process.env[name] || '').trim();
}

function isDatabaseConfigured(): boolean {
  const hasTurso = Boolean(getEnvVar('TURSO_DATABASE_URL') && getEnvVar('TURSO_AUTH_TOKEN'));
  const hasD1 = Boolean(
    getEnvVar('CLOUDFLARE_ACCOUNT_ID') &&
      getEnvVar('CLOUDFLARE_D1_DATABASE_ID') &&
      getEnvVar('CLOUDFLARE_API_TOKEN')
  );
  return hasTurso || hasD1;
}

function encodeTursoArg(val: any): { type: string; value?: string } {
  if (val === null || val === undefined) return { type: 'null' };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { type: 'integer', value: String(val) };
    return { type: 'float', value: String(val) };
  }
  if (typeof val === 'boolean') return { type: 'integer', value: val ? '1' : '0' };
  return { type: 'text', value: String(val) };
}

function decodeTursoValue(cell: any): any {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer') return Number(cell.value);
  if (cell.type === 'float') return Number(cell.value);
  return cell.value ?? null;
}

async function execTursoQuery(
  sql: string,
  args: any[]
): Promise<{ rows: any[]; lastInsertRowId?: number; affectedRowCount?: number }> {
  const rawUrl = getEnvVar('TURSO_DATABASE_URL');
  const authToken = getEnvVar('TURSO_AUTH_TOKEN');
  if (!rawUrl || !authToken) {
    throw new Error(
      'Database not configured. Set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN (or CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_D1_DATABASE_ID + CLOUDFLARE_API_TOKEN).'
    );
  }
  const httpUrl = rawUrl.replace(/^libsql:\/\//i, 'https://').replace(/\/+$/, '') + '/v2/pipeline';
  const res = await fetch(httpUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${authToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requests: [
        { type: 'execute', stmt: { sql, args: args.map(encodeTursoArg) } },
        { type: 'close' },
      ],
    }),
  });
  const data = (await res.json()) as any;
  if (!res.ok) {
    throw new Error(data?.error || `Turso HTTP error (${res.status})`);
  }
  const firstResult = data?.results?.[0];
  if (firstResult?.type === 'error') {
    throw new Error(firstResult?.error?.message || 'SQL execution failed on Turso');
  }
  const exec = firstResult?.response?.result;
  const cols: string[] = (exec?.cols || []).map((c: any) => String(c.name));
  const rows = (exec?.rows || []).map((r: any[]) => {
    const obj: Record<string, any> = {};
    cols.forEach((col, i) => {
      obj[col] = decodeTursoValue(r[i]);
    });
    return obj;
  });
  return {
    rows,
    lastInsertRowId: exec?.last_insert_rowid ? Number(exec.last_insert_rowid) : undefined,
    affectedRowCount: typeof exec?.affected_row_count === 'number' ? exec.affected_row_count : undefined,
  };
}

async function execD1HttpQuery(
  sql: string,
  args: any[]
): Promise<{ rows: any[]; lastInsertRowId?: number; affectedRowCount?: number }> {
  const accountId = getEnvVar('CLOUDFLARE_ACCOUNT_ID');
  const dbId = getEnvVar('CLOUDFLARE_D1_DATABASE_ID');
  const token = getEnvVar('CLOUDFLARE_API_TOKEN');
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${dbId}/query`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sql, params: args }),
    }
  );
  const data = (await res.json()) as any;
  if (!res.ok || !data?.success) {
    throw new Error(data?.errors?.[0]?.message || `Cloudflare D1 HTTP error (${res.status})`);
  }
  const first = data?.result?.[0];
  return {
    rows: Array.isArray(first?.results) ? first.results : [],
    lastInsertRowId: first?.meta?.last_row_id,
    affectedRowCount: first?.meta?.changes,
  };
}

function createRemoteSqlDatabase(): SqlDatabase {
  const useTurso = Boolean(getEnvVar('TURSO_DATABASE_URL') && getEnvVar('TURSO_AUTH_TOKEN'));
  const exec = (sql: string, args: any[]) =>
    useTurso ? execTursoQuery(sql, args) : execD1HttpQuery(sql, args);

  const buildPrepared = (query: string, bound: any[] = []): SqlPrepared => ({
    bind(...values: any[]) {
      return buildPrepared(query, values);
    },
    async first<T = any>(colName?: string): Promise<T | null> {
      const out = await exec(query, bound);
      const row = out.rows[0] || null;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return row as T;
    },
    async all<T = any>(): Promise<{ results: T[]; success: boolean }> {
      const out = await exec(query, bound);
      return { results: out.rows as T[], success: true };
    },
    async run() {
      const out = await exec(query, bound);
      return {
        success: true,
        meta: {
          last_row_id: out.lastInsertRowId,
          changes: out.affectedRowCount,
        },
      };
    },
  });

  return {
    prepare(query: string) {
      return buildPrepared(query, []);
    },
    async batch<T = any>(statements: SqlPrepared[]) {
      const out: T[] = [];
      for (const st of statements) {
        out.push((await st.run()) as T);
      }
      return out;
    },
  };
}

function sha256Hex(data: string | Uint8Array): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeRfc3986Segment(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

async function fetchFromS3CompatibleBucket(key: string): Promise<Response | null> {
  const endpoint = getEnvVar('S3_ENDPOINT') || getEnvVar('R2_VAULT_ENDPOINT');
  const accessKeyId = getEnvVar('S3_ACCESS_KEY_ID') || getEnvVar('R2_VAULT_ACCESS_KEY_ID');
  const secretAccessKey =
    getEnvVar('S3_SECRET_ACCESS_KEY') || getEnvVar('R2_VAULT_SECRET_ACCESS_KEY');
  const bucket = getEnvVar('S3_BUCKET') || getEnvVar('R2_VAULT_BUCKET');
  const region = getEnvVar('S3_REGION') || getEnvVar('R2_VAULT_REGION') || 'auto';

  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) return null;

  const cleanKey = key
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map(encodeRfc3986Segment)
    .join('/');
  const baseUrl = endpoint.replace(/\/+$/, '');
  const virtualHosted =
    getEnvVar('S3_VIRTUAL_HOSTED') === 'true' ||
    new URL(baseUrl).hostname.startsWith(`${bucket}.`);
  const fullUrl = virtualHosted
    ? new URL(`${baseUrl}/${cleanKey}`)
    : new URL(`${baseUrl}/${encodeRfc3986Segment(bucket)}/${cleanKey}`);

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex('');
  const canonicalHeaders = `host:${fullUrl.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = `GET\n${fullUrl.pathname}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256Hex(canonicalRequest)}`;
  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const res = await fetch(fullUrl.toString(), {
    method: 'GET',
    headers: {
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  });
  return res.ok && res.body ? res : null;
}

function createStorageAdapter() {
  const configured = Boolean(
    (getEnvVar('S3_ENDPOINT') || getEnvVar('R2_VAULT_ENDPOINT')) &&
      (getEnvVar('S3_ACCESS_KEY_ID') || getEnvVar('R2_VAULT_ACCESS_KEY_ID')) &&
      (getEnvVar('S3_SECRET_ACCESS_KEY') || getEnvVar('R2_VAULT_SECRET_ACCESS_KEY')) &&
      (getEnvVar('S3_BUCKET') || getEnvVar('R2_VAULT_BUCKET'))
  );
  if (!configured) return undefined;
  return {
    async get(key: string) {
      const res = await fetchFromS3CompatibleBucket(key);
      if (!res || !res.body) return null;
      return {
        body: res.body,
        httpMetadata: {
          contentType: res.headers.get('content-type') || undefined,
          contentLength: res.headers.get('content-length') || undefined,
        },
      };
    },
  };
}

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) headers.set(k, v);
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function makeCookieHeader(name: string, value: string, maxAgeSeconds: number): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=None; Partitioned`;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function isAdminRole(role?: string | null): boolean {
  return role === 'admin' || role === 'super_admin' || role === 'authorized_admin';
}

function isSuperAdminRole(role?: string | null): boolean {
  return role === 'admin' || role === 'super_admin';
}

function normalizeCurrency(code: string | undefined | null): string {
  const supported = ['NGN', 'USD', 'GBP', 'EUR', 'CAD', 'AUD', 'GHS', 'ZAR', 'KES', 'TZS', 'XOF'];
  const up = String(code || 'NGN').trim().toUpperCase();
  return supported.includes(up) ? up : 'NGN';
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function getDbSetting(db: SqlDatabase, key: string, fallback = ''): Promise<string> {
  const row = await db
    .prepare('SELECT value FROM platform_settings WHERE key = ?')
    .bind(key)
    .first<{ value: string }>();
  return row ? row.value : fallback;
}

async function setDbSetting(db: SqlDatabase, key: string, value: string): Promise<void> {
  await db
    .prepare(
      'INSERT INTO platform_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    )
    .bind(key, value)
    .run();
}

async function resolveAuthUserFromDb(
  request: Request,
  db: SqlDatabase,
  requireAdmin = false
) {
  const cookies = parseCookies(request.headers.get('Cookie'));
  const authHdr = request.headers.get('Authorization') || '';
  const bearer = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
  const adminHdr = request.headers.get('X-Admin-Token') || '';
  const rawToken = requireAdmin
    ? adminHdr || cookies['sv_admin_session'] || bearer || cookies['sv_session']
    : bearer || cookies['sv_session'] || cookies['sv_admin_session'];
  if (!rawToken) return null;

  const tokenHash = sha256Hex(rawToken);
  const row = await db
    .prepare(
      `SELECT u.id, u.name, u.nickname, u.email, u.role, u.status, u.preferred_currency, u.email_verified, u.created_at,
              s.role as session_role, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .bind(tokenHash)
    .first<any>();

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  if (row.status === 'suspended') return null;
  if (requireAdmin && !isAdminRole(row.role) && !isAdminRole(row.session_role)) return null;
  return {
    ...row,
    preferred_currency: normalizeCurrency(row.preferred_currency),
    email_verified: Boolean(row.email_verified),
  };
}

async function recordAuditDb(
  db: SqlDatabase,
  params: {
    actorUserId?: number | null;
    actorRole?: string;
    action: string;
    targetType?: string;
    targetId?: string | number;
    details?: Record<string, unknown>;
    ipAddress?: string;
  }
) {
  try {
    await db
      .prepare(
        `INSERT INTO audit_logs (actor_user_id, actor_role, action, target_type, target_id, details_json, ip_address)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        params.actorUserId ?? null,
        params.actorRole || 'system',
        params.action,
        params.targetType || '',
        String(params.targetId ?? ''),
        JSON.stringify(params.details || {}),
        params.ipAddress || ''
      )
      .run();
  } catch {
    // non-fatal audit logging
  }
}

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedFirebaseCerts && cachedFirebaseCerts.expiresAt > now) {
    return cachedFirebaseCerts.certs;
  }
  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) {
    throw new Error('Unable to fetch Google Firebase public verification certificates.');
  }
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  const certs = (await res.json()) as Record<string, string>;
  cachedFirebaseCerts = { certs, expiresAt: now + ttlSec * 1000 };
  return certs;
}

function decodeBase64UrlJson<T = any>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((segment.length + 3) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as T;
}

async function verifyFirebaseIdTokenNode(idToken: string, projectId: string) {
  const parts = String(idToken || '').trim().split('.');
  if (parts.length !== 3) throw new Error('Malformed Firebase ID token.');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    user_id?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
  }>(payloadB64);

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid Firebase token header.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Firebase token has expired.');
  }
  if (!payload.iat || payload.iat > nowSec + 300) {
    throw new Error('Firebase token issued-at timestamp is invalid.');
  }
  if (payload.aud !== projectId) {
    throw new Error('Firebase token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Firebase token issuer mismatch.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Firebase token subject missing.');
  }

  let certs = await getFirebasePublicCerts();
  let certPem = certs[header.kid];
  if (!certPem) {
    cachedFirebaseCerts = null;
    certs = await getFirebasePublicCerts();
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Matching Firebase signing certificate not found.');
  }

  const sigBuf = Buffer.from(
    sigB64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((sigB64.length + 3) % 4),
    'base64'
  );
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  if (!verifier.verify(certPem, sigBuf)) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  return {
    uid: payload.user_id || payload.sub,
    email: payload.email || '',
    email_verified: Boolean(payload.email_verified),
    name: payload.name || '',
  };
}

async function fetchStoredAsset(
  bucket: ReturnType<typeof createStorageAdapter>,
  firebaseBucket: string,
  candidateKeys: string[],
  directUrl?: string | null
): Promise<Response | null> {
  const seen = new Set<string>();
  const cleanKeys: string[] = [];
  for (const raw of candidateKeys) {
    const clean = String(raw || '').replace(/^\/+/, '');
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      cleanKeys.push(clean);
    }
  }

  if (bucket) {
    for (const k of cleanKeys) {
      const obj = await bucket.get(k);
      if (obj?.body) {
        const headers = new Headers();
        if (obj.httpMetadata?.contentType) headers.set('Content-Type', obj.httpMetadata.contentType);
        if (obj.httpMetadata?.contentLength) headers.set('Content-Length', obj.httpMetadata.contentLength);
        return new Response(obj.body, { headers });
      }
    }
  }

  if (directUrl && directUrl.startsWith('https://firebasestorage.googleapis.com/')) {
    const directRes = await fetch(directUrl);
    if (directRes.ok && directRes.body) return directRes;
  }

  if (firebaseBucket) {
    for (const k of cleanKeys) {
      const fbUrl = `https://firebasestorage.googleapis.com/v0/b/${firebaseBucket}/o/${encodeURIComponent(k)}?alt=media`;
      const res = await fetch(fbUrl);
      if (res.ok && res.body) return res;
    }
  }
  return null;
}

function getPaystackSecretsFromEnv(): string[] {
  return [
    getEnvVar('PAYSTACK_LIVE_SECRET_KEY'),
    getEnvVar('PAYSTACK_TEST_SECRET_KEY'),
    getEnvVar('PAYSTACK_SECRET_KEY'),
  ].filter(Boolean);
}

async function getPaystackEffectiveConfig(db: SqlDatabase) {
  const fallbackSec = getEnvVar('PAYSTACK_SECRET_KEY');
  const fallbackPub = getEnvVar('PAYSTACK_PUBLIC_KEY');
  const testSec =
    getEnvVar('PAYSTACK_TEST_SECRET_KEY') || (fallbackSec.startsWith('sk_test_') ? fallbackSec : '');
  const testPub =
    getEnvVar('PAYSTACK_TEST_PUBLIC_KEY') || (fallbackPub.startsWith('pk_test_') ? fallbackPub : '');
  const liveSec =
    getEnvVar('PAYSTACK_LIVE_SECRET_KEY') || (fallbackSec.startsWith('sk_live_') ? fallbackSec : '');
  const livePub =
    getEnvVar('PAYSTACK_LIVE_PUBLIC_KEY') || (fallbackPub.startsWith('pk_live_') ? fallbackPub : '');

  const envSuggestsLive =
    getEnvVar('PAYSTACK_MODE').toLowerCase() === 'live' ||
    fallbackSec.startsWith('sk_live_') ||
    fallbackPub.startsWith('pk_live_');

  const hasLive = Boolean(liveSec && livePub);
  const hasTest = Boolean(testSec && testPub);
  const dbMode = await getDbSetting(db, 'paystack_mode', envSuggestsLive ? 'live' : 'test');
  const dbLiveConfirmed =
    (await getDbSetting(db, 'paystack_live_confirmed', envSuggestsLive ? '1' : '0')) === '1';

  let mode: 'test' | 'live' = 'test';
  if (hasLive && (!hasTest || envSuggestsLive || (dbMode === 'live' && dbLiveConfirmed))) {
    mode = 'live';
  }
  if (
    dbMode === 'test' &&
    hasTest &&
    getEnvVar('PAYSTACK_MODE').toLowerCase() !== 'live' &&
    !fallbackSec.startsWith('sk_live_')
  ) {
    mode = 'test';
  }

  const secretKey = mode === 'live' ? liveSec || fallbackSec : testSec || fallbackSec;
  const publicKey = mode === 'live' ? livePub || fallbackPub : testPub || fallbackPub;
  return {
    mode,
    liveConfirmed: mode === 'live' || dbLiveConfirmed,
    transfersEnabled: (await getDbSetting(db, 'paystack_transfers_enabled', '0')) === '1',
    businessMode:
      (await getDbSetting(db, 'paystack_transfers_enabled', '0')) === '1'
        ? 'registered_business'
        : 'starter_business',
    secretKey,
    publicKey,
    configured: Boolean(secretKey && publicKey),
    testConfigured: hasTest,
    liveConfigured: hasLive,
  };
}

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/\.netlify\/functions\/api/, '/api').replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();

  if (!isDatabaseConfigured()) {
    return jsonResponse(
      {
        status: 'misconfigured',
        runtime: 'netlify-functions',
        databaseConfigured: false,
        error:
          'Remote database not configured on Netlify. Set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN (recommended free tier) or CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_D1_DATABASE_ID + CLOUDFLARE_API_TOKEN.',
      },
      503
    );
  }

  const db = createRemoteSqlDatabase();
  const bucket = createStorageAdapter();
  const firebaseProjectId = getEnvVar('FIREBASE_PROJECT_ID') || 'ageless-being-j4cnq';
  const firebaseStorageBucket =
    getEnvVar('FIREBASE_STORAGE_BUCKET') || 'ageless-being-j4cnq.firebasestorage.app';

  const env: WorkerEnv = {
    DB: db as any,
    VAULT_BUCKET: bucket as any,
    APP_URL: getEnvVar('APP_URL') || getEnvVar('URL'),
    ADMIN_PASSCODE: getEnvVar('ADMIN_PASSCODE'),
    SESSION_SECRET: getEnvVar('SESSION_SECRET'),
    FIREBASE_PROJECT_ID: firebaseProjectId,
    FIREBASE_STORAGE_BUCKET: firebaseStorageBucket,
    PAYSTACK_MODE: getEnvVar('PAYSTACK_MODE'),
    PAYSTACK_SECRET_KEY: getEnvVar('PAYSTACK_SECRET_KEY'),
    PAYSTACK_PUBLIC_KEY: getEnvVar('PAYSTACK_PUBLIC_KEY'),
    PAYSTACK_TEST_SECRET_KEY: getEnvVar('PAYSTACK_TEST_SECRET_KEY'),
    PAYSTACK_TEST_PUBLIC_KEY: getEnvVar('PAYSTACK_TEST_PUBLIC_KEY'),
    PAYSTACK_LIVE_SECRET_KEY: getEnvVar('PAYSTACK_LIVE_SECRET_KEY'),
    PAYSTACK_LIVE_PUBLIC_KEY: getEnvVar('PAYSTACK_LIVE_PUBLIC_KEY'),
    GEMINI_API_KEY: getEnvVar('GEMINI_API_KEY'),
  };

  try {
    // =========================================================================
    // FIREBASE AUTHENTICATION (GOOGLE SIGN-IN + EMAIL/PASSWORD) ON NETLIFY
    // =========================================================================
    if (path === '/api/auth/firebase' && method === 'POST') {
      const body = (await req.json().catch(() => ({}))) as any;
      const idToken = String(body.idToken || '').trim();
      const preferredCurrency = normalizeCurrency(body.preferredCurrency || 'NGN');
      const rememberMe = Boolean(body.rememberMe ?? true);
      if (!idToken) return jsonResponse({ error: 'Missing Firebase ID token.' }, 400);

      let decoded: { uid: string; email: string; email_verified: boolean; name: string };
      try {
        decoded = await verifyFirebaseIdTokenNode(idToken, firebaseProjectId);
      } catch (err: any) {
        return jsonResponse({ error: err?.message || 'Firebase token verification failed.' }, 401);
      }

      const email = decoded.email.trim().toLowerCase();
      if (!decoded.uid || !email) {
        return jsonResponse({ error: 'Firebase account must include an email address.' }, 400);
      }

      const isBootstrapOwner = email === BOOTSTRAP_OWNER_EMAIL && decoded.email_verified;
      const displayName = String(decoded.name || email.split('@')[0] || 'SkillVault Reader')
        .trim()
        .slice(0, 120);
      const nickname = displayName.split(' ')[0] || 'Reader';

      let userRow =
        (await db.prepare('SELECT * FROM users WHERE firebase_uid = ?').bind(decoded.uid).first<any>()) ||
        (await db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').bind(email).first<any>());

      if (!userRow) {
        const assignedRole = isBootstrapOwner ? 'super_admin' : 'customer';
        const ins = await db
          .prepare(
            `INSERT INTO users (name, nickname, email, password_hash, role, status, preferred_currency, email_verified, firebase_uid)
             VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`
          )
          .bind(
            displayName,
            nickname,
            email,
            hashPassword(crypto.randomBytes(24).toString('hex')),
            assignedRole,
            preferredCurrency,
            decoded.email_verified ? 1 : 0,
            decoded.uid
          )
          .run();
        userRow = await db
          .prepare('SELECT * FROM users WHERE id = ?')
          .bind(Number(ins.meta.last_row_id))
          .first<any>();
      } else {
        if (userRow.status === 'suspended') {
          return jsonResponse({ error: 'Your account has been suspended. Please contact support.' }, 403);
        }
        const nextRole = isBootstrapOwner ? 'super_admin' : userRow.role;
        await db
          .prepare(
            `UPDATE users
             SET firebase_uid = COALESCE(NULLIF(firebase_uid, ''), ?),
                 name = COALESCE(NULLIF(name, ''), ?),
                 email_verified = CASE WHEN ? = 1 THEN 1 ELSE email_verified END,
                 role = ?,
                 updated_at = datetime('now')
             WHERE id = ?`
          )
          .bind(decoded.uid, displayName, decoded.email_verified ? 1 : 0, nextRole, userRow.id)
          .run();
        userRow = await db.prepare('SELECT * FROM users WHERE id = ?').bind(userRow.id).first<any>();
      }

      const ttlDays = rememberMe ? 30 : 7;
      const sessionRole = isAdminRole(userRow.role)
        ? userRow.role
        : userRow.role === 'affiliate'
        ? 'affiliate'
        : 'customer';
      const rawToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + ttlDays * 86400 * 1000).toISOString();
      await db
        .prepare('INSERT INTO sessions (token_hash, user_id, role, expires_at) VALUES (?, ?, ?, ?)')
        .bind(sha256Hex(rawToken), userRow.id, sessionRole, expiresAt)
        .run();

      return jsonResponse(
        {
          user: {
            id: userRow.id,
            name: userRow.name,
            nickname: userRow.nickname || String(userRow.name || '').split(' ')[0],
            email: userRow.email,
            role: userRow.role,
            status: userRow.status,
            preferred_currency: normalizeCurrency(userRow.preferred_currency),
            email_verified: Boolean(userRow.email_verified),
            created_at: userRow.created_at,
          },
          token: rawToken,
        },
        200,
        { 'Set-Cookie': makeCookieHeader('sv_session', rawToken, ttlDays * 86400) }
      );
    }

    if (path === '/api/admin/firebase-login' && method === 'POST') {
      const body = (await req.json().catch(() => ({}))) as any;
      const idToken = String(body.idToken || '').trim();
      if (!idToken) return jsonResponse({ error: 'Missing Firebase ID token.' }, 400);

      let decoded: { uid: string; email: string; email_verified: boolean; name: string };
      try {
        decoded = await verifyFirebaseIdTokenNode(idToken, firebaseProjectId);
      } catch (err: any) {
        return jsonResponse({ error: err?.message || 'Firebase verification failed.' }, 401);
      }

      const email = decoded.email.trim().toLowerCase();
      if (!decoded.uid || !email || !decoded.email_verified) {
        return jsonResponse(
          { error: 'Verified Firebase email is required for administrator access.' },
          403
        );
      }

      const isBootstrapOwner = email === BOOTSTRAP_OWNER_EMAIL;
      let userRow =
        (await db.prepare('SELECT * FROM users WHERE firebase_uid = ?').bind(decoded.uid).first<any>()) ||
        (await db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').bind(email).first<any>());

      if (!userRow && isBootstrapOwner) {
        const displayName = String(decoded.name || 'SkillVault Owner').trim().slice(0, 120);
        const ins = await db
          .prepare(
            `INSERT INTO users (name, nickname, email, password_hash, role, status, preferred_currency, email_verified, firebase_uid)
             VALUES (?, ?, ?, ?, 'super_admin', 'active', 'NGN', 1, ?)`
          )
          .bind(
            displayName,
            displayName.split(' ')[0] || 'Owner',
            email,
            hashPassword(crypto.randomBytes(24).toString('hex')),
            decoded.uid
          )
          .run();
        userRow = await db
          .prepare('SELECT * FROM users WHERE id = ?')
          .bind(Number(ins.meta.last_row_id))
          .first<any>();
      }

      if (!userRow || userRow.status === 'suspended') {
        return jsonResponse(
          { error: 'Account is not authorized for SkillVault administrator access.' },
          403
        );
      }

      const effectiveRole = isBootstrapOwner ? 'super_admin' : userRow.role;
      if (!isAdminRole(effectiveRole)) {
        return jsonResponse(
          { error: 'Administrator privileges are required for this portal.' },
          403
        );
      }

      await db
        .prepare(
          `UPDATE users
           SET firebase_uid = COALESCE(NULLIF(firebase_uid, ''), ?),
               role = ?,
               email_verified = 1,
               updated_at = datetime('now')
           WHERE id = ?`
        )
        .bind(decoded.uid, effectiveRole, userRow.id)
        .run();

      const rawToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 3 * 86400 * 1000).toISOString();
      await db
        .prepare('INSERT INTO sessions (token_hash, user_id, role, expires_at) VALUES (?, ?, ?, ?)')
        .bind(sha256Hex(rawToken), userRow.id, effectiveRole, expiresAt)
        .run();

      return jsonResponse(
        {
          ok: true,
          adminToken: rawToken,
          user: {
            id: userRow.id,
            name: userRow.name,
            email: userRow.email,
            role: effectiveRole,
          },
        },
        200,
        { 'Set-Cookie': makeCookieHeader('sv_admin_session', rawToken, 3 * 86400) }
      );
    }

    // =========================================================================
    // MEMBER READING HISTORY, IN-BOOK SEARCH & AI STUDY ASSISTANT
    // =========================================================================
    if (path === '/api/library/history' && method === 'GET') {
      const user = await resolveAuthUserFromDb(req, db, false);
      if (!user) return jsonResponse({ error: 'Authentication required.' }, 401);
      const rows = await db
        .prepare(
          `SELECT rh.*, p.slug, p.title, p.subtitle, p.category_name, p.cover_image, p.cover_template, p.cover_palette,
                  p.product_format, p.pdf_page_count, p.guide_number, p.is_free, p.price_ngn, p.price_usd, p.price_gbp
           FROM reading_history rh
           JOIN products p ON p.id = rh.product_id
           WHERE rh.user_id = ? AND p.publication_status = 'published' AND COALESCE(p.is_archived, 0) = 0
           ORDER BY rh.viewed_at DESC
           LIMIT 16`
        )
        .bind(user.id)
        .all();
      return jsonResponse({ history: rows.results || [] });
    }

    if (path.startsWith('/api/products/') && path.endsWith('/search-text') && method === 'GET') {
      const slug = decodeURIComponent(path.slice('/api/products/'.length, -'/search-text'.length));
      const product = await db
        .prepare(
          "SELECT id, slug, title, product_format, digital_content_json FROM products WHERE slug = ? AND publication_status = 'published' AND COALESCE(is_archived, 0) = 0"
        )
        .bind(slug)
        .first<any>();
      if (!product) return jsonResponse({ error: 'Edition not found.' }, 404);
      const query = (url.searchParams.get('q') || '').trim();
      if (query.length < 2) return jsonResponse({ query, matches: [], totalMatches: 0 });

      const doc = await db
        .prepare('SELECT processing_status, is_scanned, ocr_status FROM documents WHERE product_id = ?')
        .bind(product.id)
        .first<any>();

      const like = `%${query.toLowerCase()}%`;
      const extracted = await db
        .prepare(
          'SELECT page_number, chapter_label, text_content FROM extracted_text WHERE product_id = ? AND LOWER(text_content) LIKE ? ORDER BY page_number ASC LIMIT 20'
        )
        .bind(product.id, like)
        .all<any>();

      let matches = (extracted.results || []).map((r: any) => {
        const text = String(r.text_content || '');
        const idx = text.toLowerCase().indexOf(query.toLowerCase());
        const start = Math.max(0, idx - 80);
        const end = Math.min(text.length, idx + query.length + 140);
        return {
          pageNumber: r.page_number,
          chapterLabel: r.chapter_label || `Page ${r.page_number}`,
          snippet: `${start > 0 ? '...' : ''}${text.slice(start, end)}${end < text.length ? '...' : ''}`,
        };
      });

      if (matches.length === 0 && product.digital_content_json) {
        const parsed = parseJsonSafe<any>(product.digital_content_json, null);
        if (parsed?.chapters && Array.isArray(parsed.chapters)) {
          for (const ch of parsed.chapters) {
            const joined = [ch.title, ch.summary, ...(ch.paragraphs || [])].join(' ');
            const idx = joined.toLowerCase().indexOf(query.toLowerCase());
            if (idx >= 0) {
              const start = Math.max(0, idx - 60);
              const end = Math.min(joined.length, idx + query.length + 160);
              matches.push({
                pageNumber: Number(ch.number || matches.length + 1),
                chapterLabel: String(ch.title || 'Chapter'),
                snippet: `${start > 0 ? '...' : ''}${joined.slice(start, end)}${end < joined.length ? '...' : ''}`,
              });
              if (matches.length >= 20) break;
            }
          }
        }
      }

      return jsonResponse({
        query,
        processingStatus: doc?.processing_status || 'ready',
        isScanned: Boolean(doc?.is_scanned),
        ocrStatus: doc?.ocr_status || 'not_needed',
        matches,
        totalMatches: matches.length,
      });
    }

    if (path === '/api/study-assistant' && method === 'POST') {
      const user = await resolveAuthUserFromDb(req, db, false);
      if (!user) return jsonResponse({ error: 'Sign in required.' }, 401);
      const geminiKey = getEnvVar('GEMINI_API_KEY');
      if (!geminiKey) {
        return jsonResponse({ error: 'GEMINI_API_KEY is not configured on Netlify.' }, 503);
      }
      const enabled = (await getDbSetting(db, 'ai_assistant_enabled', '1')) === '1';
      if (!enabled && !isAdminRole(user.role)) {
        return jsonResponse({ error: 'AI Study Assistant is currently disabled by administrator.' }, 403);
      }

      const body = (await req.json().catch(() => ({}))) as any;
      const productId = Number(body.productId);
      const mode = String(body.mode || 'summary').trim();
      const prompt = String(body.prompt || '').trim().slice(0, 1200);
      const chapterOrTopic = String(body.chapterOrTopic || '').trim().slice(0, 200);
      if (!Number.isInteger(productId) || productId <= 0) {
        return jsonResponse({ error: 'Valid book ID is required.' }, 400);
      }

      const product = await db
        .prepare('SELECT id, title, subtitle, category_name, description, is_free, price_ngn, digital_content_json FROM products WHERE id = ?')
        .bind(productId)
        .first<any>();
      if (!product) return jsonResponse({ error: 'Book not found.' }, 404);

      const requireAccess = (await getDbSetting(db, 'ai_assistant_require_access', '1')) === '1';
      if (requireAccess && !isAdminRole(user.role) && !product.is_free && Number(product.price_ngn) > 0) {
        const owned = await db
          .prepare('SELECT id FROM library_access WHERE user_id = ? AND product_id = ?')
          .bind(user.id, product.id)
          .first();
        const sub = await db
          .prepare(
            "SELECT id FROM user_subscriptions WHERE user_id = ? AND status IN ('active', 'non_renewing') AND datetime(current_period_end) > datetime('now') LIMIT 1"
          )
          .bind(user.id)
          .first();
        if (!owned && !sub) {
          return jsonResponse(
            { error: 'Purchase this book or activate All-Access Pass to use the AI Study Assistant.' },
            403
          );
        }
      }

      const dailyLimit = Math.max(1, Number(await getDbSetting(db, 'ai_assistant_daily_limit', '25')));
      const usedRow = await db
        .prepare(
          "SELECT COUNT(*) as cnt FROM ai_usage_logs WHERE user_id = ? AND datetime(created_at) >= datetime('now', '-1 day')"
        )
        .bind(user.id)
        .first<{ cnt: number }>();
      const usedToday = Number(usedRow?.cnt || 0);
      if (!isAdminRole(user.role) && usedToday >= dailyLimit) {
        return jsonResponse({ error: `Daily AI study limit (${dailyLimit}) reached.` }, 429);
      }

      const textRows = await db
        .prepare('SELECT page_number, chapter_label, text_content FROM extracted_text WHERE product_id = ? ORDER BY page_number ASC LIMIT 10')
        .bind(product.id)
        .all<any>();
      let contextText = (textRows.results || [])
        .map((r: any) => `[Page ${r.page_number}] ${r.text_content}`)
        .join('\n\n')
        .slice(0, 12000);
      if (!contextText && product.digital_content_json) {
        const parsed = parseJsonSafe<any>(product.digital_content_json, null);
        if (parsed?.chapters) {
          contextText = parsed.chapters
            .slice(0, 6)
            .map((c: any) => `Chapter ${c.number}: ${c.title}\n${c.summary}\n${(c.paragraphs || []).slice(0, 3).join('\n')}`)
            .join('\n\n')
            .slice(0, 12000);
        }
      }

      const systemInstruction = `You are the SkillVault Academic & Practical Study Assistant helping a student master "${product.title}" (${product.category_name}). Base answers accurately on the provided excerpts, give clear structured explanations, cite pages/chapters when relevant, and include practical examples.`;
      const userPrompt = [
        `Study Mode: ${mode}`,
        chapterOrTopic ? `Focus Topic/Chapter: ${chapterOrTopic}` : '',
        prompt ? `Student Question: ${prompt}` : `Generate a clear ${mode.replace(/_/g, ' ')} for this book.`,
        `Book Description: ${product.description}`,
        contextText ? `Excerpts:\n${contextText}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const gRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          }),
        }
      );
      const gJson = (await gRes.json()) as any;
      if (!gRes.ok) {
        return jsonResponse({ error: gJson?.error?.message || 'Gemini AI request failed.' }, 502);
      }
      const answer =
        gJson?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') ||
        'No response generated.';

      await db
        .prepare(
          "INSERT INTO ai_usage_logs (user_id, product_id, study_mode, prompt_excerpt, model_used, status) VALUES (?, ?, ?, ?, 'gemini-2.5-flash', 'completed')"
        )
        .bind(user.id, product.id, mode, prompt.slice(0, 200))
        .run();

      return jsonResponse({
        answer,
        mode,
        model: 'gemini-2.5-flash',
        citations: (textRows.results || []).slice(0, 5).map((r: any) => ({
          pageNumber: r.page_number,
          chapterLabel: r.chapter_label || `Page ${r.page_number}`,
        })),
        remainingToday: Math.max(0, dailyLimit - usedToday - 1),
      });
    }

    // =========================================================================
    // STANDALONE WORKBOOKS & TEMPLATES (/api/documents/*)
    // =========================================================================
    if (path === '/api/documents' && method === 'GET') {
      const format = (url.searchParams.get('format') || 'all').trim().toLowerCase();
      const category = (url.searchParams.get('category') || 'all').trim().toLowerCase();
      const search = (url.searchParams.get('search') || '').trim().toLowerCase();
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 24)));
      const offset = (page - 1) * limit;

      const where: string[] = ["is_deleted = 0 AND publication_status = 'published'"];
      const binds: any[] = [];
      if (format !== 'all') {
        where.push('file_format = ?');
        binds.push(format);
      }
      if (category !== 'all') {
        where.push('LOWER(category_slug) = ?');
        binds.push(category);
      }
      if (search) {
        const q = `%${search}%`;
        where.push('(LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(doc_uid) LIKE ?)');
        binds.push(q, q, q);
      }
      const whereClause = `WHERE ${where.join(' AND ')}`;
      const totalRow = await db
        .prepare(`SELECT COUNT(*) as c FROM managed_documents ${whereClause}`)
        .bind(...binds)
        .first<{ c: number }>();
      const total = Number(totalRow?.c || 0);
      const rows = await db
        .prepare(
          `SELECT id, doc_uid, title, description, category_slug, file_format, mime_type, original_filename, file_size_bytes, sha256, can_edit_inline, created_at, updated_at
           FROM managed_documents ${whereClause}
           ORDER BY category_slug ASC, doc_uid ASC
           LIMIT ? OFFSET ?`
        )
        .bind(...binds, limit, offset)
        .all();
      const stats = await db
        .prepare(
          "SELECT file_format, COUNT(*) as count FROM managed_documents WHERE is_deleted = 0 AND publication_status = 'published' GROUP BY file_format"
        )
        .all();
      return jsonResponse({
        items: rows.results || [],
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        formatStats: stats.results || [],
      });
    }

    if (path.startsWith('/api/documents/') && path.endsWith('/preview') && method === 'GET') {
      const docUid = decodeURIComponent(path.slice('/api/documents/'.length, -'/preview'.length));
      const doc = await db
        .prepare(
          "SELECT * FROM managed_documents WHERE doc_uid = ? AND is_deleted = 0 AND publication_status = 'published'"
        )
        .bind(docUid)
        .first<any>();
      if (!doc) return jsonResponse({ error: 'Document not found.' }, 404);

      let previewExcerpt = '';
      if (['txt', 'md', 'json'].includes(doc.file_format)) {
        const text = String(doc.editable_text_content || '');
        previewExcerpt =
          text.length > 1400
            ? `${text.slice(0, 1400)}\n\n... [Sign in to download complete editable file]`
            : text;
      } else if (doc.file_format === 'docx') {
        previewExcerpt = `Microsoft Word OOXML Workbook (${Math.max(1, Math.round(Number(doc.file_size_bytes || 0) / 1024))} KB)\n\nIncludes clean structured headings, customizable sections, and printable checklists.\nSign in with your SkillVault account to download the full editable .docx file.`;
      } else {
        previewExcerpt = `${String(doc.file_format || 'FILE').toUpperCase()} Resource (${Math.max(1, Math.round(Number(doc.file_size_bytes || 0) / 1024))} KB)\n\nSign in with your SkillVault account to download the full file.`;
      }
      return jsonResponse({
        document: {
          id: doc.id,
          doc_uid: doc.doc_uid,
          title: doc.title,
          description: doc.description,
          category_slug: doc.category_slug,
          file_format: doc.file_format,
          original_filename: doc.original_filename,
          file_size_bytes: doc.file_size_bytes,
          sha256: doc.sha256,
        },
        previewExcerpt,
      });
    }

    if (path.startsWith('/api/documents/') && path.endsWith('/download') && method === 'GET') {
      const user = await resolveAuthUserFromDb(req, db, false);
      if (!user) return jsonResponse({ error: 'Sign in required to download member documents.' }, 401);
      const docUid = decodeURIComponent(path.slice('/api/documents/'.length, -'/download'.length));
      const doc = await db
        .prepare(
          "SELECT * FROM managed_documents WHERE doc_uid = ? AND is_deleted = 0 AND publication_status = 'published'"
        )
        .bind(docUid)
        .first<any>();
      if (!doc) return jsonResponse({ error: 'Document not found.' }, 404);

      const candidateKeys = [
        doc.firebase_storage_path,
        doc.storage_rel_path,
        doc.storage_rel_path ? `SKILLVAULT/${String(doc.storage_rel_path).replace(/^\/+/, '')}` : '',
        `SKILLVAULT/GENERAL_DOCUMENTS/${doc.original_filename}`,
        `GENERAL_DOCUMENTS/${doc.original_filename}`,
        `vault/documents/${doc.doc_uid}_${doc.original_filename}`,
        `vault/documents/${doc.original_filename}`,
        `skillvault/documents/${doc.original_filename}`,
      ].filter(Boolean);

      const assetRes = await fetchStoredAsset(
        bucket,
        firebaseStorageBucket,
        candidateKeys,
        doc.firebase_download_url || null
      );

      if (assetRes) {
        await recordAuditDb(db, {
          actorUserId: user.id,
          actorRole: user.role,
          action: 'member_document_downloaded',
          targetType: 'managed_document',
          targetId: doc.doc_uid,
          details: { title: doc.title, format: doc.file_format },
        });
        return new Response(assetRes.body, {
          headers: {
            'Content-Type': doc.mime_type || assetRes.headers.get('content-type') || 'application/octet-stream',
            'Content-Disposition': `attachment; filename="${doc.original_filename}"`,
          },
        });
      }

      if (['txt', 'md', 'json'].includes(doc.file_format) && doc.editable_text_content) {
        await recordAuditDb(db, {
          actorUserId: user.id,
          actorRole: user.role,
          action: 'member_document_downloaded',
          targetType: 'managed_document',
          targetId: doc.doc_uid,
          details: { title: doc.title, format: doc.file_format, source: 'db_inline' },
        });
        return new Response(doc.editable_text_content, {
          headers: {
            'Content-Type': doc.mime_type || 'text/plain; charset=utf-8',
            'Content-Disposition': `attachment; filename="${doc.original_filename}"`,
          },
        });
      }
      return jsonResponse(
        {
          error:
            'Document binary file is not yet available in Firebase Storage or Cloudflare R2/S3 storage.',
        },
        404
      );
    }

    // =========================================================================
    // AFFILIATE CATALOG (FIXED TABLE: platform_settings)
    // =========================================================================
    if (path === '/api/affiliate/catalog' && method === 'GET') {
      const user = await resolveAuthUserFromDb(req, db, false);
      if (!user) return jsonResponse({ error: 'Authentication required.' }, 401);
      const globalRate = Number(await getDbSetting(db, 'affiliate_commission_pct', '30')) || 30;
      const aff = await db
        .prepare('SELECT referral_code FROM affiliates WHERE user_id = ?')
        .bind(user.id)
        .first<any>();
      const search = (url.searchParams.get('search') || '').trim().toLowerCase();
      const category = (url.searchParams.get('category') || 'all').trim();
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const limit = Math.min(60, Math.max(1, Number(url.searchParams.get('limit') || 24)));
      const offset = (page - 1) * limit;

      let where =
        "WHERE p.publication_status = 'published' AND COALESCE(p.is_archived,0) = 0 AND p.is_free = 0 AND p.price_ngn > 0";
      const binds: any[] = [];
      if (category && category !== 'all') {
        where += ' AND p.category_slug = ?';
        binds.push(category);
      }
      if (search) {
        const q = `%${search}%`;
        where += ' AND (LOWER(p.title) LIKE ? OR LOWER(p.subtitle) LIKE ? OR LOWER(p.category_name) LIKE ?)';
        binds.push(q, q, q);
      }
      const totalRow = await db
        .prepare(`SELECT COUNT(*) as total FROM products p ${where}`)
        .bind(...binds)
        .first<{ total: number }>();
      const rows = await db
        .prepare(
          `SELECT p.id, p.guide_number, p.slug, p.title, p.subtitle, p.category_slug, p.category_name, p.price_ngn, p.price_usd, p.price_gbp, p.cover_image
           FROM products p ${where}
           ORDER BY p.is_featured DESC, p.guide_number DESC
           LIMIT ? OFFSET ?`
        )
        .bind(...binds, limit, offset)
        .all<any>();
      const items = (rows.results || []).map((r) => ({
        ...r,
        commission_pct: globalRate,
        estimated_commission_ngn: Math.round((Number(r.price_ngn) * globalRate) / 100),
        referral_path: aff?.referral_code
          ? `/library/${r.slug}?ref=${encodeURIComponent(aff.referral_code)}`
          : `/library/${r.slug}`,
      }));
      return jsonResponse({
        items,
        total: Number(totalRow?.total || 0),
        page,
        totalPages: Math.max(1, Math.ceil(Number(totalRow?.total || 0) / limit)),
        commissionPct: globalRate,
        referralCode: aff?.referral_code || null,
      });
    }

    // =========================================================================
    // ADMIN AUTHENTICATION EXTENSIONS + FULL ADMIN DASHBOARD ROUTES
    // =========================================================================
    if (path === '/api/admin/first-setup' && method === 'POST') {
      const envCode = getEnvVar('ADMIN_PASSCODE');
      const existingHash = await getDbSetting(db, 'admin_passcode_hash', '');
      if (envCode || existingHash) {
        return jsonResponse({ error: 'Administrator passcode is already configured.' }, 409);
      }
      const body = (await req.json().catch(() => ({}))) as any;
      const passcode = String(body.passcode || '').trim();
      const confirmPasscode = String(body.confirmPasscode || '').trim();
      if (passcode.length < 8) {
        return jsonResponse({ error: 'Admin passcode must be at least 8 characters long.' }, 400);
      }
      if (passcode !== confirmPasscode) {
        return jsonResponse({ error: 'Passcode confirmation does not match.' }, 400);
      }
      await setDbSetting(db, 'admin_passcode_hash', hashPassword(passcode));
      await setDbSetting(db, 'admin_password_changed', '1');
      let adminUser = await db
        .prepare("SELECT id, role FROM users WHERE role IN ('super_admin', 'admin', 'authorized_admin') ORDER BY id ASC LIMIT 1")
        .first<any>();
      if (!adminUser) {
        const ins = await db
          .prepare(
            "INSERT INTO users (name, nickname, email, password_hash, role, status, preferred_currency, email_verified) VALUES ('SkillVault Administrator', 'Admin', 'admin@skillvault.local', ?, 'admin', 'active', 'NGN', 1)"
          )
          .bind(hashPassword(crypto.randomBytes(24).toString('hex')))
          .run();
        adminUser = { id: Number(ins.meta.last_row_id), role: 'admin' };
      }
      const rawToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 3 * 86400 * 1000).toISOString();
      await db
        .prepare('INSERT INTO sessions (token_hash, user_id, role, expires_at) VALUES (?, ?, ?, ?)')
        .bind(sha256Hex(rawToken), adminUser.id, adminUser.role || 'admin', expiresAt)
        .run();
      return jsonResponse({ ok: true, adminToken: rawToken }, 201, {
        'Set-Cookie': makeCookieHeader('sv_admin_session', rawToken, 3 * 86400),
      });
    }

    if (path === '/api/admin/change-password' && method === 'POST') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator session required.' }, 401);
      const body = (await req.json().catch(() => ({}))) as any;
      const currentPasscode = String(body.currentPasscode || '');
      const newPasscode = String(body.newPasscode || '').trim();
      const envCode = getEnvVar('ADMIN_PASSCODE');
      const storedHash = await getDbSetting(db, 'admin_passcode_hash', '');
      const passwordChanged = (await getDbSetting(db, 'admin_password_changed', '0')) === '1';

      let currentOk = false;
      if (passwordChanged && storedHash) currentOk = verifyPassword(currentPasscode, storedHash);
      else if (envCode && currentPasscode.length === envCode.length) {
        currentOk = crypto.timingSafeEqual(Buffer.from(currentPasscode), Buffer.from(envCode));
      } else if (storedHash) currentOk = verifyPassword(currentPasscode, storedHash);

      if (!currentOk) return jsonResponse({ error: 'Current administrator password is incorrect.' }, 400);
      if (newPasscode.length < 8) {
        return jsonResponse({ error: 'New administrator password must be at least 8 characters.' }, 400);
      }
      await setDbSetting(db, 'admin_passcode_hash', hashPassword(newPasscode));
      await setDbSetting(db, 'admin_password_changed', '1');
      return jsonResponse({ ok: true, message: 'Administrator passcode updated.' });
    }

    if (path === '/api/admin/categories' && method === 'POST') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator session required.' }, 401);
      const body = (await req.json().catch(() => ({}))) as any;
      const name = String(body.name || '').trim();
      const description = String(body.description || '').trim();
      if (name.length < 3 || description.length < 8) {
        return jsonResponse(
          { error: 'Category name (min 3 chars) and description (min 8 chars) are required.' },
          400
        );
      }
      const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);
      const existing = await db
        .prepare('SELECT id FROM categories WHERE slug = ? OR LOWER(name) = LOWER(?)')
        .bind(slug, name)
        .first();
      if (existing) return jsonResponse({ error: 'Category already exists.' }, 409);
      const stats = await db
        .prepare('SELECT COALESCE(MAX(sort_order), 0) as mx, COUNT(*) as cnt FROM categories')
        .first<any>();
      const code = String.fromCharCode(65 + (Number(stats?.cnt || 0) % 26));
      await db
        .prepare(
          'INSERT INTO categories (slug, code, name, description, cover_image, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .bind(
          slug,
          code,
          name,
          description,
          String(body.coverImage || '/src/assets/images/cover_business_growth_1796315020818.jpg'),
          Number(stats?.mx || 0) + 1
        )
        .run();
      const created = await db.prepare('SELECT * FROM categories WHERE slug = ?').bind(slug).first();
      return jsonResponse({ category: created }, 201);
    }

    if (path === '/api/admin/products' && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 40)));
      const offset = (page - 1) * limit;
      const search = (url.searchParams.get('search') || '').trim().toLowerCase();
      const category = (url.searchParams.get('category') || 'all').trim();
      const format = (url.searchParams.get('format') || 'all').trim();
      const filter = (url.searchParams.get('filter') || 'all').trim();
      const qualityStatus = (url.searchParams.get('qualityStatus') || 'all').trim();

      let whereSql = ' WHERE 1=1 ';
      const binds: any[] = [];
      if (category && category !== 'all') {
        whereSql += ' AND p.category_slug = ?';
        binds.push(category);
      }
      if (format && format !== 'all') {
        whereSql += " AND COALESCE(p.product_format, 'both') = ?";
        binds.push(format);
      }
      if (qualityStatus && qualityStatus !== 'all') {
        whereSql += " AND COALESCE(p.quality_status, 'Published') = ?";
        binds.push(qualityStatus);
      }
      if (filter === 'published') {
        whereSql +=
          " AND p.publication_status = 'published' AND COALESCE(p.is_archived,0) = 0 AND COALESCE(p.quality_status,'Published') = 'Published'";
      } else if (filter === 'draft') {
        whereSql += " AND p.publication_status = 'draft'";
      } else if (filter === 'failed') {
        whereSql +=
          " AND (p.quality_status IN ('Failed Validation', 'Missing File') OR p.publication_status = 'failed')";
      }
      if (search) {
        whereSql +=
          ' AND (LOWER(p.title) LIKE ? OR LOWER(p.slug) LIKE ? OR LOWER(p.category_name) LIKE ? OR LOWER(p.author) LIKE ?)';
        const like = `%${search}%`;
        binds.push(like, like, like, like);
      }

      const totalRow = await db
        .prepare(`SELECT COUNT(*) as total FROM products p ${whereSql}`)
        .bind(...binds)
        .first<{ total: number }>();
      const total = Number(totalRow?.total || 0);
      const rows = await db
        .prepare(
          `SELECT p.id, p.guide_number, p.slug, p.title, p.subtitle, p.tagline, p.author,
                  p.category_slug, p.category_name, p.subcategory, p.subcollection, p.description,
                  p.price_ngn, p.price_usd, p.price_gbp, p.currency, p.cover_image, p.cover_template, p.cover_palette,
                  p.pdf_filename, p.pdf_size_bytes, p.pdf_page_count, p.pdf_verified, p.product_format,
                  p.digital_filename, p.digital_reading_enabled, p.word_count, p.publication_status,
                  p.generation_status, p.upload_status, p.quality_status, p.is_featured, p.is_free, p.is_archived,
                  p.created_at, p.updated_at,
                  (length(COALESCE(p.digital_content_json, '')) > 10 OR length(COALESCE(p.digital_filename, '')) > 0) as has_digital_blob,
                  (SELECT d.doc_uid FROM documents d WHERE d.product_id = p.id LIMIT 1) as doc_uid,
                  (SELECT COUNT(*) FROM orders o WHERE o.product_id = p.id AND o.payment_status = 'completed') as purchases_count,
                  (SELECT COUNT(*) FROM document_access_logs dal WHERE dal.product_id = p.id) as downloads_count
           FROM products p ${whereSql}
           ORDER BY p.guide_number ASC, p.id DESC
           LIMIT ? OFFSET ?`
        )
        .bind(...binds, limit, offset)
        .all<any>();

      const products = (rows.results || []).map((r: any) => ({
        ...r,
        pdf_verified: Boolean(r.pdf_verified),
        has_pdf: Boolean(r.pdf_verified),
        has_digital: Boolean(Number(r.digital_reading_enabled ?? 1) === 1 && r.has_digital_blob),
        has_file: Boolean(r.pdf_verified || r.has_digital_blob),
        is_featured: Boolean(r.is_featured),
        is_free: Boolean(r.is_free),
        is_archived: Boolean(r.is_archived),
        digital_reading_enabled: Boolean(r.digital_reading_enabled ?? 1),
        purchases_count: Number(r.purchases_count || 0),
        downloads_count: Number(r.downloads_count || 0),
      }));

      return jsonResponse({
        products,
        items: products,
        total,
        page,
        pageSize: limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      });
    }

    if (path.startsWith('/api/admin/products/') && (path.endsWith('/download') || path.endsWith('/preview')) && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const isPreview = path.endsWith('/preview');
      const id = Number(
        path.slice('/api/admin/products/'.length, isPreview ? -'/preview'.length : -'/download'.length)
      );
      const product = await db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first<any>();
      if (!product || !product.pdf_filename) {
        return jsonResponse({ error: 'PDF edition not found for this record.' }, 404);
      }
      const doc = await db
        .prepare('SELECT vault_relative_path, folder_shelf, original_filename FROM documents WHERE product_id = ?')
        .bind(product.id)
        .first<any>();
      const candidateKeys = [
        product.firebase_storage_path,
        doc?.vault_relative_path,
        doc?.vault_relative_path ? `SKILLVAULT/${String(doc.vault_relative_path).replace(/^\/+/, '')}` : '',
        doc?.folder_shelf && product.pdf_filename ? `SKILLVAULT/DOCUMENT_LIBRARY/${doc.folder_shelf}/${product.pdf_filename}` : '',
        doc?.folder_shelf && product.pdf_filename ? `PDFs/${doc.folder_shelf}/${product.pdf_filename}` : '',
        `vault/pdfs/${product.pdf_filename}`,
        `vault/pdfs/${product.slug}.pdf`,
        `pdfs/${product.pdf_filename}`,
        product.pdf_filename,
      ].filter(Boolean);
      const assetRes = await fetchStoredAsset(
        bucket,
        firebaseStorageBucket,
        candidateKeys,
        product.firebase_download_url || null
      );
      if (!assetRes) {
        return jsonResponse({ error: 'PDF object not found in Firebase Storage or Cloudflare R2/S3.' }, 404);
      }
      return new Response(assetRes.body, {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `${isPreview ? 'inline' : 'attachment'}; filename="${product.pdf_filename}"`,
        },
      });
    }

    if (path.startsWith('/api/admin/products/') && path.endsWith('/digital') && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/products/'.length, -'/digital'.length));
      const product = await db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first<any>();
      if (!product) return jsonResponse({ error: 'Product not found.' }, 404);
      return jsonResponse({
        productId: product.id,
        title: product.title,
        content: parseJsonSafe(product.digital_content_json, { chapters: [] }),
      });
    }

    if (path.startsWith('/api/admin/products/') && path.endsWith('/digital-chapters') && method === 'PUT') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/products/'.length, -'/digital-chapters'.length));
      const body = (await req.json().catch(() => ({}))) as any;
      const chapters = Array.isArray(body.chapters) ? body.chapters : [];
      if (chapters.length === 0) return jsonResponse({ error: 'At least one chapter is required.' }, 400);
      const pkg = {
        epigraph: String(body.epigraph || 'SkillVault Digital Library Edition'),
        introduction: String(body.introduction || ''),
        chapters,
        conclusion: String(body.conclusion || ''),
      };
      const wordCount = JSON.stringify(pkg).split(/\s+/).filter(Boolean).length;
      await db
        .prepare(
          "UPDATE products SET digital_content_json = ?, word_count = ?, digital_reading_enabled = 1, updated_at = datetime('now') WHERE id = ?"
        )
        .bind(JSON.stringify(pkg), wordCount, id)
        .run();
      return jsonResponse({ ok: true, wordCount });
    }

    if (path.startsWith('/api/admin/products/') && !path.slice('/api/admin/products/'.length).includes('/')) {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/products/'.length));
      if (!Number.isInteger(id) || id <= 0) return jsonResponse({ error: 'Invalid product ID.' }, 400);

      if (method === 'PATCH') {
        const body = (await req.json().catch(() => ({}))) as any;
        const fields: string[] = [];
        const binds: any[] = [];
        const map: Record<string, string> = {
          title: 'title',
          subtitle: 'subtitle',
          description: 'description',
          author: 'author',
          priceNgn: 'price_ngn',
          price_ngn: 'price_ngn',
          priceUsd: 'price_usd',
          price_usd: 'price_usd',
          priceGbp: 'price_gbp',
          price_gbp: 'price_gbp',
          publicationStatus: 'publication_status',
          publication_status: 'publication_status',
          qualityStatus: 'quality_status',
          quality_status: 'quality_status',
          categorySlug: 'category_slug',
          category_slug: 'category_slug',
          subcategory: 'subcategory',
        };
        for (const [k, col] of Object.entries(map)) {
          if (body[k] !== undefined) {
            fields.push(`${col} = ?`);
            binds.push(body[k]);
          }
        }
        if (body.isFeatured !== undefined || body.is_featured !== undefined) {
          fields.push('is_featured = ?');
          binds.push((body.isFeatured ?? body.is_featured) ? 1 : 0);
        }
        if (body.isFree !== undefined || body.is_free !== undefined) {
          fields.push('is_free = ?');
          binds.push((body.isFree ?? body.is_free) ? 1 : 0);
        }
        if (fields.length > 0) {
          fields.push("updated_at = datetime('now')");
          await db.prepare(`UPDATE products SET ${fields.join(', ')} WHERE id = ?`).bind(...binds, id).run();
        }
        const updated = await db.prepare('SELECT * FROM products WHERE id = ?').bind(id).first();
        return jsonResponse({ product: updated });
      }

      if (method === 'DELETE') {
        await db.prepare('DELETE FROM products WHERE id = ?').bind(id).run();
        return jsonResponse({ ok: true });
      }
    }

    if (path === '/api/admin/users' && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const users = await db
        .prepare(
          `SELECT u.id, u.name, u.email, u.role, u.status, u.preferred_currency, u.created_at,
                  (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.payment_status = 'completed') as orders_count,
                  (SELECT COUNT(*) FROM library_access la WHERE la.user_id = u.id) as library_count,
                  EXISTS(SELECT 1 FROM affiliates a WHERE a.user_id = u.id) as is_affiliate
           FROM users u
           ORDER BY CASE WHEN u.role IN ('super_admin', 'admin', 'authorized_admin') THEN 0 ELSE 1 END, u.created_at DESC`
        )
        .all();
      return jsonResponse({ users: users.results || [] });
    }

    if (path.startsWith('/api/admin/users/') && path.endsWith('/status') && method === 'PATCH') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/users/'.length, -'/status'.length));
      const body = (await req.json().catch(() => ({}))) as any;
      const target = await db.prepare('SELECT id, role FROM users WHERE id = ?').bind(id).first<any>();
      if (!target) return jsonResponse({ error: 'User account not found.' }, 404);
      if (isSuperAdminRole(target.role) && target.id === admin.id) {
        return jsonResponse({ error: 'Cannot suspend the active super administrator.' }, 400);
      }
      const status = body.status === 'suspended' ? 'suspended' : 'active';
      await db.prepare("UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ?").bind(status, id).run();
      return jsonResponse({ ok: true, status });
    }

    if (path.startsWith('/api/admin/users/') && path.endsWith('/role') && method === 'PATCH') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin || (!isSuperAdminRole(admin.role) && !isSuperAdminRole(admin.session_role))) {
        return jsonResponse({ error: 'Super Admin authorization required for this action.' }, 403);
      }
      const id = Number(path.slice('/api/admin/users/'.length, -'/role'.length));
      const body = (await req.json().catch(() => ({}))) as any;
      const nextRole = String(body.role || '').trim();
      if (!['customer', 'affiliate', 'authorized_admin', 'super_admin'].includes(nextRole)) {
        return jsonResponse(
          { error: 'Role must be customer, affiliate, authorized_admin, or super_admin.' },
          400
        );
      }
      const target = await db.prepare('SELECT id, role FROM users WHERE id = ?').bind(id).first<any>();
      if (!target) return jsonResponse({ error: 'User account not found.' }, 404);
      if (target.id === admin.id && nextRole !== 'super_admin' && target.role !== 'admin') {
        return jsonResponse({ error: 'You cannot demote your own active administrator account.' }, 400);
      }
      await db.prepare("UPDATE users SET role = ?, updated_at = datetime('now') WHERE id = ?").bind(nextRole, id).run();
      return jsonResponse({ ok: true, id, role: nextRole });
    }

    if (path.startsWith('/api/admin/users/') && path.endsWith('/reset-token') && method === 'POST') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/users/'.length, -'/reset-token'.length));
      const target = await db.prepare('SELECT id, email FROM users WHERE id = ?').bind(id).first<any>();
      if (!target) return jsonResponse({ error: 'Customer account not found.' }, 404);
      const resetCode = crypto.randomBytes(4).toString('hex').toUpperCase();
      const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      await db
        .prepare('UPDATE users SET reset_token_hash = ?, reset_token_expires_at = ? WHERE id = ?')
        .bind(sha256Hex(resetCode), expiresAt, target.id)
        .run();
      return jsonResponse({ ok: true, email: target.email, resetCode, expiresAt });
    }

    if (path.startsWith('/api/admin/orders/') && path.endsWith('/verify-paystack') && method === 'POST') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/orders/'.length, -'/verify-paystack'.length));
      const order = await db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<any>();
      if (!order) return jsonResponse({ error: 'Order not found.' }, 404);
      // Forward to verify route using admin auth so finalizeOrderD1 runs cleanly
      const verifyUrl = new URL(url.toString());
      verifyUrl.pathname = `/api/checkout/verify/${encodeURIComponent(order.payment_reference)}`;
      const verifyReq = new Request(verifyUrl.toString(), { method: 'GET', headers: req.headers });
      return await onRequest({ request: verifyReq, env, params: {} });
    }

    if (path === '/api/admin/affiliates' && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const affRows = await db
        .prepare(
          `SELECT a.*, u.name as user_name, u.email as user_email,
                  (SELECT COUNT(*) FROM affiliate_commissions c WHERE c.affiliate_id = a.id AND c.status != 'reversed') as conversions_count,
                  (SELECT COALESCE(SUM(commission_amount_ngn), 0) FROM affiliate_commissions c WHERE c.affiliate_id = a.id AND c.status IN ('approved', 'paid')) as earned_ngn
           FROM affiliates a
           JOIN users u ON u.id = a.user_id
           ORDER BY a.created_at DESC`
        )
        .all<any>();
      const commRows = await db
        .prepare(
          `SELECT c.*, o.order_number, COALESCE(p.title, sp.name, 'SkillVault Guide') as product_title, u.email as buyer_email, a.referral_code
           FROM affiliate_commissions c
           JOIN affiliates a ON a.id = c.affiliate_id
           JOIN orders o ON o.id = c.order_id
           LEFT JOIN products p ON p.id = o.product_id
           LEFT JOIN subscription_plans sp ON sp.id = o.subscription_plan_id
           JOIN users u ON u.id = c.buyer_user_id
           ORDER BY c.created_at DESC LIMIT 200`
        )
        .all<any>();
      const payoutRows = await db
        .prepare(
          `SELECT pr.*, a.referral_code as affiliate_code, u.name as user_name, u.email as user_email
           FROM payout_requests pr
           JOIN affiliates a ON a.id = pr.affiliate_id
           JOIN users u ON u.id = a.user_id
           ORDER BY pr.created_at DESC LIMIT 200`
        )
        .all<any>();
      const payouts = (payoutRows.results || []).map((p) => ({
        ...p,
        bank_details: parseJsonSafe(p.bank_details_json, {}),
      }));
      return jsonResponse({
        affiliates: affRows.results || [],
        commissions: commRows.results || [],
        payouts,
      });
    }

    if (path.startsWith('/api/admin/affiliates/') && path.endsWith('/status') && method === 'PATCH') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/affiliates/'.length, -'/status'.length));
      const body = (await req.json().catch(() => ({}))) as any;
      const status = body.status === 'suspended' ? 'suspended' : 'active';
      const customPct = body.customCommissionPct;
      if (customPct !== undefined && customPct !== null && customPct !== '') {
        await db
          .prepare('UPDATE affiliates SET status = ?, custom_commission_pct = ? WHERE id = ?')
          .bind(status, Number(customPct), id)
          .run();
      } else {
        await db.prepare('UPDATE affiliates SET status = ? WHERE id = ?').bind(status, id).run();
      }
      return jsonResponse({ ok: true });
    }

    if (path.startsWith('/api/admin/commissions/') && method === 'PATCH') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/commissions/'.length));
      const body = (await req.json().catch(() => ({}))) as any;
      const status = ['pending', 'approved', 'paid', 'rejected', 'reversed'].includes(body.status)
        ? body.status
        : 'approved';
      await db
        .prepare("UPDATE affiliate_commissions SET status = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(status, id)
        .run();
      return jsonResponse({ ok: true });
    }

    if (path.startsWith('/api/admin/payouts/') && method === 'PATCH') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/payouts/'.length));
      const body = (await req.json().catch(() => ({}))) as any;
      const status = ['pending', 'approved', 'paid', 'rejected'].includes(body.status) ? body.status : 'approved';
      const note = String(body.adminNote || '').trim();
      const manualRef = String(body.manualPaymentRef || '').trim();
      const payout = await db.prepare('SELECT * FROM payout_requests WHERE id = ?').bind(id).first<any>();
      if (!payout) return jsonResponse({ error: 'Payout request not found.' }, 404);
      await db
        .prepare(
          "UPDATE payout_requests SET status = ?, admin_note = ?, manual_payment_ref = COALESCE(NULLIF(?, ''), manual_payment_ref), processed_at = CASE WHEN ? IN ('paid', 'rejected') THEN datetime('now') ELSE processed_at END WHERE id = ?"
        )
        .bind(status, note || null, manualRef, status, id)
        .run();
      const updated = await db.prepare('SELECT * FROM payout_requests WHERE id = ?').bind(id).first();
      return jsonResponse({ ok: true, payout: updated });
    }

    if (path === '/api/admin/discounts' && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const res = await db.prepare('SELECT * FROM discounts ORDER BY created_at DESC').all();
      return jsonResponse({ discounts: res.results || [] });
    }

    if (path === '/api/admin/discounts' && method === 'POST') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const body = (await req.json().catch(() => ({}))) as any;
      const code = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const discountPct = Math.max(1, Math.min(100, Number(body.discountPct || 10)));
      const maxUses = Math.max(1, Number(body.maxUses || 500));
      if (code.length < 3) return jsonResponse({ error: 'Promo code must be at least 3 characters.' }, 400);
      const exists = await db.prepare('SELECT id FROM discounts WHERE code = ?').bind(code).first();
      if (exists) return jsonResponse({ error: 'Discount code already exists.' }, 409);
      await db
        .prepare('INSERT INTO discounts (code, discount_pct, active, max_uses) VALUES (?, ?, 1, ?)')
        .bind(code, discountPct, maxUses)
        .run();
      return jsonResponse({ ok: true }, 201);
    }

    if (path.startsWith('/api/admin/discounts/') && method === 'DELETE') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/discounts/'.length));
      await db.prepare('DELETE FROM discounts WHERE id = ?').bind(id).run();
      return jsonResponse({ ok: true });
    }

    if (path === '/api/admin/support' && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const res = await db.prepare('SELECT * FROM support_tickets ORDER BY created_at DESC').all();
      return jsonResponse({ tickets: res.results || [] });
    }

    if (path.startsWith('/api/admin/support/') && method === 'PATCH') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/support/'.length));
      const body = (await req.json().catch(() => ({}))) as any;
      const status = body.status === 'resolved' ? 'resolved' : 'open';
      const adminReply = String(body.adminReply || '').trim() || null;
      await db
        .prepare('UPDATE support_tickets SET status = ?, admin_reply = ? WHERE id = ?')
        .bind(status, adminReply, id)
        .run();
      return jsonResponse({ ok: true });
    }

    if (path === '/api/admin/finance/summary' && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const orderStats = await db
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN payment_status = 'completed' THEN base_amount_ngn ELSE 0 END), 0) as completed_revenue_ngn,
                  COUNT(CASE WHEN payment_status = 'completed' THEN 1 END) as completed_count,
                  COUNT(CASE WHEN payment_status = 'pending' THEN 1 END) as pending_count,
                  COUNT(CASE WHEN payment_status IN ('failed', 'abandoned') THEN 1 END) as failed_count,
                  COUNT(CASE WHEN payment_status = 'refunded' THEN 1 END) as refunded_count
           FROM orders`
        )
        .first<any>();
      const commStats = await db
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN status IN ('approved', 'paid') THEN commission_amount_ngn ELSE 0 END), 0) as total_earned_ngn,
                  COALESCE(SUM(CASE WHEN status = 'pending' THEN commission_amount_ngn ELSE 0 END), 0) as pending_ngn,
                  COALESCE(SUM(CASE WHEN status = 'reversed' THEN commission_amount_ngn ELSE 0 END), 0) as reversed_ngn
           FROM affiliate_commissions`
        )
        .first<any>();
      const payoutStats = await db
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN status IN ('pending', 'approved') THEN amount_ngn ELSE 0 END), 0) as requested_hold_ngn,
                  COALESCE(SUM(CASE WHEN status = 'paid' THEN amount_ngn ELSE 0 END), 0) as paid_gross_ngn,
                  COALESCE(SUM(CASE WHEN status = 'paid' THEN COALESCE(NULLIF(net_amount_ngn, 0), amount_ngn) ELSE 0 END), 0) as paid_net_ngn,
                  COALESCE(SUM(CASE WHEN status = 'paid' THEN fee_ngn ELSE 0 END), 0) as withdrawal_fees_ngn,
                  COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending_requests_count
           FROM payout_requests`
        )
        .first<any>();
      const activeSubs = await db
        .prepare(
          "SELECT COUNT(*) as cnt FROM user_subscriptions WHERE status IN ('active', 'non_renewing') AND datetime(current_period_end) > datetime('now')"
        )
        .first<{ cnt: number }>();
      const recentLedger = await db
        .prepare(
          'SELECT le.*, la.name as account_name, la.account_type FROM ledger_entries le LEFT JOIN ledger_accounts la ON la.code = le.account_code ORDER BY le.id DESC LIMIT 80'
        )
        .all();
      const refunds = await db.prepare('SELECT * FROM refunds ORDER BY id DESC LIMIT 50').all();
      const webhookEvents = await db.prepare('SELECT * FROM webhook_events ORDER BY id DESC LIMIT 40').all();
      const subscriptions = await db
        .prepare(
          `SELECT us.*, sp.name as plan_name, sp.interval as plan_interval, sp.price_ngn, u.name as user_name, u.email as user_email
           FROM user_subscriptions us JOIN subscription_plans sp ON sp.id = us.plan_id JOIN users u ON u.id = us.user_id ORDER BY us.id DESC LIMIT 50`
        )
        .all();
      const plans = await db.prepare('SELECT * FROM subscription_plans ORDER BY price_ngn ASC').all();
      const pCfg = await getPaystackEffectiveConfig(db);
      const gross = Number(orderStats?.completed_revenue_ngn || 0);
      const affComm = Number(commStats?.total_earned_ngn || 0);
      const commPct = Number(await getDbSetting(db, 'affiliate_commission_pct', '30')) || 30;
      const paidGross = Number(payoutStats?.paid_gross_ngn || 0);

      return jsonResponse({
        summary: {
          grossRevenueNgn: gross,
          platformSharePct: 100 - commPct,
          affiliateCommissionPct: commPct,
          totalPlatformShareNgn: Math.max(0, gross - affComm),
          totalAffiliateCommissionsNgn: affComm,
          pendingAffiliateCommissionsNgn: Number(commStats?.pending_ngn || 0),
          reversedCommissionsNgn: Number(commStats?.reversed_ngn || 0),
          outstandingAffiliateLiabilitiesNgn: Math.max(0, affComm - paidGross),
          withdrawalHoldNgn: Number(payoutStats?.requested_hold_ngn || 0),
          totalWithdrawalsPaidNgn: paidGross,
          totalWithdrawalsNetPaidNgn: Number(payoutStats?.paid_net_ngn || 0),
          withdrawalFeeIncomeNgn: Number(payoutStats?.withdrawal_fees_ngn || 0),
          pendingWithdrawalCount: Number(payoutStats?.pending_requests_count || 0),
          completedOrdersCount: Number(orderStats?.completed_count || 0),
          pendingOrdersCount: Number(orderStats?.pending_count || 0),
          failedOrdersCount: Number(orderStats?.failed_count || 0),
          refundsCount: (refunds.results || []).length,
          refundsTotalNgn: 0,
          activeSubscriptionsCount: Number(activeSubs?.cnt || 0),
          paystackConfig: {
            mode: pCfg.mode,
            liveConfirmed: pCfg.liveConfirmed,
            configured: pCfg.configured,
            transfersEnabled: pCfg.transfersEnabled,
            businessMode: pCfg.businessMode,
            warning: pCfg.configured ? null : 'Paystack keys are not configured.',
          },
        },
        recentLedger: recentLedger.results || [],
        refunds: refunds.results || [],
        webhookEvents: webhookEvents.results || [],
        subscriptions: subscriptions.results || [],
        plans: plans.results || [],
      });
    }

    if (path.startsWith('/api/admin/subscriptions/plans/') && method === 'PATCH') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/subscriptions/plans/'.length));
      const plan = await db.prepare('SELECT * FROM subscription_plans WHERE id = ?').bind(id).first<any>();
      if (!plan) return jsonResponse({ error: 'Subscription plan not found.' }, 404);
      const body = (await req.json().catch(() => ({}))) as any;
      await db
        .prepare(
          'UPDATE subscription_plans SET price_ngn = ?, price_usd = ?, price_gbp = ?, paystack_plan_code = ?, is_active = ? WHERE id = ?'
        )
        .bind(
          body.priceNgn !== undefined ? Math.max(500, Number(body.priceNgn)) : Number(plan.price_ngn),
          body.priceUsd !== undefined ? Math.max(1, Number(body.priceUsd)) : Number(plan.price_usd),
          body.priceGbp !== undefined ? Math.max(1, Number(body.priceGbp)) : Number(plan.price_gbp),
          body.paystackPlanCode !== undefined ? String(body.paystackPlanCode).trim() : plan.paystack_plan_code,
          body.isActive !== undefined ? (body.isActive ? 1 : 0) : plan.is_active,
          id
        )
        .run();
      return jsonResponse({ ok: true });
    }

    if (path === '/api/admin/vault/overview' && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const docAgg = await db
        .prepare(
          `SELECT COUNT(*) as total_docs, COALESCE(SUM(file_size_bytes), 0) as total_bytes,
                  SUM(CASE WHEN is_missing = 1 THEN 1 ELSE 0 END) as missing_docs,
                  SUM(CASE WHEN is_archived = 1 THEN 1 ELSE 0 END) as archived_docs,
                  SUM(CASE WHEN duplicate_of_doc_id IS NOT NULL THEN 1 ELSE 0 END) as duplicate_docs,
                  SUM(CASE WHEN processing_status = 'text_extracted' THEN 1 ELSE 0 END) as extracted_docs,
                  SUM(CASE WHEN processing_status = 'ocr_needed' THEN 1 ELSE 0 END) as ocr_needed_docs
           FROM documents`
        )
        .first<any>();
      const shelves = await db
        .prepare(
          'SELECT folder_shelf as shelf, COUNT(*) as count, COALESCE(SUM(file_size_bytes), 0) as size_bytes FROM documents GROUP BY folder_shelf ORDER BY count DESC'
        )
        .all();
      const providers = await db.prepare('SELECT id, name, provider_type, root_path_or_bucket, is_active, is_default, status FROM storage_providers ORDER BY id ASC').all();
      const openReports = await db.prepare("SELECT COUNT(*) as cnt FROM content_reports WHERE status = 'open'").first<{ cnt: number }>();
      const ai24 = await db
        .prepare("SELECT COUNT(*) as cnt FROM ai_usage_logs WHERE datetime(created_at) >= datetime('now', '-1 day')")
        .first<{ cnt: number }>();

      return jsonResponse({
        stats: {
          totalDocuments: Number(docAgg?.total_docs || 0),
          totalStorageBytes: Number(docAgg?.total_bytes || 0),
          missingFiles: Number(docAgg?.missing_docs || 0),
          archivedDocuments: Number(docAgg?.archived_docs || 0),
          duplicateDocuments: Number(docAgg?.duplicate_docs || 0),
          extractedDocuments: Number(docAgg?.extracted_docs || 0),
          ocrNeededDocuments: Number(docAgg?.ocr_needed_docs || 0),
          shelves: shelves.results || [],
          storageMode: bucket ? 's3_r2_object_storage' : 'firebase_storage',
        },
        providers: providers.results || [],
        exportJobs: [],
        backupJobs: [],
        migrationJobs: [],
        openReportsCount: Number(openReports?.cnt || 0),
        aiQueries24h: Number(ai24?.cnt || 0),
        backupScheduleTier: await getDbSetting(db, 'backup_schedule_tier', 'weekly'),
        aiSettings: {
          enabled: (await getDbSetting(db, 'ai_assistant_enabled', '1')) === '1',
          dailyLimit: Number(await getDbSetting(db, 'ai_assistant_daily_limit', '25')),
          requireAccess: (await getDbSetting(db, 'ai_assistant_require_access', '1')) === '1',
        },
      });
    }

    if (path === '/api/admin/vault/documents' && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 30)));
      const offset = (page - 1) * limit;
      const search = (url.searchParams.get('search') || '').trim().toLowerCase();
      let where = 'WHERE 1=1';
      const binds: any[] = [];
      if (search) {
        const q = `%${search}%`;
        where += ' AND (LOWER(d.doc_uid) LIKE ? OR LOWER(d.original_filename) LIKE ? OR LOWER(COALESCE(p.title, \'\')) LIKE ?)';
        binds.push(q, q, q);
      }
      const tot = await db
        .prepare(`SELECT COUNT(*) as total FROM documents d LEFT JOIN products p ON p.id = d.product_id ${where}`)
        .bind(...binds)
        .first<{ total: number }>();
      const rows = await db
        .prepare(
          `SELECT d.*, p.slug as product_slug, p.title as product_title, p.publication_status, p.category_name
           FROM documents d LEFT JOIN products p ON p.id = d.product_id
           ${where}
           ORDER BY d.id DESC LIMIT ? OFFSET ?`
        )
        .bind(...binds, limit, offset)
        .all();
      return jsonResponse({
        documents: rows.results || [],
        total: Number(tot?.total || 0),
        page,
        totalPages: Math.max(1, Math.ceil(Number(tot?.total || 0) / limit)),
      });
    }

    if (path === '/api/admin/pdfs' && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const trash = (url.searchParams.get('trash') || '0') === '1';
      const category = (url.searchParams.get('category') || 'all').trim();
      const status = (url.searchParams.get('status') || 'all').trim();
      const search = (url.searchParams.get('search') || '').trim().toLowerCase();
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 36)));
      const offset = (page - 1) * limit;

      let where = trash
        ? "WHERE p.product_format IN ('pdf_guide', 'both') AND COALESCE(p.deleted_at, '') != ''"
        : "WHERE p.product_format IN ('pdf_guide', 'both') AND COALESCE(p.deleted_at, '') = ''";
      const binds: any[] = [];
      if (category && category !== 'all') {
        where += ' AND p.category_slug = ?';
        binds.push(category);
      }
      if (status === 'published' || status === 'draft') {
        where += ' AND p.publication_status = ?';
        binds.push(status);
      }
      if (search) {
        const q = `%${search}%`;
        where += " AND (LOWER(p.title) LIKE ? OR LOWER(p.author) LIKE ? OR LOWER(COALESCE(d.doc_uid, '')) LIKE ?)";
        binds.push(q, q, q);
      }
      const tot = await db
        .prepare(`SELECT COUNT(*) as total FROM products p LEFT JOIN documents d ON d.product_id = p.id ${where}`)
        .bind(...binds)
        .first<{ total: number }>();
      const rows = await db
        .prepare(
          `SELECT p.id, p.guide_number, p.slug, p.title, p.subtitle, p.author, p.category_slug, p.category_name,
                  p.cover_image, p.cover_template, p.cover_palette, p.pdf_filename, p.pdf_size_bytes, p.pdf_page_count,
                  p.pdf_sha256, p.pdf_verified, p.publication_status, p.is_featured, p.is_free, p.price_ngn, p.price_usd, p.price_gbp,
                  p.deleted_at, p.created_at, p.updated_at, COALESCE(d.doc_uid, '') as doc_uid, d.id as document_id,
                  COALESCE(d.folder_shelf, 'General_Knowledge') as folder_shelf,
                  0 as purchases_count, 0 as downloads_count, 0 as version_count
           FROM products p LEFT JOIN documents d ON d.product_id = p.id
           ${where}
           ORDER BY p.is_featured DESC, p.updated_at DESC, p.id DESC LIMIT ? OFFSET ?`
        )
        .bind(...binds, limit, offset)
        .all();
      const trashRow = await db
        .prepare("SELECT COUNT(*) as cnt FROM products WHERE COALESCE(deleted_at, '') != ''")
        .first<{ cnt: number }>();
      return jsonResponse({
        items: rows.results || [],
        total: Number(tot?.total || 0),
        trashCount: Number(trashRow?.cnt || 0),
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(Number(tot?.total || 0) / limit)),
      });
    }

    if (path.startsWith('/api/admin/pdfs/') && path.endsWith('/firebase-link') && method === 'POST') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/pdfs/'.length, -'/firebase-link'.length));
      const body = (await req.json().catch(() => ({}))) as any;
      await db
        .prepare("UPDATE products SET firebase_storage_path = ?, firebase_download_url = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(String(body.firebaseStoragePath || '').trim(), String(body.firebaseDownloadUrl || '').trim(), id)
        .run();
      return jsonResponse({ ok: true });
    }

    if (path === '/api/admin/documents' && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const trash = (url.searchParams.get('trash') || '0') === '1';
      const format = (url.searchParams.get('format') || 'all').trim().toLowerCase();
      const category = (url.searchParams.get('category') || 'all').trim();
      const status = (url.searchParams.get('status') || 'all').trim();
      const search = (url.searchParams.get('search') || '').trim().toLowerCase();
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 40)));
      const offset = (page - 1) * limit;

      let where = trash ? 'WHERE is_deleted = 1' : 'WHERE is_deleted = 0';
      const binds: any[] = [];
      if (format && format !== 'all') {
        where += ' AND file_format = ?';
        binds.push(format);
      }
      if (category && category !== 'all') {
        where += ' AND category_slug = ?';
        binds.push(category);
      }
      if (status === 'published' || status === 'draft') {
        where += ' AND publication_status = ?';
        binds.push(status);
      }
      if (search) {
        const q = `%${search}%`;
        where += ' AND (LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(original_filename) LIKE ? OR LOWER(doc_uid) LIKE ?)';
        binds.push(q, q, q, q);
      }
      const tot = await db
        .prepare(`SELECT COUNT(*) as cnt FROM managed_documents ${where}`)
        .bind(...binds)
        .first<{ cnt: number }>();
      const rows = await db
        .prepare(
          `SELECT m.*, (SELECT COUNT(*) FROM managed_document_versions v WHERE v.managed_document_id = m.id) as version_count
           FROM managed_documents m ${where}
           ORDER BY m.updated_at DESC, m.id DESC LIMIT ? OFFSET ?`
        )
        .bind(...binds, limit, offset)
        .all();
      const trashRow = await db.prepare('SELECT COUNT(*) as cnt FROM managed_documents WHERE is_deleted = 1').first<{ cnt: number }>();
      return jsonResponse({
        items: rows.results || [],
        total: Number(tot?.cnt || 0),
        trashCount: Number(trashRow?.cnt || 0),
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(Number(tot?.cnt || 0) / limit)),
      });
    }

    if (path.startsWith('/api/admin/documents/') && path.endsWith('/firebase-link') && method === 'POST') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/documents/'.length, -'/firebase-link'.length));
      const body = (await req.json().catch(() => ({}))) as any;
      await db
        .prepare("UPDATE managed_documents SET firebase_storage_path = ?, firebase_download_url = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(String(body.firebaseStoragePath || '').trim(), String(body.firebaseDownloadUrl || '').trim(), id)
        .run();
      return jsonResponse({ ok: true });
    }

    if (path.startsWith('/api/admin/documents/') && path.endsWith('/soft-delete') && method === 'POST') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/documents/'.length, -'/soft-delete'.length));
      await db
        .prepare("UPDATE managed_documents SET is_deleted = 1, deleted_at = datetime('now'), deleted_by = ? WHERE id = ?")
        .bind(admin.email || 'admin', id)
        .run();
      return jsonResponse({ ok: true });
    }

    if (path.startsWith('/api/admin/documents/') && path.endsWith('/restore') && method === 'POST') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/documents/'.length, -'/restore'.length));
      await db
        .prepare("UPDATE managed_documents SET is_deleted = 0, deleted_at = NULL, deleted_by = '' WHERE id = ?")
        .bind(id)
        .run();
      return jsonResponse({ ok: true });
    }

    if (path.startsWith('/api/admin/documents/') && !path.slice('/api/admin/documents/'.length).includes('/')) {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/documents/'.length));
      if (method === 'GET') {
        const item = await db.prepare('SELECT * FROM managed_documents WHERE id = ?').bind(id).first();
        if (!item) return jsonResponse({ error: 'Document not found.' }, 404);
        return jsonResponse({ item });
      }
      if (method === 'PATCH') {
        const body = (await req.json().catch(() => ({}))) as any;
        await db
          .prepare(
            "UPDATE managed_documents SET title = COALESCE(?, title), description = COALESCE(?, description), publication_status = COALESCE(?, publication_status), editable_text_content = COALESCE(?, editable_text_content), updated_at = datetime('now') WHERE id = ?"
          )
          .bind(
            body.title !== undefined ? String(body.title) : null,
            body.description !== undefined ? String(body.description) : null,
            body.publicationStatus !== undefined ? String(body.publicationStatus) : null,
            body.editableTextContent !== undefined ? String(body.editableTextContent) : null,
            id
          )
          .run();
        const item = await db.prepare('SELECT * FROM managed_documents WHERE id = ?').bind(id).first();
        return jsonResponse({ item });
      }
    }

    if (path === '/api/admin/reports' && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const rows = await db
        .prepare(
          `SELECT cr.*, p.title as product_title, p.slug as product_slug, u.email as user_email
           FROM content_reports cr
           LEFT JOIN products p ON p.id = cr.product_id
           LEFT JOIN users u ON u.id = cr.user_id
           ORDER BY cr.created_at DESC`
        )
        .all();
      return jsonResponse({ reports: rows.results || [] });
    }

    if (path.startsWith('/api/admin/reports/') && method === 'PATCH') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const id = Number(path.slice('/api/admin/reports/'.length));
      const body = (await req.json().catch(() => ({}))) as any;
      const status = ['open', 'investigating', 'resolved', 'dismissed'].includes(body.status) ? body.status : 'resolved';
      await db
        .prepare(
          "UPDATE content_reports SET status = ?, admin_notes = COALESCE(?, admin_notes), resolved_at = CASE WHEN ? IN ('resolved', 'dismissed') THEN datetime('now') ELSE resolved_at END WHERE id = ?"
        )
        .bind(status, body.adminNotes !== undefined ? String(body.adminNotes) : null, status, id)
        .run();
      return jsonResponse({ ok: true });
    }

    if (path === '/api/admin/audit-logs' && method === 'GET') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const rows = await db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100').all();
      return jsonResponse({ logs: rows.results || [] });
    }

    if (path === '/api/admin/ai-settings' && method === 'PATCH') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator authorization required.' }, 401);
      const body = (await req.json().catch(() => ({}))) as any;
      if (body.enabled !== undefined) await setDbSetting(db, 'ai_assistant_enabled', body.enabled ? '1' : '0');
      if (body.dailyLimit !== undefined) {
        await setDbSetting(db, 'ai_assistant_daily_limit', String(Math.max(1, Math.min(200, Number(body.dailyLimit)))));
      }
      if (body.requireAccess !== undefined) {
        await setDbSetting(db, 'ai_assistant_require_access', body.requireAccess ? '1' : '0');
      }
      return jsonResponse({ ok: true });
    }

    // Rewrite path from /.netlify/functions/api/* -> /api/* before delegating
    const rewrittenUrl = new URL(url.toString());
    rewrittenUrl.pathname = path;
    const forwardedReq = new Request(rewrittenUrl.toString(), req);
    return await onRequest({ request: forwardedReq, env, params: {} });
  } catch (err: any) {
    return jsonResponse({ error: err?.message || 'Netlify API function error.' }, 500);
  }
}
