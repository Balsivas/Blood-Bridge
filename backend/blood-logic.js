import {
  RADII,
  compatFor,
  digits,
  gapDays,
  getDonorCooldown,
  getSuitedBloodInfo,
  isElig,
  pretty,
  ranked,
  uid,
} from './constants.js';

export const donatedCount = (r) => Object.values(r.responses || {}).filter((x) => x.s === 'donated').length;
export const bankUnits = (r) => Number(r.bank) || 0;
export const onTheWay = (r) =>
  Object.values(r.responses || {}).filter((x) => x.s === 'accepted' || x.s === 'reported').length;
export const receivedUnits = (r) => donatedCount(r) + bankUnits(r);
export const stillNeeded = (r) => Math.max(0, Number(r.units || 1) - receivedUnits(r) - onTheWay(r));
export const isCovered = (r) => r.status === 'open' && stillNeeded(r) === 0;
export const idsWith = (r, st) =>
  Object.keys(r.responses || {})
    .filter((id) => r.responses[id].s === st)
    .sort((a, b) => r.responses[a].t - r.responses[b].t);

export function addNote(db, role, to, text, reqId = null) {
  const note = {
    id: uid(),
    role,
    to,
    text: String(text || '').replace(/\.\./g, '.'),
    reqId,
    t: Date.now(),
    read: false,
  };
  db.saveItem('notes', note);
  return note;
}

export function autoAlertRequest(r, donors, mode = 'exact') {
  r.alerted = Array.isArray(r.alerted) ? r.alerted : [];
  r.responses = r.responses || {};
  const base = ranked(r, donors).filter(
    (x) => isElig(x.d) && !r.alerted.includes(x.d.id) && !r.responses[x.d.id] && (mode === 'exact' ? x.d.group === r.group : true)
  );
  let rad = RADII[RADII.length - 1];
  for (const q of RADII) {
    if (base.filter((x) => x.km <= q).length >= 5) {
      rad = q;
      break;
    }
  }
  r.radius = Math.max(r.radius || 0, rad);
  const since = (d) => (d.last ? Date.now() - new Date(d.last).getTime() : 9e15);
  const pick = base
    .filter((x) => x.km <= rad)
    .sort(
      (a, b) =>
        (a.d.group === r.group ? 0 : 1) - (b.d.group === r.group ? 0 : 1) ||
        (a.d.group === 'O-' && r.group !== 'O-' ? 1 : 0) - (b.d.group === 'O-' && r.group !== 'O-' ? 1 : 0) ||
        a.km - b.km ||
        since(b.d) - since(a.d)
    )
    .slice(0, 5);
  for (const x of pick) {
    r.alerted.push(x.d.id);
  }
  return pick.map((x) => x.d);
}

export function logAlertOutbox(db, donor, req) {
  const channels = [];
  if (donor.whatsappOptIn !== false) channels.push('whatsapp');
  if (donor.smsOptIn !== false) channels.push('sms');
  for (const ch of channels) {
    db.saveItem('outbox', {
      id: uid(),
      t: Date.now(),
      reqId: req.id,
      to: 'donor',
      toId: donor.id,
      name: String(donor.name || '').split(' (')[0],
      phone: '+91' + digits(donor.phone),
      channel: ch,
      dg: donor.group,
      pg: req.group,
      status: 'link-ready',
      text: `Blood Bridge ${String(req.urgency || 'urgent').toUpperCase()}: ${req.units} unit(s) ${pretty(req.group)} needed at ${req.hospital}, ${req.city}.`,
    });
  }
}

export function createBloodRequest(db, patient, payload) {
  const donors = db.getCollection('donors');
  const req = {
    id: uid(),
    patientId: patient.id,
    pname: String(payload.pname || '').trim(),
    page: payload.page != null ? payload.page : '',
    pgender: payload.pgender || 'M',
    group: payload.group,
    reason: payload.reason || 'other',
    reasonDetail: payload.reasonDetail || '',
    component: payload.component || 'whole',
    units: Number(payload.units || 1),
    urgency: payload.urgency || 'urgent',
    requiredBy: payload.requiredBy || '',
    hospital: String(payload.hospital || '').trim(),
    haddr: String(payload.haddr || '').trim(),
    city: payload.city || 'Kakinada',
    pin: String(payload.pin || '').trim(),
    where: payload.where || 'hospital',
    lat: payload.lat ?? null,
    lng: payload.lng ?? null,
    contact: digits(patient.phone),
    attendant: patient.name,
    note: String(payload.note || '').trim(),
    slip: payload.slip || null,
    slipHash: payload.slipHash || null,
    hospitalVerified: true,
    verificationMethod: payload.verificationMethod || 'hospital_otp',
    verifiedHospitalId: payload.verifiedHospitalId || null,
    verifiedHospitalName: payload.verifiedHospitalName || String(payload.hospital || '').trim(),
    verifiedHospitalPhone: payload.verifiedHospitalPhone || '',
    status: 'open',
    created: Date.now(),
    alerted: [],
    responses: {},
    bank: 0,
    stage: 'exact',
  };

  let picked = autoAlertRequest(req, donors, 'exact');
  if (!picked.length) {
    req.stage = 'compatible';
    picked = autoAlertRequest(req, donors, 'all');
  }
  for (const donor of picked) {
    addNote(
      db,
      'donor',
      donor.id,
      `New ${pretty(req.group)} request matched to you at ${req.hospital}, ${req.city} (${req.urgency}). ${req.units} unit${req.units > 1 ? 's' : ''} needed.`,
      req.id
    );
    logAlertOutbox(db, donor, req);
  }

  addNote(
    db,
    'patient',
    patient.id,
    `Request created. ${req.alerted.length} matching donor${req.alerted.length === 1 ? '' : 's'} alerted.`,
    req.id
  );
  const rev = db.saveItem('requests', req);
  const suited = getSuitedBloodInfo(req.group, req.component);
  return {
    request: req,
    alertedDonors: picked.length,
    suitedGroups: suited.suitedGroups,
    suited,
    rev,
  };
}

export function applyRequestAfterChange(db, req, prevCovered, prevStatus) {
  let extra = receivedUnits(req) + onTheWay(req) - req.units;
  if (extra > 0) {
    for (const id of idsWith(req, 'accepted').reverse().slice(0, extra)) {
      req.responses[id] = { s: 'released', t: Date.now() };
      addNote(
        db,
        'donor',
        id,
        `Good news: the ${pretty(req.group)} request at ${req.hospital} already has enough blood. You do not need to go. Thank you for offering!`,
        req.id
      );
    }
  }
  if (req.status === 'open' && receivedUnits(req) >= req.units) {
    req.status = 'fulfilled';
  }
  const waiting = [
    ...idsWith(req, 'accepted'),
    ...idsWith(req, 'backup'),
    ...(req.alerted || []).filter((id) => !req.responses[id]),
  ];
  if (req.status === 'fulfilled' && prevStatus !== 'fulfilled') {
    addNote(
      db,
      'patient',
      req.patientId,
      `All ${req.units} unit${req.units > 1 ? 's' : ''} of ${pretty(req.group)} received at ${req.hospital}. The request is closed and no more donors will be sent.`,
      req.id
    );
    for (const id of waiting) {
      addNote(
        db,
        'donor',
        id,
        `The ${pretty(req.group)} request at ${req.hospital} is fulfilled. Thank you, you do not need to go.`,
        req.id
      );
      if (req.responses[id] && ['accepted', 'backup'].includes(req.responses[id].s)) {
        req.responses[id] = { s: 'released', t: Date.now() };
      }
    }
  } else if (isCovered(req) && !prevCovered) {
    addNote(
      db,
      'patient',
      req.patientId,
      `Your ${pretty(req.group)} request is fully covered: ${receivedUnits(req)} received, ${onTheWay(req)} donor${onTheWay(req) === 1 ? '' : 's'} on the way.`,
      req.id
    );
    for (const id of (req.alerted || []).filter((x) => !req.responses[x])) {
      addNote(
        db,
        'donor',
        id,
        `The ${pretty(req.group)} request at ${req.hospital} now has enough donors. You do not need to go.`,
        req.id
      );
    }
  }
  return db.saveItem('requests', req);
}

export function recordDonorDonation(db, req, donor) {
  const today = new Date().toISOString().slice(0, 10);
  req.responses = req.responses || {};
  req.responses[donor.id] = { s: 'donated', t: Date.now() };
  donor.last = today;
  donor.donations = Array.isArray(donor.donations) ? donor.donations : [];
  donor.donations.push({
    date: today,
    hospital: `${req.hospital}, ${req.city}`,
    reqId: req.id,
    group: donor.group,
    confirmed: true,
    seen: false,
    proof: Boolean((req.proofs && req.proofs[donor.id]) || (req.recv && req.recv[donor.id])),
    certNo: `BB-${today.replace(/-/g, '')}-${uid().slice(0, 4).toUpperCase()}`,
  });
  db.saveItem('donors', donor);
  addNote(
    db,
    'donor',
    donor.id,
    `The patient's family confirmed your donation at ${req.hospital}. Your appreciation certificate is ready. You can donate again in ${gapDays(donor)} days.`,
    req.id
  );
  addNote(
    db,
    'patient',
    req.patientId,
    `Unit received from ${String(donor.name || 'Donor').split(' (')[0]}. ${receivedUnits(req)} of ${req.units} received.`,
    req.id
  );
  return getDonorCooldown(donor);
}

export function checkCompatibility(donorGroup, req) {
  return compatFor(req).includes(donorGroup);
}
