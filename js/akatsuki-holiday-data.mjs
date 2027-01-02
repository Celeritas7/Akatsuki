// Shared public-holiday contract. Dates remain YYYY-MM-DD, never UTC-shifted.
export const SOURCE = 'Japan Cabinet Office';
export const TTL = 7 * 24 * 60 * 60 * 1000;
export function validYear(year, now = new Date()) {
  return Number.isInteger(year) && year >= 2020 && year <= now.getUTCFullYear() + 2;
}
export function sourceUrl(year) {
  if (!validYear(year)) throw new Error('Unsupported year');
  return 'https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv';
}
function dateInYear(value, year) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !value.startsWith(`${year}-`)) return false;
  const d = new Date(value + 'T12:00:00Z');
  return Number.isFinite(+d) && d.toISOString().slice(0, 10) === value;
}
const ENGLISH = {'元日':"New Year's Day",'成人の日':'Coming of Age Day','建国記念の日':'National Foundation Day','天皇誕生日':"Emperor’s Birthday",'春分の日':'Vernal Equinox Day','昭和の日':'Showa Day','憲法記念日':'Constitution Memorial Day','みどりの日':'Greenery Day','こどもの日':"Children’s Day",'海の日':'Marine Day','山の日':'Mountain Day','敬老の日':'Respect for the Aged Day','秋分の日':'Autumnal Equinox Day','スポーツの日':'Sports Day','体育の日':'Sports Day','文化の日':'Culture Day','勤労感謝の日':'Labor Thanksgiving Day','休日':'Public holiday'};
// The official two-column CSV is Shift-JIS (UTF-8 is accepted if the publisher changes it).
export function decodeCsv(bytes) {
  const utf8 = new TextDecoder('utf-8').decode(bytes);
  return utf8.includes('国民の祝日') ? utf8 : new TextDecoder('shift_jis', {fatal:true}).decode(bytes);
}
function field(value) {
  if (value.startsWith('"') && value.endsWith('"')) return value.slice(1,-1).replace(/""/g,'"');
  if (value.includes('"')) throw new Error('Malformed holiday CSV');
  return value;
}
export function normalize(csv, year) {
  if (!validYear(year) || typeof csv !== 'string' || csv.length > 300000 || csv.includes('\uFFFD')) throw new Error('Invalid holiday response');
  const lines = csv.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  if (!/^"?国民の祝日・休日月日"?,"?国民の祝日・休日名称"?$/.test(lines.shift() || '')) throw new Error('Invalid holiday CSV header');
  const result = [], seen = new Set();
  for (const line of lines) {
    if (!line.trim()) continue;
    const cols = line.split(',');
    if (cols.length !== 2) throw new Error('Invalid holiday CSV row');
    const match = field(cols[0]).match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
    const name = field(cols[1]).trim();
    if (!match || !name || name.length > 300) throw new Error('Invalid holiday CSV record');
    const rowYear = Number(match[1]);
    const date = `${match[1]}-${match[2].padStart(2,'0')}-${match[3].padStart(2,'0')}`;
    if (!dateInYear(date,rowYear)) throw new Error('Invalid holiday date');
    if (rowYear !== year) continue;
    const id = date + '\0' + name;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({date, name:ENGLISH[name] || name, local_name:name, kind:'national', country_code:'JP'});
  }
  if (!result.length) { const e = new Error('The official source has not published holidays for this year yet.'); e.code = 'NOT_PUBLISHED'; throw e; }
  return result.sort((a,b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}
export function validateSnapshot(s, year) {
  if (!s || s.country_code !== 'JP' || s.year !== year || s.source !== SOURCE || s.source_url !== sourceUrl(year) || !Number.isFinite(Date.parse(s.fetched_at)) || Date.parse(s.fetched_at) > Date.now() + 300000 || !Array.isArray(s.holidays) || !s.holidays.length || s.holidays.length > 500) throw new Error('Invalid saved holiday data');
  if (s.holidays.some(r => !r || !dateInYear(r.date, year) || r.country_code !== 'JP' || r.kind !== 'national' || typeof r.name !== 'string' || !r.name.trim() || r.name.length > 300 || typeof r.local_name !== 'string' || r.local_name.length > 300)) throw new Error('Invalid saved holiday record');
  return s;
}
export function isStale(s, now = Date.now()) { return !s || now - Date.parse(s.fetched_at) >= TTL; }
