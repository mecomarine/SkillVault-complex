import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { db, recordAuditLog, setSetting } from '../db.ts';
import { createStorageAdapter, type StorageProviderRecord } from './adapters.ts';
import { reconcileVaultInventory, SKILLVAULT_ROOT } from './vault-service.ts';

export async function runStorageMigration(params: {
  sourceProviderId: number;
  targetProviderId: number;
  createdBy?: string;
}): Promise<any> {
  if (params.sourceProviderId === params.targetProviderId) {
    throw new Error('Source and target storage providers must be different.');
  }

  reconcileVaultInventory(false);

  const sourceProv = db.prepare('SELECT * FROM storage_providers WHERE id = ?').get(params.sourceProviderId) as StorageProviderRecord | undefined;
  const targetProv = db.prepare('SELECT * FROM storage_providers WHERE id = ?').get(params.targetProviderId) as StorageProviderRecord | undefined;
  if (!sourceProv || !targetProv) {
    throw new Error('Source or target storage provider not found.');
  }

  const targetAdapter = createStorageAdapter(targetProv);
  const targetHealth = await targetAdapter.healthCheck();
  if (!targetHealth.ok || !targetHealth.writable) {
    throw new Error(`Target storage provider health check failed: ${targetHealth.message}`);
  }

  const sourceAdapter = createStorageAdapter(sourceProv);
  const migrationUid = `MIG-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  const sourceObjects = db
    .prepare(`
      SELECT so.*, d.mime_type, d.doc_uid
      FROM storage_objects so
      JOIN documents d ON d.id = so.document_id
      WHERE so.provider_id = ? AND so.verification_status = 'verified'
      ORDER BY so.id ASC
    `)
    .all(sourceProv.id) as any[];

  db.prepare(`
    INSERT INTO migration_jobs (
      migration_uid, source_provider_id, target_provider_id, status, total_objects, created_by
    ) VALUES (?, ?, ?, 'running', ?, ?)
  `).run(migrationUid, sourceProv.id, targetProv.id, sourceObjects.length, params.createdBy || 'admin');

  let transferred = 0;
  let verified = 0;
  let failed = 0;
  const details: Array<{ docUid: string; objectKey: string; status: string; sha256?: string; error?: string }> = [];

  for (const obj of sourceObjects) {
    try {
      let buffer: Buffer;
      if (sourceProv.provider_type === 'local_vault') {
        const localAbs = path.resolve(SKILLVAULT_ROOT, obj.object_key);
        if (!localAbs.startsWith(SKILLVAULT_ROOT + path.sep) || !fs.existsSync(localAbs)) {
          throw new Error(`Source file missing on local vault: ${obj.object_key}`);
        }
        buffer = fs.readFileSync(localAbs);
      } else {
        buffer = await sourceAdapter.getObject(obj.object_key);
      }

      const sourceSha = crypto.createHash('sha256').update(buffer).digest('hex');
      if (obj.sha256 && sourceSha !== obj.sha256) {
        throw new Error(`Source checksum mismatch for ${obj.object_key}`);
      }

      const contentType =
        obj.object_kind === 'pdf'
          ? 'application/pdf'
          : obj.object_kind === 'digital'
            ? 'application/json'
            : 'application/octet-stream';

      const putRes = await targetAdapter.putObject(obj.object_key, buffer, contentType);
      transferred++;

      const head = await targetAdapter.headObject(obj.object_key);
      if (!head.exists || head.sizeBytes !== buffer.length || (head.sha256 && head.sha256 !== sourceSha)) {
        throw new Error(`Target verification mismatch for ${obj.object_key}`);
      }

      db.prepare(`
        INSERT INTO storage_objects (
          document_id, provider_id, object_key, object_kind, file_size_bytes, sha256, verification_status, last_verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'verified', datetime('now'))
        ON CONFLICT(document_id, provider_id, object_kind) DO UPDATE SET
          file_size_bytes = excluded.file_size_bytes,
          sha256 = excluded.sha256,
          verification_status = 'verified',
          last_verified_at = datetime('now')
      `).run(obj.document_id, targetProv.id, obj.object_key, obj.object_kind, putRes.sizeBytes, sourceSha);

      verified++;
      details.push({ docUid: obj.doc_uid, objectKey: obj.object_key, status: 'verified', sha256: sourceSha });
    } catch (err: any) {
      failed++;
      details.push({
        docUid: obj.doc_uid,
        objectKey: obj.object_key,
        status: 'failed',
        error: err?.message || 'Transfer error',
      });
    }
  }

  const finalStatus = failed === 0 ? 'completed' : verified > 0 ? 'partial_failed' : 'failed';
  const report = {
    migrationUid,
    sourceProvider: { id: sourceProv.id, name: sourceProv.name, type: sourceProv.provider_type },
    targetProvider: { id: targetProv.id, name: targetProv.name, type: targetProv.provider_type },
    totalObjects: sourceObjects.length,
    transferredObjects: transferred,
    verifiedObjects: verified,
    failedObjects: failed,
    originalsUntouched: true,
    items: details.slice(0, 200),
  };

  db.prepare(`
    UPDATE migration_jobs SET
      status = ?,
      transferred_objects = ?,
      verified_objects = ?,
      failed_objects = ?,
      report_json = ?,
      completed_at = datetime('now')
    WHERE migration_uid = ?
  `).run(finalStatus, transferred, verified, failed, JSON.stringify(report), migrationUid);

  db.prepare("UPDATE storage_providers SET last_verified_at = datetime('now') WHERE id = ?").run(targetProv.id);

  recordAuditLog({
    actorRole: params.createdBy || 'admin',
    action: 'storage_migration_executed',
    targetType: 'migration_job',
    targetId: migrationUid,
    details: { sourceId: sourceProv.id, targetId: targetProv.id, status: finalStatus, verified, failed },
  });

  return db.prepare('SELECT * FROM migration_jobs WHERE migration_uid = ?').get(migrationUid);
}

export async function cutoverActiveStorageProvider(targetProviderId: number, actor = 'admin'): Promise<StorageProviderRecord> {
  const target = db.prepare('SELECT * FROM storage_providers WHERE id = ?').get(targetProviderId) as StorageProviderRecord | undefined;
  if (!target) throw new Error('Target storage provider not found.');
  if (!target.is_active) throw new Error('Activate the target provider before switching to it.');

  const adapter = createStorageAdapter(target);
  const health = await adapter.healthCheck();
  if (!health.ok) {
    throw new Error(`Cannot cut over: provider health check failed (${health.message}).`);
  }

  // Require verified objects parity when cutting over away from local default
  if (target.provider_type !== 'local_vault') {
    const docTotal = (db.prepare('SELECT COUNT(*) as cnt FROM documents WHERE is_missing = 0').get() as { cnt: number }).cnt;
    const migratedCount = (
      db
        .prepare("SELECT COUNT(DISTINCT document_id) as cnt FROM storage_objects WHERE provider_id = ? AND verification_status = 'verified'")
        .get(target.id) as { cnt: number }
    ).cnt;
    if (migratedCount < docTotal) {
      throw new Error(
        `Complete and verify storage migration first (${migratedCount}/${docTotal} documents verified on target provider).`
      );
    }
  }

  db.prepare('UPDATE storage_providers SET is_default = 0').run();
  db.prepare("UPDATE storage_providers SET is_default = 1, last_verified_at = datetime('now') WHERE id = ?").run(target.id);
  setSetting('active_storage_provider_id', String(target.id));

  recordAuditLog({
    actorRole: actor,
    action: 'storage_provider_cutover',
    targetType: 'storage_provider',
    targetId: target.id,
    details: { providerName: target.name, providerType: target.provider_type },
  });

  return db.prepare('SELECT * FROM storage_providers WHERE id = ?').get(target.id) as unknown as StorageProviderRecord;
}

export function deactivateProviderSafely(providerId: number, actor = 'admin'): void {
  const prov = db.prepare('SELECT * FROM storage_providers WHERE id = ?').get(providerId) as StorageProviderRecord | undefined;
  if (!prov) throw new Error('Storage provider not found.');
  if (prov.is_default) {
    throw new Error('Cannot deactivate the currently active default provider. Switch active storage first.');
  }
  db.prepare("UPDATE storage_providers SET is_active = 0, status = 'archived' WHERE id = ?").run(providerId);
  recordAuditLog({
    actorRole: actor,
    action: 'storage_provider_deactivated_non_destructive',
    targetType: 'storage_provider',
    targetId: providerId,
    details: { name: prov.name, filesUntouched: true },
  });
}
