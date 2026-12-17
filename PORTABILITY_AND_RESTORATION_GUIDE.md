# SkillVault Portability, Migration & Restoration Guide

SkillVault stores its complete digital library, customer accounts, orders, affiliate ledger, and standalone documents in a self-contained, host-independent architecture.

## 1. Central Storage Layout

- **Database**: `data/skillvault.db` (SQLite with WAL mode)
- **Central Document Vault**: `storage/SKILLVAULT/`
  - `DOCUMENT_LIBRARY/<Shelf>/` — All verified PDF books and companion digital JSON files organized by subject shelf (`Business_Finance`, `Wealth_Stories`, `Technology_Programming`, `Academic_Textbooks`, `Career_Skills`, `Personal_Development`, `Marketing_Sales`, `General_Knowledge`)
  - `BOOK_COVERS/` — Book cover assets
  - `GENERAL_DOCUMENTS/` — Standalone Admin Document Library files (`.pdf`, `.docx`, `.txt`, `.md`, `.json`)
  - `VERSIONS/<doc_uid>/` — Preserved historical file revisions created whenever a PDF or Document is replaced or edited
  - `BACKUP_ARCHIVES/` — Full platform backup archives (DB snapshot + all library PDFs + digital JSONs + covers + general documents + version history)
  - `EXPORT_MANIFESTS/` — Portable multi-volume or complete library ZIP exports and JSON manifests
- **Legacy Mirror Compatibility**: `storage/pdfs/`, `storage/digital/`, `storage/covers/`

Every product PDF has an immutable `doc_uid` (`SVDOC-...`) and every standalone document has an immutable `doc_uid` (`SVGDOC-...`). Replacing files or moving shelves preserves `doc_uid`, purchase entitlements, and affiliate links.

---

## 2. Exporting & Migrating the Complete Library

### Option A: CLI Portable Export
```bash
npm run vault:export
```
Optional flags:
- `--out=/path/to/output.zip` — Copy the generated portable archive to a custom path
- `--include-unpublished=false` — Export only published catalog items

### Option B: CLI Verify & Restore into a Fresh Server / Directory
```bash
npm run vault:restore -- --zip=storage/SKILLVAULT/EXPORT_MANIFESTS/<archive>.zip --target=/path/to/new-skillvault-root
```
`vault:restore`:
1. Extracts `PDFs/`, `DIGITAL_BOOKS/`, `BOOK_COVERS/`, `DOCUMENT_PREVIEWS/`, `GENERAL_DOCUMENTS/`, `VERSIONS/`, and `MANIFEST/`.
2. Recomputes SHA-256 checksums for every extracted file and checks them against `MANIFEST/documents.json`, `MANIFEST/managed_documents.json`, or `MANIFEST/backup_manifest.json`.
3. Validates `%PDF-` signatures across all restored PDFs and checks for unexpected duplicate SHA-256 hashes.
4. Restores `DATABASE/skillvault.db` (from backup ZIPs) or initializes `<target>/data/skillvault.db` with the restored books, categories, documents, `managed_documents`, and sanitized user-library relationships (`MANIFEST/user_library_relationships.json`) from export ZIPs.
5. Writes `<target>/RESTORE_VERIFICATION_REPORT.json`.

### Option C: Admin Dashboard & Automated Backups
- **Admin -> Central Vault & Backup**: Trigger manual backups, configure `manual / daily / weekly / monthly` schedule tier, download full backups, or run **Test Restore** (non-destructive verification in an isolated temp sandbox).
- **Backup Encryption**: When `BACKUP_ENCRYPTION_KEY` is configured in server environment variables, backup archives are encrypted at rest with AES-256-GCM (`SVENC1` magic header + random 12-byte IV + 16-byte authentication tag, 256-bit key derived via SHA-256). Generate a strong key with `openssl rand -hex 32` and store it only in your server secrets vault—never inside the archive or client bundle.
- **Firebase & Cloudflare R2 Portable Cloud Storage**: Firebase Authentication, Cloud Firestore (`ai-studio-skillvault-78bbc9a3-7f0d-4eb0-a192-1e8b73fbffdc`), Firebase Storage (`ageless-being-j4cnq.firebasestorage.app`), and optional Cloudflare R2 object buckets (`VAULT_BUCKET`) are supported without deleting or modifying local originals.

---

## 3. GitHub & Hosting Migration

`.gitignore` excludes runtime `data/`, `storage/`, `storage_mirrors/`, `.env*` (except `.env.example`), and D1 export dumps by default so private user records, secrets, and binary assets are not automatically committed to GitHub.
Do **not** assume GitHub contains `storage/` or `data/`:
- Use `npm run vault:export` (plus `npm run vault:restore` on the target host) or Admin Backups to transfer every PDF, manuscript, cover, and SQLite relationship cleanly.
- Use **Admin -> Central Vault -> Storage Portability & Non-Destructive Migration** (`Cloudflare R2 Object Bucket`) and `npx tsx cloudflare/d1/export-sqlite-to-d1.ts` when deploying to Cloudflare Pages + D1 + R2.

---

## 4. Required Production Environment Variables

Configure these environment secrets on your server/host (never commit `.env` files or expose private secrets in `VITE_*` client variables):

| Variable | Purpose |
| --- | --- |
| `SESSION_SECRET` | Strong 256-bit secret (`openssl rand -hex 32`) signing user/admin sessions and download tokens |
| `BACKUP_ENCRYPTION_KEY` | Strong 256-bit key (`openssl rand -hex 32`) enabling AES-256-GCM encryption for backup archives |
| `PAYSTACK_PUBLIC_KEY` | Paystack public checkout key (`pk_live_...` or `pk_test_...`) |
| `PAYSTACK_SECRET_KEY` | Paystack server secret key (`sk_live_...` or `sk_test_...`) |
| `ADMIN_PASSCODE` | Optional initial bootstrap passcode if no admin account exists |
| `GEMINI_API_KEY` | Optional server-side key for Study Assistant features |
