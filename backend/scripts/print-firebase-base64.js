/**
 * Prints FIREBASE_SERVICE_ACCOUNT_BASE64 for Render/Vercel env paste.
 * Usage (from backend/): node scripts/print-firebase-base64.js
 *
 * Prefer setting FIREBASE_SERVICE_ACCOUNT_BASE64 on Render instead of
 * FIREBASE_SERVICE_ACCOUNT_PATH (local file paths do not exist on Render).
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');

function loadRaw() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    return process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  }
  const filePath =
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!filePath) {
    throw new Error('Set FIREBASE_SERVICE_ACCOUNT_PATH or FIREBASE_SERVICE_ACCOUNT_JSON');
  }
  const resolved = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(process.cwd(), filePath);
  return fs.readFileSync(resolved, 'utf8');
}

const raw = loadRaw().trim();
JSON.parse(raw); // validate
const b64 = Buffer.from(raw, 'utf8').toString('base64');
process.stdout.write(`${b64}\n`);
console.error(
  '[ok] Paste the printed value into Render env as FIREBASE_SERVICE_ACCOUNT_BASE64, then redeploy.',
);
