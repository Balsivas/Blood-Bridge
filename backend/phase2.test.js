import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { applyRequestAfterChange, checkCompatibility, createBloodRequest, recordDonorDonation } from './blood-logic.js';
import { loadConfig, loadEnvFile } from './config.js';
import { approxDonorCoords, daysAgo, getDonorCooldown, resolveDistrictForCity } from './constants.js';
import { runPerfBenchmark } from './perf.js';
import { dispatchMessage } from './providers.js';
import { startServer } from './server.js';
import { SSEHub } from './sse.js';

describe('Blood Bridge Phase-2 Tests: Integration, Performance & Coverage', () => {
  let app;
  let baseUrl;

  before(async () => {
    app = await startServer({
      port: 0,
      host: '127.0.0.1',
      dbPath: ':memory:',
      provider: 'inapp',
    });
    baseUrl = app.url;
  });

  after(async () => {
    await app.close();
  });

  async function api(route, opts = {}) {
    const res = await fetch(`${baseUrl}${route}`, {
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
      // ignore non-JSON
    }
    return { status: res.status, json, text };
  }

  it('meets performance targets: 1,000 donors matched in <1s and notifications delivered in <10s', async () => {
    const result = await runPerfBenchmark(1000);
    assert.equal(result.donorCount, 1000);
    assert.equal(result.apiMatchStatus, 200);
    assert.equal(result.requestStatus, 201);
    assert.equal(result.sseDelivered, true);
    assert.ok(result.alertedDonors > 0, 'Expected compatible donors to be alerted');
    assert.ok(result.notesGenerated >= 2, 'Expected donor & patient notifications');
    assert.ok(result.outboxAlertsGenerated > 0, 'Expected outbox alert entries');
    assert.ok(result.rankedMatchMs < 1000, `rankedMatchMs (${result.rankedMatchMs}ms) must be < 1000ms`);
    assert.ok(result.cooldownRankMs < 1000, `cooldownRankMs (${result.cooldownRankMs}ms) must be < 1000ms`);
    assert.ok(result.apiMatchMs < 1000, `apiMatchMs (${result.apiMatchMs}ms) must be < 1000ms`);
    assert.ok(result.notifyDeliveryMs < 10000, `notifyDeliveryMs (${result.notifyDeliveryMs}ms) must be < 10000ms`);
  });

  it('E2E integration: patient submits request -> system searches eligible donors -> matches displayed -> notifications generated & pushed', async () => {
    // 1. Register an eligible donor and a cooldown donor in Surampalem
    const eligRes = await api('/api/donors', {
      method: 'POST',
      body: {
        name: 'E2E Eligible Donor',
        phone: '9777711101',
        age: 28,
        gender: 'M',
        group: 'B+',
        weight: 68,
        city: 'Surampalem',
        last: daysAgo(130),
      },
    });
    assert.equal(eligRes.status, 201);
    const eligDonorId = eligRes.json.donor.id;

    const cdRes = await api('/api/donors', {
      method: 'POST',
      body: {
        name: 'E2E Cooldown Donor',
        phone: '9777711102',
        age: 26,
        gender: 'F',
        group: 'B+',
        weight: 56,
        city: 'Surampalem',
        last: daysAgo(30),
      },
    });
    assert.equal(cdRes.status, 201);
    const cdDonorId = cdRes.json.donor.id;

    const pRes = await api('/api/patients', {
      method: 'POST',
      body: { name: 'E2E Patient Attendant', phone: '9777711103', relation: 'sister' },
    });
    assert.equal(pRes.status, 201);
    const patientId = pRes.json.patient.id;

    // 2. Attach live SSE listener for real-time notification push
    const ac = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/stream?tab=e2e-client`, { signal: ac.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    const readyChunk = await reader.read();
    assert.match(decoder.decode(readyChunk.value), /event: ready/);

    // 3. Verify hospital OTP and submit blood request as patient
    const hospPhone = '9000000201';
    const otpSend = await api('/api/otp/send', {
      method: 'POST',
      body: { phone: hospPhone, channel: 'whatsapp', role: 'hospital', purpose: 'hospital_request' },
    });
    assert.equal(otpSend.status, 200);
    const otpVerify = await api('/api/otp/verify', {
      method: 'POST',
      body: { phone: hospPhone, otp: otpSend.json.demoOtp },
    });
    assert.equal(otpVerify.status, 200);

    const submitRes = await api('/api/requests', {
      method: 'POST',
      headers: { 'X-BB-Tab': 'patient-tab' },
      body: {
        patientId,
        hospitalOtpPhone: hospPhone,
        pname: 'E2E Emergency Patient',
        group: 'B+',
        component: 'whole',
        units: 1,
        urgency: 'critical',
        hospital: 'Aditya Emergency Hospital',
        city: 'Surampalem',
      },
    });
    assert.equal(submitRes.status, 201);
    const reqId = submitRes.json.request.id;
    assert.deepEqual(submitRes.json.suitedGroups, ['B+', 'B-', 'O+', 'O-']);

    // 4. System searches for eligible compatible donors & returns ranked matches for UI display
    const searchRes = await api('/api/match?group=B%2B&city=Surampalem&eligible=true');
    assert.equal(searchRes.status, 200);
    const searchIds = searchRes.json.matches.map((m) => m.donor.id);
    assert.ok(searchIds.includes(eligDonorId), 'Eligible donor should be displayed in matches');
    assert.ok(!searchIds.includes(cdDonorId), 'Cooldown donor should be excluded when eligible=true');

    const reqMatchesRes = await api(`/api/requests/${reqId}/matches`);
    assert.equal(reqMatchesRes.status, 200);
    assert.ok(reqMatchesRes.json.matches.some((m) => m.donor.id === eligDonorId && m.eligibleNow === true));

    // 5. Notifications are generated (notes + outbox) and delivered over SSE stream
    const stateRes = await api('/api/state');
    assert.equal(stateRes.status, 200);
    const donorNotes = stateRes.json.notes.filter((n) => n.role === 'donor' && n.reqId === reqId);
    const patientNotes = stateRes.json.notes.filter((n) => n.role === 'patient' && n.reqId === reqId && n.to === patientId);
    const outboxLogs = stateRes.json.outbox.filter((o) => o.reqId === reqId);
    assert.ok(donorNotes.length >= 1, 'Donor notification should be generated');
    assert.ok(patientNotes.length >= 1, 'Patient confirmation notification should be generated');
    assert.ok(outboxLogs.length >= 1, 'Outbox delivery notification should be generated');

    let sseText = '';
    while (!sseText.includes('"reason":"requests"')) {
      const stateChunk = await reader.read();
      if (stateChunk.done) break;
      sseText += decoder.decode(stateChunk.value);
    }
    assert.match(sseText, /event: state/);
    assert.match(sseText, /"reason":"requests"/);
    ac.abort();
  });

  it('covers blood-logic compatibility fallback, excess donor release, and donation gaps', () => {
    assert.equal(checkCompatibility('O-', { group: 'AB+', component: 'whole' }), true);
    assert.equal(checkCompatibility('AB+', { group: 'O-', component: 'whole' }), false);

    const cdOther = getDonorCooldown({
      gender: 'O',
      last: daysAgo(15),
      donations: [{ date: daysAgo(220) }, { date: daysAgo(110) }, { date: daysAgo(15) }],
    });
    assert.equal(cdOther.cooldownDays, 90);
    assert.equal(cdOther.genderLabel, 'Other');
    assert.equal(cdOther.waitingDays, 75);
    assert.equal(cdOther.lastGapDays, 95);
    assert.equal(cdOther.avgGapDays, 103);

    const district = resolveDistrictForCity('Surampalem');
    assert.equal(district.district, 'Kakinada');
    const approx = approxDonorCoords({ id: 'sample-approx', city: 'Kakinada' });
    assert.equal(approx.approxRadiusKm, 1.5);

    // Fallback from 'exact' to 'all' (compatible) when no exact group donor exists locally
    const fakeSaved = [];
    const mockDb = {
      getCollection: (c) => (c === 'donors' ? [{ id: 'd-compat', name: 'O Neg', phone: '9888811111', gender: 'M', group: 'O-', city: 'Kakinada', available: true }] : []),
      saveItem: (col, item) => {
        fakeSaved.push({ col, item });
        return fakeSaved.length;
      },
    };
    const out = createBloodRequest(mockDb, { id: 'p-x', name: 'Test', phone: '9888822222' }, {
      pname: 'Fallback Patient',
      group: 'AB-',
      units: 1,
      hospital: 'City Hospital',
      city: 'Kakinada',
    });
    assert.equal(out.request.stage, 'compatible');
    assert.equal(out.alertedDonors, 1);

    // Releasing excess accepted donors when blood bank units cover remaining need
    const reqObj = {
      id: 'r-release',
      patientId: 'p-x',
      group: 'O+',
      units: 1,
      bank: 1,
      hospital: 'City Hospital',
      status: 'open',
      alerted: ['d1', 'd2'],
      responses: { d1: { s: 'accepted', t: 100 }, d2: { s: 'accepted', t: 200 } },
    };
    applyRequestAfterChange(mockDb, reqObj, false, 'open');
    assert.equal(reqObj.status, 'fulfilled');
    assert.equal(reqObj.responses.d1.s, 'released');

    // recordDonorDonation directly
    const dObj = { id: 'd-rec', name: 'Rec Donor', group: 'O+', gender: 'F', donations: [] };
    const nextCd = recordDonorDonation(mockDb, reqObj, dObj);
    assert.equal(nextCd.cooldownDays, 120);
    assert.equal(dObj.donations.length, 1);
  });

  it('exercises route validation, respond actions, cancel, and strike suspension paths', async () => {
    const state = await api('/api/state');
    const patientId = state.json.patients[0].id;
    const hospId = state.json.hospitals[0].id;

    // Invalid params across query endpoints return 400
    assert.equal((await api('/api/compatibility?group=Z+')).status, 400);
    assert.equal((await api('/api/compatibility?group=O+&component=bad')).status, 400);
    assert.equal((await api('/api/match?group=BAD')).status, 400);
    assert.equal((await api('/api/match?group=O%2B&component=bad')).status, 400);
    assert.equal((await api('/api/donors/rankings?group=BAD')).status, 400);
    assert.equal((await api('/api/donors/rankings?component=bad')).status, 400);
    assert.equal((await api('/api/donors/nonexistent/cooldown')).status, 404);
    assert.equal((await api('/api/blood-banks?group=BAD')).status, 400);
    assert.equal((await api('/api/blood-banks?component=bad')).status, 400);
    assert.equal((await api('/api/eraktkosh?group=BAD')).status, 400);
    assert.equal((await api('/api/map?group=BAD')).status, 400);

    // Blood bank stock error paths
    const badBankStock = await api('/api/blood-banks/bb-missing/stock', { method: 'PATCH', body: { inventory: { 'O+': 1 } } });
    assert.equal(badBankStock.status, 404);
    const firstBankId = state.json.bloodbanks[0].id;
    assert.equal((await api(`/api/blood-banks/${firstBankId}/stock`, { method: 'PATCH', body: {} })).status, 400);
    assert.equal((await api(`/api/blood-banks/${firstBankId}/stock`, { method: 'PATCH', body: { inventory: { 'O+': 999 } } })).status, 400);

    // Create donor and test respond backup, withdraw, decline, invalid group, cancel
    const dRes = await api('/api/donors', {
      method: 'POST',
      body: { name: 'Action Donor', phone: '9777722201', age: 30, gender: 'M', group: 'O-', weight: 70, city: 'Kakinada' },
    });
    assert.equal(dRes.status, 201);
    const did = dRes.json.donor.id;

    const rRes = await api('/api/requests', {
      method: 'POST',
      body: { patientId, hospitalUserId: hospId, pname: 'Action Patient', group: 'B-', units: 1, urgency: 'urgent', hospital: 'GGH', city: 'Kakinada' },
    });
    assert.equal(rRes.status, 201);
    const rid = rRes.json.request.id;

    assert.equal((await api(`/api/requests/${rid}/respond`, { method: 'POST', body: { donorId: did, action: 'backup' } })).status, 200);
    assert.equal((await api(`/api/requests/${rid}/respond`, { method: 'POST', body: { donorId: did, action: 'withdraw' } })).status, 200);
    assert.equal((await api(`/api/requests/${rid}/respond`, { method: 'POST', body: { donorId: did, action: 'decline' } })).status, 200);
    assert.equal((await api(`/api/requests/${rid}/respond`, { method: 'POST', body: { donorId: did, action: 'invalid' } })).status, 400);
    assert.equal((await api(`/api/requests/${rid}/cancel`, { method: 'POST', body: {} })).status, 200);

    // Two confirmed donor reports suspend the donor
    for (let i = 0; i < 2; i++) {
      const rep = await api('/api/reports', {
        method: 'POST',
        body: { kind: 'donor', reqId: rid, donorId: did, by: 'patient', byId: patientId, reason: 'noshow' },
      });
      assert.equal(rep.status, 201);
      const dec = await api(`/api/reports/${rep.json.report.id}/decide`, { method: 'POST', body: { confirmed: true } });
      assert.equal(dec.status, 200);
    }
    const postSuspend = await api(`/api/donors/${did}/cooldown`);
    assert.equal(postSuspend.status, 200);
    assert.equal(postSuspend.json.eligibleNow, false);
  });

  it('covers dispatchMessage providers, config .env loader, and SSEHub closeAll cleanly', async () => {
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => '{}' });
      const metaOk = await dispatchMessage(
        { provider: 'meta', metaWaToken: 'tok', metaWaPhoneId: 'pid' },
        { phone: '9876543210', text: 'OTP 123456', channel: 'whatsapp' }
      );
      assert.equal(metaOk.mode, 'live');
      assert.equal(metaOk.provider, 'meta');

      const f2sOk = await dispatchMessage(
        { provider: 'fast2sms', fast2smsApiKey: 'key' },
        { phone: '9876543210', text: 'OTP 123456', channel: 'sms' }
      );
      assert.equal(f2sOk.provider, 'fast2sms');

      const twOk = await dispatchMessage(
        { provider: 'twilio', twilioAccountSid: 'AC1', twilioAuthToken: 'sec', twilioFrom: '+15005550006', twilioWaFrom: 'whatsapp:+14155238886' },
        { phone: '+919876543210', text: 'OTP 123456', channel: 'whatsapp' }
      );
      assert.equal(twOk.provider, 'twilio');

      globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => 'unauthorized' });
      await assert.rejects(() => dispatchMessage({ provider: 'meta', metaWaToken: 't', metaWaPhoneId: 'p' }, { phone: '9876543210', text: 'hi' }));
      await assert.rejects(() => dispatchMessage({ provider: 'fast2sms', fast2smsApiKey: 'k' }, { phone: '9876543210', text: 'hi', channel: 'sms' }));
      await assert.rejects(
        () => dispatchMessage({ provider: 'twilio', twilioAccountSid: 'AC', twilioAuthToken: 't', twilioFrom: '+1' }, { phone: '9876543210', text: 'hi', channel: 'sms' })
      );
    } finally {
      globalThis.fetch = origFetch;
    }

    // Config loader reads key=value pairs without crashing on comments/quotes
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-cfg-'));
    try {
      const envFile = path.join(tmpDir, '.env');
      fs.writeFileSync(envFile, '# comment\nBB_TEST_SAMPLE="inapp"\n');
      loadEnvFile(envFile);
      assert.equal(process.env.BB_TEST_SAMPLE, 'inapp');
      delete process.env.BB_TEST_SAMPLE;
      const cfg = loadConfig({ dbPath: ':memory:', port: 0 });
      assert.equal(cfg.port, 0);
      assert.equal(cfg.dbPath, ':memory:');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // SSEHub handles mock client add/broadcast/closeAll
    const hub = new SSEHub();
    const written = [];
    let closed = false;
    const mockRes = {
      writeHead: () => {},
      write: (s) => written.push(s),
      on: () => {},
      end: () => {
        closed = true;
      },
    };
    hub.add(mockRes, 't1', 5);
    hub.broadcast({ rev: 6, sourceTab: 't2', reason: 'test' });
    hub.closeAll();
    assert.equal(closed, true);
    assert.ok(written.some((s) => s.includes('event: ready')));
    assert.ok(written.some((s) => s.includes('event: state')));
  });
});
