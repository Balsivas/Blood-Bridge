import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { startServer } from './server.js';

const TEST_ADMIN_PASS = 'test-passcode-123';
const TEST_ADMIN_HASH = crypto.createHash('sha256').update(TEST_ADMIN_PASS).digest('hex');

describe('Blood Bridge Backend API', () => {
  let app;
  let baseUrl;

  before(async () => {
    app = await startServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      adminPassSha256: TEST_ADMIN_HASH,
      provider: 'inapp',
    });
    baseUrl = app.url;
  });

  after(async () => {
    await app.close();
  });

  async function req(path, opts = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method: opts.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(opts.headers || {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // non-JSON response (e.g. HTML)
    }
    return { status: res.status, headers: res.headers, text, json };
  }

  it('serves index.html at GET /', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<title>Blood Bridge<\/title>/);
    assert.match(html, /apiStart\(\)/);
  });

  it('reports health and auto-seeded showcase data', async () => {
    const res = await req('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.service, 'blood-bridge-backend');
    assert.ok(res.json.counts.donors >= 25);
    assert.ok(res.json.counts.patients >= 3);
    assert.ok(res.json.counts.requests >= 3);
  });

  it('registers, updates, filters, and deletes a donor with duplicate validation', async () => {
    const createRes = await req('/api/donors', {
      method: 'POST',
      body: {
        name: 'Kiran Kumar',
        phone: '9876543210',
        age: 26,
        gender: 'M',
        group: 'O-',
        weight: 68,
        city: 'Kakinada',
        area: 'Sarpavaram',
      },
    });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.json.donor.phone, '9876543210');
    const donorId = createRes.json.donor.id;

    // Duplicate phone returns 409
    const dupRes = await req('/api/donors', {
      method: 'POST',
      body: {
        name: 'Duplicate',
        phone: '+91 9876543210',
        age: 25,
        weight: 60,
        group: 'O-',
      },
    });
    assert.equal(dupRes.status, 409);

    // Filter by group and eligibility
    const listRes = await req('/api/donors?group=O-&city=Kakinada&eligible=true');
    assert.equal(listRes.status, 200);
    assert.ok(listRes.json.donors.some((d) => d.id === donorId));

    // Toggle availability
    const patchRes = await req(`/api/donors/${donorId}`, {
      method: 'PATCH',
      body: { available: false },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.donor.available, false);

    // Delete donor
    const delRes = await req(`/api/donors/${donorId}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.deleted, true);
  });

  it('runs complete patient -> blood request -> donor accept -> donated -> fulfill lifecycle', async () => {
    // 1. Register donor in Rajahmundry
    const dRes = await req('/api/donors', {
      method: 'POST',
      body: {
        name: 'Sita Donor',
        phone: '9888877771',
        age: 24,
        gender: 'F',
        group: 'AB-',
        weight: 56,
        city: 'Rajahmundry',
      },
    });
    assert.equal(dRes.status, 201);
    const donorId = dRes.json.donor.id;

    // 2. Register patient
    const pRes = await req('/api/patients', {
      method: 'POST',
      body: {
        name: 'Ramesh Attendant',
        phone: '9888877772',
        relation: 'family',
      },
    });
    assert.equal(pRes.status, 201);
    const patientId = pRes.json.patient.id;

    // 3. Create AB- blood request (hospital-verified)
    const rRes = await req('/api/requests', {
      method: 'POST',
      body: {
        patientId,
        hospitalUserId: 'hosp-gsl-rjy',
        pname: 'Lakshmi Devi',
        group: 'AB-',
        units: 1,
        urgency: 'critical',
        hospital: 'GSL Hospital',
        city: 'Rajahmundry',
        reason: 'surgery',
      },
    });
    assert.equal(rRes.status, 201);
    assert.equal(rRes.json.request.hospitalVerified, true);
    const reqId = rRes.json.request.id;
    assert.ok(rRes.json.request.alerted.includes(donorId));

    // 4. Donor accepts request
    const accRes = await req(`/api/requests/${reqId}/respond`, {
      method: 'POST',
      body: { donorId, action: 'accept' },
    });
    assert.equal(accRes.status, 200);
    assert.equal(accRes.json.request.responses[donorId].s, 'accepted');

    // 5. Patient confirms donation (auto-fulfills 1-unit request)
    const donRes = await req(`/api/requests/${reqId}/respond`, {
      method: 'POST',
      body: { donorId, action: 'donated' },
    });
    assert.equal(donRes.status, 200);
    assert.equal(donRes.json.request.status, 'fulfilled');
    assert.equal(donRes.json.request.responses[donorId].s, 'donated');
  });

  it('handles OTP send, wrong-attempt lockout, and successful verification', async () => {
    const phone = '9777766661';
    const sendRes = await req('/api/otp/send', {
      method: 'POST',
      body: { phone, channel: 'whatsapp', role: 'patient', purpose: 'signup' },
    });
    assert.equal(sendRes.status, 200);
    assert.equal(sendRes.json.mode, 'inapp');
    assert.match(sendRes.json.demoOtp, /^\d{6}$/);

    // Wrong OTP attempt
    const wrongOtp = sendRes.json.demoOtp === '000000' ? '111111' : '000000';
    const badRes = await req('/api/otp/verify', {
      method: 'POST',
      body: { phone, otp: wrongOtp },
    });
    assert.equal(badRes.status, 401);

    // Correct OTP succeeds
    const okRes = await req('/api/otp/verify', {
      method: 'POST',
      body: { phone, otp: sendRes.json.demoOtp },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.json.verified, true);
  });

  it('dispatches alerts into outbox and saves contact messages', async () => {
    const alertRes = await req('/api/alerts/send', {
      method: 'POST',
      body: {
        provider: 'inapp',
        channel: 'whatsapp',
        to: '+919000000001',
        text: 'Emergency B+ blood needed at GGH Kakinada',
        requestId: 'req-test',
        donorId: 'donor-test',
      },
    });
    assert.equal(alertRes.status, 200);
    assert.equal(alertRes.json.ok, true);

    const contactRes = await req('/api/contact', {
      method: 'POST',
      body: { name: 'Dr. Rao', from: 'rao@example.com', subject: 'Camp', msg: 'Count us in!' },
    });
    assert.equal(contactRes.status, 201);
    assert.equal(contactRes.json.message.name, 'Dr. Rao');
  });

  it('verifies admin passcode and enforces lockout after 5 failures', async () => {
    const okAdmin = await req('/api/auth/admin-verify', {
      method: 'POST',
      body: { phone: '9515389589', passcode: TEST_ADMIN_PASS },
    });
    assert.equal(okAdmin.status, 200);
    assert.equal(okAdmin.json.admin.role, 'admin');

    // Non-admin phone rejected
    const nonAdmin = await req('/api/auth/admin-verify', {
      method: 'POST',
      body: { phone: '9123456789', passcode: TEST_ADMIN_PASS },
    });
    assert.equal(nonAdmin.status, 403);

    // 5 failed attempts trigger 429 lockout
    for (let i = 0; i < 5; i++) {
      const fail = await req('/api/auth/admin-verify', {
        method: 'POST',
        body: { phone: '9000000999', passcode: 'wrong-pass' },
      });
      assert.equal(fail.status, 401);
    }
    const locked = await req('/api/auth/admin-verify', {
      method: 'POST',
      body: { phone: '9000000999', passcode: TEST_ADMIN_PASS },
    });
    assert.equal(locked.status, 429);
  });

  it('supports report submission, admin adjudication, state sync, and SSE stream', async () => {
    const stateRes = await req('/api/state');
    assert.equal(stateRes.status, 200);
    const openReq = stateRes.json.requests.find((r) => r.status === 'open');
    const donor = stateRes.json.donors[0];

    const repRes = await req('/api/reports', {
      method: 'POST',
      body: {
        kind: 'donor',
        reqId: openReq.id,
        donorId: donor.id,
        by: 'patient',
        byId: openReq.patientId,
        reason: 'noshow',
        note: 'Test report',
      },
    });
    assert.equal(repRes.status, 201);

    const decRes = await req(`/api/reports/${repRes.json.report.id}/decide`, {
      method: 'POST',
      body: { confirmed: false },
    });
    assert.equal(decRes.status, 200);
    assert.equal(decRes.json.report.status, 'dismissed');

    // Verify SSE stream receives ready + state event on sync
    const ac = new AbortController();
    const ssePromise = fetch(`${baseUrl}/api/stream?tab=listener1`, { signal: ac.signal });
    const sseRes = await ssePromise;
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();

    const firstChunk = await reader.read();
    assert.match(decoder.decode(firstChunk.value), /event: ready/);

    const syncRes = await req('/api/sync', {
      method: 'POST',
      headers: { 'X-BB-Tab': 'writer1' },
      body: {
        donors: stateRes.json.donors,
        patients: stateRes.json.patients,
        requests: stateRes.json.requests,
        notes: stateRes.json.notes,
        reports: stateRes.json.reports,
        outbox: stateRes.json.outbox,
        otplog: stateRes.json.otplog,
        msgs: stateRes.json.msgs,
      },
    });
    assert.equal(syncRes.status, 200);

    const secondChunk = await reader.read();
    const eventText = decoder.decode(secondChunk.value);
    assert.match(eventText, /event: state/);
    assert.match(eventText, /"sourceTab":"writer1"/);
    ac.abort();
  });

  it('handles malformed JSON and unknown endpoints cleanly without crashing', async () => {
    const rawRes = await fetch(`${baseUrl}/api/donors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad-json',
    });
    assert.equal(rawRes.status, 400);
    const badJson = await rawRes.json();
    assert.equal(badJson.ok, false);

    const notFound = await req('/api/nonexistent');
    assert.equal(notFound.status, 404);
    assert.equal(notFound.json.ok, false);
  });

  it('returns suited blood groups for a patient requirement via /api/compatibility', async () => {
    const res = await req('/api/compatibility?group=B%2B&component=whole');
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.patientGroup, 'B+');
    assert.deepEqual(res.json.suitedGroups, ['B+', 'B-', 'O+', 'O-']);

    const plasmaRes = await req('/api/compatibility?group=A%2B&component=plasma');
    assert.equal(plasmaRes.status, 200);
    assert.deepEqual(plasmaRes.json.suitedGroups, ['A+', 'A-', 'AB+', 'AB-']);

    const chartRes = await req('/api/compatibility');
    assert.equal(chartRes.status, 200);
    assert.equal(chartRes.json.chart.length, 8);
  });

  it('tracks Male (90d) and Female (120d) cooldown waiting days and blocks accept during cooldown', async () => {
    const daysAgoIso = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

    // Male donor donated 50 days ago -> 90-day rule => 40 waiting days left
    const maleRes = await req('/api/donors', {
      method: 'POST',
      body: {
        name: 'Male Cooldown',
        phone: '9666655501',
        age: 27,
        gender: 'M',
        group: 'O+',
        weight: 66,
        city: 'Kakinada',
        last: daysAgoIso(50),
      },
    });
    assert.equal(maleRes.status, 201);
    const maleId = maleRes.json.donor.id;

    // Female donor donated 100 days ago -> 120-day rule => 20 waiting days left (even though > 90 days!)
    const femaleRes = await req('/api/donors', {
      method: 'POST',
      body: {
        name: 'Female Cooldown',
        phone: '9666655502',
        age: 25,
        gender: 'F',
        group: 'O+',
        weight: 55,
        city: 'Kakinada',
        last: daysAgoIso(100),
      },
    });
    assert.equal(femaleRes.status, 201);
    const femaleId = femaleRes.json.donor.id;

    const mCd = await req(`/api/donors/${maleId}/cooldown`);
    assert.equal(mCd.status, 200);
    assert.equal(mCd.json.cooldown.cooldownDays, 90);
    assert.equal(mCd.json.cooldown.daysSinceLast, 50);
    assert.equal(mCd.json.cooldown.waitingDays, 40);
    assert.equal(mCd.json.cooldown.inCooldown, true);
    assert.equal(mCd.json.rules.maleDays, 90);
    assert.equal(mCd.json.rules.femaleDays, 120);

    const fCd = await req(`/api/donors/${femaleId}/cooldown`);
    assert.equal(fCd.status, 200);
    assert.equal(fCd.json.cooldown.cooldownDays, 120);
    assert.equal(fCd.json.cooldown.daysSinceLast, 100);
    assert.equal(fCd.json.cooldown.waitingDays, 20);
    assert.equal(fCd.json.cooldown.inCooldown, true);

    // Attempting to accept an open O+ request while in cooldown returns 409
    const stateRes = await req('/api/state');
    const pId = stateRes.json.patients[0].id;
    const reqRes = await req('/api/requests', {
      method: 'POST',
      body: {
        patientId: pId,
        hospitalUserId: 'hosp-ggh-kkd',
        pname: 'Cooldown Test Patient',
        group: 'O+',
        units: 1,
        urgency: 'urgent',
        hospital: 'GGH Kakinada',
        city: 'Kakinada',
      },
    });
    assert.equal(reqRes.status, 201);
    assert.deepEqual(reqRes.json.suitedGroups, ['O+', 'O-']);

    const blockedAccept = await req(`/api/requests/${reqRes.json.request.id}/respond`, {
      method: 'POST',
      body: { donorId: femaleId, action: 'accept' },
    });
    assert.equal(blockedAccept.status, 409);
    assert.match(blockedAccept.json.error, /120-day.*20 waiting day/);
  });

  it('ranks donors by cooldown status and gap of days between donations via /api/donors/rankings and /api/match', async () => {
    const daysAgoIso = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

    const dLongGap = await req('/api/donors', {
      method: 'POST',
      body: {
        name: 'Long Gap Donor',
        phone: '9666655511',
        age: 29,
        gender: 'M',
        group: 'AB-',
        weight: 70,
        city: 'Visakhapatnam',
        last: daysAgoIso(210),
      },
    });
    const dRecentElig = await req('/api/donors', {
      method: 'POST',
      body: {
        name: 'Recent Eligible Donor',
        phone: '9666655512',
        age: 29,
        gender: 'M',
        group: 'AB-',
        weight: 70,
        city: 'Visakhapatnam',
        last: daysAgoIso(100),
      },
    });
    const dShortWait = await req('/api/donors', {
      method: 'POST',
      body: {
        name: 'Short Wait Donor',
        phone: '9666655513',
        age: 29,
        gender: 'M',
        group: 'AB-',
        weight: 70,
        city: 'Visakhapatnam',
        last: daysAgoIso(75),
      },
    });
    const dLongWait = await req('/api/donors', {
      method: 'POST',
      body: {
        name: 'Long Wait Donor',
        phone: '9666655514',
        age: 29,
        gender: 'M',
        group: 'AB-',
        weight: 70,
        city: 'Visakhapatnam',
        last: daysAgoIso(15),
      },
    });
    assert.equal(dLongGap.status, 201);
    assert.equal(dRecentElig.status, 201);
    assert.equal(dShortWait.status, 201);
    assert.equal(dLongWait.status, 201);

    const rkRes = await req('/api/donors/rankings?group=AB-&city=Visakhapatnam');
    assert.equal(rkRes.status, 200);
    const ids = rkRes.json.rankings.map((x) => x.donor.id);
    const idxLongGap = ids.indexOf(dLongGap.json.donor.id);
    const idxRecentElig = ids.indexOf(dRecentElig.json.donor.id);
    const idxShortWait = ids.indexOf(dShortWait.json.donor.id);
    const idxLongWait = ids.indexOf(dLongWait.json.donor.id);

    assert.ok(idxLongGap >= 0 && idxRecentElig > idxLongGap);
    assert.ok(idxShortWait > idxRecentElig);
    assert.ok(idxLongWait > idxShortWait);

    const matchRes = await req('/api/match?group=AB-&city=Visakhapatnam&eligible=true&sort=cooldown');
    assert.equal(matchRes.status, 200);
    assert.deepEqual(matchRes.json.suitedGroups, ['AB-', 'A-', 'B-', 'O-']);
    const matchIds = matchRes.json.matches.map((x) => x.donor.id);
    assert.ok(matchIds.includes(dLongGap.json.donor.id));
    assert.ok(!matchIds.includes(dShortWait.json.donor.id));
  });

  it('allows registered blood banks to update stock and returns top 3 nearest blood banks with stock first', async () => {
    const createBank = await req('/api/blood-banks', {
      method: 'POST',
      body: {
        name: 'Care Coastal Blood Bank',
        type: 'Charitable',
        addr: 'Main Road, Kakinada',
        city: 'Kakinada',
        phone: '9000099111',
        inventory: { 'O-': 4, 'O+': 0, 'A-': 2, 'A+': 0, 'B-': 0, 'B+': 0, 'AB-': 0, 'AB+': 0 },
      },
    });
    assert.equal(createBank.status, 201);
    const bankId = createBank.json.bloodBank.id;

    const upd = await req(`/api/blood-banks/${bankId}/stock`, {
      method: 'PATCH',
      body: { inventory: { 'A-': 7, 'B-': 3 } },
    });
    assert.equal(upd.status, 200);
    assert.equal(upd.json.bloodBank.inventory['A-'], 7);
    assert.equal(upd.json.bloodBank.inventory['O-'], 4);

    const search = await req('/api/blood-banks?group=A-&city=Kakinada');
    assert.equal(search.status, 200);
    assert.deepEqual(search.json.suitedGroups, ['A-', 'O-']);
    assert.ok(search.json.nearestWithStock.length >= 1 && search.json.nearestWithStock.length <= 3);
    // Every bank in nearestWithStock must have compatible stock > 0 and be sorted by ascending km
    for (let i = 0; i < search.json.nearestWithStock.length; i += 1) {
      const b = search.json.nearestWithStock[i];
      assert.ok(b.suitedUnits > 0);
      if (i > 0) assert.ok(b.km >= search.json.nearestWithStock[i - 1].km);
    }
    // Top list on bloodBanks places stock-available banks before zero-stock banks
    const firstZeroIdx = search.json.bloodBanks.findIndex((b) => !b.hasAvailableStock);
    if (firstZeroIdx !== -1) {
      for (let i = firstZeroIdx; i < search.json.bloodBanks.length; i += 1) {
        assert.equal(search.json.bloodBanks[i].hasAvailableStock, false);
      }
    }
  });

  it('enforces hospital verification (account or hospital OTP) on /api/requests and blocks unverified requests', async () => {
    const stateRes = await req('/api/state');
    const patientId = stateRes.json.patients[0].id;

    // Unverified request must be rejected with 403
    const blocked = await req('/api/requests', {
      method: 'POST',
      body: {
        patientId,
        pname: 'Unverified Patient',
        group: 'O+',
        units: 1,
        urgency: 'urgent',
        hospital: 'Unknown Clinic',
        city: 'Kakinada',
      },
    });
    assert.equal(blocked.status, 403);
    assert.match(blocked.json.error, /Unverified blood request blocked/i);

    // Registered hospital user flow
    const hospRes = await req('/api/hospitals', {
      method: 'POST',
      body: {
        name: 'Dr. Kavitha Rao',
        hospitalName: 'Trust Med Hospital',
        city: 'Kakinada',
        phone: '9000099222',
        regNo: 'AP-MED-9922',
      },
    });
    assert.equal(hospRes.status, 201);
    const hospitalId = hospRes.json.hospital.id;

    const acctReq = await req('/api/requests', {
      method: 'POST',
      body: {
        hospitalUserId: hospitalId,
        pname: 'Verified Account Patient',
        group: 'B+',
        units: 1,
        urgency: 'urgent',
        hospital: 'Trust Med Hospital',
        city: 'Kakinada',
      },
    });
    assert.equal(acctReq.status, 201);
    assert.equal(acctReq.json.request.hospitalVerified, true);
    assert.equal(acctReq.json.request.verificationMethod, 'hospital_account');
    assert.equal(acctReq.json.request.verifiedHospitalId, hospitalId);

    // Hospital OTP verification flow
    const hospPhone = '9000000201'; // Seeded GGH Kakinada desk phone
    const otpSend = await req('/api/otp/send', {
      method: 'POST',
      body: { phone: hospPhone, channel: 'sms', role: 'hospital', purpose: 'hospital_request' },
    });
    assert.equal(otpSend.status, 200);
    const otpVer = await req('/api/otp/verify', {
      method: 'POST',
      body: { phone: hospPhone, otp: otpSend.json.demoOtp },
    });
    assert.equal(otpVer.status, 200);

    const otpReq = await req('/api/requests', {
      method: 'POST',
      body: {
        patientId,
        hospitalOtpPhone: hospPhone,
        pname: 'OTP Verified Patient',
        group: 'A+',
        units: 2,
        urgency: 'critical',
        hospital: 'GGH Kakinada',
        city: 'Kakinada',
      },
    });
    assert.equal(otpReq.status, 201);
    assert.equal(otpReq.json.request.hospitalVerified, true);
    assert.equal(otpReq.json.request.verificationMethod, 'hospital_otp');
  });

  it('provides district-based e-RaktKosh search metadata and privacy-safe donor/bank map markers', async () => {
    const erRes = await req('/api/eraktkosh?city=Kakinada&group=O-');
    assert.equal(erRes.status, 200);
    assert.equal(erRes.json.state, 'Andhra Pradesh');
    assert.equal(erRes.json.district, 'Kakinada');
    assert.match(erRes.json.stockUrl, /^https:\/\/eraktkosh\.mohfw\.gov\.in/);
    assert.ok(erRes.json.localBloodBanks.length >= 1);

    const dRes = await req('/api/donors', {
      method: 'POST',
      body: {
        name: 'Private Map Donor',
        phone: '9666611199',
        age: 30,
        gender: 'M',
        group: 'O-',
        weight: 72,
        city: 'Kakinada',
        lat: 16.9604,
        lng: 82.2400,
      },
    });
    assert.equal(dRes.status, 201);

    const mapRes = await req('/api/map?group=O-&city=Kakinada');
    assert.equal(mapRes.status, 200);
    assert.equal(mapRes.json.privacyProtected, true);
    assert.equal(mapRes.json.privacyRadiusKm, 1.5);
    assert.ok(mapRes.json.bloodBanks.length >= 1);
    const marker = mapRes.json.donors.find((m) => m.id === dRes.json.donor.id);
    assert.ok(marker);
    // Exact coordinates, phone, and name must NEVER appear in map donor markers
    assert.notEqual(marker.lat, 16.9604);
    assert.notEqual(marker.lng, 82.2400);
    assert.equal(marker.phone, undefined);
    assert.equal(marker.name, undefined);
    assert.equal(marker.approxRadiusKm, 1.5);
  });
});
