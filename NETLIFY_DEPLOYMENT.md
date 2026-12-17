# SkillVault — Netlify Deployment & Portable Migration Guide

This guide explains how to deploy the complete **SkillVault Digital Knowledge Marketplace**—including all **859 books** (**745** PDF manuals + **735** interactive digital books), **24 Workbooks & Templates** (`.docx`, `.md`, `.txt`, `.json`), Paystack Live/Test payment verification, Firebase Auth (Email/Password + Google Sign-In), user accounts, and affiliate attribution—to **Netlify** without losing any files or database links.

---

## 1. Architecture Overview for Netlify

SkillVault uses a serverless two-layer architecture on Netlify:

1. **Static Frontend (`dist/`)**: Built by `npm run build` (Vite + React + Tailwind). All 859 book cover images are bundled into `dist/src/assets/`. Paid PDFs and member workbooks are **never** placed in `public/` or `dist/`.
2. **Serverless API (`netlify/functions/api.ts`)**: Routed via `netlify.toml` (`/api/* -> /.netlify/functions/api/:splat`) and bundled with `esbuild`.
   - **Database**: Connects via HTTPS to either **Turso / libSQL** (`TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`, generous free tier) or **Cloudflare D1** (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_D1_DATABASE_ID` + `CLOUDFLARE_API_TOKEN`, free tier). All **735 interactive digital books** (`digital_content_json`) live directly inside the database.
   - **Binary Asset Storage (745 PDFs + 24 Workbooks)**: Streams verified PDFs and standalone workbooks from **Cloudflare R2 / S3-compatible storage** (`S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`) or **Firebase Storage** (`ageless-being-j4cnq.firebasestorage.app`, once Storage is activated in Firebase Console).

---

## 2. Export Your Local Library Before Deploying

Run the portable vault exporter in the project root to create a checksum-verified snapshot of all 745 PDFs, 735 digital books, 24 standalone documents, covers, user-library relationships, and SQLite database rows:

```bash
npm run vault:export
```

This creates a portable ZIP archive under:
`storage/SKILLVAULT/EXPORT_MANIFESTS/<jobUid>/SKILLVAULT_COMPLETE_BACKUP.zip`
containing SHA-256 manifests (`MANIFEST/*`), `DATABASE/skillvault.db`, `PDFs/*`, `DIGITAL_BOOKS/*`, and `GENERAL_DOCUMENTS/*`.

To test restoring into a clean directory at any time:

```bash
npm run vault:restore -- --zip=storage/SKILLVAULT/EXPORT_MANIFESTS/<jobUid>/SKILLVAULT_COMPLETE_BACKUP.zip --target=./restore-test
```

---

## 3. Migrate Database Schema & Rows to Turso (Recommended Free Tier) or D1

### Option A: Turso / libSQL (Free Tier, Recommended for Netlify)
1. Install Turso CLI and create a database:
   ```bash
   turso db create skillvault-prod
   ```
2. Export your local SQLite database schema and data and push to Turso:
   ```bash
   sqlite3 data/skillvault.db .dump > skillvault-dump.sql
   turso db shell skillvault-prod < skillvault-dump.sql
   ```
3. Retrieve credentials for Netlify:
   ```bash
   turso db show --url skillvault-prod
   turso db tokens create skillvault-prod
   ```

### Option B: Cloudflare D1 (Free Tier)
Generate the chunked SQL migration files from your local database and apply them via Wrangler:
```bash
npx tsx cloudflare/d1/export-sqlite-to-d1.ts
npx wrangler d1 execute skillvault-db --remote --file=cloudflare/d1/schema.sql
# Repeat for each generated cloudflare/d1/seed-export-part-XXX.sql
```

---

## 4. Upload Protected PDFs & Workbooks to Persistent Object Storage

Netlify Functions are stateless and ephemeral (`50 MB` bundle limit), so permanent binary files (`storage/pdfs/` and `storage/SKILLVAULT/GENERAL_DOCUMENTS/`) must live in persistent cloud object storage:

- **Option 1 — Cloudflare R2 (10 GB Free Tier, Zero Egress Fees)**:
  Upload `storage/pdfs/*` (preserving filenames or `PDFs/<Shelf>/<filename>`) and `storage/SKILLVAULT/GENERAL_DOCUMENTS/*` (`GENERAL_DOCUMENTS/<filename>`) to your R2 bucket, and set `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and `S3_REGION=auto` in Netlify.
- **Option 2 — Firebase Storage (`ageless-being-j4cnq.firebasestorage.app`)**:
  > **Manual Action Required**: Firebase Storage is **not yet activated** on `ageless-being-j4cnq.firebasestorage.app` (`404 Not Found`). To use Firebase Storage, open the Firebase Console for project `ageless-being-j4cnq`, click **Storage → Get Started** to provision the bucket, deploy `storage.rules`, and upload the `vault/pdfs/*` and `vault/documents/*` objects.

---

## 5. Netlify Build Settings & Environment Variables

In **Netlify → Site configuration → Build & deploy**:
- **Build command**: `npm run build`
- **Publish directory**: `dist`
- **Functions directory**: `netlify/functions` (declared in `netlify.toml`)

Add these environment variables under **Netlify → Site configuration → Environment variables**:

| Variable | Required | Value / Notes |
| :--- | :---: | :--- |
| `APP_URL` | Yes | Your live Netlify URL, e.g. `https://your-site.netlify.app` |
| `ADMIN_PASSCODE` | Yes | Strong administrator password (min 12+ chars) |
| `SESSION_SECRET` | Yes | 64-char hex secret (`openssl rand -hex 32`) |
| `PAYSTACK_MODE` | Yes | `live` (for production) or `test` |
| `PAYSTACK_PUBLIC_KEY` | Yes | Your Paystack `pk_live_...` (or `pk_test_...`) |
| `PAYSTACK_SECRET_KEY` | Yes | Your Paystack `sk_live_...` (or `sk_test_...`) |
| `GEMINI_API_KEY` | Optional | Google Gemini API key for AI Study Assistant |
| `FIREBASE_PROJECT_ID` | Yes | `ageless-being-j4cnq` |
| `FIREBASE_STORAGE_BUCKET` | Yes | `ageless-being-j4cnq.firebasestorage.app` |
| `TURSO_DATABASE_URL` | Option A | `libsql://<db>.turso.io` |
| `TURSO_AUTH_TOKEN` | Option A | Turso database token |
| `CLOUDFLARE_ACCOUNT_ID` | Option B | Only if using Cloudflare D1 instead of Turso |
| `CLOUDFLARE_D1_DATABASE_ID` | Option B | Only if using Cloudflare D1 instead of Turso |
| `CLOUDFLARE_API_TOKEN` | Option B | Only if using Cloudflare D1 instead of Turso |
| `S3_ENDPOINT` | Storage | R2/S3 endpoint, e.g. `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `S3_BUCKET` | Storage | R2/S3 bucket name |
| `S3_ACCESS_KEY_ID` | Storage | R2/S3 Access Key ID |
| `S3_SECRET_ACCESS_KEY` | Storage | R2/S3 Secret Access Key |
| `S3_REGION` | Storage | `auto` (for R2) or bucket region |

Also add your Netlify domain (e.g. `your-site.netlify.app`) to **Firebase Console → Authentication → Settings → Authorized domains** so Google Sign-In works in production.

---

## 6. Configure Paystack Webhook

In **Paystack Dashboard → Settings → API Keys & Webhooks**, set the Webhook URL to:

```text
https://<your-netlify-domain>/api/payments/paystack/webhook
```
*(SkillVault also supports `/api/paystack/webhook` as an automatic alias.)*

SkillVault verifies every webhook request using `HMAC-SHA512` against your Paystack secret key before unlocking library access or crediting affiliate commissions.

---

## 7. Post-Deployment Verification Checklist

1. `GET https://<your-site>/api/health` returns `200 OK` (`productsPublished: 859`).
2. `GET https://<your-site>/api/documents` returns all `24` Workbooks & Templates.
3. Attempting `GET /api/library/signed-url/<paid-slug>` logged out returns `401`.
4. Reading any of the `735` digital books after sign-in/purchase works directly via DB-backed `digital_content_json`.
5. Downloading PDFs (`745`) or `.docx` workbooks streams securely from R2/S3 or activated Firebase Storage.
6. Paystack Live/Test checkout unlocks access, records commission (`?ref=...`), and verifies via webhook.
