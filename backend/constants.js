import crypto from 'node:crypto';

export const DAY = 86400000;
export const GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
export const RECEIVE = {
  'A+': ['A+', 'A-', 'O+', 'O-'],
  'A-': ['A-', 'O-'],
  'B+': ['B+', 'B-', 'O+', 'O-'],
  'B-': ['B-', 'O-'],
  'AB+': GROUPS.slice(),
  'AB-': ['AB-', 'A-', 'B-', 'O-'],
  'O+': ['O+', 'O-'],
  'O-': ['O-'],
};
export const CAN_GIVE_TO = {
  'O-': GROUPS.slice(),
  'O+': ['O+', 'A+', 'B+', 'AB+'],
  'A-': ['A-', 'A+', 'AB-', 'AB+'],
  'A+': ['A+', 'AB+'],
  'B-': ['B-', 'B+', 'AB-', 'AB+'],
  'B+': ['B+', 'AB+'],
  'AB-': ['AB-', 'AB+'],
  'AB+': ['AB+'],
};
export const PLASMA = {
  'O+': GROUPS.slice(),
  'O-': GROUPS.slice(),
  'A+': ['A+', 'A-', 'AB+', 'AB-'],
  'A-': ['A+', 'A-', 'AB+', 'AB-'],
  'B+': ['B+', 'B-', 'AB+', 'AB-'],
  'B-': ['B+', 'B-', 'AB+', 'AB-'],
  'AB+': ['AB+', 'AB-'],
  'AB-': ['AB+', 'AB-'],
};
export const URGENCIES = ['critical', 'urgent', 'planned'];
export const COMPONENTS = {
  whole: 'Whole blood',
  prbc: 'Packed red cells (PRBC)',
  platelets: 'Platelets',
  plasma: 'Plasma (FFP)',
};
export const RADII = [10, 25, 50];

export const CITY = {
  Kakinada: [16.9891, 82.2475],
  Surampalem: [17.089, 82.064],
  Peddapuram: [17.078, 82.138],
  Samalkot: [17.053, 82.169],
  Rajahmundry: [17.0005, 81.804],
  Amalapuram: [16.5787, 82.0061],
  Pithapuram: [17.116, 82.253],
  Visakhapatnam: [17.6868, 83.2185],
};

export const DISTRICT_CATALOG = [
  { state: 'Andhra Pradesh', district: 'Kakinada', cities: ['Kakinada', 'Peddapuram', 'Samalkot', 'Surampalem', 'Pithapuram'] },
  { state: 'Andhra Pradesh', district: 'East Godavari', cities: ['Rajahmundry', 'Rajamahendravaram'] },
  { state: 'Andhra Pradesh', district: 'Dr. B.R. Ambedkar Konaseema', cities: ['Amalapuram'] },
  { state: 'Andhra Pradesh', district: 'Visakhapatnam', cities: ['Visakhapatnam'] },
  { state: 'Andhra Pradesh', district: 'NTR (Vijayawada)', cities: ['Vijayawada'] },
  { state: 'Andhra Pradesh', district: 'Guntur', cities: ['Guntur'] },
  { state: 'Telangana', district: 'Hyderabad', cities: ['Hyderabad'] },
  { state: 'Tamil Nadu', district: 'Chennai', cities: ['Chennai'] },
  { state: 'Karnataka', district: 'Bengaluru Urban', cities: ['Bengaluru'] },
  { state: 'Maharashtra', district: 'Mumbai', cities: ['Mumbai'] },
  { state: 'Delhi', district: 'New Delhi', cities: ['Delhi'] },
];

export function resolveDistrictForCity(city = '', state = '', district = '') {
  const cLower = String(city || '').trim().toLowerCase();
  const dLower = String(district || '').trim().toLowerCase();
  const sLower = String(state || '').trim().toLowerCase();
  let match = null;
  if (dLower) {
    match = DISTRICT_CATALOG.find(
      (x) => x.district.toLowerCase() === dLower && (!sLower || x.state.toLowerCase() === sLower)
    );
  }
  if (!match && cLower) {
    match = DISTRICT_CATALOG.find(
      (x) => x.district.toLowerCase() === cLower || x.cities.some((c) => c.toLowerCase() === cLower)
    );
  }
  return {
    state: state || match?.state || 'Andhra Pradesh',
    district: district || match?.district || (city || 'Kakinada'),
  };
}

export function buildEraktkoshInfo({ state = '', district = '', city = '', group = '' } = {}) {
  const resolved = resolveDistrictForCity(city, state, district);
  return {
    state: resolved.state,
    district: resolved.district,
    group: group || '',
    portalUrl: 'https://eraktkosh.mohfw.gov.in/',
    stockUrl: 'https://eraktkosh.mohfw.gov.in/BLDAHIMS/bloodbank/stockAvailability.cnt',
    nearbyBanksUrl: 'https://eraktkosh.mohfw.gov.in/BLDAHIMS/bloodbank/nearbyBB.cnt',
    queryLabel: `${resolved.district}, ${resolved.state}${group ? ` (${pretty(group)})` : ''}`,
  };
}

export const ADMIN_TEAM = [
  { name: 'Blood Bridge Admin', role: 'Network administrator', phones: ['+919000000999', '9000000999'] },
  { name: 'Kamana Bala Subhrahmanya Siva Syam', role: 'Team Lead & Full-Stack Architecture', phones: ['+919515389589', '9515389589'] },
  { name: 'Meesala Harsha Vardhan Rao', role: 'UI/UX & Accessibility Design', phones: ['+919133515167', '9133515167'] },
  { name: 'Kuracha Triguna', role: 'Testing, Documentation & Outreach', phones: ['+916309682922', '6309682922'] },
  { name: 'Polisetti Sri Rishika', role: 'Pitch, Demo & Presentation', phones: ['+917601043465', '7601043465'] },
  { name: 'Bugga Saisree', role: 'AI Assistant & Multilingual Voice', phones: ['+918977269249', '8977269249'] },
  { name: 'Basina Hema Lokesh', role: 'Data Analytics & Impact Dashboard', phones: ['+916281514416', '6281514416'] },
];

export function normPhone(p) {
  const x = String(p || '').replace(/[\s\-().]/g, '');
  const m = /^(?:\+?91)?(\d{10})$/.exec(x);
  return m ? m[1] : '';
}

export const ADMIN_MAP = {};
for (const member of ADMIN_TEAM) {
  for (const ph of member.phones) {
    const k = normPhone(ph);
    if (k) ADMIN_MAP[k] = { name: member.name, role: member.role, p10: k };
  }
}

export const uid = () => crypto.randomBytes(5).toString('hex').slice(0, 7);
export const digits = (p) => String(p || '').replace(/\D/g, '').slice(-10);
export const phoneOk = (p) => /^[6-9]\d{9}$/.test(digits(p)) && String(p || '').replace(/\D/g, '').length >= 10;
export const maskPh = (p) => {
  const x = digits(p);
  return x.length === 10 ? `${x.slice(0, 2)}XXX X${x.slice(6)}` : x;
};
export const pretty = (g) => String(g || '').replace('-', '−');
export const daysAgo = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);

export const COOLDOWN_RULES = { M: 90, F: 120, O: 90 };
export const gapDays = (d) => (d && d.gender === 'F' ? COOLDOWN_RULES.F : COOLDOWN_RULES.M);

export function getDonorCooldown(d) {
  const gender = d && ['M', 'F', 'O'].includes(d.gender) ? d.gender : 'M';
  const genderLabel = gender === 'F' ? 'Female' : gender === 'O' ? 'Other' : 'Male';
  const cooldownDays = gapDays({ gender });
  const hasLast = Boolean(d && d.last);
  const lastTs = hasLast ? new Date(d.last).getTime() : NaN;
  const daysSinceLast =
    hasLast && Number.isFinite(lastTs) ? Math.max(0, Math.floor((Date.now() - lastTs) / DAY)) : null;
  const waitingDays = daysSinceLast == null ? 0 : Math.max(0, cooldownDays - daysSinceLast);
  const nextEligibleDate =
    waitingDays > 0 && Number.isFinite(lastTs)
      ? new Date(lastTs + cooldownDays * DAY).toISOString().slice(0, 10)
      : null;

  const dated = Array.isArray(d?.donations)
    ? d.donations
        .map((x) => new Date(x?.date).getTime())
        .filter((t) => Number.isFinite(t))
        .sort((a, b) => a - b)
    : [];
  const gaps = [];
  for (let i = 1; i < dated.length; i++) {
    gaps.push(Math.max(0, Math.round((dated[i] - dated[i - 1]) / DAY)));
  }
  const lastGapDays = gaps.length ? gaps[gaps.length - 1] : null;
  const avgGapDays = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null;

  return {
    gender,
    genderLabel,
    cooldownDays,
    daysSinceLast,
    waitingDays,
    inCooldown: waitingDays > 0,
    eligibleNow: Boolean(d && d.available !== false && waitingDays === 0 && !d.suspended && !d.hold),
    nextEligibleDate,
    lastDonationDate: hasLast ? String(d.last) : null,
    lastGapDays,
    avgGapDays,
  };
}

export function waitDays(d) {
  return getDonorCooldown(d).waitingDays;
}
export const isElig = (d) => Boolean(d && d.available && waitDays(d) === 0 && !d.suspended && !d.hold);

export function coords(x) {
  if (x && x.lat != null && x.lng != null && x.lat !== '' && x.lng !== '') {
    return [Number(x.lat), Number(x.lng)];
  }
  return CITY[x?.city] || CITY.Kakinada;
}

export function km(a, b) {
  const R = 6371;
  const t = Math.PI / 180;
  const dLat = (b[0] - a[0]) * t;
  const dLng = (b[1] - a[1]) * t;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * t) * Math.cos(b[0] * t) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function getCompatibleDonorTypes(pg) {
  return GROUPS.filter((g) => (CAN_GIVE_TO[g] || []).includes(pg));
}

export function compatFor(r) {
  return ['plasma', 'platelets'].includes(r.component) ? (PLASMA[r.group] || []) : getCompatibleDonorTypes(r.group);
}

export function getSuitedBloodInfo(group, component = 'whole') {
  const raw = compatFor({ group, component });
  const suitedGroups = raw.includes(group) ? [group, ...raw.filter((g) => g !== group)] : raw;
  return {
    patientGroup: group,
    component,
    componentLabel: COMPONENTS[component] || COMPONENTS.whole,
    suitedGroups,
    exactGroup: group,
    compatibleOnlyGroups: suitedGroups.filter((g) => g !== group),
  };
}

export function score(d, r, pre = null) {
  const suited = pre?.suited || compatFor(r);
  if (!suited.includes(d.group)) return -1;
  let s = d.group === r.group ? 30 : 15;
  const targetCoords = pre?.targetCoords || coords(r);
  const dist = pre?.km != null ? pre.km : km(coords(d), targetCoords);
  s += dist <= 5 ? 30 : dist <= 15 ? 22 : dist <= 30 ? 15 : dist <= 60 ? 8 : 3;
  const cd = pre?.cooldown || getDonorCooldown(d);
  if (cd.waitingDays === 0) {
    const extraRest = cd.daysSinceLast == null ? 5 : Math.min(5, Math.floor((cd.daysSinceLast - cd.cooldownDays) / 30));
    s += 20 + Math.max(0, extraRest);
  } else {
    s += Math.max(0, Math.round(12 * (1 - cd.waitingDays / cd.cooldownDays)));
  }
  if (d.available) s += 15;
  return Math.min(100, s);
}

export function compareCooldownGap(a, b) {
  const ca = a.cooldown || getDonorCooldown(a.d || a);
  const cb = b.cooldown || getDonorCooldown(b.d || b);
  const availA = (a.d || a).available !== false ? 0 : 1;
  const availB = (b.d || b).available !== false ? 0 : 1;
  if (availA !== availB) return availA - availB;
  if (ca.waitingDays !== cb.waitingDays) return ca.waitingDays - cb.waitingDays;
  const gapA = ca.daysSinceLast == null ? Number.MAX_SAFE_INTEGER : ca.daysSinceLast;
  const gapB = cb.daysSinceLast == null ? Number.MAX_SAFE_INTEGER : cb.daysSinceLast;
  if (gapA !== gapB) return gapB - gapA;
  const kmA = a.km != null ? a.km : 0;
  const kmB = b.km != null ? b.km : 0;
  return kmA - kmB;
}

export function ranked(r, donors) {
  const suited = compatFor(r);
  const suitedSet = new Set(suited);
  const targetCoords = coords(r);
  const pre = { suited, targetCoords, km: 0, cooldown: null };
  const out = [];
  for (const d of donors || []) {
    if (d.suspended || d.hold || !suitedSet.has(d.group)) continue;
    const dist = km(coords(d), targetCoords);
    const cooldown = getDonorCooldown(d);
    pre.km = dist;
    pre.cooldown = cooldown;
    out.push({ d, s: score(d, r, pre), km: dist, cooldown });
  }
  out.sort((a, b) => b.s - a.s || compareCooldownGap(a, b));
  for (let i = 0; i < out.length; i++) out[i].rank = i + 1;
  return out;
}

export function rankDonorsByCooldown(donors, opts = {}) {
  const { group, component = 'whole', city, lat, lng, eligibleOnly = false } = opts;
  const suited = group ? compatFor({ group, component }) : null;
  const suitedSet = suited ? new Set(suited) : null;
  const cityLower = city ? String(city).toLowerCase() : '';
  const hasOrigin = Boolean(city || (lat != null && lng != null));
  const origin = hasOrigin ? coords({ city, lat, lng }) : null;
  const reqLike = group ? { group, component, city: city || 'Kakinada', lat, lng } : null;
  const pre = group ? { suited, targetCoords: origin, km: 0, cooldown: null } : null;
  const out = [];

  for (const d of donors || []) {
    if (d.suspended || d.hold) continue;
    if (suitedSet && !suitedSet.has(d.group)) continue;
    if (cityLower && String(d.city).toLowerCase() !== cityLower) continue;
    const cooldown = getDonorCooldown(d);
    if (eligibleOnly && !cooldown.eligibleNow) continue;
    const dist = origin ? km(coords(d), origin) : null;
    let s = null;
    if (reqLike) {
      pre.targetCoords = origin || coords({ city: d.city });
      pre.km = dist != null ? dist : km(coords(d), pre.targetCoords);
      pre.cooldown = cooldown;
      s = score(d, reqLike, pre);
    }
    out.push({ d, cooldown, km: dist, s });
  }
  out.sort(compareCooldownGap);
  for (let i = 0; i < out.length; i++) out[i].rank = i + 1;
  return out;
}

export function approxDonorCoords(d) {
  const [lat, lng] = coords(d);
  let h = 2166136261;
  const id = String(d?.id || d?.city || 'bb');
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const angle = ((h >>> 0) % 360) * (Math.PI / 180);
  const offsetDeg = 0.011 + (((h >>> 8) & 0xff) / 255) * 0.007; // ~1.2 - 1.9 km privacy offset
  return {
    lat: Number((lat + Math.cos(angle) * offsetDeg).toFixed(3)),
    lng: Number((lng + Math.sin(angle) * offsetDeg).toFixed(3)),
    approxRadiusKm: 1.5,
  };
}

export function rankBloodBanks(bloodBanks, opts = {}) {
  const { group = '', component = 'whole', city = '', lat = null, lng = null } = opts;
  const suited = group ? compatFor({ group, component }) : GROUPS.slice();
  const origin = coords({ city: city || 'Kakinada', lat, lng });
  const enriched = (bloodBanks || []).map((b) => {
    const inv = b.inventory || {};
    const totalUnits = GROUPS.reduce((sum, g) => sum + Math.max(0, Number(inv[g]) || 0), 0);
    const matchingStock = {};
    let suitedUnits = 0;
    for (const g of suited) {
      const qty = Math.max(0, Number(inv[g]) || 0);
      if (qty > 0) {
        matchingStock[g] = qty;
        suitedUnits += qty;
      }
    }
    const dist = km(origin, coords(b));
    return {
      ...b,
      km: Number(dist.toFixed(1)),
      totalUnits,
      suitedUnits,
      hasAvailableStock: suitedUnits > 0,
      matchingStock,
    };
  });
  enriched.sort(
    (a, b) =>
      (a.hasAvailableStock ? 0 : 1) - (b.hasAvailableStock ? 0 : 1) ||
      a.km - b.km ||
      b.suitedUnits - a.suitedUnits
  );
  return {
    suitedGroups: suited,
    nearestWithStock: enriched.filter((b) => b.hasAvailableStock).slice(0, 3),
    bloodBanks: enriched,
  };
}
