import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { createAndStartExportJob } from '../server/vault/export-service.ts';
import { reconcileVaultInventory, SKILLVAULT_ROOT } from '../server/vault/vault-service.ts';

async function main() {
  const args = process.argv.slice(2);
  const outArg = args.find((a) => a.startsWith('--out='))?.slice('--out='.length);
  const includeUnpublished = args.find((a) => a.startsWith('--include-unpublished='))?.split('=')[1] !== 'false';

  const forceReconcile = args.includes('--force-reconcile');

  const recon = reconcileVaultInventory(forceReconcile);
  const { job, completionPromise } = createAndStartExportJob({
    scope: 'complete_library',
    includeUnpublished,
    maxVolumeBytes: 4 * 1024 * 1024 * 1024, // Single portable archive up to 4 GB
    createdBy: 'cli_export',
  });

  const completed = await completionPromise;
  if (!completed || completed.status !== 'completed') {
    console.error(JSON.stringify({ ok: false, error: completed?.error_message || 'Export failed', jobUid: job.job_uid }, null, 2));
    process.exit(1);
  }

  let volumes: any[] = [];
  try {
    volumes = JSON.parse(completed.volumes_json || '[]');
  } catch {
    volumes = [];
  }

  const primaryRel = volumes[0]?.archivePath || completed.archive_path;
  const primaryAbs = path.resolve(SKILLVAULT_ROOT, primaryRel);

  let copiedTo: string | null = null;
  if (outArg && fs.existsSync(primaryAbs)) {
    const dest = path.resolve(outArg);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(primaryAbs, dest);
    copiedTo = dest;
  }

  const summary = {
    ok: true,
    jobUid: completed.job_uid,
    status: completed.status,
    reconciled: recon,
    totalProducts: completed.total_files,
    exportedFiles: completed.succeeded_files,
    failedFiles: completed.failed_files,
    totalZipBytes: completed.total_size_bytes,
    manifestSha256: completed.manifest_sha256,
    archivePath: primaryAbs,
    copiedTo,
    volumes,
  };

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
