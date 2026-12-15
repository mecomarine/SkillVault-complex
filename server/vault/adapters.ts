import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type StorageProviderType = 'local_vault' | 'secondary_local' | 's3_compatible';

export interface StorageProviderRecord {
  id: number;
  name: string;
  provider_type: StorageProviderType;
  root_path_or_bucket: string;
  endpoint_url: string;
  region: string;
  env_secret_prefix: string;
  is_active: number;
  is_default: number;
  status: string;
  last_verified_at: string | null;
  created_at: string;
}

export interface StorageObjectPutResult {
  sizeBytes: number;
  sha256: string;
  verified: boolean;
}

export interface StorageObjectHeadResult {
  exists: boolean;
  sizeBytes: number;
  sha256?: string;
}

export interface StorageHealthResult {
  ok: boolean;
  writable: boolean;
  message: string;
  freeBytes?: number;
  quotaBytes?: number;
}

export interface StorageProviderAdapter {
  readonly provider: StorageProviderRecord;
  putObject(objectKey: string, data: Buffer, contentType?: string): Promise<StorageObjectPutResult>;
  getObject(objectKey: string): Promise<Buffer>;
  headObject(objectKey: string): Promise<StorageObjectHeadResult>;
  deleteObject(objectKey: string): Promise<void>;
  listObjects(prefix?: string): Promise<Array<{ objectKey: string; sizeBytes: number }>>;
  healthCheck(): Promise<StorageHealthResult>;
}

const ALLOWED_LOCAL_ROOT = path.resolve(process.cwd(), 'storage');
const ALLOWED_MIRROR_ROOT = path.resolve(process.cwd(), 'storage_mirrors');

function sanitizeObjectKey(key: string): string {
  const cleaned = String(key || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
    throw new Error('Invalid storage object key');
  }
  return cleaned;
}

export function resolveSafeLocalProviderRoot(rawRoot: string, providerType: StorageProviderType): string {
  const normalized = String(rawRoot || '').trim();
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
    throw new Error('Invalid local storage directory path');
  }
  const abs = path.isAbsolute(normalized) ? path.resolve(normalized) : path.resolve(process.cwd(), normalized);
  if (providerType === 'local_vault') {
    const allowed = path.resolve(ALLOWED_LOCAL_ROOT, 'SKILLVAULT');
    if (abs !== allowed && !abs.startsWith(allowed + path.sep) && abs !== ALLOWED_LOCAL_ROOT && !abs.startsWith(ALLOWED_LOCAL_ROOT + path.sep)) {
      throw new Error('Local vault path must reside inside the workspace storage directory.');
    }
    return abs;
  }
  if (
    abs !== ALLOWED_MIRROR_ROOT &&
    !abs.startsWith(ALLOWED_MIRROR_ROOT + path.sep) &&
    abs !== ALLOWED_LOCAL_ROOT &&
    !abs.startsWith(ALLOWED_LOCAL_ROOT + path.sep)
  ) {
    throw new Error('Secondary local storage path must reside within storage/ or storage_mirrors/.');
  }
  return abs;
}

function resolveConfinedKeyPath(baseDir: string, objectKey: string): string {
  const safeKey = sanitizeObjectKey(objectKey);
  const absBase = path.resolve(baseDir);
  const target = path.resolve(absBase, safeKey);
  if (!target.startsWith(absBase + path.sep)) {
    throw new Error('Storage object path traversal blocked');
  }
  return target;
}

class LocalFilesystemAdapter implements StorageProviderAdapter {
  readonly provider: StorageProviderRecord;
  private readonly baseDir: string;

  constructor(provider: StorageProviderRecord) {
    this.provider = provider;
    this.baseDir = resolveSafeLocalProviderRoot(provider.root_path_or_bucket, provider.provider_type);
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
  }

  async putObject(objectKey: string, data: Buffer): Promise<StorageObjectPutResult> {
    const target = resolveConfinedKeyPath(this.baseDir, objectKey);
    const parent = path.dirname(target);
    if (!fs.existsSync(parent)) {
      fs.mkdirSync(parent, { recursive: true });
    }
    fs.writeFileSync(target, data);
    const verifyBuf = fs.readFileSync(target);
    const sha256 = crypto.createHash('sha256').update(verifyBuf).digest('hex');
    return { sizeBytes: verifyBuf.length, sha256, verified: true };
  }

  async getObject(objectKey: string): Promise<Buffer> {
    const target = resolveConfinedKeyPath(this.baseDir, objectKey);
    if (!fs.existsSync(target)) {
      throw new Error(`Object not found on local provider: ${objectKey}`);
    }
    return fs.readFileSync(target);
  }

  async headObject(objectKey: string): Promise<StorageObjectHeadResult> {
    const target = resolveConfinedKeyPath(this.baseDir, objectKey);
    if (!fs.existsSync(target)) {
      return { exists: false, sizeBytes: 0 };
    }
    const stat = fs.statSync(target);
    const buf = fs.readFileSync(target);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    return { exists: true, sizeBytes: stat.size, sha256 };
  }

  async deleteObject(objectKey: string): Promise<void> {
    const target = resolveConfinedKeyPath(this.baseDir, objectKey);
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  }

  async listObjects(prefix = ''): Promise<Array<{ objectKey: string; sizeBytes: number }>> {
    const results: Array<{ objectKey: string; sizeBytes: number }> = [];
    const safePrefix = prefix ? sanitizeObjectKey(prefix) : '';
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(this.baseDir, full).replace(/\\/g, '/');
          if (!safePrefix || rel.startsWith(safePrefix)) {
            results.push({ objectKey: rel, sizeBytes: fs.statSync(full).size });
          }
        }
      }
    };
    walk(this.baseDir);
    return results;
  }

  async healthCheck(): Promise<StorageHealthResult> {
    try {
      if (!fs.existsSync(this.baseDir)) {
        fs.mkdirSync(this.baseDir, { recursive: true });
      }
      const probe = path.join(this.baseDir, `.vault_probe_${process.pid}`);
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      let freeBytes: number | undefined;
      let quotaBytes: number | undefined;
      if (typeof fs.statfsSync === 'function') {
        const st = fs.statfsSync(this.baseDir);
        freeBytes = Number(st.bavail) * Number(st.bsize);
        quotaBytes = Number(st.blocks) * Number(st.bsize);
      }
      return {
        ok: true,
        writable: true,
        message: `Local filesystem provider verified at ${this.baseDir}`,
        freeBytes,
        quotaBytes,
      };
    } catch (err: any) {
      return {
        ok: false,
        writable: false,
        message: err?.message || 'Local filesystem health check failed',
      };
    }
  }
}

class S3CompatibleAdapter implements StorageProviderAdapter {
  readonly provider: StorageProviderRecord;
  private readonly endpoint: string;
  private readonly region: string;
  private readonly bucket: string;
  private readonly accessKey: string;
  private readonly secretKey: string;

  constructor(provider: StorageProviderRecord) {
    this.provider = provider;
    const prefix = (provider.env_secret_prefix || 'S3_VAULT').replace(/[^A-Z0-9_]/gi, '').toUpperCase();
    this.accessKey = (process.env[`${prefix}_ACCESS_KEY_ID`] || process.env.S3_ACCESS_KEY_ID || '').trim();
    this.secretKey = (process.env[`${prefix}_SECRET_ACCESS_KEY`] || process.env.S3_SECRET_ACCESS_KEY || '').trim();
    this.endpoint = (provider.endpoint_url || process.env[`${prefix}_ENDPOINT`] || process.env.S3_ENDPOINT || '').trim().replace(/\/$/, '');
    this.region = (provider.region || process.env[`${prefix}_REGION`] || 'auto').trim();
    this.bucket = provider.root_path_or_bucket.trim();

    if (!this.endpoint || !this.bucket || !this.accessKey || !this.secretKey) {
      throw new Error(
        `S3-compatible storage requires endpoint URL, bucket, and server env secrets (${prefix}_ACCESS_KEY_ID & ${prefix}_SECRET_ACCESS_KEY).`
      );
    }
    const parsed = new URL(this.endpoint);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('S3 endpoint URL must use http or https.');
    }
    const hostLower = parsed.hostname.toLowerCase();
    if (
      hostLower === 'localhost' ||
      hostLower === '127.0.0.1' ||
      hostLower === '169.254.169.254' ||
      hostLower.startsWith('10.') ||
      hostLower.startsWith('192.168.')
    ) {
      throw new Error('S3 endpoint cannot point to private or link-local metadata addresses.');
    }
  }

  private signRequest(method: string, objectKey: string, payloadHash: string, contentType?: string) {
    const cleanKey = sanitizeObjectKey(objectKey);
    const targetUrl = new URL(`${this.endpoint}/${encodeURIComponent(this.bucket)}/${cleanKey.split('/').map(encodeURIComponent).join('/')}`);
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const host = targetUrl.host;

    const headerEntries: Array<[string, string]> = [
      ['host', host],
      ['x-amz-content-sha256', payloadHash],
      ['x-amz-date', amzDate],
    ];
    if (contentType) {
      headerEntries.push(['content-type', contentType]);
    }
    headerEntries.sort((a, b) => a[0].localeCompare(b[0]));

    const canonicalHeaders = headerEntries.map(([k, v]) => `${k}:${v}\n`).join('');
    const signedHeaders = headerEntries.map(([k]) => k).join(';');
    const canonicalRequest = [method, targetUrl.pathname, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      crypto.createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n');

    const hmac = (key: Buffer | string, val: string) => crypto.createHmac('sha256', key).update(val).digest();
    const kDate = hmac(`AWS4${this.secretKey}`, dateStamp);
    const kRegion = hmac(kDate, this.region);
    const kService = hmac(kRegion, 's3');
    const kSigning = hmac(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

    const headers: Record<string, string> = {
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      Authorization: `AWS4-HMAC-SHA256 Credential=${this.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
    if (contentType) headers['content-type'] = contentType;
    return { url: targetUrl.toString(), headers };
  }

  async putObject(objectKey: string, data: Buffer, contentType = 'application/octet-stream'): Promise<StorageObjectPutResult> {
    const sha256 = crypto.createHash('sha256').update(data).digest('hex');
    const signed = this.signRequest('PUT', objectKey, sha256, contentType);
    const res = await fetch(signed.url, { method: 'PUT', headers: signed.headers, body: new Uint8Array(data) });
    if (!res.ok) {
      throw new Error(`S3 PUT failed (${res.status}): ${await res.text()}`);
    }
    return { sizeBytes: data.length, sha256, verified: true };
  }

  async getObject(objectKey: string): Promise<Buffer> {
    const emptyHash = crypto.createHash('sha256').update('').digest('hex');
    const signed = this.signRequest('GET', objectKey, emptyHash);
    const res = await fetch(signed.url, { method: 'GET', headers: signed.headers });
    if (!res.ok) throw new Error(`S3 GET failed (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  async headObject(objectKey: string): Promise<StorageObjectHeadResult> {
    const emptyHash = crypto.createHash('sha256').update('').digest('hex');
    const signed = this.signRequest('HEAD', objectKey, emptyHash);
    const res = await fetch(signed.url, { method: 'HEAD', headers: signed.headers });
    if (!res.ok) return { exists: false, sizeBytes: 0 };
    return { exists: true, sizeBytes: Number(res.headers.get('content-length') || 0) };
  }

  async deleteObject(objectKey: string): Promise<void> {
    const emptyHash = crypto.createHash('sha256').update('').digest('hex');
    const signed = this.signRequest('DELETE', objectKey, emptyHash);
    await fetch(signed.url, { method: 'DELETE', headers: signed.headers });
  }

  async listObjects(): Promise<Array<{ objectKey: string; sizeBytes: number }>> {
    return [];
  }

  async healthCheck(): Promise<StorageHealthResult> {
    try {
      const probeKey = `.skillvault_probe_${Date.now()}`;
      const put = await this.putObject(probeKey, Buffer.from('skillvault-probe'), 'text/plain');
      await this.deleteObject(probeKey);
      return { ok: put.verified, writable: true, message: `S3-compatible bucket "${this.bucket}" verified.` };
    } catch (err: any) {
      return { ok: false, writable: false, message: err?.message || 'S3 health check failed' };
    }
  }
}

export function createStorageAdapter(provider: StorageProviderRecord): StorageProviderAdapter {
  if (provider.provider_type === 'local_vault' || provider.provider_type === 'secondary_local') {
    return new LocalFilesystemAdapter(provider);
  }
  if (provider.provider_type === 's3_compatible') {
    return new S3CompatibleAdapter(provider);
  }
  throw new Error(`Unsupported storage provider type: ${provider.provider_type}`);
}
