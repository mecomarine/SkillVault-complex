# SkillVault — Cloudflare Pages, GitHub & Firebase Production Deployment Guide

SkillVault supports **dual-runtime operation**:
- **Local / AI Studio Development**: Node.js + Express (`server.ts`) + `node:sqlite` (`data/skillvault.db`) + local Central Document Vault (`storage/SKILLVAULT/`) + Firebase Auth, Cloud Firestore & Firebase Storage.
- **Cloudflare Global Edge Production**:
  - **Cloudflare Pages**: Static React SPA (`dist/` built via `npm run build`).
  - **Cloudflare Pages Functions**: Edge API router (`functions/api/[[path]].ts`) with `nodejs_compat` enabled.
  - **Cloudflare D1**: Serverless SQLite database (`cloudflare/d1/schema.sql`).
  - **Firebase (Primary Cloud Backend)**:
    - **Firebase Authentication**: User & administrator Google Sign-In (`ageless-being-j4cnq`).
    - **Cloud Firestore**: Cloud user library state, catalog mirror, and document metadata (`ai-studio-skillvault-78bbc9a3-7f0d-4eb0-a192-1e8b73fbffdc`).
    - **Firebase Storage**: Primary cloud object storage (`ageless-being-j4cnq.firebasestorage.app`) for PDFs, digital manuscripts, covers, and uploaded documents.

---

## 1. GitHub Repository Setup

`.gitignore` automatically excludes `data/`, `storage/`, `storage_mirrors/`, `.env*` (except `.env.example`), `.wrangler/`, and generated D1 dump files so binaries and secrets never enter GitHub.

```bash
git init
git add .
git commit -m "Prepare SkillVault for Cloudflare Pages, D1, and Firebase"
git branch -M main
git remote add origin https://github.com/<your-org>/skillvault.git
git push -u origin main
```

---

## 2. Create Cloudflare D1 Database & Apply Schema

1. Install dependencies & authenticate Wrangler:
   ```bash
   npm install
   npx wrangler login
   ```
2. Create the D1 database:
   ```bash
   npx wrangler d1 create skillvault-db
   ```
3. Copy the returned `database_id` into `wrangler.toml` under `[[d1_databases]]`.
4. Apply schema:
   ```bash
   npx wrangler d1 execute skillvault-db --remote --file=cloudflare/d1/schema.sql
   ```
5. Export your existing local 800+ book library & records from `data/skillvault.db` and import into D1:
   ```bash
   npx tsx cloudflare/d1/export-sqlite-to-d1.ts
   # Then execute each generated cloudflare/d1/seed-export-part-*.sql file:
   for f in cloudflare/d1/seed-export-part-*.sql; do
     npx wrangler d1 execute skillvault-db --remote --file="$f"
   done
   ```

---

## 3. Firebase Storage & Firestore Setup

1. SkillVault's primary cloud asset bucket is `ageless-being-j4cnq.firebasestorage.app` (configured in `firebase-applet-config.json` and `wrangler.toml`).
2. Assets uploaded via the Admin Dashboard (`PDF Library Management` and `Document Library Management`) mirror to:
   - `vault/pdfs/<slug>.pdf`
   - `vault/documents/<doc_uid>_<filename>`
   - `BOOK_COVERS/<filename>` / `DIGITAL_BOOKS/<slug>.json`
3. Deploy Firestore rules with `firestore.rules` and publish `storage.rules` in **Firebase Console -> Storage -> Rules**.
4. For **Cloudflare Pages Functions**, keep `ADMIN_PASSCODE`, `SESSION_SECRET`, `BACKUP_ENCRYPTION_KEY`, and `PAYSTACK_*_SECRET_KEY` configured in Cloudflare Pages Secrets so Admin authentication, signed Firebase PDF proxy downloads, and Paystack webhooks work on the Edge runtime.

---

## 4. Configure Secrets in Cloudflare Pages Dashboard

Go to **Cloudflare Dashboard -> Workers & Pages -> `skillvault` -> Settings -> Environment Variables**.
Add the following as **Encrypted Secrets** (never put secrets in `wrangler.toml` or `VITE_*` variables):

- `ADMIN_PASSCODE` (strong admin password)
- `SESSION_SECRET` (random 32+ char secret generated via `openssl rand -hex 32`)
- `BACKUP_ENCRYPTION_KEY` (256-bit key generated via `openssl rand -hex 32` for AES-256-GCM encrypted backup archives)
- `PAYSTACK_MODE` (`test` initially, switchable in Admin Settings after adding Live keys)
- `PAYSTACK_TEST_SECRET_KEY` (`sk_test_...`)
- `PAYSTACK_TEST_PUBLIC_KEY` (`pk_test_...`)
- `PAYSTACK_LIVE_SECRET_KEY` (`sk_live_...` — add when launching real transactions)
- `PAYSTACK_LIVE_PUBLIC_KEY` (`pk_live_...` — add when launching real transactions)
- `GEMINI_API_KEY` (optional, for AI Study Assistant)

In your **Paystack Dashboard** (Test and Live tabs):
- Set Webhook URL to: `https://<your-pages-domain>/api/payments/paystack/webhook`

---

## 5. Connect GitHub to Cloudflare Pages

1. Open **Cloudflare Dashboard -> Workers & Pages -> Create -> Pages -> Connect to Git**.
2. Select your GitHub repository (`skillvault`).
3. Configure build settings:
   - **Framework preset**: None / Vite
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
4. Bind **D1 Database** (`DB` -> `skillvault-db`) under **Settings -> Functions -> Bindings**.
5. Trigger deployment. Cloudflare automatically builds `dist/` and deploys `functions/api/[[path]].ts`.

---

## 6. Free-Tier Quotas & Guardrails

SkillVault monitors deployment limits inside **Admin -> Central Vault, ZIP & Backups**:
- **Cloudflare Pages**: 25 MiB max single static asset, 500 builds/month.
- **Cloudflare Workers / Functions**: 100,000 free requests/day, 10 ms CPU time per free invocation.
- **Cloudflare D1**: 5 GB storage per DB (free), 5 million row reads/day. Keep binary PDFs in Firebase Storage / Central Vault (never D1).

---

## 7. Paystack Starter Business Payout Notice

By default, `paystack_transfers_enabled` is locked to `0` (`starter_business` mode). Affiliate payouts are settled manually by the administrator from the SkillVault Admin Dashboard by transferring to the verified 10-digit NUBAN bank account and entering the bank transfer reference before marking as `paid`.
