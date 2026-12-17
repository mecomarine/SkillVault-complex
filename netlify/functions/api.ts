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

function getEnvVar(name: string): string {
  return String(process.env[name] || '').trim();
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

async function execTursoQuery(sql: string, args: any[]): Promise<{ rows: any[]; lastInsertRowId?: number; affectedRowCount?: number }> {
  const rawUrl = getEnvVar('TURSO_DATABASE_URL');
  const authToken = getEnvVar('TURSO_AUTH_TOKEN');
  if (!rawUrl || !authToken) {
    throw new Error('Database not configured. Set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN or CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_D1_DATABASE_ID + CLOUDFLARE_API_TOKEN.');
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

async function execD1HttpQuery(sql: string, args: any[]): Promise<{ rows: any[]; lastInsertRowId?: number; affectedRowCount?: number }> {
  const accountId = getEnvVar('CLOUDFLARE_ACCOUNT_ID');
  const dbId = getEnvVar('CLOUDFLARE_D1_DATABASE_ID');
  const token = getEnvVar('CLOUDFLARE_API_TOKEN');
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${dbId}/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sql, params: args }),
  });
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
  const exec = (sql: string, args: any[]) => (useTurso ? execTursoQuery(sql, args) : execD1HttpQuery(sql, args));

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

async function fetchFromS3CompatibleBucket(key: string): Promise<Response | null> {
  const endpoint = getEnvVar('S3_ENDPOINT') || getEnvVar('R2_VAULT_ENDPOINT');
  const accessKeyId = getEnvVar('S3_ACCESS_KEY_ID') || getEnvVar('R2_VAULT_ACCESS_KEY_ID');
  const secretAccessKey = getEnvVar('S3_SECRET_ACCESS_KEY') || getEnvVar('R2_VAULT_SECRET_ACCESS_KEY');
  const bucket = getEnvVar('S3_BUCKET') || getEnvVar('R2_VAULT_BUCKET');
  const region = getEnvVar('S3_REGION') || getEnvVar('R2_VAULT_REGION') || 'auto';

  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) return null;

  const cleanKey = key.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
  const baseUrl = endpoint.replace(/\/+$/, '');
  const fullUrl = new URL(`${baseUrl}/${encodeURIComponent(bucket)}/${cleanKey}`);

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
        httpMetadata: { contentType: res.headers.get('content-type') || undefined },
      };
    },
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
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

async function resolveAuthUserFromDb(request: Request, db: SqlDatabase, requireAdmin = false) {
  const cookies = parseCookies(request.headers.get('Cookie'));
  const authHdr = request.headers.get('Authorization') || '';
  const bearer = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
  const adminHdr = request.headers.get('X-Admin-Token') || '';
  const rawToken = requireAdmin ? adminHdr || cookies['sv_admin'] : bearer || cookies['sv_session'];
  if (!rawToken) return null;

  const tokenHash = sha256Hex(rawToken);
  if (requireAdmin) {
    const sess = await db
      .prepare("SELECT s.id, u.id as user_id, u.email, u.role FROM admin_sessions s LEFT JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > datetime('now')")
      .bind(tokenHash)
      .first<any>();
    return sess || null;
  }

  const userSess = await db
    .prepare("SELECT u.id, u.name, u.email, u.role, u.status FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > datetime('now')")
    .bind(tokenHash)
    .first<any>();
  return userSess && userSess.status === 'active' ? userSess : null;
}

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/\.netlify\/functions\/api/, '/api').replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();

  const db = createRemoteSqlDatabase();
  const bucket = createStorageAdapter();

  const env: WorkerEnv = {
    DB: db as any,
    VAULT_BUCKET: bucket as any,
    APP_URL: getEnvVar('APP_URL') || getEnvVar('URL'),
    ADMIN_PASSCODE: getEnvVar('ADMIN_PASSCODE'),
    SESSION_SECRET: getEnvVar('SESSION_SECRET'),
    FIREBASE_PROJECT_ID: getEnvVar('FIREBASE_PROJECT_ID') || 'ageless-being-j4cnq',
    FIREBASE_STORAGE_BUCKET: getEnvVar('FIREBASE_STORAGE_BUCKET') || 'ageless-being-j4cnq.firebasestorage.app',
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
    // Public standalone Workbooks & Templates endpoints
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
      const totalRow = await db.prepare(`SELECT COUNT(*) as c FROM managed_documents ${whereClause}`).bind(...binds).first<{ c: number }>();
      const total = Number(totalRow?.c || 0);
      const rows = await db
        .prepare(`SELECT id, doc_uid, title, description, category_slug, file_format, mime_type, original_filename, file_size_bytes, sha256, can_edit_inline, created_at, updated_at FROM managed_documents ${whereClause} ORDER BY category_slug ASC, doc_uid ASC LIMIT ? OFFSET ?`)
        .bind(...binds, limit, offset)
        .all();
      const stats = await db
        .prepare("SELECT file_format, COUNT(*) as count FROM managed_documents WHERE is_deleted = 0 AND publication_status = 'published' GROUP BY file_format")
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
        .prepare("SELECT * FROM managed_documents WHERE doc_uid = ? AND is_deleted = 0 AND publication_status = 'published'")
        .bind(docUid)
        .first<any>();
      if (!doc) return jsonResponse({ error: 'Document not found.' }, 404);
      let previewExcerpt = '';
      if (['txt', 'md', 'json'].includes(doc.file_format)) {
        const text = String(doc.editable_text_content || '');
        previewExcerpt = text.length > 1400 ? `${text.slice(0, 1400)}\n\n... [Sign in to download complete file]` : text;
      } else {
        previewExcerpt = `${doc.file_format.toUpperCase()} Resource (${Math.max(1, Math.round(Number(doc.file_size_bytes || 0) / 1024))} KB)\n\nSign in with your SkillVault account to download the full file.`;
      }
      return jsonResponse({ document: doc, previewExcerpt });
    }

    if (path.startsWith('/api/documents/') && path.endsWith('/download') && method === 'GET') {
      const user = await resolveAuthUserFromDb(req, db, false);
      if (!user) return jsonResponse({ error: 'Sign in required to download member documents.' }, 401);
      const docUid = decodeURIComponent(path.slice('/api/documents/'.length, -'/download'.length));
      const doc = await db
        .prepare("SELECT * FROM managed_documents WHERE doc_uid = ? AND is_deleted = 0 AND publication_status = 'published'")
        .bind(docUid)
        .first<any>();
      if (!doc) return jsonResponse({ error: 'Document not found.' }, 404);

      const candidateKeys = [
        doc.storage_rel_path,
        `GENERAL_DOCUMENTS/${doc.original_filename}`,
        `vault/documents/${doc.doc_uid}_${doc.original_filename}`,
      ].filter(Boolean);

      let assetRes: Response | null = null;
      if (bucket) {
        for (const k of candidateKeys) {
          const obj = await bucket.get(k);
          if (obj?.body) {
            assetRes = new Response(obj.body);
            break;
          }
        }
      }
      if (!assetRes && doc.firebase_download_url) {
        const fb = await fetch(doc.firebase_download_url);
        if (fb.ok && fb.body) assetRes = fb;
      }
      if (!assetRes && ['txt', 'md', 'json'].includes(doc.file_format) && doc.editable_text_content) {
        return new Response(doc.editable_text_content, {
          headers: {
            'Content-Type': doc.mime_type || 'text/plain; charset=utf-8',
            'Content-Disposition': `attachment; filename="${doc.original_filename}"`,
          },
        });
      }
      if (!assetRes) return jsonResponse({ error: 'Document file not yet synced to object storage.' }, 404);
      return new Response(assetRes.body, {
        headers: {
          'Content-Type': doc.mime_type || 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${doc.original_filename}"`,
        },
      });
    }

    if (path === '/api/affiliate/catalog' && method === 'GET') {
      const user = await resolveAuthUserFromDb(req, db, false);
      if (!user) return jsonResponse({ error: 'Authentication required.' }, 401);
      const rateRow = await db.prepare("SELECT value FROM settings WHERE key = 'affiliate_commission_pct'").first<{ value: string }>();
      const globalRate = Number(rateRow?.value || 30) || 30;
      const aff = await db.prepare('SELECT referral_code FROM affiliates WHERE user_id = ?').bind(user.id).first<any>();
      const search = (url.searchParams.get('search') || '').trim().toLowerCase();
      const category = (url.searchParams.get('category') || 'all').trim();
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const limit = Math.min(60, Math.max(1, Number(url.searchParams.get('limit') || 24)));
      const offset = (page - 1) * limit;

      let where = "WHERE p.publication_status = 'published' AND COALESCE(p.is_archived,0) = 0 AND p.is_free = 0 AND p.price_ngn > 0";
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
      const totalRow = await db.prepare(`SELECT COUNT(*) as total FROM products p ${where}`).bind(...binds).first<{ total: number }>();
      const rows = await db
        .prepare(`SELECT p.id, p.guide_number, p.slug, p.title, p.subtitle, p.category_slug, p.category_name, p.price_ngn, p.price_usd, p.price_gbp, p.cover_image FROM products p ${where} ORDER BY p.is_featured DESC, p.guide_number DESC LIMIT ? OFFSET ?`)
        .bind(...binds, limit, offset)
        .all<any>();
      const items = (rows.results || []).map((r) => ({
        ...r,
        commission_pct: globalRate,
        estimated_commission_ngn: Math.round((Number(r.price_ngn) * globalRate) / 100),
        referral_path: aff?.referral_code ? `/library/${r.slug}?ref=${encodeURIComponent(aff.referral_code)}` : `/library/${r.slug}`,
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

    if (path === '/api/admin/categories' && method === 'POST') {
      const admin = await resolveAuthUserFromDb(req, db, true);
      if (!admin) return jsonResponse({ error: 'Administrator session required.' }, 401);
      const body = (await req.json().catch(() => ({}))) as any;
      const name = String(body.name || '').trim();
      const description = String(body.description || '').trim();
      if (name.length < 3 || description.length < 8) {
        return jsonResponse({ error: 'Category name (min 3 chars) and description (min 8 chars) are required.' }, 400);
      }
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
      const existing = await db.prepare('SELECT id FROM categories WHERE slug = ? OR LOWER(name) = LOWER(?)').bind(slug, name).first();
      if (existing) return jsonResponse({ error: 'Category already exists.' }, 409);
      const stats = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) as mx, COUNT(*) as cnt FROM categories').first<any>();
      const code = String.fromCharCode(65 + (Number(stats?.cnt || 0) % 26));
      await db
        .prepare('INSERT INTO categories (slug, code, name, description, cover_image, sort_order) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(slug, code, name, description, '/src/assets/images/cover_business_growth_1796315020818.jpg', Number(stats?.mx || 0) + 1)
        .run();
      const created = await db.prepare('SELECT * FROM categories WHERE slug = ?').bind(slug).first();
      return jsonResponse({ category: created }, 201);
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
