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

export const gapDays = (d) => (d && d.gender === 'F' ? 120 : 90);
export function waitDays(d) {
  if (!d || !d.last) return 0;
  const since = Math.floor((Date.now() - new Date(d.last).getTime()) / DAY);
  return Math.max(0, gapDays(d) - since);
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

export function score(d, r) {
  if (!compatFor(r).includes(d.group)) return -1;
  let s = d.group === r.group ? 30 : 15;
  const dist = km(coords(d), coords(r));
  s += dist <= 5 ? 30 : dist <= 15 ? 22 : dist <= 30 ? 15 : dist <= 60 ? 8 : 3;
  if (waitDays(d) === 0) s += 25;
  if (d.available) s += 15;
  return Math.min(100, s);
}

export function ranked(r, donors) {
  return (donors || [])
    .filter((d) => !d.suspended && !d.hold)
    .map((d) => ({ d, s: score(d, r), km: km(coords(d), coords(r)) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.km - b.km);
}
