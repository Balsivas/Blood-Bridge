import { CITY, DAY, RADII, daysAgo, isElig, km, maskPh, pretty, ranked, uid, coords } from './constants.js';

function autoAlertSeed(r, donors, mode) {
  const base = ranked(r, donors).filter(
    (x) => isElig(x.d) && !r.alerted.includes(x.d.id) && !(r.responses || {})[x.d.id] && (mode === 'exact' ? x.d.group === r.group : true)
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
  pick.forEach((x) => r.alerted.push(x.d.id));
  return pick.map((x) => x.d.id);
}

/**
 * Generates the initial showcase dataset matching the Blood Bridge frontend schema.
 */
export function buildShowcaseSeed() {
  const jit = () => (Math.random() - 0.5) * 0.03;
  const mkDonor = (name, phone, age, gender, group, city, area, weight, lastDays, available) => {
    const c = CITY[city];
    return {
      id: uid(),
      name,
      phone,
      age,
      gender,
      group,
      city,
      area,
      weight,
      last: lastDays == null ? '' : daysAgo(lastDays),
      available,
      lat: +(c[0] + jit()).toFixed(5),
      lng: +(c[1] + jit()).toFixed(5),
      verified: true,
      donations: lastDays == null ? [] : [{ date: daysAgo(lastDays), hospital: 'Voluntary blood camp', confirmed: true, seen: true }],
      created: Date.now() - Math.floor(Math.random() * 60) * DAY,
      sample: true,
    };
  };

  const donors = [
    mkDonor('Ravi Kumar', '9000000001', 24, 'M', 'O+', 'Kakinada', 'Jagannaickpur', 68, 140, true),
    mkDonor('Sravani P.', '9000000002', 22, 'F', 'B+', 'Surampalem', 'Aditya Nagar', 54, 200, true),
    mkDonor('Kiran T.', '9000000003', 31, 'M', 'A+', 'Kakinada', 'Sarpavaram', 72, 40, true),
    mkDonor('Meena D.', '9000000004', 27, 'F', 'O-', 'Peddapuram', 'Main Road', 56, null, true),
    mkDonor('Arjun V.', '9000000005', 19, 'M', 'B+', 'Samalkot', 'Station Road', 61, 95, true),
    mkDonor('Lakshmi N.', '9000000006', 35, 'F', 'AB+', 'Rajahmundry', 'Danavaipeta', 60, 300, true),
    mkDonor('Teja S.', '9000000007', 21, 'M', 'O+', 'Surampalem', 'Gandepalli', 66, null, true),
    mkDonor('Harsha M.', '9000000008', 29, 'M', 'A-', 'Kakinada', 'Ramanayyapeta', 75, 180, false),
    mkDonor('Divya R.', '9000000009', 23, 'F', 'B-', 'Kakinada', 'Bhanugudi', 52, 130, true),
    mkDonor('Naveen G.', '9000000010', 40, 'M', 'AB-', 'Amalapuram', 'Bus Stand Area', 80, 365, true),
    mkDonor('Sai P.', '9000000011', 20, 'M', 'O+', 'Peddapuram', 'Kotha Peta', 63, 60, true),
    mkDonor('Anu K.', '9000000012', 26, 'F', 'A+', 'Samalkot', 'Peddapuram Road', 57, null, true),
    mkDonor('Vamsi B.', '9000000013', 33, 'M', 'B+', 'Rajahmundry', 'Innespeta', 70, 100, true),
    mkDonor('Hema L.', '9000000014', 28, 'F', 'O-', 'Kakinada', 'Gandhinagar', 55, 250, true),
    mkDonor('Prem Y.', '9000000015', 22, 'M', 'A+', 'Pithapuram', 'Temple Street', 64, null, true),
    mkDonor('Srinivas Rao', '9000000016', 34, 'M', 'O+', 'Rajahmundry', 'Danavaipeta', 74, 150, true),
    mkDonor('Bhavani K.', '9000000017', 26, 'F', 'O-', 'Rajahmundry', 'Prakash Nagar', 55, 200, true),
    mkDonor('Manoj Reddy', '9000000018', 30, 'M', 'A+', 'Rajahmundry', 'Kotagummam', 70, null, true),
    mkDonor('Swathi M.', '9000000019', 24, 'F', 'B+', 'Rajahmundry', 'Morampudi', 53, 180, true),
    mkDonor('Rahul Varma', '9000000020', 28, 'M', 'AB+', 'Rajahmundry', 'Innespeta', 77, 120, true),
    mkDonor('Ganesh P.', '9000000021', 37, 'M', 'A-', 'Rajahmundry', 'Tilak Road', 79, null, true),
    mkDonor('Keerthi S.', '9000000022', 21, 'F', 'O+', 'Kakinada', 'Suryaraopeta', 51, null, true),
    mkDonor('Ajay Kumar', '9000000023', 32, 'M', 'B-', 'Kakinada', 'Ramaraopeta', 73, 160, true),
    mkDonor('Pavan T.', '9000000024', 25, 'M', 'A+', 'Kakinada', 'Jagannaickpur', 68, 110, true),
    mkDonor('Lavanya D.', '9000000025', 29, 'F', 'O+', 'Samalkot', 'Market Street', 58, null, true),
  ];

  const patients = [
    { id: 'p1', name: 'Suresh', phone: '9000000101', alt: '', relation: 'family', verified: true, created: Date.now() - 3 * 3600000, sample: true },
    { id: 'p2', name: 'Anitha', phone: '9000000102', alt: '', relation: 'family', verified: true, created: Date.now() - 30 * 3600000, sample: true },
    { id: 'p3', name: 'Padma', phone: '9000000103', alt: '', relation: 'family', verified: true, created: Date.now() - 2 * 3600000, sample: true },
  ];

  const k = CITY.Kakinada;
  const pd = CITY.Peddapuram;
  const R = CITY.Rajahmundry;

  const r1 = {
    id: uid(),
    patientId: 'p1',
    pname: 'Ramesh K.',
    page: 42,
    pgender: 'M',
    group: 'B+',
    reason: 'accident',
    reasonDetail: 'Bike accident near Sarpavaram junction',
    component: 'whole',
    units: 3,
    urgency: 'critical',
    requiredBy: new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 16),
    hospital: 'Government General Hospital (GGH)',
    haddr: 'Main Road, Kakinada',
    city: 'Kakinada',
    pin: '533001',
    where: 'hospital',
    lat: k[0],
    lng: k[1],
    contact: '9000000101',
    attendant: 'Suresh',
    note: 'Emergency ward, bed 12',
    status: 'open',
    created: Date.now() - 50 * 60000,
    alerted: [],
    responses: {},
    bank: 1,
    stage: 'compatible',
    sample: true,
  };

  const r2 = {
    id: uid(),
    patientId: 'p2',
    pname: 'Baby of Anitha',
    page: 0,
    pgender: 'F',
    group: 'O-',
    reason: 'delivery',
    reasonDetail: 'Caesarean delivery',
    component: 'prbc',
    units: 2,
    urgency: 'urgent',
    requiredBy: new Date(Date.now() + 20 * 3600000).toISOString().slice(0, 16),
    hospital: 'Area Hospital',
    haddr: 'Peddapuram',
    city: 'Peddapuram',
    pin: '533437',
    where: 'elsewhere',
    lat: pd[0],
    lng: pd[1],
    contact: '9000000102',
    attendant: 'Anitha',
    note: '',
    status: 'open',
    created: Date.now() - 5 * 3600000,
    alerted: [],
    responses: {},
    stage: 'compatible',
    sample: true,
  };

  const r3 = {
    id: uid(),
    patientId: 'p3',
    pname: 'Venkata Rao',
    page: 58,
    pgender: 'M',
    group: 'A+',
    reason: 'surgery',
    reasonDetail: 'Heart bypass surgery',
    component: 'whole',
    units: 2,
    urgency: 'urgent',
    requiredBy: new Date(Date.now() + 12 * 3600000).toISOString().slice(0, 16),
    hospital: 'Government Hospital, Rajamahendravaram',
    haddr: 'Kotagummam, Rajamahendravaram',
    city: 'Rajahmundry',
    pin: '533101',
    where: 'hospital',
    lat: R[0],
    lng: R[1],
    contact: '9000000103',
    attendant: 'Padma',
    note: 'Cardiac ward, bed 7',
    status: 'open',
    created: Date.now() - 95 * 60000,
    alerted: [],
    responses: {},
    stage: 'compatible',
    sample: true,
  };

  const requests = [r1, r2, r3];
  requests.forEach((req) => autoAlertSeed(req, donors, 'all'));
  const sravani = donors[1];
  r1.responses[sravani.id] = { s: 'accepted', t: Date.now() - 20 * 60000 };

  const byPh = (p) => donors.find((d) => d.phone === p);
  const doneReq = (pid, att, ph, pname, group, hosp, city, days, did) => {
    const c = CITY[city];
    requests.push({
      id: uid(),
      patientId: pid,
      pname,
      page: 30,
      pgender: 'F',
      group,
      reason: 'surgery',
      reasonDetail: '',
      component: 'whole',
      units: 1,
      urgency: 'urgent',
      requiredBy: '',
      hospital: hosp,
      haddr: city,
      city,
      pin: '',
      where: 'hospital',
      lat: c[0],
      lng: c[1],
      contact: ph,
      attendant: att,
      note: '',
      status: 'fulfilled',
      created: Date.now() - days * DAY,
      alerted: did ? [did] : [],
      responses: did ? { [did]: { s: 'donated', t: Date.now() - days * DAY + 3600000 } } : {},
      stage: 'exact',
      sample: true,
    });
  };
  doneReq('p1', 'Suresh', '9000000101', 'Kavya S.', 'O+', 'Apollo Hospital, Kakinada', 'Kakinada', 6, byPh('9000000007')?.id);
  doneReq('p2', 'Anitha', '9000000102', 'Raju B.', 'B+', 'GSL Medical College Hospital', 'Rajahmundry', 12, byPh('9000000013')?.id);
  doneReq('p3', 'Padma', '9000000103', 'Sita M.', 'O-', 'Government Hospital, Rajamahendravaram', 'Rajahmundry', 20, byPh('9000000014')?.id);

  const now = Date.now();
  const H = 3600000;
  const ravi = byPh('9000000001');
  if (ravi) {
    ravi.last = daysAgo(140);
    ravi.donations = [
      { date: daysAgo(390), hospital: 'Government General Hospital (GGH), Kakinada', confirmed: true, seen: true },
      { date: daysAgo(260), hospital: 'Apollo Hospital, Kakinada', confirmed: true, seen: true },
      { date: daysAgo(140), hospital: 'Voluntary blood camp, JNTU Kakinada', confirmed: true, seen: true },
    ];
    ravi.acc = 4;
    ravi.smsOptIn = true;
    ravi.whatsappOptIn = true;
  }

  const reports = [];
  const harsha = byPh('9000000008');
  const fulfilled = requests.filter((r) => r.status === 'fulfilled');
  if (harsha && fulfilled[0]) {
    harsha.hold = true;
    reports.push({
      id: uid(),
      kind: 'donor',
      reqId: fulfilled[0].id,
      donorId: harsha.id,
      by: 'patient',
      byId: fulfilled[0].patientId,
      reason: 'noshow',
      note: 'He accepted the request but did not come to the hospital and did not answer calls.',
      img: null,
      t: now - 5 * H,
      status: 'pending',
    });
  }
  const vamsi = byPh('9000000013');
  if (r3 && vamsi) {
    reports.push({
      id: uid(),
      kind: 'request',
      reqId: r3.id,
      donorId: null,
      by: 'donor',
      byId: vamsi.id,
      reason: 'slip',
      note: 'The slip photo was blurry, please check.',
      img: null,
      t: now - 2 * DAY,
      status: 'dismissed',
      decided: now - 2 * DAY + 2 * H,
    });
  }

  const outbox = [];
  requests.forEach((req) => {
    (req.alerted || []).forEach((id, idx) => {
      const d = donors.find((x) => x.id === id);
      if (!d) return;
      const t0 = (req.created || now) + 60000 + idx * 15000;
      ['whatsapp', 'sms'].forEach((ch) => {
        outbox.push({
          id: uid(),
          t: t0,
          reqId: req.id,
          to: 'donor',
          toId: d.id,
          name: d.name,
          phone: '+91' + d.phone,
          channel: ch,
          dg: d.group,
          pg: req.group,
          status: req.status === 'open' ? 'link-ready' : 'sent',
          text: `Blood Bridge ${String(req.urgency || 'urgent').toUpperCase()}: ${req.units} unit(s) ${pretty(req.group)} needed at ${req.hospital}, ${req.city}.`,
        });
      });
    });
  });
  outbox.sort((a, b) => a.t - b.t);

  const otplog = [];
  [
    ['9000000101', 'patient', 'login', 'whatsapp', ['sent', 'verified'], 3.2],
    ['9000000013', 'donor', 'login', 'sms', ['sent', 'wrong code', 'verified'], 7],
    ['9000000103', 'patient', 'signup', 'whatsapp', ['sent', 'verified'], 26],
    ['9000000999', 'admin', 'login', 'whatsapp', ['sent', 'verified'], 30],
    ['9000000020', 'donor', 'signup', 'whatsapp', ['sent', 'expired', 'resent', 'verified'], 50],
    ['9000000001', 'donor', 'login', 'whatsapp', ['sent', 'verified'], 52],
  ].forEach(([ph, role, purpose, channel, evs, hAgo]) => {
    evs.forEach((ev, i) => {
      otplog.push({
        id: uid(),
        t: now - hAgo * H + i * 40000,
        phone: maskPh(ph),
        role,
        purpose,
        channel,
        mode: 'inapp',
        event: ev,
      });
    });
  });
  otplog.sort((a, b) => a.t - b.t);

  const notes = [];
  const addNote = (role, to, text, reqId, t, read) => {
    notes.push({ id: uid(), role, to, text, reqId, t, read: Boolean(read), popped: Boolean(read) });
  };
  if (r1) {
    addNote('patient', 'p1', `Request created. ${r1.alerted.length} matching donors alerted.`, r1.id, r1.created + 30000, true);
    addNote('patient', 'p1', 'The hospital blood bank gave 1 unit from its stock.', r1.id, r1.created + 25 * 60000, true);
    if (sravani) {
      addNote('patient', 'p1', `${sravani.name} (${pretty(sravani.group)}) accepted and is coming.`, r1.id, now - 20 * 60000, false);
    }
  }
  if (ravi && fulfilled.length) {
    addNote('donor', ravi.id, 'Thank you! Your donation at Voluntary blood camp, JNTU Kakinada was confirmed. Your certificate is ready.', null, now - 140 * DAY, true);
  }

  const msgs = [
    {
      id: uid(),
      name: 'Dr. K. Prasad',
      from: 'prasad.bloodbank@example.com',
      subject: 'Blood bank partnership',
      msg: 'We would like to list our blood bank stock on Blood Bridge.',
      t: now - 6 * H,
    },
    {
      id: uid(),
      name: 'Anil (NSS volunteer)',
      from: 'anil.nss@example.com',
      subject: 'Campus donation drive',
      msg: 'Can we use Blood Bridge to register donors at our college camp next week?',
      t: now - 30 * H,
    },
  ];

  // Keep coords imported & used cleanly
  void km;
  void coords;

  const bloodbanks = [
    {
      id: 'bb-ggh-kkd',
      name: 'Government General Hospital Blood Bank, Kakinada',
      type: 'Government',
      addr: 'GGH campus, Main Road (R R Road), Kakinada',
      city: 'Kakinada',
      district: 'Kakinada',
      state: 'Andhra Pradesh',
      lat: 16.9600,
      lng: 82.2390,
      phone: '9000000301',
      phones: [['08842363456', '0884 236 3456']],
      partner: true,
      verified: true,
      inventory: { 'A+': 4, 'A-': 1, 'B+': 5, 'B-': 1, 'AB+': 1, 'AB-': 0, 'O+': 6, 'O-': 2 },
      updatedAt: now - 30 * 60000,
    },
    {
      id: 'bb-ircs-kkd',
      name: 'Indian Red Cross Society Blood Bank, Kakinada',
      type: 'Red Cross',
      addr: 'D.No 8-14-39, Red Cross Street, Gandhi Nagar, Kakinada 533004',
      city: 'Kakinada',
      district: 'Kakinada',
      state: 'Andhra Pradesh',
      lat: 16.97006,
      lng: 82.227656,
      phone: '9000000302',
      phones: [['08842385800', '0884 238 5800'], ['9848071868', '98480 71868']],
      partner: true,
      verified: true,
      inventory: { 'A+': 5, 'A-': 1, 'B+': 7, 'B-': 1, 'AB+': 2, 'AB-': 1, 'O+': 8, 'O-': 1 },
      updatedAt: now - 45 * 60000,
    },
    {
      id: 'bb-apollo-kkd',
      name: 'Apollo Hospitals Blood Bank, Kakinada',
      type: 'Hospital',
      addr: 'Suryaraopeta, Kakinada 533001',
      city: 'Kakinada',
      district: 'Kakinada',
      state: 'Andhra Pradesh',
      lat: 16.9752,
      lng: 82.2385,
      phone: '9000000303',
      phones: [['08842345600', '0884 234 5600']],
      partner: true,
      verified: true,
      inventory: { 'A+': 3, 'A-': 0, 'B+': 4, 'B-': 2, 'AB+': 1, 'AB-': 1, 'O+': 5, 'O-': 1 },
      updatedAt: now - 70 * 60000,
    },
    {
      id: 'bb-ggh-rjy',
      name: 'Government General Hospital Blood Bank, Rajamahendravaram',
      type: 'Government',
      addr: 'GGH campus, Rajamahendravaram',
      city: 'Rajahmundry',
      district: 'East Godavari',
      state: 'Andhra Pradesh',
      lat: 17.0005,
      lng: 81.8040,
      phone: '9000000304',
      phones: [['08832473300', '0883 247 3300']],
      partner: true,
      verified: true,
      inventory: { 'A+': 3, 'A-': 1, 'B+': 2, 'B-': 0, 'AB+': 1, 'AB-': 0, 'O+': 4, 'O-': 1 },
      updatedAt: now - 90 * 60000,
    },
    {
      id: 'bb-gsl-rjy',
      name: 'GSL Medical College General Hospital Blood Bank',
      type: 'Medical college',
      addr: 'No-16, Lakshmipuram, Rajanagaram, Rajahmundry 533296',
      city: 'Rajahmundry',
      district: 'East Godavari',
      state: 'Andhra Pradesh',
      lat: 17.0640,
      lng: 81.8650,
      phone: '9000000305',
      phones: [['08832484999', '0883 248 4999']],
      partner: true,
      verified: true,
      inventory: { 'A+': 2, 'A-': 1, 'B+': 4, 'B-': 1, 'AB+': 2, 'AB-': 0, 'O+': 3, 'O-': 1 },
      updatedAt: now - 110 * 60000,
    },
  ];

  const hospitals = [
    {
      id: 'hosp-ggh-kkd',
      name: 'Dr. Ramesh Babu (Blood Bank Officer)',
      hospitalName: 'Government General Hospital (GGH)',
      city: 'Kakinada',
      addr: 'Main Road, Kakinada',
      phone: '9000000201',
      regNo: 'AP-KKD-H01',
      verified: true,
      created: now - 30 * DAY,
      sample: true,
    },
    {
      id: 'hosp-apollo-kkd',
      name: 'Dr. Kavitha Rao (Transfusion Desk)',
      hospitalName: 'Apollo Hospitals, Kakinada',
      city: 'Kakinada',
      addr: 'Suryaraopeta, Kakinada',
      phone: '9000000202',
      regNo: 'AP-KKD-H02',
      verified: true,
      created: now - 25 * DAY,
      sample: true,
    },
    {
      id: 'hosp-gsl-rjy',
      name: 'Dr. S. Narayana (Emergency Desk)',
      hospitalName: 'GSL General Hospital',
      city: 'Rajahmundry',
      addr: 'Lakshmipuram, Rajanagaram, NH-16',
      phone: '9000000203',
      regNo: 'AP-EG-H03',
      verified: true,
      created: now - 20 * DAY,
      sample: true,
    },
    {
      id: 'hosp-area-pdp',
      name: 'Duty Medical Officer',
      hospitalName: 'Area Hospital',
      city: 'Peddapuram',
      addr: 'Peddapuram',
      phone: '9000000204',
      regNo: 'AP-KKD-H04',
      verified: true,
      created: now - 15 * DAY,
      sample: true,
    },
  ];

  return { donors, patients, requests, notes, reports, outbox, otplog, msgs, bloodbanks, hospitals };
}
