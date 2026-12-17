# SkillVault — Netlify Deployment & Portable Migration Guide

This guide explains how to deploy the complete **SkillVault Digital Knowledge Marketplace**—including all **859 books** (745 PDF manuals + 735 interactive digital books), **24+ Workbooks & Templates** (`.docx`, `.md`, `.txt`, `.json`), payment verification, user accounts, and affiliate attribution—to **Netlify** without losing any files or database links.

---

## 1. Architecture Overview for Netlify

SkillVault uses a clean two-layer architecture on Netlify:

1. **Static Frontend (`dist/`)**: Built by `npm run build` (Vite + React + Tailwind). Paid PDFs and member workbooks are **never** placed in `public/` or `dist/` so they cannot be accessed without server verification.
2. **Serverless API (`netlify/functions/api.ts`)**: Routed via `netlify.toml` (`/api/* -> /.netlify/functions/api/:splat`) and bundled with `esbuild`.
   - **Database**: Connects via HTTPS to either **Turso / libSQL** (`TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`) or **Cloudflare D1** (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_D1_DATABASE_ID` + `CLOUDFLARE_API_TOKEN`).
   - **Asset Storage**: Streams verified PDFs, covers, and standalone workbooks from **Firebase Storage** (`FIREBASE_STORAGE_BUCKET`) or any **S3-compatible / Cloudflare R2 bucket** (`S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`).

---

## 2. Export Your Local Library Before Deploying

Run the portable vault exporter in the project root to create a checksum-verified snapshot of all PDFs, digital books, covers, standalone documents, and SQLite database rows:

```bash
npm run vault:export
```

This creates a portable bundle under `storage/SKILLVAULT/EXPORT_ARCHIVES/` containing `vault_manifest.json` (with SHA-256 checksums for every file), `catalog_records.json`, and `database/skillvault.db`.

To test restoring into a clean directory at any time:

```bash
npm run vault:restore -- --archive storage/SKILLVAULT/EXPORT_ARCHIVES/<archive>.zip --target ./restore-test
```

---

## 3. Migrate Database Schema & Rows to Turso / libSQL (or D1)

### Option A: Turso (Recommended for Netlify)
1. Install Turso CLI and create a database:
   ```bash
   turso db create skillvault-prod
   ```
2. Export your local SQLite database schema and data as SQL and import into Turso:
   ```bash
   sqlite3 data/skillvault.db .dump > skillvault-dump.sql
   turso db shell skillvault-prod < skillvault-dump.sql
   ```
3. Retrieve credentials for Netlify:
   ```bash
   turso db show --url skillvault-prod
   turso db tokens create skillvault-prod
   ```

### Option B: Cloudflare D1 (Reuse Existing D1 Export)
Generate the D1 bundle and apply it cleanly using the existing Cloudflare migration scripts (`scripts/generate-cloudflare-export.ts` + `wrangler d1 execute`).

---

## 4. Upload Protected PDFs, Digital Assets & Covers to Cloud Storage

Ensure every protected asset in `storage/` is uploaded while preserving its relative key path (`SKILLVAULT/DOCUMENT_LIBRARY/...`, `SKILLVAULT/GENERAL_DOCUMENTS/...`, `BOOK_COVERS/...`):

- **Firebase Storage** (Default): Upload the `storage/` folder contents to `gs://ageless-being-j4cnq.firebasestorage.app` keeping the exact paths stored in `documents.vault_relative_path` and `managed_documents.storage_rel_path`. Deploy `storage.rules` and `firestore.rules`.
- **S3 / Cloudflare R2 (Optional)**: Upload to your bucket and set `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY` in Netlify.

---

## 5. Netlify Build Settings & Environment Variables

In **Netlify → Site configuration → Build & deploy**:
- **Build command**: `npm run build`
- **Publish directory**: `dist`
- **Functions directory**: `netlify/functions` (already declared in `netlify.toml`)

Add these variables under **Netlify → Site configuration → Environment variables**:

| Variable | Required | Description |
| :--- | :---: | :--- |
| `APP_URL` | Yes | Your live Netlify URL, e.g. `https://skillvault.netlify.app` |
| `ADMIN_PASSCODE` | Yes | Strong administrator password (min 12+ chars) |
| `SESSION_SECRET` | Yes | 64-char hex secret (`openssl rand -hex 32`) |
| `PAYSTACK_PUBLIC_KEY` | Yes | Paystack `pk_test_...` or `pk_live_...` |
| `PAYSTACK_SECRET_KEY` | Yes | Paystack `sk_test_...` or `sk_live_...` |
| `PAYSTACK_MODE` | Yes | `test` or `live` |
| `GEMINI_API_KEY` | Yes | Google Gemini API key for AI Study Assistant & AI Studio |
| `FIREBASE_PROJECT_ID` | Yes | `ageless-being-j4cnq` |
| `FIREBASE_STORAGE_BUCKET` | Yes | `ageless-being-j4cnq.firebasestorage.app` |
| `TURSO_DATABASE_URL` | Option A | `libsql://<db>.turso.io` |
| `TURSO_AUTH_TOKEN` | Option A | Turso read/write token |
| `CLOUDFLARE_ACCOUNT_ID` | Option B | Required only if using D1 HTTPS instead of Turso |
| `CLOUDFLARE_D1_DATABASE_ID` | Option B | Required only if using D1 HTTPS instead of Turso |
| `CLOUDFLARE_API_TOKEN` | Option B | Required only if using D1 HTTPS instead of Turso |

---

## 6. Configure Paystack Webhook

In your **Paystack Dashboard → Settings → API Keys & Webhooks**, set the Webhook URL to:

```text
https://<your-netlify-domain>/api/paystack/webhook
```

SkillVault verifies every webhook request using `HMAC-SHA512` against `PAYSTACK_SECRET_KEY` before unlocking library access or crediting affiliate commissions.

---

## 7. Post-Deployment Verification Checklist

1. `GET https://<your-site>/api/health` returns `200 OK` with live catalog counts (`published: 859`, `pdfGuides: 745`, `digitalBooks: 735`).
2. `GET https://<your-site>/api/documents` returns all `24` Workbooks & Templates.
3. Visiting `/documents` renders previews, and downloading requires signing in (`401` when logged out).
4. Attempting `/api/library/signed-url/<paid-slug>` without purchasing returns `401` / `403`.
5. Completing a Paystack test payment unlocks the book in **My Library**, displays a printable receipt, and increments affiliate commission when accessed via `?ref=...`.
