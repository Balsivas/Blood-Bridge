import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildShowcaseSeed } from './seed.js';

const COLLECTIONS = ['donors', 'patients', 'requests', 'notes', 'reports', 'outbox', 'otplog', 'msgs', 'bloodbanks', 'hospitals'];

export class BloodBridgeDB {
  /**
   * @param {string} dbPath
   */
  constructor(dbPath) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.seedIfEmpty();
    this.ensureAuxSeeded();
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS donors (
        id TEXT PRIMARY KEY,
        phone TEXT NOT NULL,
        blood_group TEXT NOT NULL,
        city TEXT NOT NULL,
        available INTEGER NOT NULL DEFAULT 1,
        hold INTEGER NOT NULL DEFAULT 0,
        suspended INTEGER NOT NULL DEFAULT 0,
        created INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_donors_phone ON donors(phone);
      CREATE INDEX IF NOT EXISTS idx_donors_group ON donors(blood_group);

      CREATE TABLE IF NOT EXISTS patients (
        id TEXT PRIMARY KEY,
        phone TEXT NOT NULL,
        created INTEGER NOT NULL,
        suspended INTEGER NOT NULL DEFAULT 0,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_patients_phone ON patients(phone);

      CREATE TABLE IF NOT EXISTS requests (
        id TEXT PRIMARY KEY,
        patient_id TEXT NOT NULL,
        blood_group TEXT NOT NULL,
        urgency TEXT NOT NULL,
        status TEXT NOT NULL,
        city TEXT NOT NULL,
        created INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);
      CREATE INDEX IF NOT EXISTS idx_requests_patient ON requests(patient_id);

      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        recipient_id TEXT NOT NULL,
        req_id TEXT,
        read INTEGER NOT NULL DEFAULT 0,
        created INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_notes_recipient ON notes(role, recipient_id);

      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        req_id TEXT,
        donor_id TEXT,
        status TEXT NOT NULL,
        created INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);

      CREATE TABLE IF NOT EXISTS outbox (
        id TEXT PRIMARY KEY,
        req_id TEXT,
        recipient_id TEXT,
        channel TEXT NOT NULL,
        status TEXT NOT NULL,
        created INTEGER NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS otplog (
        id TEXT PRIMARY KEY,
        phone TEXT NOT NULL,
        role TEXT NOT NULL,
        purpose TEXT NOT NULL,
        channel TEXT NOT NULL,
        event TEXT NOT NULL,
        created INTEGER NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS msgs (
        id TEXT PRIMARY KEY,
        created INTEGER NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS otp_challenges (
        id TEXT PRIMARY KEY,
        phone TEXT NOT NULL,
        role TEXT NOT NULL,
        purpose TEXT NOT NULL,
        channel TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        tries INTEGER NOT NULL DEFAULT 0,
        verified INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_challenges(phone, created_at);

      CREATE TABLE IF NOT EXISTS admin_locks (
        key TEXT PRIMARY KEY,
        fails INTEGER NOT NULL DEFAULT 0,
        locked_until INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS bloodbanks (
        id TEXT PRIMARY KEY,
        city TEXT NOT NULL,
        phone TEXT NOT NULL,
        created INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bloodbanks_city ON bloodbanks(city);

      CREATE TABLE IF NOT EXISTS hospitals (
        id TEXT PRIMARY KEY,
        phone TEXT NOT NULL,
        city TEXT NOT NULL,
        created INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_hospitals_phone ON hospitals(phone);
    `);

    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'rev'").get();
    if (!row) {
      this.db.prepare("INSERT INTO meta (key, value) VALUES ('rev', '1')").run();
    }
  }

  getRev() {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'rev'").get();
    return row ? Number(row.value) : 1;
  }

  bumpRev() {
    const next = this.getRev() + 1;
    this.db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('rev', ?)").run(String(next));
    return next;
  }

  /**
   * Executes a callback inside an IMMEDIATE SQLite transaction.
   * @template T
   * @param {() => T} fn
   * @returns {T}
   */
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  seedIfEmpty() {
    const seeded = this.db.prepare("SELECT value FROM meta WHERE key = 'seeded'").get();
    if (seeded && seeded.value === '1') return false;
    const cnt = this.db.prepare('SELECT COUNT(*) AS c FROM donors').get().c;
    if (cnt > 0) {
      this.db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded', '1')").run();
      return false;
    }
    const seed = buildShowcaseSeed();
    this.replaceAllState(seed, { markSeeded: true });
    return true;
  }

  ensureAuxSeeded() {
    const bbCnt = this.db.prepare('SELECT COUNT(*) AS c FROM bloodbanks').get().c;
    const hpCnt = this.db.prepare('SELECT COUNT(*) AS c FROM hospitals').get().c;
    if (bbCnt > 0 && hpCnt > 0) return;
    const seed = buildShowcaseSeed();
    this.tx(() => {
      if (bbCnt === 0 && Array.isArray(seed.bloodbanks)) {
        for (const item of seed.bloodbanks) this.upsertItem('bloodbanks', item);
      }
      if (hpCnt === 0 && Array.isArray(seed.hospitals)) {
        for (const item of seed.hospitals) this.upsertItem('hospitals', item);
      }
    });
  }

  resetToSeed() {
    const seed = buildShowcaseSeed();
    const rev = this.replaceAllState(seed, { markSeeded: true });
    return { ...seed, rev };
  }

  /**
   * Inserts or updates one row in a collection table.
   * @param {string} col
   * @param {Record<string, any>} item
   */
  upsertItem(col, item) {
    if (!item || item.id == null) return;
    const id = String(item.id);
    const json = JSON.stringify(item);
    switch (col) {
      case 'donors':
        this.db
          .prepare(
            'INSERT OR REPLACE INTO donors (id, phone, blood_group, city, available, hold, suspended, created, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .run(
            id,
            String(item.phone || ''),
            String(item.group || ''),
            String(item.city || ''),
            item.available === false ? 0 : 1,
            item.hold ? 1 : 0,
            item.suspended ? 1 : 0,
            Number(item.created || Date.now()),
            json
          );
        break;
      case 'patients':
        this.db
          .prepare('INSERT OR REPLACE INTO patients (id, phone, created, suspended, data) VALUES (?, ?, ?, ?, ?)')
          .run(id, String(item.phone || ''), Number(item.created || Date.now()), item.suspended ? 1 : 0, json);
        break;
      case 'requests':
        this.db
          .prepare(
            'INSERT OR REPLACE INTO requests (id, patient_id, blood_group, urgency, status, city, created, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .run(
            id,
            String(item.patientId || ''),
            String(item.group || ''),
            String(item.urgency || 'urgent'),
            String(item.status || 'open'),
            String(item.city || ''),
            Number(item.created || Date.now()),
            json
          );
        break;
      case 'notes':
        this.db
          .prepare(
            'INSERT OR REPLACE INTO notes (id, role, recipient_id, req_id, read, created, data) VALUES (?, ?, ?, ?, ?, ?, ?)'
          )
          .run(
            id,
            String(item.role || ''),
            String(item.to || ''),
            item.reqId ? String(item.reqId) : null,
            item.read ? 1 : 0,
            Number(item.t || Date.now()),
            json
          );
        break;
      case 'reports':
        this.db
          .prepare(
            'INSERT OR REPLACE INTO reports (id, kind, req_id, donor_id, status, created, data) VALUES (?, ?, ?, ?, ?, ?, ?)'
          )
          .run(
            id,
            String(item.kind || 'donor'),
            item.reqId ? String(item.reqId) : null,
            item.donorId ? String(item.donorId) : null,
            String(item.status || 'pending'),
            Number(item.t || Date.now()),
            json
          );
        break;
      case 'outbox':
        this.db
          .prepare(
            'INSERT OR REPLACE INTO outbox (id, req_id, recipient_id, channel, status, created, data) VALUES (?, ?, ?, ?, ?, ?, ?)'
          )
          .run(
            id,
            item.reqId ? String(item.reqId) : null,
            item.toId ? String(item.toId) : null,
            String(item.channel || 'whatsapp'),
            String(item.status || 'link-ready'),
            Number(item.t || Date.now()),
            json
          );
        break;
      case 'otplog':
        this.db
          .prepare(
            'INSERT OR REPLACE INTO otplog (id, phone, role, purpose, channel, event, created, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .run(
            id,
            String(item.phone || ''),
            String(item.role || 'user'),
            String(item.purpose || 'login'),
            String(item.channel || 'whatsapp'),
            String(item.event || 'sent'),
            Number(item.t || Date.now()),
            json
          );
        break;
      case 'msgs':
        this.db
          .prepare('INSERT OR REPLACE INTO msgs (id, created, data) VALUES (?, ?, ?)')
          .run(id, Number(item.t || Date.now()), json);
        break;
      case 'bloodbanks':
        this.db
          .prepare('INSERT OR REPLACE INTO bloodbanks (id, city, phone, created, data) VALUES (?, ?, ?, ?, ?)')
          .run(id, String(item.city || ''), String(item.phone || ''), Number(item.updatedAt || Date.now()), json);
        break;
      case 'hospitals':
        this.db
          .prepare('INSERT OR REPLACE INTO hospitals (id, phone, city, created, data) VALUES (?, ?, ?, ?, ?)')
          .run(id, String(item.phone || ''), String(item.city || ''), Number(item.created || Date.now()), json);
        break;
      default:
        break;
    }
  }

  /**
   * Replaces all 8 collection tables atomically and bumps revision.
   * @param {Record<string, any[]>} state
   * @param {{ markSeeded?: boolean }} [opts]
   */
  replaceAllState(state, opts = {}) {
    return this.tx(() => {
      for (const col of COLLECTIONS) {
        if (!Array.isArray(state[col])) continue;
        this.db.prepare(`DELETE FROM ${col}`).run();
        for (const item of state[col]) {
          this.upsertItem(col, item);
        }
      }
      if (opts.markSeeded) {
        this.db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded', '1')").run();
      }
      return this.bumpRev();
    });
  }

  getCollection(col) {
    if (!COLLECTIONS.includes(col)) return [];
    const rows = this.db.prepare(`SELECT data FROM ${col}`).all();
    return rows.map((r) => JSON.parse(r.data));
  }

  getFullState() {
    const out = { rev: this.getRev() };
    for (const col of COLLECTIONS) {
      out[col] = this.getCollection(col);
    }
    return out;
  }

  getById(col, id) {
    if (!COLLECTIONS.includes(col)) return null;
    const row = this.db.prepare(`SELECT data FROM ${col} WHERE id = ?`).get(String(id));
    return row ? JSON.parse(row.data) : null;
  }

  saveItem(col, item) {
    return this.tx(() => {
      this.upsertItem(col, item);
      return this.bumpRev();
    });
  }

  deleteItem(col, id) {
    if (!COLLECTIONS.includes(col)) return { deleted: false, rev: this.getRev() };
    return this.tx(() => {
      const info = this.db.prepare(`DELETE FROM ${col} WHERE id = ?`).run(String(id));
      const rev = info.changes > 0 ? this.bumpRev() : this.getRev();
      return { deleted: info.changes > 0, rev };
    });
  }

  saveOtpChallenge(ch) {
    this.db
      .prepare(
        `INSERT INTO otp_challenges (id, phone, role, purpose, channel, code_hash, expires_at, tries, verified, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
      )
      .run(ch.id, ch.phone, ch.role, ch.purpose, ch.channel, ch.codeHash, ch.expiresAt, ch.createdAt);
  }

  getLatestOtpChallenge(phone) {
    return (
      this.db
        .prepare('SELECT * FROM otp_challenges WHERE phone = ? AND verified = 0 ORDER BY created_at DESC LIMIT 1')
        .get(phone) || null
    );
  }

  incrementOtpTries(id) {
    this.db.prepare('UPDATE otp_challenges SET tries = tries + 1 WHERE id = ?').run(id);
  }

  markOtpVerified(id) {
    this.db.prepare('UPDATE otp_challenges SET verified = 1 WHERE id = ?').run(id);
  }

  hasRecentVerifiedOtp(phone, purpose = null, maxAgeMs = 30 * 60000) {
    const cutoff = Date.now() - maxAgeMs;
    const row = purpose
      ? this.db
          .prepare(
            'SELECT id FROM otp_challenges WHERE phone = ? AND purpose = ? AND verified = 1 AND created_at >= ? ORDER BY created_at DESC LIMIT 1'
          )
          .get(phone, purpose, cutoff)
      : this.db
          .prepare(
            'SELECT id FROM otp_challenges WHERE phone = ? AND verified = 1 AND created_at >= ? ORDER BY created_at DESC LIMIT 1'
          )
          .get(phone, cutoff);
    return Boolean(row);
  }

  getAdminLock(key) {
    return this.db.prepare('SELECT * FROM admin_locks WHERE key = ?').get(key) || { key, fails: 0, locked_until: 0 };
  }

  recordAdminFail(key) {
    const cur = this.getAdminLock(key);
    let fails = (cur.fails || 0) + 1;
    let lockedUntil = 0;
    if (fails >= 5) {
      lockedUntil = Date.now() + 5 * 60000;
      fails = 0;
    }
    this.db
      .prepare('INSERT OR REPLACE INTO admin_locks (key, fails, locked_until) VALUES (?, ?, ?)')
      .run(key, fails, lockedUntil);
    return { fails, lockedUntil };
  }

  resetAdminLock(key) {
    this.db.prepare('DELETE FROM admin_locks WHERE key = ?').run(key);
  }

  close() {
    this.db.close();
  }
}
