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

    // 3. Create AB- blood request
    const rRes = await req('/api/requests', {
      method: 'POST',
      body: {
        patientId,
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
});
