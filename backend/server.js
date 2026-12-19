import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, ROOT_DIR } from './config.js';
import {
  ADMIN_MAP,
  COMPONENTS,
  COOLDOWN_RULES,
  DISTRICT_CATALOG,
  GROUPS,
  URGENCIES,
  approxDonorCoords,
  buildEraktkoshInfo,
  coords,
  digits,
  getDonorCooldown,
  getSuitedBloodInfo,
  isElig,
  km,
  maskPh,
  normPhone,
  phoneOk,
  pretty,
  rankBloodBanks,
  rankDonorsByCooldown,
  ranked,
  uid,
} from './constants.js';
import { BloodBridgeDB } from './db.js';
import {
  addNote,
  applyRequestAfterChange,
  checkCompatibility,
  createBloodRequest,
  isCovered,
  recordDonorDonation,
} from './blood-logic.js';
import { dispatchMessage } from './providers.js';
import { SSEHub } from './sse.js';

const COLLECTIONS = [
  'donors',
  'patients',
  'requests',
  'notes',
  'reports',
  'outbox',
  'otplog',
  'msgs',
  'bloodbanks',
  'hospitals',
];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str || '')).digest('hex');
}

function safeHexEqual(a, b) {
  const bufA = Buffer.from(String(a || '').toLowerCase(), 'utf8');
  const bufB = Buffer.from(String(b || '').toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function setSecurityHeaders(res, corsOrigin) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Access-Control-Allow-Origin', corsOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-BB-Tab');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new HttpError(413, 'Request body too large');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'JSON body must be an object');
    }
    return parsed;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'Invalid JSON body');
  }
}

function matchPath(pathname, pattern) {
  const pParts = pathname.split('/').filter(Boolean);
  const tParts = pattern.split('/').filter(Boolean);
  if (pParts.length !== tParts.length) return null;
  const params = {};
  for (let i = 0; i < tParts.length; i++) {
    if (tParts[i].startsWith(':')) {
      params[tParts[i].slice(1)] = decodeURIComponent(pParts[i]);
    } else if (tParts[i] !== pParts[i]) {
      return null;
    }
  }
  return params;
}

/**
 * Creates a fully configured Blood Bridge HTTP server, SQLite database, and SSE hub.
 * @param {Record<string, unknown>} [overrides]
 */
export function createApp(overrides = {}) {
  const config = loadConfig(overrides);
  const db = new BloodBridgeDB(config.dbPath);
  const sse = new SSEHub();
  const indexHtmlPath = path.join(ROOT_DIR, 'index.html');

  const notifySync = (rev, sourceTab = '', reason = 'update') => {
    sse.broadcast({ rev, sourceTab, reason });
  };

  const server = http.createServer(async (req, res) => {
    setSecurityHeaders(res, config.corsOrigin);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method || 'GET';
    const tabId = String(req.headers['x-bb-tab'] || url.searchParams.get('tab') || '');

    try {
      // Serve frontend HTML
      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        if (!fs.existsSync(indexHtmlPath)) {
          throw new HttpError(404, 'index.html not found');
        }
        const html = fs.readFileSync(indexHtmlPath, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        res.end(html);
        return;
      }

      // Health & readiness
      if (method === 'GET' && pathname === '/api/health') {
        const donors = db.getCollection('donors');
        const patients = db.getCollection('patients');
        const requests = db.getCollection('requests');
        const reports = db.getCollection('reports');
        sendJson(res, 200, {
          ok: true,
          service: 'blood-bridge-backend',
          rev: db.getRev(),
          provider: config.provider,
          counts: {
            donors: donors.length,
            eligibleDonors: donors.filter(isElig).length,
            patients: patients.length,
            requests: requests.length,
            openRequests: requests.filter((r) => r.status === 'open').length,
            pendingReports: reports.filter((r) => r.status === 'pending').length,
          },
        });
        return;
      }

      // SSE real-time stream
      if (method === 'GET' && pathname === '/api/stream') {
        sse.add(res, tabId, db.getRev());
        return;
      }

      // Full state snapshot
      if (method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, { ok: true, ...db.getFullState() });
        return;
      }

      // Full state sync from frontend
      if (method === 'POST' && pathname === '/api/sync') {
        const body = await readJsonBody(req, config.maxBodyBytes);
        if (!Array.isArray(body.donors) || !Array.isArray(body.patients) || !Array.isArray(body.requests)) {
          throw new HttpError(400, 'donors, patients, and requests arrays are required');
        }
        const normalized = {};
        for (const col of COLLECTIONS) {
          normalized[col] = Array.isArray(body[col]) ? body[col] : db.getCollection(col);
        }
        const rev = db.replaceAllState(normalized);
        notifySync(rev, tabId, 'sync');
        sendJson(res, 200, { ok: true, rev });
        return;
      }

      // Admin reset sample data
      if (method === 'POST' && pathname === '/api/admin/reset') {
        const state = db.resetToSeed();
        notifySync(state.rev, tabId, 'reset');
        sendJson(res, 200, { ok: true, state });
        return;
      }

      // Admin passcode verification with server-side lockout
      if (method === 'POST' && pathname === '/api/auth/admin-verify') {
        const body = await readJsonBody(req, config.maxBodyBytes);
        const p10 = normPhone(body.phone);
        if (!p10 || !ADMIN_MAP[p10]) {
          throw new HttpError(403, 'This number is not on the admin list.');
        }
        const lockKey = `admin:${p10}`;
        const lock = db.getAdminLock(lockKey);
        if (lock.locked_until && Date.now() < lock.locked_until) {
          const mins = Math.ceil((lock.locked_until - Date.now()) / 60000);
          throw new HttpError(429, `Too many wrong passcodes. Try again in ${mins} min.`);
        }
        const passHash = body.passSha256
          ? String(body.passSha256).toLowerCase()
          : sha256(String(body.passcode || ''));
        if (!passHash || !safeHexEqual(passHash, config.adminPassSha256)) {
          db.recordAdminFail(lockKey);
          throw new HttpError(401, 'Wrong admin passcode.');
        }
        db.resetAdminLock(lockKey);
        const m = ADMIN_MAP[p10];
        sendJson(res, 200, {
          ok: true,
          admin: { role: 'admin', id: `admin-${p10}`, phone: p10, name: m.name, team: m.role },
        });
        return;
      }

      // OTP send (matches window.BB_OTP_CONFIG endpoint contract)
      if (method === 'POST' && pathname === '/api/otp/send') {
        const body = await readJsonBody(req, config.maxBodyBytes);
        const ph = digits(body.phone);
        if (!phoneOk(ph)) {
          throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
        }
        const channel = body.channel === 'sms' ? 'sms' : 'whatsapp';
        const role = String(body.role || 'user');
        const purpose = ['signup', 'hospital_request'].includes(body.purpose) ? body.purpose : 'login';
        const code =
          body.otp && /^\d{6}$/.test(String(body.otp))
            ? String(body.otp)
            : String(crypto.randomInt(100000, 1000000));
        const purposeLabel =
          purpose === 'signup'
            ? 'sign-up'
            : purpose === 'hospital_request'
              ? 'hospital request verification'
              : 'login';
        const text =
          typeof body.text === 'string' && body.text.trim()
            ? body.text.trim()
            : `Blood Bridge Verification: Your 6-digit ${purposeLabel} OTP is ${code}. Valid for 5 minutes. Do not share.`;

        const challengeId = `otp-${uid()}`;
        const now = Date.now();
        db.saveOtpChallenge({
          id: challengeId,
          phone: ph,
          role,
          purpose,
          channel,
          codeHash: sha256(code),
          expiresAt: now + 5 * 60000,
          createdAt: now,
        });

        let delivery;
        try {
          delivery = await dispatchMessage(config, { phone: ph, text, channel, provider: body.provider });
        } catch (err) {
          const revFail = db.saveItem('otplog', {
            id: uid(),
            t: Date.now(),
            phone: maskPh(ph),
            role,
            purpose,
            channel,
            mode: 'live',
            event: 'send failed',
          });
          notifySync(revFail, tabId, 'otplog');
          throw new HttpError(502, err.message || 'OTP delivery failed');
        }

        const rev = db.saveItem('otplog', {
          id: uid(),
          t: Date.now(),
          phone: maskPh(ph),
          role,
          purpose,
          channel,
          mode: delivery.mode,
          event: 'sent',
        });
        notifySync(rev, tabId, 'otplog');

        sendJson(res, 200, {
          ok: true,
          challengeId,
          mode: delivery.mode,
          provider: delivery.provider,
          channel,
          expiresAt: now + 5 * 60000,
          ...(delivery.mode === 'inapp' ? { demoOtp: code } : {}),
        });
        return;
      }

      // OTP verify
      if (method === 'POST' && pathname === '/api/otp/verify') {
        const body = await readJsonBody(req, config.maxBodyBytes);
        const ph = digits(body.phone);
        const otp = String(body.otp || '').trim();
        if (!phoneOk(ph)) throw new HttpError(400, 'Valid 10-digit mobile number required.');
        if (!/^\d{6}$/.test(otp)) throw new HttpError(400, 'Enter all 6 digits.');

        const ch = db.getLatestOtpChallenge(ph);
        if (!ch) throw new HttpError(404, 'No active OTP found. Request a new code.');
        if (Date.now() > ch.expires_at) {
          const revExp = db.saveItem('otplog', {
            id: uid(),
            t: Date.now(),
            phone: maskPh(ph),
            role: ch.role,
            purpose: ch.purpose,
            channel: ch.channel,
            mode: 'inapp',
            event: 'expired',
          });
          notifySync(revExp, tabId, 'otplog');
          throw new HttpError(410, 'This OTP has expired. Tap Resend.');
        }
        if (ch.tries >= 3) {
          throw new HttpError(429, 'Too many wrong attempts. Tap Resend for a new code.');
        }
        if (!safeHexEqual(sha256(otp), ch.code_hash)) {
          db.incrementOtpTries(ch.id);
          const left = Math.max(0, 3 - (ch.tries + 1));
          const revWrong = db.saveItem('otplog', {
            id: uid(),
            t: Date.now(),
            phone: maskPh(ph),
            role: ch.role,
            purpose: ch.purpose,
            channel: ch.channel,
            mode: 'inapp',
            event: left === 0 ? 'locked' : 'wrong code',
          });
          notifySync(revWrong, tabId, 'otplog');
          throw new HttpError(401, `Incorrect OTP. ${left} attempt${left === 1 ? '' : 's'} left.`);
        }

        db.markOtpVerified(ch.id);
        const rev = db.saveItem('otplog', {
          id: uid(),
          t: Date.now(),
          phone: maskPh(ph),
          role: ch.role,
          purpose: ch.purpose,
          channel: ch.channel,
          mode: 'inapp',
          event: 'verified',
        });
        notifySync(rev, tabId, 'otplog');
        sendJson(res, 200, { ok: true, verified: true, phone: ph, role: ch.role, purpose: ch.purpose });
        return;
      }

      // Alert dispatch (matches window.BB_ALERTS endpoint contract)
      if (method === 'POST' && pathname === '/api/alerts/send') {
        const body = await readJsonBody(req, config.maxBodyBytes);
        const ph = digits(body.to || body.phone);
        const text = String(body.text || '').trim();
        if (!phoneOk(ph)) throw new HttpError(400, 'Valid recipient phone is required.');
        if (!text) throw new HttpError(400, 'Alert text is required.');
        const channel = body.channel === 'sms' ? 'sms' : 'whatsapp';

        let delivery;
        let status = 'sent';
        try {
          delivery = await dispatchMessage(config, { phone: ph, text, channel, provider: body.provider });
          status = delivery.status;
        } catch (err) {
          const revFail = db.saveItem('outbox', {
            id: uid(),
            t: Date.now(),
            reqId: body.requestId || null,
            to: 'donor',
            toId: body.donorId || null,
            name: body.name || 'Donor',
            phone: '+91' + ph,
            channel,
            dg: body.dg || '',
            pg: body.pg || '',
            status: 'failed',
            text,
          });
          notifySync(revFail, tabId, 'outbox');
          throw new HttpError(502, err.message || 'Alert delivery failed');
        }

        const entry = {
          id: uid(),
          t: Date.now(),
          reqId: body.requestId || null,
          to: 'donor',
          toId: body.donorId || null,
          name: body.name || 'Donor',
          phone: '+91' + ph,
          channel,
          dg: body.dg || '',
          pg: body.pg || '',
          status,
          text,
        };
        const rev = db.saveItem('outbox', entry);
        notifySync(rev, tabId, 'outbox');
        sendJson(res, 200, { ok: true, id: entry.id, status, mode: delivery.mode, provider: delivery.provider });
        return;
      }

      // Patient blood-group compatibility lookup
      if (method === 'GET' && pathname === '/api/compatibility') {
        const group = url.searchParams.get('group');
        const component = url.searchParams.get('component') || 'whole';
        if (!(component in COMPONENTS)) {
          throw new HttpError(400, 'Invalid component. Use whole, prbc, platelets, or plasma.');
        }
        if (group) {
          if (!GROUPS.includes(group)) {
            throw new HttpError(400, 'Valid blood group is required.');
          }
          sendJson(res, 200, { ok: true, ...getSuitedBloodInfo(group, component) });
          return;
        }
        const chart = GROUPS.map((g) => getSuitedBloodInfo(g, component));
        sendJson(res, 200, {
          ok: true,
          component,
          componentLabel: COMPONENTS[component],
          chart,
        });
        return;
      }

      // Real-time donor matching & rankings for a patient blood requirement
      if (method === 'GET' && pathname === '/api/match') {
        const group = url.searchParams.get('group');
        if (!group || !GROUPS.includes(group)) {
          throw new HttpError(400, 'Valid patient blood group is required.');
        }
        const component = url.searchParams.get('component') || 'whole';
        if (!(component in COMPONENTS)) {
          throw new HttpError(400, 'Invalid component. Use whole, prbc, platelets, or plasma.');
        }
        const city = url.searchParams.get('city') || '';
        const latParam = url.searchParams.get('lat');
        const lngParam = url.searchParams.get('lng');
        const lat = latParam != null && latParam !== '' ? Number(latParam) : null;
        const lng = lngParam != null && lngParam !== '' ? Number(lngParam) : null;
        const eligibleOnly = url.searchParams.get('eligible') !== 'false';
        const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') || 25)));
        const sortBy = url.searchParams.get('sort') === 'cooldown' ? 'cooldown' : 'match';

        const suited = getSuitedBloodInfo(group, component);
        const donors = db.getCollection('donors');
        const reqLike = { group, component, city: city || 'Kakinada', lat, lng };
        const pool =
          sortBy === 'cooldown'
            ? rankDonorsByCooldown(donors, { group, component, city, lat, lng, eligibleOnly })
            : ranked(reqLike, donors)
                .filter((x) => (!city ? true : String(x.d.city).toLowerCase() === city.toLowerCase()))
                .filter((x) => (!eligibleOnly ? true : x.cooldown.eligibleNow));

        const matches = pool.slice(0, limit).map((x, idx) => ({
          rank: idx + 1,
          score: x.s,
          km: x.km != null ? Number(x.km.toFixed(1)) : null,
          exactMatch: x.d.group === group,
          eligibleNow: x.cooldown.eligibleNow,
          cooldown: x.cooldown,
          donor: {
            id: x.d.id,
            name: x.d.name,
            group: x.d.group,
            gender: x.d.gender || 'M',
            city: x.d.city,
            area: x.d.area || '',
            available: x.d.available !== false,
            donationsCount: Array.isArray(x.d.donations) ? x.d.donations.length : 0,
          },
        }));

        sendJson(res, 200, {
          ok: true,
          ...suited,
          rules: { maleDays: COOLDOWN_RULES.M, femaleDays: COOLDOWN_RULES.F, otherDays: COOLDOWN_RULES.O },
          sortBy,
          totalMatches: pool.length,
          matches,
        });
        return;
      }

      // Donor rankings by cooldown / gap of days between donations
      if (method === 'GET' && pathname === '/api/donors/rankings') {
        const group = url.searchParams.get('group') || '';
        const component = url.searchParams.get('component') || 'whole';
        const city = url.searchParams.get('city') || '';
        const eligibleOnly = url.searchParams.get('eligible') === 'true' || url.searchParams.get('eligible') === '1';
        if (group && !GROUPS.includes(group)) {
          throw new HttpError(400, 'Valid blood group is required.');
        }
        if (!(component in COMPONENTS)) {
          throw new HttpError(400, 'Invalid component. Use whole, prbc, platelets, or plasma.');
        }
        const donors = db.getCollection('donors');
        const rankedList = rankDonorsByCooldown(donors, {
          group: group || undefined,
          component,
          city: city || undefined,
          eligibleOnly,
        });
        const rankings = rankedList.map((x) => ({
          rank: x.rank,
          score: x.s,
          km: x.km != null ? Number(x.km.toFixed(1)) : null,
          cooldown: x.cooldown,
          donor: {
            id: x.d.id,
            name: x.d.name,
            group: x.d.group,
            gender: x.d.gender || 'M',
            city: x.d.city,
            area: x.d.area || '',
            available: x.d.available !== false,
            last: x.d.last || '',
            donationsCount: Array.isArray(x.d.donations) ? x.d.donations.length : 0,
          },
        }));
        sendJson(res, 200, {
          ok: true,
          rules: { maleDays: COOLDOWN_RULES.M, femaleDays: COOLDOWN_RULES.F, otherDays: COOLDOWN_RULES.O },
          ...(group ? getSuitedBloodInfo(group, component) : {}),
          count: rankings.length,
          rankings,
        });
        return;
      }

      // Donors CRUD
      if (method === 'GET' && pathname === '/api/donors') {
        let list = db.getCollection('donors');
        const group = url.searchParams.get('group');
        const city = url.searchParams.get('city');
        const eligible = url.searchParams.get('eligible');
        if (group) list = list.filter((d) => d.group === group);
        if (city) list = list.filter((d) => String(d.city).toLowerCase() === city.toLowerCase());
        if (eligible === 'true' || eligible === '1') list = list.filter(isElig);
        const enriched = list.map((d) => ({ ...d, cooldown: getDonorCooldown(d) }));
        sendJson(res, 200, {
          ok: true,
          rules: { maleDays: COOLDOWN_RULES.M, femaleDays: COOLDOWN_RULES.F, otherDays: COOLDOWN_RULES.O },
          donors: enriched,
          count: enriched.length,
        });
        return;
      }

      let params = matchPath(pathname, '/api/donors/:id/cooldown');
      if (params && method === 'GET') {
        const donor = db.getById('donors', params.id);
        if (!donor) throw new HttpError(404, 'Donor not found');
        const cooldown = getDonorCooldown(donor);
        sendJson(res, 200, {
          ok: true,
          donorId: donor.id,
          name: donor.name,
          group: donor.group,
          available: donor.available !== false,
          eligibleNow: cooldown.eligibleNow,
          rules: { maleDays: COOLDOWN_RULES.M, femaleDays: COOLDOWN_RULES.F, otherDays: COOLDOWN_RULES.O },
          cooldown,
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/donors') {
        const body = await readJsonBody(req, config.maxBodyBytes);
        const name = String(body.name || '').trim();
        const phone = digits(body.phone);
        const age = Number(body.age);
        const weight = Number(body.weight);
        if (!name) throw new HttpError(400, 'Enter your full name.');
        if (!phoneOk(phone)) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
        if (!GROUPS.includes(body.group)) throw new HttpError(400, 'Valid blood group is required.');
        if (!(age >= 18 && age <= 65)) throw new HttpError(400, 'Donors must be 18 to 65 years old.');
        if (!(weight >= 45)) throw new HttpError(400, 'Minimum weight to donate is 45 kg.');
        const existing = db.getCollection('donors').find((d) => digits(d.phone) === phone);
        if (existing) throw new HttpError(409, 'This number is already registered as a donor.');

        const donor = {
          id: body.id ? String(body.id) : uid(),
          name,
          phone,
          email: String(body.email || '').trim(),
          age,
          gender: ['M', 'F', 'O'].includes(body.gender) ? body.gender : 'M',
          group: body.group,
          weight,
          city: String(body.city || 'Kakinada').trim(),
          area: String(body.area || '').trim(),
          pin: String(body.pin || '').trim(),
          lat: body.lat ?? null,
          lng: body.lng ?? null,
          last: String(body.last || ''),
          available: body.available !== false,
          smsOptIn: body.smsOptIn !== false,
          whatsappOptIn: body.whatsappOptIn !== false,
          verified: true,
          donations: body.last ? [{ date: String(body.last), hospital: 'Earlier donation' }] : [],
          created: Date.now(),
        };
        const rev = db.saveItem('donors', donor);
        notifySync(rev, tabId, 'donors');
        sendJson(res, 201, { ok: true, donor, rev });
        return;
      }

      params = matchPath(pathname, '/api/donors/:id');
      if (params && method === 'PATCH') {
        const donor = db.getById('donors', params.id);
        if (!donor) throw new HttpError(404, 'Donor not found');
        const body = await readJsonBody(req, config.maxBodyBytes);
        for (const key of ['available', 'smsOptIn', 'whatsappOptIn', 'lat', 'lng', 'area', 'city', 'pin']) {
          if (key in body) donor[key] = body[key];
        }
        const rev = db.saveItem('donors', donor);
        notifySync(rev, tabId, 'donors');
        sendJson(res, 200, { ok: true, donor, rev });
        return;
      }

      if (params && method === 'DELETE') {
        const resDel = db.deleteItem('donors', params.id);
        if (!resDel.deleted) throw new HttpError(404, 'Donor not found');
        notifySync(resDel.rev, tabId, 'donors');
        sendJson(res, 200, { ok: true, deleted: true, rev: resDel.rev });
        return;
      }

      // Patients
      if (method === 'GET' && pathname === '/api/patients') {
        const patients = db.getCollection('patients');
        sendJson(res, 200, { ok: true, patients, count: patients.length });
        return;
      }

      if (method === 'POST' && pathname === '/api/patients') {
        const body = await readJsonBody(req, config.maxBodyBytes);
        const name = String(body.name || '').trim();
        const phone = digits(body.phone);
        if (!name) throw new HttpError(400, 'Enter your full name.');
        if (!phoneOk(phone)) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
        if (db.getCollection('patients').some((p) => digits(p.phone) === phone)) {
          throw new HttpError(409, 'This number already has a patient account.');
        }
        const patient = {
          id: body.id ? String(body.id) : uid(),
          name,
          phone,
          alt: body.alt ? digits(body.alt) : '',
          relation: String(body.relation || 'family'),
          verified: true,
          created: Date.now(),
        };
        const rev = db.saveItem('patients', patient);
        notifySync(rev, tabId, 'patients');
        sendJson(res, 201, { ok: true, patient, rev });
        return;
      }

      // Registered Blood Banks & Nearest Blood Bank Stock
      if (method === 'GET' && pathname === '/api/blood-banks') {
        const group = url.searchParams.get('group') || '';
        const component = url.searchParams.get('component') || 'whole';
        const city = url.searchParams.get('city') || '';
        const latParam = url.searchParams.get('lat');
        const lngParam = url.searchParams.get('lng');
        const lat = latParam != null && latParam !== '' ? Number(latParam) : null;
        const lng = lngParam != null && lngParam !== '' ? Number(lngParam) : null;
        if (group && !GROUPS.includes(group)) {
          throw new HttpError(400, 'Valid blood group is required.');
        }
        if (!(component in COMPONENTS)) {
          throw new HttpError(400, 'Invalid component. Use whole, prbc, platelets, or plasma.');
        }
        const banks = db.getCollection('bloodbanks');
        const rankedBanks = rankBloodBanks(banks, { group, component, city, lat, lng });
        sendJson(res, 200, {
          ok: true,
          group: group || null,
          component,
          suitedGroups: rankedBanks.suitedGroups,
          nearestWithStock: rankedBanks.nearestWithStock,
          bloodBanks: rankedBanks.bloodBanks,
          count: rankedBanks.bloodBanks.length,
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/blood-banks') {
        const body = await readJsonBody(req, config.maxBodyBytes);
        const name = String(body.name || '').trim();
        const phone = digits(body.phone);
        const city = String(body.city || '').trim();
        if (!name) throw new HttpError(400, 'Blood bank name is required.');
        if (!city) throw new HttpError(400, 'City is required.');
        if (!phoneOk(phone)) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
        if (db.getCollection('bloodbanks').some((b) => digits(b.phone) === phone)) {
          throw new HttpError(409, 'This number is already registered for a blood bank.');
        }
        const inventory = {};
        for (const g of GROUPS) {
          inventory[g] = Math.max(0, Math.min(500, Math.floor(Number(body.inventory?.[g]) || 0)));
        }
        const c = coords({ city, lat: body.lat, lng: body.lng });
        const bank = {
          id: body.id ? String(body.id) : `bb-${uid()}`,
          name,
          type: String(body.type || 'Blood Bank').trim(),
          addr: String(body.addr || city).trim(),
          city,
          district: String(body.district || city).trim(),
          state: String(body.state || 'Andhra Pradesh').trim(),
          lat: body.lat != null && body.lat !== '' ? Number(body.lat) : c[0],
          lng: body.lng != null && body.lng !== '' ? Number(body.lng) : c[1],
          phone,
          phones: [[phone, phone]],
          partner: true,
          verified: true,
          inventory,
          updatedAt: Date.now(),
        };
        const rev = db.saveItem('bloodbanks', bank);
        notifySync(rev, tabId, 'bloodbanks');
        sendJson(res, 201, { ok: true, bloodBank: bank, rev });
        return;
      }

      params = matchPath(pathname, '/api/blood-banks/:id/stock');
      if (params && method === 'PATCH') {
        const bank = db.getById('bloodbanks', params.id);
        if (!bank) throw new HttpError(404, 'Blood bank not found.');
        const body = await readJsonBody(req, config.maxBodyBytes);
        if (!body.inventory || typeof body.inventory !== 'object' || Array.isArray(body.inventory)) {
          throw new HttpError(400, 'inventory object is required.');
        }
        const nextInv = { ...(bank.inventory || {}) };
        for (const g of GROUPS) {
          if (g in body.inventory) {
            const val = Number(body.inventory[g]);
            if (!Number.isFinite(val) || val < 0 || val > 500) {
              throw new HttpError(400, `Invalid quantity for ${g}. Must be between 0 and 500.`);
            }
            nextInv[g] = Math.floor(val);
          } else if (!(g in nextInv)) {
            nextInv[g] = 0;
          }
        }
        bank.inventory = nextInv;
        bank.updatedAt = Date.now();
        const rev = db.saveItem('bloodbanks', bank);
        notifySync(rev, tabId, 'bloodbanks');
        sendJson(res, 200, { ok: true, bloodBank: bank, rev });
        return;
      }

      // Registered Hospitals
      if (method === 'GET' && pathname === '/api/hospitals') {
        const hospitals = db.getCollection('hospitals');
        sendJson(res, 200, { ok: true, hospitals, count: hospitals.length });
        return;
      }

      if (method === 'POST' && pathname === '/api/hospitals') {
        const body = await readJsonBody(req, config.maxBodyBytes);
        const name = String(body.name || '').trim();
        const hospitalName = String(body.hospitalName || '').trim();
        const city = String(body.city || '').trim();
        const phone = digits(body.phone);
        if (!name || !hospitalName || !city) {
          throw new HttpError(400, 'Staff name, hospital name, and city are required.');
        }
        if (!phoneOk(phone)) throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
        if (db.getCollection('hospitals').some((h) => digits(h.phone) === phone)) {
          throw new HttpError(409, 'This number is already registered for a hospital.');
        }
        const hospital = {
          id: body.id ? String(body.id) : `hosp-${uid()}`,
          name,
          hospitalName,
          city,
          addr: String(body.addr || city).trim(),
          phone,
          regNo: String(body.regNo || '').trim(),
          verified: true,
          created: Date.now(),
        };
        const rev = db.saveItem('hospitals', hospital);
        notifySync(rev, tabId, 'hospitals');
        sendJson(res, 201, { ok: true, hospital, rev });
        return;
      }

      // e-RaktKosh district-based official stock lookup
      if (method === 'GET' && pathname === '/api/eraktkosh') {
        const city = url.searchParams.get('city') || '';
        const district = url.searchParams.get('district') || '';
        const state = url.searchParams.get('state') || '';
        const group = url.searchParams.get('group') || '';
        if (group && !GROUPS.includes(group)) {
          throw new HttpError(400, 'Valid blood group is required.');
        }
        const info = buildEraktkoshInfo({ state, district, city, group });
        const banks = db.getCollection('bloodbanks');
        const districtBanks = rankBloodBanks(
          banks.filter(
            (b) =>
              String(b.district || b.city).toLowerCase() === info.district.toLowerCase() ||
              String(b.city || '').toLowerCase() === info.district.toLowerCase() ||
              (city && String(b.city || '').toLowerCase() === city.toLowerCase())
          ),
          { group, city: city || info.district }
        );
        sendJson(res, 200, {
          ok: true,
          ...info,
          catalog: DISTRICT_CATALOG,
          localBloodBanks: districtBanks.bloodBanks,
        });
        return;
      }

      // Privacy-safe Donor & Blood Bank interactive map payload
      if (method === 'GET' && pathname === '/api/map') {
        const group = url.searchParams.get('group') || '';
        const component = url.searchParams.get('component') || 'whole';
        const city = url.searchParams.get('city') || '';
        const latParam = url.searchParams.get('lat');
        const lngParam = url.searchParams.get('lng');
        const lat = latParam != null && latParam !== '' ? Number(latParam) : null;
        const lng = lngParam != null && lngParam !== '' ? Number(lngParam) : null;
        if (group && !GROUPS.includes(group)) {
          throw new HttpError(400, 'Valid blood group is required.');
        }
        const suited = group ? getSuitedBloodInfo(group, component).suitedGroups : GROUPS.slice();
        const donors = db
          .getCollection('donors')
          .filter((d) => !d.suspended && !d.hold)
          .filter((d) => (!group ? true : suited.includes(d.group)))
          .filter((d) => (!city ? true : String(d.city).toLowerCase() === city.toLowerCase()))
          .map((d) => {
            const approx = approxDonorCoords(d);
            const cd = getDonorCooldown(d);
            return {
              id: d.id,
              group: d.group,
              city: d.city,
              approximateZone: `${d.city} (~${approx.approxRadiusKm} km privacy zone)`,
              lat: approx.lat,
              lng: approx.lng,
              approxRadiusKm: approx.approxRadiusKm,
              eligibleNow: cd.eligibleNow,
              waitingDays: cd.waitingDays,
              cooldownDays: cd.cooldownDays,
            };
          });
        const rankedBanks = rankBloodBanks(db.getCollection('bloodbanks'), {
          group,
          component,
          city,
          lat,
          lng,
        });
        const center = coords({ city: city || 'Kakinada', lat, lng });
        sendJson(res, 200, {
          ok: true,
          center: { lat: center[0], lng: center[1] },
          privacyProtected: true,
          privacyRadiusKm: 1.5,
          suitedGroups: suited,
          donors,
          bloodBanks: rankedBanks.bloodBanks,
        });
        return;
      }

      // Blood requests
      if (method === 'GET' && pathname === '/api/requests') {
        let requests = db.getCollection('requests');
        const status = url.searchParams.get('status');
        const patientId = url.searchParams.get('patientId');
        if (status) requests = requests.filter((r) => r.status === status);
        if (patientId) requests = requests.filter((r) => r.patientId === patientId);
        requests.sort((a, b) => (b.created || 0) - (a.created || 0));
        sendJson(res, 200, { ok: true, requests, count: requests.length });
        return;
      }

      if (method === 'POST' && pathname === '/api/requests') {
        const body = await readJsonBody(req, config.maxBodyBytes);
        const hospitalUser = body.hospitalUserId ? db.getById('hospitals', body.hospitalUserId) : null;
        let patient = body.patientId ? db.getById('patients', body.patientId) : null;
        if (!patient && hospitalUser && hospitalUser.verified) {
          patient = { id: hospitalUser.id, name: hospitalUser.name, phone: hospitalUser.phone };
        }
        if (!patient) throw new HttpError(404, 'Patient account not found.');
        if (patient.suspended) throw new HttpError(403, 'Patient account is paused.');
        if (!String(body.pname || '').trim()) throw new HttpError(400, 'Enter the patient name.');
        if (!GROUPS.includes(body.group)) throw new HttpError(400, 'Valid blood group is required.');
        const units = Number(body.units);
        if (!(units >= 1 && units <= 10)) throw new HttpError(400, 'Units must be between 1 and 10.');
        if (!String(body.hospital || '').trim()) throw new HttpError(400, 'Enter the hospital name.');
        if (body.urgency && !URGENCIES.includes(body.urgency)) throw new HttpError(400, 'Invalid urgency value.');

        let verificationMethod = '';
        let verifiedHospitalId = null;
        let verifiedHospitalName = String(body.hospital || '').trim();
        let verifiedHospitalPhone = '';

        if (hospitalUser && hospitalUser.verified) {
          verificationMethod = 'hospital_account';
          verifiedHospitalId = hospitalUser.id;
          verifiedHospitalName = hospitalUser.hospitalName || verifiedHospitalName;
          verifiedHospitalPhone = maskPh(hospitalUser.phone);
        } else {
          const hPh = digits(body.hospitalOtpPhone || '');
          if (phoneOk(hPh) && db.hasRecentVerifiedOtp(hPh, 'hospital_request')) {
            verificationMethod = 'hospital_otp';
            verifiedHospitalPhone = maskPh(hPh);
          }
        }

        if (!verificationMethod) {
          throw new HttpError(
            403,
            'Unverified blood request blocked: verify via a registered hospital user or hospital-linked OTP.'
          );
        }

        const created = createBloodRequest(db, patient, {
          ...body,
          verificationMethod,
          verifiedHospitalId,
          verifiedHospitalName,
          verifiedHospitalPhone,
        });
        notifySync(created.rev, tabId, 'requests');
        sendJson(res, 201, { ok: true, ...created });
        return;
      }

      params = matchPath(pathname, '/api/requests/:id/matches');
      if (params && method === 'GET') {
        const reqDoc = db.getById('requests', params.id);
        if (!reqDoc) throw new HttpError(404, 'Blood request not found.');
        const suited = getSuitedBloodInfo(reqDoc.group, reqDoc.component || 'whole');
        const donors = db.getCollection('donors');
        const matches = ranked(reqDoc, donors).map((x) => ({
          rank: x.rank,
          score: x.s,
          km: Number(x.km.toFixed(1)),
          exactMatch: x.d.group === reqDoc.group,
          eligibleNow: x.cooldown.eligibleNow,
          cooldown: x.cooldown,
          responseStatus: (reqDoc.responses || {})[x.d.id]?.s || null,
          alerted: Array.isArray(reqDoc.alerted) && reqDoc.alerted.includes(x.d.id),
          donor: {
            id: x.d.id,
            name: x.d.name,
            group: x.d.group,
            gender: x.d.gender || 'M',
            city: x.d.city,
            area: x.d.area || '',
            available: x.d.available !== false,
            donationsCount: Array.isArray(x.d.donations) ? x.d.donations.length : 0,
          },
        }));
        sendJson(res, 200, {
          ok: true,
          requestId: reqDoc.id,
          ...suited,
          rules: { maleDays: COOLDOWN_RULES.M, femaleDays: COOLDOWN_RULES.F, otherDays: COOLDOWN_RULES.O },
          count: matches.length,
          matches,
        });
        return;
      }

      params = matchPath(pathname, '/api/requests/:id/respond');
      if (params && method === 'POST') {
        const reqDoc = db.getById('requests', params.id);
        if (!reqDoc) throw new HttpError(404, 'Blood request not found.');
        const body = await readJsonBody(req, config.maxBodyBytes);
        const donor = db.getById('donors', body.donorId);
        if (!donor) throw new HttpError(404, 'Donor account not found.');
        const action = String(body.action || '');
        if (!['accept', 'decline', 'backup', 'withdraw', 'donated'].includes(action)) {
          throw new HttpError(400, 'Invalid action. Use accept, decline, backup, withdraw, or donated.');
        }

        const prevCovered = isCovered(reqDoc);
        const prevStatus = reqDoc.status;
        reqDoc.responses = reqDoc.responses || {};
        let cooldown = getDonorCooldown(donor);

        if (action === 'accept') {
          if (donor.suspended || donor.hold) throw new HttpError(403, 'Donor account is paused or under review.');
          if (!checkCompatibility(donor.group, reqDoc)) {
            throw new HttpError(400, `Donor group ${donor.group} is not compatible with ${reqDoc.group}.`);
          }
          if (cooldown.inCooldown) {
            throw new HttpError(
              409,
              `Donor is in ${cooldown.cooldownDays}-day (${cooldown.genderLabel}) cooldown. ${cooldown.waitingDays} waiting day(s) remaining (eligible from ${cooldown.nextEligibleDate}).`
            );
          }
          if (reqDoc.status !== 'open' || prevCovered) {
            throw new HttpError(409, 'This request already has enough donors or is closed.');
          }
          reqDoc.responses[donor.id] = { s: 'accepted', t: Date.now() };
          donor.acc = (donor.acc || 0) + 1;
          db.saveItem('donors', donor);
          addNote(
            db,
            'patient',
            reqDoc.patientId,
            `${String(donor.name).split(' (')[0]} (${pretty(donor.group)}) accepted and is coming.`,
            reqDoc.id
          );
        } else if (action === 'backup') {
          reqDoc.responses[donor.id] = { s: 'backup', t: Date.now() };
          addNote(
            db,
            'patient',
            reqDoc.patientId,
            `${String(donor.name).split(' (')[0]} (${pretty(donor.group)}) joined as a backup donor.`,
            reqDoc.id
          );
        } else if (action === 'decline' || action === 'withdraw') {
          reqDoc.responses[donor.id] = { s: 'declined', t: Date.now() };
          if (action === 'withdraw') {
            donor.wd = (donor.wd || 0) + 1;
            db.saveItem('donors', donor);
            addNote(db, 'patient', reqDoc.patientId, `${String(donor.name).split(' (')[0]} can't make it.`, reqDoc.id);
          }
        } else if (action === 'donated') {
          cooldown = recordDonorDonation(db, reqDoc, donor);
        }

        const rev = applyRequestAfterChange(db, reqDoc, prevCovered, prevStatus);
        notifySync(rev, tabId, 'requests');
        sendJson(res, 200, { ok: true, request: reqDoc, cooldown, rev });
        return;
      }

      params = matchPath(pathname, '/api/requests/:id/fulfill');
      if (params && method === 'POST') {
        const reqDoc = db.getById('requests', params.id);
        if (!reqDoc) throw new HttpError(404, 'Blood request not found.');
        const prevCovered = isCovered(reqDoc);
        const prevStatus = reqDoc.status;
        reqDoc.status = 'fulfilled';
        const rev = applyRequestAfterChange(db, reqDoc, prevCovered, prevStatus);
        notifySync(rev, tabId, 'requests');
        sendJson(res, 200, { ok: true, request: reqDoc, rev });
        return;
      }

      params = matchPath(pathname, '/api/requests/:id/cancel');
      if (params && method === 'POST') {
        const reqDoc = db.getById('requests', params.id);
        if (!reqDoc) throw new HttpError(404, 'Blood request not found.');
        reqDoc.status = 'cancelled';
        const rev = db.saveItem('requests', reqDoc);
        notifySync(rev, tabId, 'requests');
        sendJson(res, 200, { ok: true, request: reqDoc, rev });
        return;
      }

      // Reports
      if (method === 'GET' && pathname === '/api/reports') {
        const reports = db.getCollection('reports').sort((a, b) => (b.t || 0) - (a.t || 0));
        sendJson(res, 200, { ok: true, reports, count: reports.length });
        return;
      }

      if (method === 'POST' && pathname === '/api/reports') {
        const body = await readJsonBody(req, config.maxBodyBytes);
        const kind = body.kind === 'request' ? 'request' : 'donor';
        const reqDoc = db.getById('requests', body.reqId);
        if (!reqDoc) throw new HttpError(404, 'Request not found.');
        const report = {
          id: uid(),
          kind,
          reqId: reqDoc.id,
          donorId: body.donorId || null,
          by: body.by || 'patient',
          byId: body.byId || '',
          reason: String(body.reason || 'other'),
          note: String(body.note || '').trim(),
          img: body.img || null,
          t: Date.now(),
          status: 'pending',
        };
        if (kind === 'donor' && body.donorId) {
          const donor = db.getById('donors', body.donorId);
          if (donor) {
            donor.hold = true;
            db.saveItem('donors', donor);
          }
        } else if (kind === 'request') {
          reqDoc.flagged = true;
          db.saveItem('requests', reqDoc);
        }
        const rev = db.saveItem('reports', report);
        notifySync(rev, tabId, 'reports');
        sendJson(res, 201, { ok: true, report, rev });
        return;
      }

      params = matchPath(pathname, '/api/reports/:id/decide');
      if (params && method === 'POST') {
        const report = db.getById('reports', params.id);
        if (!report) throw new HttpError(404, 'Report not found.');
        if (report.status !== 'pending') throw new HttpError(409, 'Report already decided.');
        const body = await readJsonBody(req, config.maxBodyBytes);
        const confirmed = Boolean(body.confirmed);
        report.status = confirmed ? 'confirmed' : 'dismissed';
        report.decided = Date.now();
        const reqDoc = report.reqId ? db.getById('requests', report.reqId) : null;

        if (report.kind === 'donor' && report.donorId) {
          const donor = db.getById('donors', report.donorId);
          if (donor) {
            const otherPending = db
              .getCollection('reports')
              .some((q) => q.id !== report.id && q.status === 'pending' && q.kind === 'donor' && q.donorId === donor.id);
            donor.hold = otherPending;
            if (confirmed) {
              donor.strikes = (donor.strikes || 0) + 1;
              if (donor.strikes >= 2) {
                donor.suspended = true;
                donor.available = false;
              }
            }
            db.saveItem('donors', donor);
          }
        } else if (reqDoc) {
          if (confirmed) {
            reqDoc.status = 'cancelled';
            reqDoc.removed = true;
          }
          reqDoc.flagged = false;
          db.saveItem('requests', reqDoc);
        }

        const rev = db.saveItem('reports', report);
        notifySync(rev, tabId, 'reports');
        sendJson(res, 200, { ok: true, report, rev });
        return;
      }

      // Contact form
      if (method === 'POST' && pathname === '/api/contact') {
        const body = await readJsonBody(req, config.maxBodyBytes);
        const name = String(body.name || '').trim();
        const msg = String(body.msg || '').trim();
        if (!name || !msg) throw new HttpError(400, 'Please write your name and message.');
        const entry = {
          id: uid(),
          name,
          from: String(body.from || '').trim(),
          subject: String(body.subject || '').trim(),
          msg,
          t: Date.now(),
        };
        const rev = db.saveItem('msgs', entry);
        notifySync(rev, tabId, 'msgs');
        sendJson(res, 201, { ok: true, message: entry, rev });
        return;
      }

      if (pathname.startsWith('/api/')) {
        throw new HttpError(404, 'API endpoint not found');
      }

      throw new HttpError(404, 'Not found');
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { ok: false, error: err.message });
        return;
      }
      console.error('[blood-bridge-backend] Error:', err);
      sendJson(res, 500, { ok: false, error: 'Internal server error' });
    }
  });

  const close = () =>
    new Promise((resolve) => {
      sse.closeAll();
      server.close(() => {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      });
    });

  return { server, db, sse, config, close };
}

export async function startServer(overrides = {}) {
  const app = createApp(overrides);
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(app.config.port, app.config.host, () => {
      app.server.removeListener('error', reject);
      resolve();
    });
  });
  const addr = app.server.address();
  const port = typeof addr === 'object' && addr ? addr.port : app.config.port;
  return { ...app, port, url: `http://${app.config.host}:${port}` };
}

// Run when executed directly (`node backend/server.js`)
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startServer()
    .then((app) => {
      console.log(`Blood Bridge backend running at ${app.url}`);
      console.log(`SQLite database: ${app.config.dbPath}`);
      const shutdown = async () => {
        console.log('\nShutting down Blood Bridge backend...');
        await app.close();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Failed to start Blood Bridge backend:', err);
      process.exit(1);
    });
}
