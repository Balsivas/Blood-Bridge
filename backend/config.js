import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * Loads key=value pairs from a local .env file without overriding existing env vars.
 * @param {string} envPath
 */
export function loadEnvFile(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

/**
 * Builds runtime configuration from environment variables and optional overrides.
 * @param {Record<string, unknown>} [overrides]
 */
export function loadConfig(overrides = {}) {
  loadEnvFile();
  const portRaw = overrides.port ?? process.env.PORT ?? 3000;
  const port = Number.isFinite(Number(portRaw)) ? Number(portRaw) : 3000;
  const dbPathRaw = overrides.dbPath ?? process.env.DB_PATH ?? path.join(ROOT_DIR, 'data', 'bloodbridge.db');
  const dbPath = dbPathRaw === ':memory:' ? ':memory:' : path.resolve(ROOT_DIR, String(dbPathRaw));

  return {
    port,
    host: String(overrides.host ?? process.env.HOST ?? '0.0.0.0'),
    dbPath,
    adminPassSha256: String(
      overrides.adminPassSha256 ||
      process.env.BB_ADMIN_PASS_SHA256 ||
      '6e2599062fdf84029c51bd4893b14973879f8e2c8bb64cb644b24dcf34ce2be5'
    ).toLowerCase(),
    provider: String(overrides.provider ?? process.env.BB_PROVIDER ?? 'inapp').toLowerCase(),
    corsOrigin: String(overrides.corsOrigin ?? process.env.CORS_ORIGIN ?? '*'),
    maxBodyBytes: Number(overrides.maxBodyBytes ?? 15 * 1024 * 1024),
    metaWaToken: process.env.META_WA_TOKEN || '',
    metaWaPhoneId: process.env.META_WA_PHONE_ID || '',
    fast2smsApiKey: process.env.FAST2SMS_API_KEY || '',
    twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || '',
    twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || '',
    twilioFrom: process.env.TWILIO_FROM || '',
    twilioWaFrom: process.env.TWILIO_WA_FROM || '',
  };
}
