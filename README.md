# Grader Backend (TypeScript)

This backend connects student repos and grader workflows.

## 🚀 Setup

1. Clone this repo
2. Copy `.env.example` to `.env` and fill in values:
   - `APP_ID` (GitHub App ID)
   - `APP_PRIVATE_KEY` (your .pem contents)
   - `GRADER_OWNER` (e.g. Avnish-Alves)
   - `GRADER_REPO` (grader-repo-with-harness)
   - `WEBHOOK_SECRET` (GitHub webhook secret)
   - `BACKEND_TOKEN` (shared secret for callback)
3. Install dependencies:
   ```bash
   npm install
   ```
4. Run dev server:
   ```bash
   npm run dev
   ```
5. Expose with ngrok for GitHub webhooks:
   ```bash
   ngrok http 3000
   ```

## 📡 Endpoints

- `POST /webhook` → Receives push events from student repo, triggers grader workflow.
- `POST /grade-callback` → Receives results.json from grader workflow.

## 🗂 Structure

```
grader-backend-ts/
 ├─ src/server.ts
 ├─ package.json
 ├─ tsconfig.json
 ├─ .env.example
 └─ README.md
```
