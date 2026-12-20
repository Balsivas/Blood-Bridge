import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { GROUPS, daysAgo, rankDonorsByCooldown, ranked } from './constants.js';
import { startServer } from './server.js';

const PERF_CITIES = ['Kakinada', 'Rajahmundry', 'Peddapuram', 'Samalkot', 'Surampalem', 'Amalapuram', 'Visakhapatnam'];

/**
 * Generates synthetic donor records distributed across blood groups, genders, cooldown states, and cities.
 * @param {number} count
 */
export function generateSyntheticDonors(count = 1000) {
  const donors = new Array(count);
  for (let i = 0; i < count; i++) {
    const gender = i % 3 === 0 ? 'F' : i % 10 === 9 ? 'O' : 'M';
    const cooldownDays = gender === 'F' ? 120 : 90;
    // Mix eligible donors (never donated or past cooldown) and some currently in cooldown
    const inCooldown = i % 5 === 4;
    const last =
      i % 4 === 0
        ? ''
        : inCooldown
          ? daysAgo((i % (cooldownDays - 5)) + 2)
          : daysAgo(cooldownDays + 10 + (i % 240));
    const city = PERF_CITIES[i % PERF_CITIES.length];
    donors[i] = {
      id: `perf-d-${i}`,
      name: `Perf Donor ${i}`,
      phone: String(9100000000 + i),
      age: 20 + (i % 40),
      gender,
      group: GROUPS[i % GROUPS.length],
      weight: 55 + (i % 25),
      city,
      area: `Zone ${i % 20}`,
      available: i % 12 !== 0,
      smsOptIn: true,
      whatsappOptIn: true,
      last,
      donations: last ? [{ date: last, hospital: `${city} Camp` }] : [],
      created: Date.now() - i * 1000,
    };
  }
  return donors;
}

/**
 * Runs 1,000-donor matching and end-to-end notification generation/delivery benchmarks.
 * @param {number} [donorCount]
 */
export async function runPerfBenchmark(donorCount = 1000) {
  const donors = generateSyntheticDonors(donorCount);
  const reqSample = { group: 'O+', component: 'whole', city: 'Kakinada' };

  const tRankStart = performance.now();
  const rankedMatches = ranked(reqSample, donors);
  const rankedMatchMs = performance.now() - tRankStart;

  const tCooldownStart = performance.now();
  const cooldownRanked = rankDonorsByCooldown(donors, { group: 'O+', city: 'Kakinada', eligibleOnly: true });
  const cooldownRankMs = performance.now() - tCooldownStart;

  const app = await startServer({ port: 0, host: '127.0.0.1', dbPath: ':memory:', provider: 'inapp' });
  try {
    app.db.tx(() => {
      app.db.db.prepare('DELETE FROM donors').run();
      for (const d of donors) {
        app.db.upsertItem('donors', d);
      }
    });

    const totalDbDonors = app.db.getCollection('donors').length;

    const tApiMatchStart = performance.now();
    const matchRes = await fetch(`${app.url}/api/match?group=O%2B&city=Kakinada&eligible=true&limit=25`);
    const matchJson = await matchRes.json();
    const apiMatchMs = performance.now() - tApiMatchStart;

    const ac = new AbortController();
    const sseRes = await fetch(`${app.url}/api/stream?tab=perf-listener`, { signal: ac.signal });
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    await reader.read(); // consume initial `event: ready`

    const patients = app.db.getCollection('patients');
    const patientId = patients[0].id;

    const tNotifyStart = performance.now();
    const reqRes = await fetch(`${app.url}/api/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-BB-Tab': 'perf-requester' },
      body: JSON.stringify({
        patientId,
        hospitalUserId: 'hosp-ggh-kkd',
        pname: 'Perf Test Patient',
        group: 'O+',
        units: 2,
        urgency: 'critical',
        hospital: 'Government General Hospital (GGH), Kakinada',
        city: 'Kakinada',
      }),
    });
    const reqJson = await reqRes.json();

    let sseEventText = '';
    while (!sseEventText.includes('event: state')) {
      const chunk = await reader.read();
      if (chunk.done) break;
      sseEventText += decoder.decode(chunk.value);
    }
    const notifyDeliveryMs = performance.now() - tNotifyStart;
    ac.abort();

    const notesCount = app.db
      .getCollection('notes')
      .filter((n) => n.reqId === reqJson.request?.id).length;
    const outboxCount = app.db
      .getCollection('outbox')
      .filter((o) => o.reqId === reqJson.request?.id).length;

    return {
      donorCount: totalDbDonors,
      rankedMatchCount: rankedMatches.length,
      cooldownRankCount: cooldownRanked.length,
      rankedMatchMs: Number(rankedMatchMs.toFixed(2)),
      cooldownRankMs: Number(cooldownRankMs.toFixed(2)),
      apiMatchStatus: matchRes.status,
      apiMatchReturned: matchJson.matches?.length || 0,
      apiMatchTotalPool: matchJson.totalMatches || 0,
      apiMatchMs: Number(apiMatchMs.toFixed(2)),
      requestStatus: reqRes.status,
      alertedDonors: reqJson.alertedDonors || 0,
      notesGenerated: notesCount,
      outboxAlertsGenerated: outboxCount,
      sseDelivered: sseEventText.includes('event: state'),
      notifyDeliveryMs: Number(notifyDeliveryMs.toFixed(2)),
      passed:
        totalDbDonors === donorCount &&
        rankedMatchMs < 1000 &&
        cooldownRankMs < 1000 &&
        apiMatchMs < 1000 &&
        notifyDeliveryMs < 10000 &&
        sseEventText.includes('event: state'),
    };
  } finally {
    await app.close();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runPerfBenchmark(1000)
    .then((res) => {
      console.log(JSON.stringify(res, null, 2));
      if (!res.passed) {
        console.error('Performance thresholds exceeded.');
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('Benchmark error:', err);
      process.exit(1);
    });
}
