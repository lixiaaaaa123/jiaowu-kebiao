/* 教务课表（通用版）前端业务逻辑（原创实现） */
'use strict';

const CORE = window.KbCore;
const {
  WEEK_HEAD_H, WEEK_GAP, PERIOD_TEMPLATES, PERIODS, LEGACY_SEASON, DEFAULT_TEMPLATE,
  templateOf, cleanCourseName, parsePeriodText, parseCoursePeriod, parseWeeks, inWeeks,
  toMin, periodAt, nowMinutes, courseState, dayState, nowlineY
} = CORE;

/* ---------- 工具 ---------- */
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const pad = n => (n < 10 ? '0' : '') + n;
const DAY = 86400000;
const sod = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/* ---------- 单校分支配置（main 为多校母版；学校分支由 school-config.js 接管） ---------- */
const SCHOOL = Object.assign({
  single: false, id: 'multi', school: '', short: '', appName: '教务课表',
  base: '', apiRoot: '', vendor: 'manual', ssoUrl: '', template: '', semesterStart: '',
  weatherCity: null, match: '', whitelistText: '',
  updateRepo: 'lixiaaaaa123/jiaowu-kebiao', updateTagPrefix: ''
}, window.SCHOOL_CONFIG || {});
const IS_SINGLE = !!SCHOOL.single;
const APP_NAME = SCHOOL.appName || '教务课表';
function profileMatchesSchool(p) {
  if (!IS_SINGLE || !p) return false;
  if (p.school === SCHOOL.school) return true;
  const blob = [p.school, p.base, p.apiRoot, p.ssoUrl].join(' ');
  return !!(SCHOOL.match && blob.toLowerCase().indexOf(String(SCHOOL.match).toLowerCase()) >= 0);
}
function singleProfilePayload() {
  return {
    id: '', school: SCHOOL.school, base: SCHOOL.base || '', apiRoot: SCHOOL.apiRoot || '',
    vendor: SCHOOL.vendor || 'manual', ssoUrl: SCHOOL.ssoUrl || '', user: '', pass: ''
  };
}
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dow = d => ((d.getDay() + 6) % 7) + 1; // 周一=1
const fmtMD = d => (d.getMonth() + 1) + '月' + d.getDate() + '日';
const fmtYMD = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parseYMD = s => {
  const a = String(s || '').split('-').map(Number);
  return new Date(a[0] || 2026, (a[1] || 1) - 1, a[2] || 1);
};
function fmtSyncTime(ts) {
  try {
    const d = new Date(ts);
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  } catch (e) { return ''; }
}
function fmtSyncBadge(ts) {
  try {
    const d = new Date(ts);
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  } catch (e) { return ''; }
}
const WEEK_CN = ['一', '二', '三', '四', '五', '六', '日'];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* 按学校域名/校名识别，用于选官方作息模板 */
function schoolKindOf(p) {
  const t = String((p && p.school) || '') + ' ' + String((p && p.base) || '') + ' ' + String((p && p.apiRoot) || '');
  if (/中南民|scuec/i.test(t)) return 'scuec';
  if (/柳职|柳州职业技术|lzzy|lzpu/i.test(t)) return 'liuzhi';
  return '';
}
function preferredTemplateFor(maxP) {
  const kind = schoolKindOf(ACTIVE);
  if (kind === 'scuec' && maxP <= 11) return templateOf('scuec');
  if (kind === 'liuzhi' && maxP <= 12) return templateOf('p12');
  return PERIOD_TEMPLATES.find(t => t.rows.length >= maxP) || null;
}

let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2200);
}

/* ---------- 作息模板包装（核心逻辑在 core.js，今日页与红线共用） ---------- */
const periods = () => CORE.periods(S && S.season);
const pFirst = p => CORE.periodFirst(periods(), p);
const pLast = p => CORE.periodLast(periods(), p);
const pTime = (p, which) => CORE.pTime(periods(), p, which);
const pDate = (date, p, which) => CORE.pDate(date, p, which, periods());

/* ---------- 多学校档案（原生层持久化，密码密文不出原生） ---------- */
let ACTIVE = null;   // 当前学校档案 {id, school, base, apiRoot, vendor, user, hasPass}
let PROFILES = [];   // 全部学校档案
function refreshProfiles() {
  try {
    let all = JSON.parse(KB.getProfiles() || '[]');
    PROFILES = IS_SINGLE ? all.filter(profileMatchesSchool) : all;
  } catch (e) { PROFILES = []; }
  try { const a = KB.getActiveProfile() || ''; ACTIVE = a ? JSON.parse(a) : null; } catch (e) { ACTIVE = null; }
  if (IS_SINGLE && (!ACTIVE || !profileMatchesSchool(ACTIVE))) ACTIVE = PROFILES[0] || null;
}
function ensureSingleProfile() {
  if (!IS_SINGLE || !window.KB) return;
  refreshProfiles();
  let p = PROFILES.find(profileMatchesSchool);
  if (!p && typeof KB.saveProfile === 'function') {
    try { KB.saveProfile(JSON.stringify(singleProfilePayload())); } catch (e) {}
    refreshProfiles();
    p = PROFILES.find(profileMatchesSchool);
  }
  if (p && typeof KB.saveProfile === 'function') {
    const wantBase = SCHOOL.base || p.base || '';
    const wantRoot = SCHOOL.apiRoot || p.apiRoot || '';
    const wantVendor = SCHOOL.vendor || p.vendor || 'manual';
    const wantSso = SCHOOL.ssoUrl || p.ssoUrl || '';
    if (p.base !== wantBase || p.apiRoot !== wantRoot || p.vendor !== wantVendor || p.ssoUrl !== wantSso) {
      try {
        KB.saveProfile(JSON.stringify({
          id: p.id, school: p.school || SCHOOL.school,
          base: wantBase, apiRoot: wantRoot, vendor: wantVendor, ssoUrl: wantSso,
          user: p.user || '', pass: ''
        }));
        refreshProfiles();
        p = PROFILES.find(profileMatchesSchool) || p;
      } catch (e) {}
    }
  }
  if (p && typeof KB.switchProfile === 'function') {
    try {
      let nativeId = '';
      try { const na = KB.getActiveProfile() || ''; nativeId = na ? (JSON.parse(na).id || '') : ''; } catch (e) {}
      if (nativeId !== p.id) { KB.switchProfile(p.id); refreshProfiles(); }
    } catch (e) {}
  }
}
function stateKey() { return 'gxxd_state_v2_' + (ACTIVE && ACTIVE.id ? ACTIVE.id : 'local'); }

/* ---------- 状态（每个学校档案一份） ---------- */
const DEFAULTS = {
  semesterStart: SCHOOL.semesterStart || '2026-08-31', season: SCHOOL.template || DEFAULT_TEMPLATE, theme: 'default',
  remindOn: true, lead: 10, autoSync: true, lastSync: 0, lastErr: '', weatherOn: false, weatherCity: null,
  countdownNotifyOn: false,
  soundOn: true, vibrateOn: true, autoUpdateCheck: true,
  courses: [], exams: [], grades: [], countdowns: [], semesters: [], activeSemId: ''
};
let S = null;
function defaultSemesterName(start) {
  const [y, m] = String(start || '2026-08-31').split('-').map(Number);
  if (!y || !m) return '2026-2027 第1学期';
  return m >= 8 ? (y + '-' + (y + 1) + ' 第1学期') : ((y - 1) + '-' + y + ' 第2学期');
}
function load() {
  let s = null, fromRaw = false;
  try {
    const raw = localStorage.getItem(stateKey());
    if (raw) {
      fromRaw = true;
      const old = JSON.parse(raw);
      const legacySingle = !Array.isArray(old.semesters) || !old.semesters.length;
      s = Object.assign({}, DEFAULTS, old);
      // 旧版把第1周周一默认成 9/7（实为第2周，柳职大第1周从 8/31 起），仅对旧单学期状态的柳职大档案纠正；
      // 不碰已有 semesters 的 v1.0.7+ 状态，也不误伤其他学校（如广西现代第1周本身就是 9/7）。
      if (legacySingle && schoolKindOf(ACTIVE) === 'liuzhi' && s.semesterStart === '2026-09-07') {
        s.semesterStart = '2026-08-31';
      }
      // 旧版三套作息（冬季/夏季/柳职大）迁移到模板
      if (LEGACY_SEASON[s.season]) s.season = LEGACY_SEASON[s.season];
      if (!PERIODS[s.season]) s.season = DEFAULT_TEMPLATE;
    }
  } catch (e) {}
  if (!s) s = JSON.parse(JSON.stringify(DEFAULTS));
  let dirty = false;
  if (fromRaw) {
    const kind = schoolKindOf(ACTIVE);
    // 旧版中南民大档套用了通用 11 节模板，自动换成官方 11 节模板
    if (kind === 'scuec' && s.season === 'p11') { s.season = 'scuec'; dirty = true; }
    // v2.4.4：清掉已存课名里的 [15]、(第1-2节) 后缀
    if (!s.fixV244) {
      s.courses = (s.courses || []).map(c => {
        const n = cleanCourseName(c.name);
        return n === c.name ? c : Object.assign({}, c, { name: n });
      });
      s.fixV244 = 1;
      dirty = true;
    }
    // 已存课程节次超过当前模板时，按学校优先选模板
    const maxP = (s.courses || []).reduce((m, c) => Math.max(m, (c.start || 1) + (c.len || 1) - 1), 0);
    if (maxP > (PERIODS[s.season] || []).length) {
      const fit = preferredTemplateFor(maxP);
      if (fit) { s.season = fit.id; dirty = true; }
    }
  }
  // v1.0.7：多学期容器；旧状态自动迁移为第一条学期
  if (!Array.isArray(s.semesters) || !s.semesters.length) {
    const id = 'sem_' + uid();
    const start = /^\d{4}-\d{2}-\d{2}$/.test(s.semesterStart || '') ? s.semesterStart : '2026-08-31';
    s.semesters = [{
      id, name: defaultSemesterName(start), start,
      courses: Array.isArray(s.courses) ? s.courses : [],
      exams: Array.isArray(s.exams) ? s.exams : []
    }];
    s.activeSemId = id;
    dirty = true;
  }
  s.semesters.forEach(sm => {
    if (!sm.id) sm.id = 'sem_' + uid();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sm.start || '')) sm.start = s.semesterStart || '2026-08-31';
    if (!sm.name || !String(sm.name).trim()) sm.name = defaultSemesterName(sm.start);
    if (!Array.isArray(sm.courses)) sm.courses = [];
    if (!Array.isArray(sm.exams)) sm.exams = [];
  });
  let act = s.semesters.find(x => x.id === s.activeSemId);
  if (!act) { act = s.semesters[0]; s.activeSemId = act.id; dirty = true; }
  s.courses = act.courses;
  s.exams = act.exams;
  s.semesterStart = act.start;
  s.weatherCity = resolveWeatherCity(s.weatherCity);
  if (fromRaw && dirty) { try { localStorage.setItem(stateKey(), JSON.stringify(s)); } catch (e) {} }
  return s;
}
function syncActiveSemester() {
  if (!S || !Array.isArray(S.semesters)) return;
  const sm = S.semesters.find(x => x.id === S.activeSemId) || S.semesters[0];
  if (!sm) return;
  sm.courses = S.courses || [];
  sm.exams = S.exams || [];
  if (/^\d{4}-\d{2}-\d{2}$/.test(S.semesterStart || '')) sm.start = S.semesterStart;
}
function save() { syncActiveSemester(); localStorage.setItem(stateKey(), JSON.stringify(S)); }

function semStart() { return parseYMD(S.semesterStart); }
function weekNo(date) {
  const diff = Math.floor((sod(date) - sod(semStart())) / DAY);
  return Math.floor(diff / 7) + 1;
}
function activeSem() {
  return (S.semesters || []).find(x => x.id === S.activeSemId) || null;
}
function latestStartedSemester(now) {
  const today = sod(now || new Date()).getTime();
  let best = null, bestT = -Infinity;
  (S.semesters || []).forEach(sm => {
    const t = parseYMD(sm.start).getTime();
    if (t <= today && (t > bestT || !best)) { best = sm; bestT = t; }
  });
  return best;
}
function semesterIsActualCurrent(sm, now) {
  const best = latestStartedSemester(now);
  return !!(best && sm && best.id === sm.id);
}
function activeSemesterIsCurrent(now) {
  return semesterIsActualCurrent(activeSem(), now);
}
function baseWeek(now) {
  if (!activeSemesterIsCurrent(now)) return 1;
  const w = weekNo(now);
  return w >= 1 ? w : 1;
}
function coursesOn(date) {
  if (!activeSemesterIsCurrent(date)) return [];
  const w = weekNo(date), d = dow(date);
  return S.courses.filter(c => c.day === d && inWeeks(c.weeks, w))
    .sort((a, b) => a.start - b.start);
}
function weeksText(ranges) {
  return (ranges || []).map(r => (r[0] === r[1] ? r[0] : r[0] + '-' + r[1]) + (r[2] === 1 ? '(单)' : r[2] === 2 ? '(双)' : '')).join(',');
}

/* ---------- 农历 ---------- */
const LI = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2,
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977,
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970,
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950,
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557,
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0,
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0,
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6,
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570,
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0,
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5,
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930,
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530,
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45,
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0,
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0,
  0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4,
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0,
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160,
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252,
  0x0d520];
const lLeapM = y => LI[y - 1900] & 0xf;
const lLeapD = y => lLeapM(y) ? ((LI[y - 1900] & 0x10000) ? 30 : 29) : 0;
const lMonthD = (y, m) => (LI[y - 1900] & (0x10000 >> m)) ? 30 : 29;
function lYearD(y) {
  let s = 348;
  for (let i = 0x8000; i > 0x8; i >>= 1) s += (LI[y - 1900] & i) ? 1 : 0;
  return s + lLeapD(y);
}
function lunarOf(date) {
  let offset = Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(1900, 0, 31)) / DAY);
  let i, temp = 0;
  for (i = 1900; i < 2101 && offset > 0; i++) { temp = lYearD(i); offset -= temp; }
  if (offset < 0) { offset += temp; i--; }
  const year = i;
  const leap = lLeapM(year);
  let isLeap = false;
  for (i = 1; i < 13 && offset > 0; i++) {
    if (leap > 0 && i === leap + 1 && !isLeap) { --i; isLeap = true; temp = lLeapD(year); }
    else temp = lMonthD(year, i);
    if (isLeap && i === leap + 1) isLeap = false;
    offset -= temp;
  }
  if (offset === 0 && leap > 0 && i === leap + 1) { if (isLeap) isLeap = false; else { isLeap = true; --i; } }
  if (offset < 0) { offset += temp; --i; }
  const month = i, day = offset + 1;
  const MN = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'];
  const DN = ['初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
    '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
    '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
  const Z = '鼠牛虎兔龙蛇马羊猴鸡狗猪';
  return Z[(year - 4) % 12] + '年 ' + (isLeap ? '闰' : '') + MN[month - 1] + '月' + DN[day - 1];
}

/* ---------- 天气（open-meteo 公共接口，默认关闭；手动选城市 省→市→区县） ---------- */
const WMO = { 0: ['晴', '☀️'], 1: ['多云', '🌤️'], 2: ['阴', '⛅'], 3: ['阴', '☁️'], 45: ['雾', '🌫️'], 48: ['雾', '🌫️'],
  51: ['毛毛雨', '🌦️'], 53: ['毛毛雨', '🌦️'], 55: ['毛毛雨', '🌦️'], 61: ['小雨', '🌧️'], 63: ['中雨', '🌧️'], 65: ['大雨', '🌧️'],
  66: ['冻雨', '🌧️'], 67: ['冻雨', '🌧️'], 71: ['小雪', '🌨️'], 73: ['中雪', '🌨️'], 75: ['大雪', '🌨️'], 77: ['雪', '🌨️'],
  80: ['阵雨', '🌦️'], 81: ['阵雨', '🌧️'], 82: ['强阵雨', '🌧️'], 85: ['阵雪', '🌨️'], 86: ['阵雪', '🌨️'],
  95: ['雷雨', '⛈️'], 96: ['雷雨', '⛈️'], 99: ['雷雨', '⛈️'] };
const DEFAULT_WEATHER_CITY = (SCHOOL.weatherCity && SCHOOL.weatherCity.p && SCHOOL.weatherCity.c && SCHOOL.weatherCity.d)
  ? SCHOOL.weatherCity : { p: '广西壮族自治区', c: '柳州市', d: '城中区' };
function shortCity(n) {
  const s = String(n || '');
  if (s === '重庆城区' || s === '重庆郊县') return '重庆';
  return s.replace(/(特别行政区|壮族自治区|回族自治区|维吾尔自治区|自治区|自治州|地区|省|市|盟)$/, '') || s;
}
function findWeatherCity(p, c, d) {
  const R = window.KB_REGIONS || [];
  const P = R.find(x => x[0] === p);
  if (!P) return null;
  const C = P[1].find(x => x[0] === c);
  if (!C || !C[1].length) return null;
  let i = C[1].indexOf(d);
  if (i < 0) i = 0;
  const co = C[2][i];
  return { p: P[0], c: C[0], d: C[1][i], lat: co[0], lng: co[1] };
}
function defaultWeatherCity() {
  return findWeatherCity(DEFAULT_WEATHER_CITY.p, DEFAULT_WEATHER_CITY.c, DEFAULT_WEATHER_CITY.d)
    || (DEFAULT_WEATHER_CITY.p === '广西壮族自治区' && DEFAULT_WEATHER_CITY.c === '柳州市'
      ? { p: '广西壮族自治区', c: '柳州市', d: '城中区', lat: 24.367, lng: 109.4274 }
      : { p: DEFAULT_WEATHER_CITY.p, c: DEFAULT_WEATHER_CITY.c, d: DEFAULT_WEATHER_CITY.d, lat: 24.367, lng: 109.4274 });
}
function resolveWeatherCity(w) {
  if (w && w.p && w.c && w.d) {
    const hit = findWeatherCity(w.p, w.c, w.d);
    if (hit) return hit;
  }
  return defaultWeatherCity();
}
function weatherCityKey(w) { return w.lat.toFixed(3) + ',' + w.lng.toFixed(3); }
function weatherCityText(w) {
  const c = w || S.weatherCity || defaultWeatherCity();
  return shortCity(c.c) + ' · ' + c.d;
}
function weatherCityBtnHTML() {
  return '<button type="button" class="w-city" id="wCityBtn"><span>📍 <b>' + esc(weatherCityText()) + '</b></span><span>切换城市 ▾</span></button>';
}
function renderWeather() {
  const box = $('#weatherCard');
  if (!S.weatherOn) {
    box.innerHTML = '<span class="muted">天气已关闭（默认关闭，不产生任何外部请求；可在「设置 → 外观与今日页」里开启）</span>';
    return;
  }
  const wc = S.weatherCity || (S.weatherCity = defaultWeatherCity());
  const key = weatherCityKey(wc);
  let cache = null;
  try { cache = JSON.parse(localStorage.getItem('gxxd_weather_v3') || 'null'); } catch (e) {}
  if (cache && cache.key === key && Date.now() - cache.ts < 30 * 60000) { paintWeather(cache.data); return; }
  box.innerHTML = '<div class="w-row"><span class="muted">天气加载中…</span></div>' + weatherCityBtnHTML();
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + wc.lat + '&longitude=' + wc.lng +
    '&current=temperature_2m,weather_code,precipitation&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
    '&timezone=Asia%2FShanghai&forecast_days=1';
  fetch(url).then(r => r.json()).then(data => {
    if (!data || data.error || !data.current || typeof data.current.temperature_2m !== 'number') throw new Error('bad weather data');
    if (!S.weatherOn) return;
    const cur = S.weatherCity || defaultWeatherCity();
    if (weatherCityKey(cur) !== key) return;
    try { localStorage.setItem('gxxd_weather_v3', JSON.stringify({ ts: Date.now(), key, data })); } catch (e) {}
    paintWeather(data);
  }).catch(() => {
    if (!S.weatherOn) return;
    const cur = S.weatherCity || defaultWeatherCity();
    if (weatherCityKey(cur) !== key) return;
    box.innerHTML = '<div class="w-row"><span class="muted">天气获取失败（不影响课表使用）</span></div>' + weatherCityBtnHTML();
  });
}
function paintWeather(d) {
  const c = d.current || {};
  const w = WMO[c.weather_code] || ['—', '🌡️'];
  const rain = (d.daily && d.daily.precipitation_probability_max && d.daily.precipitation_probability_max[0]) || 0;
  const tmax = d.daily && d.daily.temperature_2m_max ? Math.round(d.daily.temperature_2m_max[0]) : '--';
  const tmin = d.daily && d.daily.temperature_2m_min ? Math.round(d.daily.temperature_2m_min[0]) : '--';
  $('#weatherCard').innerHTML =
    '<div class="w-row">' +
      '<div class="w-ico">' + w[1] + '</div>' +
      '<div class="w-main"><div class="w-temp">' + Math.round(c.temperature_2m) + '°</div>' +
      '<div class="w-desc">' + w[0] + ' · ' + tmin + '~' + tmax + '°</div></div>' +
      '<div class="w-rain">降水概率 ' + rain + '%' + (rain >= 50 ? '<br>出门带伞' : '') + '</div>' +
    '</div>' + weatherCityBtnHTML();
}
function openWeatherCitySheet() {
  const R = window.KB_REGIONS || [];
  if (!R.length) { toast('城市数据缺失'); return; }
  const cur = S.weatherCity || defaultWeatherCity();
  let pi = R.findIndex(x => x[0] === cur.p); if (pi < 0) pi = 0;
  const st = { step: 0, pi, ci: Math.max(0, R[pi][1].findIndex(x => x[0] === cur.c)) };
  const mask = openSheet(
    '<h3>选择天气城市</h3>' +
    '<div class="wc-crumb" id="wcCrumb"></div>' +
    '<div class="wc-list" id="wcList"></div>' +
    '<div class="btns"><button class="cancel" id="wcClose">取消</button></div>');
  const crumbEl = mask.querySelector('#wcCrumb');
  const listEl = mask.querySelector('#wcList');
  const itemHTML = (name, on, kind, idx) =>
    '<button type="button" class="wc-item' + (on ? ' on' : '') + '" data-kind="' + kind + '" data-i="' + idx + '"><span>' + esc(name) + '</span><i>' + (on ? '当前' : '›') + '</i></button>';
  const draw = () => {
    const P = R[st.pi], C = P[1][st.ci];
    let crumb, items;
    if (st.step === 0) {
      crumb = '<span class="cur">1 选省份</span><i>›</i><span>2 选城市</span><i>›</i><span>3 选区县</span>';
      items = R.map((p, i) => itemHTML(p[0], p[0] === cur.p, 'p', i)).join('');
    } else if (st.step === 1) {
      crumb = '<button type="button" class="wc-crumb-b" data-step="0">' + esc(P[0]) + '</button><i>›</i><span class="cur">2 选城市</span><i>›</i><span>3 选区县</span>';
      items = P[1].map((c, i) => itemHTML(c[0], P[0] === cur.p && c[0] === cur.c, 'c', i)).join('');
    } else {
      crumb = '<button type="button" class="wc-crumb-b" data-step="0">' + esc(P[0]) + '</button><i>›</i><button type="button" class="wc-crumb-b" data-step="1">' + esc(C[0]) + '</button><i>›</i><span class="cur">3 选区县</span>';
      items = C[1].map((d, i) => itemHTML(d, P[0] === cur.p && C[0] === cur.c && d === cur.d, 'd', i)).join('');
    }
    crumbEl.innerHTML = crumb;
    listEl.innerHTML = items;
    listEl.scrollTop = 0;
    const onEl = listEl.querySelector('.wc-item.on');
    if (onEl) {
      const lr = listEl.getBoundingClientRect(), or = onEl.getBoundingClientRect();
      listEl.scrollTop = Math.max(0, or.top - lr.top - (listEl.clientHeight - or.height) / 2);
    }
  };
  mask.querySelector('#wcClose').onclick = closeSheet;
  crumbEl.addEventListener('click', e => {
    const b = e.target.closest('button[data-step]');
    if (!b) return;
    st.step = +b.dataset.step;
    draw();
  });
  listEl.addEventListener('click', e => {
    const b = e.target.closest('.wc-item');
    if (!b) return;
    const i = +b.dataset.i;
    const kind = b.dataset.kind;
    if (kind === 'p') { st.pi = i; st.ci = 0; st.step = 1; draw(); return; }
    if (kind === 'c') { st.ci = i; st.step = 2; draw(); return; }
    const P = R[st.pi], C = P[1][st.ci], co = C[2][i];
    S.weatherCity = { p: P[0], c: C[0], d: C[1][i], lat: co[0], lng: co[1] };
    save();
    try { localStorage.removeItem('gxxd_weather'); localStorage.removeItem('gxxd_weather_v3'); } catch (e2) {}
    closeSheet();
    renderWeather();
    toast('天气城市已切换：' + weatherCityText());
  });
  draw();
}

/* ---------- 渲染：今日 ---------- */
function renderToday() {
  const now = new Date();
  $('#todayDate').textContent = fmtMD(now) + ' 周' + WEEK_CN[dow(now) - 1];
  $('#todayLunar').textContent = lunarOf(now);
  const isCur = activeSemesterIsCurrent(now);
  const sem = activeSem();
  $('#weekBadge').textContent = isCur ? '第' + weekNo(now) + '周' : '非当前学期';
  if (!isCur) {
    $('#todayCount').textContent = '';
    $('#todayList').innerHTML = '<div class="empty">今天不在当前选中的学期内<br>当前选中的是「' + esc(sem ? sem.name : '') + '」<br>可在「设置 → 学期与提醒」切回当前学期</div>';
    const nx = $('#nextCard'); if (nx) nx.hidden = true;
    renderCdCard();
    return;
  }
  const list = coursesOn(now);
  const P = periods();
  $('#todayCount').textContent = list.length ? list.length + ' 节' : '';
  const box = $('#todayList');
  if (!list.length) {
    box.innerHTML = '<div class="empty">今天没有课 🎉<br>去「课表」页看看本周安排，或 <button type="button" class="link-btn" id="todayCxImport">从学习通导入课表</button></div>';
  } else {
    box.innerHTML = list.map(c => {
      const st = courseState(c, now, P);
      let cls = 'todo', state = '未开始', bar = '';
      if (st.state === 'live') {
        cls = 'live'; state = '上课中';
        bar = '<div class="tl-bar"><i style="width:' + Math.round(st.progress * 100) + '%"></i></div>';
      } else if (st.state === 'done') { cls = 'done'; state = '已结束'; }
      const t1 = pFirst(c.start), t2 = pLast(c.start + c.len - 1);
      return '<div class="tl-item ' + cls + '"><div class="tl-time"><div class="t1">' + t1 + '</div><div class="t2">' + t2 + '</div></div>' +
        '<div class="tl-body"><div class="tl-name">' + esc(c.name) + '</div>' +
        '<div class="tl-meta">' + esc(c.room || '教室未定') + (c.teacher ? ' · ' + esc(c.teacher) : '') + ' · 第' + (c.len <= 1 ? c.start : c.start + '-' + (c.start + c.len - 1)) + '节</div>' + bar + '</div>' +
        '<div class="tl-state">' + state + '</div></div>';
    }).join('');
  }
  // 顶部卡片：正在上课 / 下一节课 / 已全部结束（统一由 core.js dayState 判断）
  const ds = dayState(list, now, P);
  const nx = $('#nextCard');
  if (ds.phase === 'live') {
    const mins = ds.minutesToEnd;
    const left = mins <= 0 ? '即将下课' : '距下课 ' + (mins >= 60 ? Math.floor(mins / 60) + '小时' + (mins % 60) + '分' : mins + '分钟');
    nx.innerHTML = '<span class="n-cd">' + left + '</span>' +
      '<div class="n-label">正在上课</div><div class="n-name">' + esc(ds.course.name) + '</div>' +
      '<div class="n-meta">' + esc(ds.course.room || '教室未定') + (ds.course.teacher ? ' · ' + esc(ds.course.teacher) : '') + ' · ' + pLast(ds.course.start + ds.course.len - 1) + ' 下课</div>';
    nx.hidden = false;
  } else if (ds.phase === 'next') {
    const next = ds.course;
    const mins = ds.minutesToStart;
    const left = mins <= 0 ? '马上' : (mins >= 60 ? Math.floor(mins / 60) + '小时' + (mins % 60) + '分' : mins + '分钟');
    nx.innerHTML = '<span class="n-cd">' + left + '后</span>' +
      '<div class="n-label">下一节课</div><div class="n-name">' + esc(next.name) + '</div>' +
      '<div class="n-meta">' + esc(next.room || '') + ' · ' + pFirst(next.start) + ' 开始</div>';
    nx.hidden = false;
  } else if (ds.phase === 'ended') {
    nx.innerHTML = '<div class="n-label">今日课程已全部结束</div><div class="n-name">收工 🎉</div>';
    nx.hidden = false;
  } else { nx.hidden = true; }
  renderCdCard();
}
function nearestCd() {
  const today = sod(new Date());
  const items = [];
  S.countdowns.forEach(c => items.push({ name: c.name, date: c.date, tag: '纪念日' }));
  S.exams.forEach(e => items.push({ name: e.name, date: e.date, tag: '考试' }));
  return items.map(i => {
    const [y, m, d] = i.date.split('-').map(Number);
    return Object.assign(i, { days: Math.round((new Date(y, m - 1, d) - today) / DAY) });
  }).filter(i => i.days >= 0).sort((a, b) => a.days - b.days);
}
function renderCdCard() {
  const items = nearestCd().slice(0, 3);
  $('#cdCard').innerHTML = items.length ? items.map(i =>
    '<div class="cd-row"><div><div class="cd-name">' + esc(i.name) + '</div><div class="cd-date">' + i.date + ' · ' + i.tag + '</div></div>' +
    '<div class="cd-days">' + (i.days === 0 ? '今天' : i.days + '<small> 天</small>') + '</div></div>').join('')
    : '<div class="muted">还没有倒数日，去「设置 → 外观与今日页」添加，考试会自动出现在这里</div>';
}

/* ---------- 渲染：课表周视图（三页轨道：上一周 | 本周 | 下一周，只滑动课表区域） ---------- */
let weekOffset = 0;
let weekSwiped = false;   // 刚滑动过，抑制松手后的误点击
let weekSliding = false;  // 翻页动画进行中
const EXAM_MIN_H = 34;
// 解析考试时间："09:00-11:00"（兼容全角冒号、波浪线、中文横线）
function parseExamRange(time) {
  const s = String(time || '').replace(/\s+/g, '').replace(/：/g, ':').replace(/[–—~～至]/g, '-');
  const m = s.match(/(\d{1,2}):(\d{1,2})-(\d{1,2}):(\d{1,2})/);
  if (!m) return null;
  const a = (+m[1]) * 60 + (+m[2]);
  const b = (+m[3]) * 60 + (+m[4]);
  if (!isFinite(a) || !isFinite(b) || b <= a) return null;
  return { start: a, end: b };
}
// 把分钟数换算成课表纵向像素：节次行内按时间线性插值，课间只占 2px 行距
function examTimeToY(mins, P, rowH) {
  const rowsTop = WEEK_HEAD_H + WEEK_GAP;
  const n = P.length;
  if (!n) return rowsTop;
  if (mins <= toMin(P[0][0])) return rowsTop;
  if (mins >= toMin(P[n - 1][1])) return rowsTop + (n - 1) * (rowH + WEEK_GAP) + rowH;
  for (let i = 0; i < n; i++) {
    const s = toMin(P[i][0]), e = toMin(P[i][1]);
    const y = rowsTop + i * (rowH + WEEK_GAP);
    if (mins >= s && mins <= e) return y + ((mins - s) / Math.max(1, e - s)) * rowH;
    if (i < n - 1) {
      const ns = toMin(P[i + 1][0]);
      if (mins > e && mins < ns) return y + rowH + ((mins - e) / Math.max(1, ns - e)) * WEEK_GAP;
    }
  }
  return rowsTop + (n - 1) * (rowH + WEEK_GAP) + rowH;
}
// 在课表格子上叠加考试块：按星期列定位、按考试起止时间拉伸高度；同一时段多场考试并排
function layoutWeekExams(g, off, P, rowH, now) {
  const base = addDays(semStart(), (baseWeek(now) - 1 + weekOffset + off) * 7);
  const byDay = {};
  (S.exams || []).forEach(e => {
    if (!e || !e.date || !e.time) return;
    const range = parseExamRange(e.time);
    if (!range) return;
    for (let d = 1; d <= 7; d++) {
      if (fmtYMD(addDays(base, d - 1)) === e.date) {
        (byDay[d] = byDay[d] || []).push({ e, s: range.start, en: range.end });
        break;
      }
    }
  });
  const W = g.clientWidth;
  if (!W) return;
  const dayW = (W - 40 - 7 * WEEK_GAP) / 7;
  const rowsTop = WEEK_HEAD_H + WEEK_GAP;
  const bottomLimit = rowsTop + (P.length - 1) * (rowH + WEEK_GAP) + rowH;
  Object.keys(byDay).forEach(k => {
    const day = +k;
    const arr = byDay[k].sort((a, b) => a.s - b.s || a.en - b.en);
    // 把互相重叠的考试归为一组，组内按空闲轨道并排分列
    const clusters = [];
    let cur = [], endMax = -1;
    arr.forEach(it => {
      if (!cur.length || it.s < endMax) {
        cur.push(it);
        if (it.en > endMax) endMax = it.en;
      } else {
        clusters.push(cur); cur = [it]; endMax = it.en;
      }
    });
    if (cur.length) clusters.push(cur);
    clusters.forEach(cl => {
      const laneEnds = [];
      cl.forEach(it => {
        let lane = laneEnds.findIndex(x => x <= it.s);
        if (lane < 0) { lane = laneEnds.length; laneEnds.push(it.en); }
        else laneEnds[lane] = it.en;
        it.lane = lane;
      });
      const lanes = laneEnds.length;
      const subGap = 2;
      const subW = Math.max(8, (dayW - (lanes - 1) * subGap) / lanes);
      cl.forEach(it => {
        const e = it.e;
        const x = 40 + WEEK_GAP + (day - 1) * (dayW + WEEK_GAP) + it.lane * (subW + subGap);
        const y1 = examTimeToY(it.s, P, rowH);
        const y2 = examTimeToY(it.en, P, rowH);
        let top, h;
        if (y2 <= rowsTop) { top = rowsTop; h = EXAM_MIN_H; }
        else if (y1 >= bottomLimit) { top = Math.max(rowsTop, bottomLimit - EXAM_MIN_H); h = EXAM_MIN_H; }
        else {
          top = Math.max(rowsTop, y1);
          let bottom = Math.min(bottomLimit, y2);
          if (bottom - top < EXAM_MIN_H) bottom = Math.min(bottomLimit, top + EXAM_MIN_H);
          h = bottom - top;
          if (h < EXAM_MIN_H) { top = Math.max(rowsTop, bottomLimit - EXAM_MIN_H); h = Math.min(EXAM_MIN_H, bottomLimit - rowsTop); }
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'g-exam' + (h < 56 ? ' short' : '') + (lanes > 1 ? ' split' : '');
        btn.dataset.id = e.id;
        btn.style.left = x.toFixed(2) + 'px';
        btn.style.top = top.toFixed(2) + 'px';
        btn.style.width = subW.toFixed(2) + 'px';
        btn.style.height = h.toFixed(2) + 'px';
        const meta = [e.room || '考场待定', e.seat ? e.seat + '号' : ''].filter(Boolean).join(' · ');
        btn.innerHTML = '<em class="g-exam-tag">考试</em><b>' + esc(e.name) + '</b><span>' + esc(meta) + '</span>';
        g.appendChild(btn);
      });
    });
  });
}

function weekGridHTML(off, P, now) {
  const base = addDays(semStart(), (baseWeek(now) - 1 + weekOffset + off) * 7);
  const w = weekNo(base);
  const curToday = activeSemesterIsCurrent(now);
  let html = '<div class="g-head g-head-corner" style="grid-column:1;grid-row:1"></div>';
  let todayD = 0;
  for (let d = 1; d <= 7; d++) {
    const date = addDays(base, d - 1);
    const isToday = curToday && fmtYMD(date) === fmtYMD(now);
    if (isToday) todayD = d;
    const dateTxt = (date.getMonth() + 1) + '/' + date.getDate();
    const headTxt = '周' + WEEK_CN[d - 1];
    html += '<div class="g-head' + (isToday ? ' today' : '') + '" style="grid-column:' + (d + 1) + ';grid-row:1">' +
      '<span class="g-head-day">' + headTxt + '</span><small>' + dateTxt + '</small></div>';
  }
  P.forEach((row, i) => {
    let part = '';
    if (i > 0) {
      const gapMin = toMin(row[0]) - toMin(P[i - 1][1]);
      if (gapMin >= 90) {
        const s = toMin(row[0]);
        part = s < 12 * 60 ? '上午' : (s < 18 * 60 ? '下午' : '晚修');
      }
    }
    html += '<div class="g-time" style="grid-row:' + (i + 2) + '">' + (part ? '<em>' + part + '</em>' : '') +
      '<b>' + row[0].slice(0, 5) + '</b><span>' + row[1].slice(0, 5) + '</span></div>';
    for (let d = 1; d <= 7; d++) {
      html += '<button class="g-cell' + (d === todayD ? ' today' : '') + '" data-day="' + d + '" data-p="' + (i + 1) + '" style="grid-column:' + (d + 1) + ';grid-row:' + (i + 2) + '"></button>';
    }
  });
  S.courses.filter(c => inWeeks(c.weeks, w)).forEach(c => {
    if (c.start > P.length) return;
    const span = Math.max(1, Math.min(c.len, P.length - c.start + 1));
    const nm = cleanCourseName(c.name);
    const ci = courseTheme(nm);
    html += '<button class="g-course c' + ci + (span >= 3 ? ' long' : '') + '" data-id="' + c.id + '" style="grid-column:' + (c.day + 1) + ';grid-row:' + (c.start + 1) + ' / span ' + span + '">' +
      '<b>' + esc(nm) + '</b><span>' + esc(c.room || '') + '</span></button>';
  });
  if (off === 0) html += '<div class="nowline" id="nowline" hidden></div>';
  return html;
}

// 把轨道复位到中间一页（无动画）
function resetWeekTrack() {
  const tr = $('#gridTrack');
  if (!tr) return;
  const W = tr.offsetWidth / 3;
  tr.style.transition = 'none';
  tr.style.transform = 'translate3d(' + (-W) + 'px,0,0)';
  void tr.offsetWidth;
}

// 当前时间线的纵向位置由 core.js 的 nowlineY 计算，与今日页共用同一套 periodAt/作息模板
function renderWeek() {
  const now = new Date();
  const P = periods();
  // 一屏显示：按 grid-wrap 实际可用高度均分节次行（渲染时若页面不可见 clientHeight=0，则退回 58px）
  const avail = $('#gridWrap').clientHeight;
  let rowH = 58;
  if (avail > 0) {
    const inner = avail - 12; // grid-wrap padding 6+6
    rowH = Math.floor((inner - WEEK_HEAD_H - P.length * WEEK_GAP) / P.length);
    rowH = Math.max(26, Math.min(96, rowH));
  }
  const rows = WEEK_HEAD_H + 'px repeat(' + P.length + ', ' + rowH + 'px)';
  [['#gridPrev', -1], ['#grid', 0], ['#gridNext', 1]].forEach(([sel, off]) => {
    const g = $(sel);
    if (!g) return;
    g.classList.toggle('tight', rowH < 48);
    g.style.gridTemplateRows = rows;
    g.innerHTML = weekGridHTML(off, P, now);
    layoutWeekExams(g, off, P, rowH, now);
  });
  const isCur = activeSemesterIsCurrent(now);
  const w = weekNo(addDays(semStart(), (baseWeek(now) - 1 + weekOffset) * 7));
  $('#wLabel').textContent = '第 ' + w + ' 周';
  const wNow = $('#wNow');
  if (wNow) {
    wNow.hidden = weekOffset === 0;
    wNow.textContent = isCur ? '回本周' : '回第1周';
  }
  const hint = $('#weekHint');
  if (hint) {
    const noCourses = !S.courses.length;
    hint.hidden = !noCourses;
    if (noCourses) hint.innerHTML = '还没有课表 · 点空白格手动添加，或 <button type="button" class="link-btn" id="weekCxImport">从学习通导入课表</button>';
  }
  // 当前时间线（只画在中间那页上）：仅当前学期、停在本周且处于首节开始到末节结束之间时显示；首节前/末节后隐藏
  const line = $('#nowline');
  if (line) {
    if (isCur && weekOffset === 0) {
      const y = nowlineY(nowMinutes(now), P, rowH);
      if (y === null) {
        line.dataset.phase = 'off';
        line.hidden = true;
      } else {
        const ds = dayState(coursesOn(now), now, P);
        line.dataset.phase = ds.phase;
        line.hidden = false;
        line.style.top = y.toFixed(2) + 'px';
      }
    } else {
      line.hidden = true;
    }
  }
  resetWeekTrack();
  renderTopbar();
}

// 翻到相邻周：dir = -1 上一周，+1 下一周（带滑动动画；页面不可见时直接切换）
function slideWeek(dir) {
  const tr = $('#gridTrack');
  if (!tr || weekSliding || $('#page-week').offsetParent === null) {
    weekOffset += dir; renderWeek(); return;
  }
  const W = tr.offsetWidth / 3;
  weekSliding = true;
  tr.style.transition = '';
  tr.style.transform = 'translate3d(' + (-W - dir * W) + 'px,0,0)';
  let done = false;
  const finish = () => {
    if (done) return; done = true;
    tr.removeEventListener('transitionend', finish);
    weekOffset += dir;
    weekSliding = false;
    renderWeek();
  };
  tr.addEventListener('transitionend', finish);
  setTimeout(finish, 420);
}

// 左右滑动课表翻周：只拖动 grid-wrap 里的轨道，周标题/按钮/底部提示都不动
function initWeekSwipe() {
  const wrap = $('#gridWrap');
  if (!wrap) return;
  let sx = 0, sy = 0, st = 0, axis = null, W = 0, baseX = 0, lastDx = 0;
  wrap.addEventListener('touchstart', e => {
    if (weekSliding || e.touches.length !== 1) { axis = null; return; }
    const t = e.touches[0];
    sx = t.clientX; sy = t.clientY; st = Date.now();
    axis = null; lastDx = 0;
    const tr = $('#gridTrack');
    W = tr.offsetWidth / 3;
    baseX = -W;
  }, { passive: true });
  wrap.addEventListener('touchmove', e => {
    if (axis === 'v' || weekSliding) return;
    const t = e.touches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (axis === null) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        axis = 'h';
        $('#gridTrack').style.transition = 'none';
      } else if (Math.abs(dy) > 8) { axis = 'v'; return; }
      else return;
    }
    e.preventDefault();
    lastDx = dx;
    $('#gridTrack').style.transform = 'translate3d(' + (baseX + dx) + 'px,0,0)';
  }, { passive: false });
  const endSwipe = () => {
    if (axis !== 'h') { axis = null; return; }
    axis = null;
    const tr = $('#gridTrack');
    const dt = Math.max(1, Date.now() - st);
    const speed = Math.abs(lastDx) / dt; // px/ms
    const thresh = Math.max(36, W * 0.16);
    let dir = 0;
    if (lastDx < -thresh || (speed > 0.4 && lastDx < -18)) dir = 1;
    else if (lastDx > thresh || (speed > 0.4 && lastDx > 18)) dir = -1;
    if (Math.abs(lastDx) > 10) { weekSwiped = true; setTimeout(() => { weekSwiped = false; }, 350); }
    tr.style.transition = '';
    if (dir) {
      weekSliding = true;
      tr.style.transform = 'translate3d(' + (-W - dir * W) + 'px,0,0)';
      let done = false;
      const finish = () => {
        if (done) return; done = true;
        tr.removeEventListener('transitionend', finish);
        weekOffset += dir;
        weekSliding = false;
        renderWeek();
      };
      tr.addEventListener('transitionend', finish);
      setTimeout(finish, 420);
    } else {
      tr.style.transform = 'translate3d(' + (-W) + 'px,0,0)';
    }
  };
  wrap.addEventListener('touchend', endSwipe, { passive: true });
  wrap.addEventListener('touchcancel', endSwipe, { passive: true });
}

/* ---------- 作息模板面板（设置页折叠 + 课表页右上角快捷切换） ---------- */
let tplOpen = false;
function templateOptsHTML(cur) {
  const list = (IS_SINGLE && SCHOOL.template)
    ? PERIOD_TEMPLATES.filter(t => t.id === SCHOOL.template)
    : PERIOD_TEMPLATES;
  return list.map(t =>
    '<button type="button" class="tpl-opt' + (t.id === cur.id ? ' on' : '') + '" data-tpl="' + t.id + '">' +
      '<div class="tpl-opt-top"><b>' + t.label + '</b><i>' + esc(t.tag) + '</i></div>' +
      '<div class="tpl-opt-sub">' + t.short + ' · ' + t.span + '</div>' +
    '</button>').join('');
}
function renderTemplatePanel() {
  const cur = templateOf(S.season);
  const wTpl = $('#wTplLabel');
  if (wTpl) wTpl.textContent = cur.label.replace(/\s+/g, '');
  const fold = $('#tplFold');
  if (!fold) return;
  $('#tplCurrent').textContent = '当前：' + cur.label + ' · ' + cur.short;
  $('#tplArrow').textContent = tplOpen ? '收起 ▴' : '展开 ▾';
  $('#tplToggle').setAttribute('aria-expanded', tplOpen ? 'true' : 'false');
  $('#tplBody').hidden = !tplOpen;
  $('#tplOpts').innerHTML = templateOptsHTML(cur);
}
function openWeekTemplateSheet() {
  const cur = templateOf(S.season);
  const mask = openSheet(
    '<h3>切换作息模板</h3>' +
    '<div class="muted" style="margin:-6px 0 12px;line-height:1.6">按学校作息节数选择，课表节次和时间会立即重排。</div>' +
    '<div class="tpl-opts">' + templateOptsHTML(cur) + '</div>' +
    '<div class="tpl-tip">切换后课表按新模板的节次和时间重排；超出新节数的课程会提示并压缩到末节。</div>');
  mask.querySelectorAll('.tpl-opt').forEach(btn => {
    btn.onclick = () => applyTemplate(btn.dataset.tpl);
  });
}
function toggleTemplatePanel() {
  tplOpen = !tplOpen;
  renderTemplatePanel();
  if ($('#page-week').classList.contains('on')) renderWeek();
}
function applyTemplate(id) {
  const next = PERIODS[id] ? templateOf(id) : null;
  if (!next) return;
  if (id === S.season) {
    tplOpen = false; closeSheet(); renderTemplatePanel(); renderWeek();
    toast('当前已是「' + next.label + '」模板');
    return;
  }
  const newLen = next.rows.length;
  const bad = S.courses.filter(c => c.start + c.len - 1 > newLen);
  const commit = fix => {
    let adjusted = 0;
    if (fix && bad.length) {
      S.courses = S.courses.map(c => {
        const end = c.start + c.len - 1;
        if (end <= newLen) return c;
        adjusted++;
        const start = Math.min(c.start, newLen);
        return Object.assign({}, c, { start, len: Math.max(1, Math.min(c.len, newLen - start + 1)) });
      });
    }
    S.season = id;
    save();
    tplOpen = false;
    closeSheet();
    renderAll(); pushReminders();
    toast('已切换到「' + next.label + '」（' + next.short + '）' + (adjusted ? ' · ' + adjusted + ' 门课已压缩到 ' + newLen + ' 节内' : ''));
  };
  if (!bad.length) { commit(false); return; }
  const names = Array.from(new Set(bad.map(c => c.name))).slice(0, 4).join('、');
  const mask = openSheet(
    '<h3>切换到「' + next.label + '」模板？</h3>' +
    '<div class="muted" style="line-height:1.8">新模板一天只有 ' + newLen + ' 节。当前有 <b>' + bad.length + '</b> 门课排在第 ' + newLen + ' 节之后' +
    (names ? '（' + esc(names) + (bad.length > 4 ? ' 等' : '') + '）' : '') + '。<br>继续后会把这些课压缩到第 ' + newLen + ' 节以内，节次时间也会按新模板重算。</div>' +
    '<div class="btns"><button class="cancel" id="tplCancel">取消</button><button class="ok" id="tplOk">继续切换</button></div>');
  mask.querySelector('#tplCancel').onclick = closeSheet;
  mask.querySelector('#tplOk').onclick = () => commit(true);
}
const COURSE_THEME_COUNT = 8;
function courseTheme(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % COURSE_THEME_COUNT;
}

/* ---------- 渲染：成绩 ---------- */
let gradeTerm = '';
function termLabel(g) {
  if (!g.xnm) return '未分学期';
  const t = g.xqm === '3' ? 1 : (g.xqm === '12' ? 2 : 3);
  return g.xnm + '-' + (+g.xnm + 1) + ' 第' + t + '学期';
}
function renderGrade() {
  const terms = Array.from(new Set(S.grades.map(termLabel)));
  if (gradeTerm && terms.indexOf(gradeTerm) < 0) gradeTerm = '';
  $('#gradeChips').innerHTML = ['全部'].concat(terms).map(t =>
    '<button data-t="' + esc(t) + '" class="' + ((t === '全部' ? !gradeTerm : gradeTerm === t) ? 'on' : '') + '">' + esc(t) + '</button>').join('');
  const list = S.grades.filter(g => !gradeTerm || termLabel(g) === gradeTerm);
  const nums = list.map(g => parseFloat(g.score)).filter(n => !isNaN(n));
  const gpas = list.map(g => parseFloat(g.gpa)).filter(n => !isNaN(n));
  const credits = list.reduce((s, g) => s + (parseFloat(g.credit) || 0), 0);
  const avg = nums.length ? (nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(1) : '--';
  const gpa = gpas.length ? (gpas.reduce((a, b) => a + b, 0) / gpas.length).toFixed(2) : '--';
  $('#gradeStats').innerHTML =
    '<div><b>' + list.length + '</b><span>课程门数</span></div>' +
    '<div><b>' + avg + '</b><span>平均分</span></div>' +
    '<div><b>' + gpa + '</b><span>平均绩点</span></div>' +
    '<div><b>' + credits + '</b><span>总学分</span></div>';
  $('#gradeList').innerHTML = list.length ? list.map(g => {
    const n = parseFloat(g.score);
    const cls = isNaN(n) ? '' : (n < 60 ? 'fail' : (n >= 85 ? 'good' : ''));
    return '<div class="gr-row"><div class="gr-name">' + esc(g.name) +
      '<small>' + esc(g.kind || '') + (g.credit ? ' · ' + g.credit + '学分' : '') + (g.gpa ? ' · 绩点' + g.gpa : '') + '</small></div>' +
      '<div class="gr-score ' + cls + '">' + esc(g.score) + '</div></div>';
  }).join('') : '<div class="empty">暂无成绩<br>绑定正方教务账号后点「立即同步教务」</div>';
}

/* ---------- 渲染：考试 ---------- */
function renderExam() {
  const today = sod(new Date());
  const list = S.exams.slice().sort((a, b) => (a.date + a.time) < (b.date + b.time) ? -1 : 1);
  $('#examList').innerHTML = list.length ? list.map(e => {
    const [y, m, d] = e.date.split('-').map(Number);
    const days = Math.round((new Date(y, m - 1, d) - today) / DAY);
    const past = days < 0;
    return '<div class="ex-card' + (past ? ' past' : '') + '" data-id="' + e.id + '">' +
      '<div class="ex-top"><div class="ex-name">' + esc(e.name) + '</div>' +
      '<div class="ex-cd">' + (past ? '已结束' : (days === 0 ? '今天' : days + ' 天后')) + '</div></div>' +
      '<div class="ex-meta">' + (e.batch ? esc(e.batch) + '<br>' : '') + e.date + ' ' + esc(e.time || '') + '<br>' + esc(e.room || '地点未定') + (e.seat ? ' · 座位 ' + esc(e.seat) : '') +
      (e.source === 'jw' ? ' · 教务同步' : ' · 手动') + '</div></div>';
  }).join('') : '<div class="empty">暂无考试安排<br>同步教务或手动添加</div>';
}

/* ---------- 渲染：我的 ---------- */
function isWebVendor(v) { return v === 'web' || v === 'scuec'; }
function isZfWebAuthText(s) {
  const t = String(s || '').toLowerCase();
  return /lzzy\.net|lzzy\.edu\.cn/.test(t) || /柳职|柳州职业技术/.test(t);
}
// 柳职大：正方教务 + 新版统一身份认证（带动态 JS 校验），走 App 内网页登录拿会话再复用正方接口
function isZfWebAuthProfile(p) {
  return !!(p && p.vendor === 'zf'
    && isZfWebAuthText([p.school, p.base, p.apiRoot, p.ssoUrl].join(' ')));
}
function hostOfUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  try { return new URL(s).hostname; } catch (e) { return s.replace(/^https?:\/\//i, '').split(/[\/?#]/)[0]; }
}
function renderMe() {
  // 1) 学校档案列表
  const box = $('#schoolBox');
  const addSchoolBtn = $('#addSchoolBtn');
  if (addSchoolBtn) addSchoolBtn.hidden = IS_SINGLE;
  if (IS_SINGLE) {
    const p = ACTIVE || PROFILES[0];
    if (!p) {
      box.innerHTML = '<div class="empty" style="padding:18px 6px">正在初始化学校档案…</div>';
    } else {
      let sub;
      if (isZfWebAuthProfile(p)) {
        sub = (p.user ? esc(p.user) + ' · ' : '') + '新版统一认证 · 网页登录同步' + (p.base ? ' · ' + esc(p.base.replace(/^https?:\/\//, '')) : '');
      } else if (p.vendor === 'zf') {
        sub = (p.user ? esc(p.user) + (p.ssoUrl ? ' · 已绑定统一身份认证' : ' · 已绑定教务账号') : '正方新版 · 未绑定账号') + (p.base ? ' · ' + esc(p.base.replace(/^https?:\/\//, '')) : '');
      } else if (isWebVendor(p.vendor)) {
        sub = '网页登录导入（不保存密码）' + (p.user ? ' · ' + esc(p.user) : '') + (p.base ? ' · ' + esc(p.base.replace(/^https?:\/\//, '')) : '');
      } else {
        sub = '手动档案 · 本地排课（不联网）';
      }
      const showEdit = p.vendor === 'zf' && !isZfWebAuthProfile(p);
      box.innerHTML = '<div class="pf-row on" data-id="' + esc(p.id) + '">' +
        '<div class="pf-main"><div class="pf-name"><span class="pf-t">' + esc(p.school) + '</span></div>' +
        '<div class="pf-sub">' + sub + '</div></div>' +
        (showEdit ? '<button class="mini" data-act="edit">' + (p.hasPass ? '账号' : '绑定') + '</button>' : '') +
        '</div>';
    }
  } else if (!PROFILES.length) {
    box.innerHTML = '<div class="empty" style="padding:18px 6px">还没添加学校<br>点右上角「＋ 添加学校」，填教务网址自动识别<br>识别不了也能保存为手动档案，手排课表一样用</div>';
  } else {
    box.innerHTML = PROFILES.map(p => {
      const on = ACTIVE && p.id === ACTIVE.id;
      let sub;
      if (p.vendor === 'zf') {
        if (isZfWebAuthProfile(p)) {
          sub = (p.user ? esc(p.user) + ' · ' : '') + '新版统一认证 · 网页登录同步' + (p.base ? ' · ' + esc(p.base.replace(/^https?:\/\//, '')) : '');
        } else {
          sub = (p.user ? esc(p.user) + (p.ssoUrl ? ' · 已绑定统一身份认证' : ' · 已绑定教务账号') : '正方新版 · 未绑定账号') + (p.base ? ' · ' + esc(p.base.replace(/^https?:\/\//, '')) : '');
        }
      } else if (isWebVendor(p.vendor)) {
        sub = '网页登录导入（不保存密码）' + (p.user ? ' · ' + esc(p.user) : '') + (p.base ? ' · ' + esc(p.base.replace(/^https?:\/\//, '')) : '');
      } else {
        sub = '手动档案 · 本地排课（不联网）';
      }
      const editLabel = (p.vendor === 'zf' && !p.hasPass && !isZfWebAuthProfile(p)) ? '绑定' : '编辑';
      return '<div class="pf-row' + (on ? ' on' : '') + '" data-id="' + esc(p.id) + '">' +
        '<div class="pf-main"><div class="pf-name"><span class="pf-t">' + esc(p.school) + '</span>' + (on ? '<span class="badge">当前</span>' : '') + '</div>' +
        '<div class="pf-sub">' + sub + '</div></div>' +
        '<button class="mini" data-act="edit">' + editLabel + '</button>' +
        '<button class="mini danger" data-act="del">删除</button></div>';
    }).join('');
  }

  // 2) 同步卡片
  const cxCount = S.courses.filter(c => c.source === 'chaoxing').length;
  const cxInfo = $('#cxCourseInfo');
  const clearCxBtn = $('#clearCxBtn');
  if (cxInfo) cxInfo.textContent = cxCount ? '已导入 ' + cxCount + ' 条' : '未导入';
  if (clearCxBtn) clearCxBtn.disabled = !cxCount;
  const isWebActive = !!(ACTIVE && isWebVendor(ACTIVE.vendor));
  const isZfWebAuth = !!(ACTIVE && isZfWebAuthProfile(ACTIVE));
  const canSync = !!(ACTIVE && ((ACTIVE.vendor === 'zf' && (ACTIVE.hasPass || isZfWebAuth)) || isWebActive));
  const sb = $('#syncBtn');
  if (sb) {
    sb.textContent = isWebActive ? '网页登录并读取课表'
      : (canSync ? '立即同步教务'
      : (!ACTIVE ? '先添加学校' : (ACTIVE.vendor === 'zf' ? '绑定教务账号并同步' : '手动档案：绑定教务后可同步')));
  }
  $('#syncInfo').textContent = S.lastSync ? (isWebActive ? '上次导入：' : '上次同步：') + new Date(S.lastSync).toLocaleString('zh-CN') : (isWebActive ? '尚未导入课表' : '尚未同步');
  $('#syncErr').textContent = ACTIVE ? (S.lastErr || '') : '';
  const asw = $('#autoSync');
  asw.checked = !!S.autoSync;
  asw.disabled = isWebActive;
  if (asw.parentElement) asw.parentElement.style.display = isWebActive ? 'none' : '';
  renderSemesterList();
  $('#remindOn').checked = !!S.remindOn;
  $('#lead').value = String(S.lead);
  const cdnChk = $('#countdownNotifyOn');
  if (cdnChk) cdnChk.checked = !!S.countdownNotifyOn;
  $('#soundOn').checked = !!S.soundOn;
  $('#vibrateOn').checked = !!S.vibrateOn;
  $('#weatherOn').checked = !!S.weatherOn;
  $$('#themePick button').forEach(b => b.classList.toggle('on', b.dataset.t === S.theme));
  $('#cdList').innerHTML = S.countdowns.length ? S.countdowns.map(c =>
    '<div class="cd-row"><div><div class="cd-name">' + esc(c.name) + '</div><div class="cd-date">' + c.date + '</div></div>' +
    '<button class="mini danger" data-cd="' + c.id + '">删除</button></div>').join('') : '<div class="muted" style="padding:6px 0">暂无倒数日</div>';

  // 3) 设置主页摘要 + 二级页数据
  const setTxt = (sel, txt) => { const el = $(sel); if (el) el.textContent = txt; };
  const setBadge = (sel, txt) => {
    const el = $(sel);
    if (!el) return;
    el.textContent = txt || '';
    el.style.display = txt ? '' : 'none';
  };
  const themeNames = { default: '默认', dark: '深色', glass: '玻璃', ios: 'iOS', mamba: '曼巴', eva: '初号机', nailong: '奶龙' };
  const syncShort = S.lastSync ? fmtSyncBadge(S.lastSync) : '';
  let schoolSum, schoolBadge = '';
  if (ACTIVE) {
    const st = ACTIVE.vendor === 'zf' ? (isZfWebAuthProfile(ACTIVE) ? '新版统一认证'
      : (ACTIVE.hasPass ? '已绑定' : '未绑定账号'))
      : (isWebVendor(ACTIVE.vendor) ? '网页登录导入' : '手动档案');
    schoolSum = ACTIVE.school + ' · ' + st;
    if (cxCount) schoolSum += ' · 学习通 ' + cxCount + ' 条';
    if (syncShort) schoolBadge = '已同步 ' + syncShort;
    else schoolBadge = isWebActive ? '未导入' : (ACTIVE.vendor === 'zf' ? '未同步' : '');
  } else if (cxCount) {
    schoolSum = '学习通课表 ' + cxCount + ' 条 · 未绑定教务';
  } else {
    schoolSum = '未添加学校';
  }
  setTxt('#sumSchool', schoolSum);
  setBadge('#badgeSchool', schoolBadge);
  const sd = semStart();
  const semNow = activeSem();
  setTxt('#sumSemester', (semNow ? semNow.name + ' · ' : '') + '开学 ' + fmtMD(sd) + (activeSemesterIsCurrent(new Date()) ? '' : ' · 非当前'));
  setBadge('#badgeSemester', (S.remindOn ? '提前' + S.lead + '分钟' : '提醒关闭') + (S.countdownNotifyOn ? ' · 倒计时' : ''));
  let appSum = (themeNames[S.theme] || '默认') + '主题 · 天气' + (S.weatherOn ? '开启' : '关闭');
  if (S.countdowns.length) appSum += ' · 倒数日 ' + S.countdowns.length + ' 个';
  setTxt('#sumAppearance', appSum);
  setTxt('#sumTouch', (S.soundOn || S.vibrateOn)
    ? ('音效' + (S.soundOn ? '开启' : '关闭') + ' · 震动' + (S.vibrateOn ? '开启' : '关闭'))
    : '音效与震动均已关闭');
  setTxt('#sumData', '本地数据 · 教务密码本机加密');
  const ver = appVer();
  setTxt('#sumAbout', '版本 ' + ver + ' · 检查更新');
  setTxt('#ver', ver);
  setTxt('#abAppName', APP_NAME);
  setTxt('#abVer', ver);
  setTxt('#abVer2', 'v' + ver);
  const dataStats = $('#dataStats');
  if (dataStats) {
    dataStats.innerHTML =
      '<div><b>' + S.courses.length + '</b><span>课程</span></div>' +
      '<div><b>' + S.exams.length + '</b><span>考试</span></div>' +
      '<div><b>' + S.grades.length + '</b><span>成绩</span></div>' +
      '<div><b>' + S.countdowns.length + '</b><span>倒数日</span></div>';
  }
  const auck = $('#autoUpdateChk');
  if (auck) auck.checked = S.autoUpdateCheck !== false;
  const ups = $('#updStatus');
  if (ups && (!ups.textContent.trim() || ups.textContent.indexOf('当前版本') === 0)) ups.textContent = '当前版本 v' + ver;
  const pv = $('#privacyBody');
  if (pv) pv.innerHTML = privacyHTML();
  const wb = $('#whitelistBody');
  if (wb) wb.innerHTML = whitelistContentHtml();

  // 4) 顶栏
  renderTopbar();
}

/* ---------- 学期管理（多学期切换） ---------- */
function renderSemesterList() {
  const box = $('#semList');
  if (!box) return;
  const nowCur = latestStartedSemester(new Date());
  const list = (S.semesters || []).slice().sort((a, b) => String(a.start).localeCompare(String(b.start)));
  box.innerHTML = list.map(sm => {
    const on = sm.id === S.activeSemId;
    const sd = parseYMD(sm.start);
    const curTag = nowCur && nowCur.id === sm.id && !on ? '<span class="sem-tag">当前学期</span>' : '';
    return '<div class="sem-row' + (on ? ' on' : '') + '" data-id="' + esc(sm.id) + '">' +
      '<div class="sem-main"><div class="sem-name"><span>' + esc(sm.name) + '</span>' +
      (on ? '<span class="badge">使用中</span>' : '') + curTag + '</div>' +
      '<div class="sem-sub">第1周 ' + fmtMD(sd) + ' 周' + WEEK_CN[dow(sd) - 1] + ' · ' + sm.courses.length + ' 门课 · ' + sm.exams.length + ' 场考试</div></div>' +
      (!on ? '<button type="button" class="mini" data-sem-act="switch">切换</button>' : '') +
      '<button type="button" class="mini" data-sem-act="edit">编辑</button></div>';
  }).join('');
}
function nextSemesterDefaultStart() {
  const list = S.semesters || [];
  if (!list.length) return S.semesterStart || '2026-08-31';
  let latest = list[0];
  list.forEach(x => { if (parseYMD(x.start) > parseYMD(latest.start)) latest = x; });
  return fmtYMD(addDays(parseYMD(latest.start), 26 * 7));
}
function switchSemester(id) {
  if (!id || id === S.activeSemId) return;
  const target = (S.semesters || []).find(x => x.id === id);
  if (!target) return;
  syncActiveSemester();
  S.activeSemId = target.id;
  S.courses = target.courses || [];
  S.exams = target.exams || [];
  S.semesterStart = target.start;
  weekOffset = 0; gradeTerm = '';
  save(); renderAll(); pushReminders();
  toast('已切换到「' + target.name + '」');
}
function openSemesterSheet(editId) {
  const editing = editId ? (S.semesters || []).find(x => x.id === editId) : null;
  const start = editing ? editing.start : nextSemesterDefaultStart();
  const name = editing ? editing.name : defaultSemesterName(start);
  const isActive = !!(editing && editing.id === S.activeSemId);
  const mask = openSheet(
    '<h3>' + (editing ? '编辑学期' : '添加学期') + '</h3>' +
    '<div class="f-row"><label>学期名称</label><input id="semName" value="' + esc(name) + '" placeholder="如：2026-2027 第2学期"></div>' +
    '<div class="f-row"><label>开学日期（第1周周一）</label><input type="date" id="semDate" value="' + esc(start) + '" readonly></div>' +
    (editing
      ? '<div class="muted" style="line-height:1.7">该学期已有 ' + editing.courses.length + ' 门课程、' + editing.exams.length + ' 场考试' + (isActive ? '（使用中）' : '') + '。</div>'
      : '<div class="muted" style="line-height:1.7">新学期的课程和考试独立保存，不影响其他学期；添加后会自动切换到新学期。</div>') +
    '<div class="btns">' +
      (editing && S.semesters.length > 1 ? '<button type="button" class="del" id="semDel">删除</button>' : '') +
      '<button type="button" class="cancel" id="semCancel">取消</button>' +
      '<button type="button" class="ok" id="semOk">' + (editing ? '保存' : '添加并切换') + '</button></div>');
  mask.querySelector('#semCancel').onclick = closeSheet;
  if (!editing) {
    let autoName = name;
    mask.querySelector('#semDate').addEventListener('change', e => {
      const nm = mask.querySelector('#semName');
      const v = nm ? nm.value.trim() : '';
      const nextAuto = defaultSemesterName(e.target.value);
      if (nm && (!v || v === autoName)) nm.value = nextAuto;
      autoName = nextAuto;
    });
  }
  mask.querySelector('#semOk').onclick = () => {
    const nm = mask.querySelector('#semName').value.trim();
    const st = mask.querySelector('#semDate').value;
    if (!nm) { toast('学期名称必填'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(st)) { toast('请选择开学日期'); return; }
    if (!editing) {
      syncActiveSemester();
      const id = 'sem_' + uid();
      const obj = { id, name: nm, start: st, courses: [], exams: [] };
      S.semesters.push(obj);
      S.activeSemId = id;
      S.courses = obj.courses;
      S.exams = obj.exams;
      S.semesterStart = st;
    } else {
      editing.name = nm;
      editing.start = st;
      if (editing.id === S.activeSemId) S.semesterStart = st;
    }
    weekOffset = 0; gradeTerm = '';
    save(); closeSheet(); renderAll(); pushReminders();
    toast(editing ? '学期已更新' : '已添加并切换到「' + nm + '」');
  };
  if (editing && S.semesters.length > 1) mask.querySelector('#semDel').onclick = () => confirmDeleteSemester(editing.id);
}
function confirmDeleteSemester(id) {
  const sm = (S.semesters || []).find(x => x.id === id);
  if (!sm) return;
  if (S.semesters.length <= 1) { toast('至少保留一个学期'); return; }
  const wasActive = id === S.activeSemId;
  const mask = openSheet(
    '<h3>删除学期？</h3>' +
    '<div class="muted" style="line-height:1.8">将删除「' + esc(sm.name) + '」及其中的 <b>' + sm.courses.length + '</b> 门课程、<b>' + sm.exams.length + '</b> 场考试，不可恢复。</div>' +
    '<div class="btns"><button type="button" class="cancel" id="semDelCancel">取消</button><button type="button" class="del" id="semDelOk">删除</button></div>');
  mask.querySelector('#semDelCancel').onclick = closeSheet;
  mask.querySelector('#semDelOk').onclick = () => {
    S.semesters = S.semesters.filter(x => x.id !== id);
    if (wasActive) {
      let next = latestStartedSemester(new Date());
      if (!next || !S.semesters.some(x => x.id === next.id)) {
        next = S.semesters.slice().sort((a, b) => String(a.start).localeCompare(String(b.start)))[0];
      }
      S.activeSemId = next.id;
      S.courses = next.courses || [];
      S.exams = next.exams || [];
      S.semesterStart = next.start;
    }
    weekOffset = 0; gradeTerm = '';
    save(); closeSheet(); renderAll(); pushReminders();
    toast(wasActive ? '已删除学期并切换到「' + (activeSem() ? activeSem().name : '') + '」' : '已删除学期');
  };
}

/* 顶栏：课表页显示“本周课程”和整周摘要，其余页显示 App 名与学校状态 */
function renderTopbar() {
  const weekOn = $('#page-week').classList.contains('on');
  document.body.classList.toggle('week-tab', weekOn);
  const badge = $('#weekBadge');
  if (badge) badge.style.display = weekOn ? 'none' : '';
  if (weekOn) {
    const now = new Date();
    const isCur = activeSemesterIsCurrent(now);
    const base = addDays(semStart(), (baseWeek(now) - 1 + weekOffset) * 7);
    const w = weekNo(base);
    const end = addDays(base, 6);
    const list = S.courses.filter(c => inWeeks(c.weeks, w));
    const periodsCount = list.reduce((n, c) => n + Math.max(1, c.len || 1), 0);
    const range = (base.getMonth() + 1) + '月' + base.getDate() + '日 – ' + (end.getMonth() + 1) + '月' + end.getDate() + '日';
    const summary = list.length ? list.length + ' 次课 · ' + periodsCount + ' 节' : (isCur ? '本周无课' : '无课');
    if (isCur) {
      $('#tbTitle').textContent = weekOffset === 0 ? '本周课程' : '第 ' + w + ' 周课程';
      $('#tbSub').textContent = '第 ' + w + ' 周 · ' + range + ' · ' + summary;
    } else {
      const sm = activeSem();
      $('#tbTitle').textContent = '第 ' + w + ' 周课程';
      $('#tbSub').textContent = (sm ? sm.name + ' · ' : '') + range + ' · ' + summary;
    }
  } else {
    $('#tbTitle').textContent = APP_NAME;
    const cxImported = S.courses.some(c => c.source === 'chaoxing');
    $('#tbSub').textContent = (ACTIVE ? ACTIVE.school : (cxImported ? '学习通导入' : '未添加学校')) + ' · 第三方工具';
  }
}

/* ---------- 弹窗 ---------- */
let _sheetTimer = 0;
function openSheet(html) {
  const root = $('#modalRoot');
  clearTimeout(_sheetTimer);
  root.innerHTML = '<div class="mask"><div class="sheet">' + html + '</div></div>';
  const mask = root.firstElementChild;
  void mask.offsetWidth;
  mask.classList.add('sheet-in');
  mask.addEventListener('click', e => { if (e.target === mask) closeSheet(); });
  return mask;
}
function closeSheet() {
  const mask = $('#modalRoot .mask');
  if (!mask || mask.classList.contains('sheet-out')) return;
  mask.classList.remove('sheet-in');
  mask.classList.add('sheet-out');
  clearTimeout(_sheetTimer);
  _sheetTimer = setTimeout(() => {
    const cur = $('#modalRoot .mask');
    if (cur && cur.classList.contains('sheet-out')) cur.remove();
  }, 160);
}
/* ---------- 主题化日期选择器：替代系统白底日期弹窗 ---------- */
let _dpInput = null, _dpView = null;
function closeDatePicker() {
  const el = $('#datePickerMask');
  if (el) el.remove();
  _dpInput = null; _dpView = null;
}
function renderDatePicker() {
  const mask = $('#datePickerMask');
  if (!mask || !_dpInput || !_dpView) return;
  const sel = /^\d{4}-\d{2}-\d{2}$/.test(_dpInput.value) ? _dpInput.value : fmtYMD(new Date());
  const today = fmtYMD(new Date());
  const y = _dpView.getFullYear(), m = _dpView.getMonth();
  const startDow = (new Date(y, m, 1).getDay() + 6) % 7; // 周一为第一列
  const days = new Date(y, m + 1, 0).getDate();
  const total = Math.ceil((startDow + days) / 7) * 7;
  let cells = '';
  for (let i = 0; i < total; i++) {
    const d = new Date(y, m, 1 - startDow + i);
    const key = fmtYMD(d);
    const cls = ['dp-day'];
    if (d.getMonth() !== m) cls.push('other');
    if (key === today) cls.push('today');
    if (key === sel) cls.push('sel');
    cells += '<button type="button" class="' + cls.join(' ') + '" data-d="' + key + '">' + d.getDate() + '</button>';
  }
  mask.querySelector('.dp-title').textContent = y + '年' + (m + 1) + '月';
  mask.querySelector('.dp-grid').innerHTML = cells;
  mask.querySelectorAll('.dp-day').forEach(b => b.onclick = () => {
    const inp = _dpInput;
    closeDatePicker();
    if (!inp) return;
    inp.value = b.dataset.d;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
function openDatePicker(inp) {
  closeDatePicker();
  _dpInput = inp;
  const cur = /^\d{4}-\d{2}-\d{2}$/.test(inp.value) ? new Date(inp.value + 'T00:00:00') : new Date();
  _dpView = new Date(cur.getFullYear(), cur.getMonth(), 1);
  const wrap = document.createElement('div');
  wrap.id = 'datePickerMask';
  wrap.className = 'dp-mask';
  wrap.innerHTML =
    '<div class="dp-panel">' +
      '<div class="dp-head"><b>选择日期</b><button type="button" class="dp-close" aria-label="关闭">✕</button></div>' +
      '<div class="dp-nav">' +
        '<button type="button" data-nav="-12" aria-label="上一年">«</button>' +
        '<button type="button" data-nav="-1" aria-label="上一月">‹</button>' +
        '<span class="dp-title"></span>' +
        '<button type="button" data-nav="1" aria-label="下一月">›</button>' +
        '<button type="button" data-nav="12" aria-label="下一年">»</button>' +
      '</div>' +
      '<div class="dp-week"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>' +
      '<div class="dp-grid"></div>' +
      '<div class="dp-foot"><button type="button" class="dp-today">今天</button><button type="button" class="dp-cancel">取消</button></div>' +
    '</div>';
  const root = $('#modalRoot') || document.body;
  root.appendChild(wrap);
  wrap.addEventListener('click', e => { if (e.target === wrap) closeDatePicker(); });
  wrap.querySelector('.dp-close').onclick = closeDatePicker;
  wrap.querySelector('.dp-cancel').onclick = closeDatePicker;
  wrap.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => {
    _dpView = new Date(_dpView.getFullYear(), _dpView.getMonth() + Number(b.dataset.nav), 1);
    renderDatePicker();
  });
  wrap.querySelector('.dp-today').onclick = () => {
    const inp2 = _dpInput;
    const key = fmtYMD(new Date());
    closeDatePicker();
    if (inp2) { inp2.value = key; inp2.dispatchEvent(new Event('change', { bubbles: true })); }
  };
  renderDatePicker();
}
/* ---------- 主题化下拉选择器：替代系统白底下拉弹窗 ---------- */
let _pickSel = null, _pickOpenAt = 0;
function closeSelectPicker() {
  const el = $('#selectPickerMask');
  if (el) el.remove();
  _pickSel = null;
}
function openSelectPicker(sel) {
  closeSelectPicker();
  if (!sel || !sel.options || !sel.options.length) return;
  _pickSel = sel;
  _pickOpenAt = Date.now();
  const labEl = sel.closest('.f-row') && sel.closest('.f-row').querySelector('label')
    || sel.closest('.set-row') && sel.closest('.set-row').querySelector('span');
  const title = labEl ? labEl.textContent.trim() : '请选择';
  const opts = Array.from(sel.options).map((o, i) =>
    '<button type="button" class="pick-opt' + (i === sel.selectedIndex ? ' on' : '') + '" data-i="' + i + '">' +
      '<span>' + esc(o.textContent) + '</span><i>✓</i></button>').join('');
  const wrap = document.createElement('div');
  wrap.id = 'selectPickerMask';
  wrap.className = 'pick-mask';
  wrap.innerHTML =
    '<div class="pick-panel">' +
      '<div class="dp-head"><b>' + esc(title) + '</b><button type="button" class="dp-close" aria-label="关闭">✕</button></div>' +
      '<div class="pick-list">' + opts + '</div>' +
    '</div>';
  const root = $('#modalRoot') || document.body;
  root.appendChild(wrap);
  wrap.addEventListener('click', e => { if (e.target === wrap) closeSelectPicker(); });
  wrap.querySelector('.dp-close').onclick = closeSelectPicker;
  wrap.querySelectorAll('.pick-opt').forEach(b => b.onclick = () => {
    const target = _pickSel;
    closeSelectPicker();
    if (!target) return;
    target.selectedIndex = Number(b.dataset.i);
    target.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function openCourseSheet(preset, editId) {
  const P = periods();
  const c = editId ? S.courses.find(x => x.id === editId) : null;
  const v = c || Object.assign({ name: '', teacher: '', room: '', day: preset ? preset.day : 1, start: preset ? preset.p : 1, len: 2, weeks: [[1, 20]] }, {});
  const mask = openSheet(
    '<h3>' + (c ? '编辑课程' : '添加课程') + '</h3>' +
    '<div class="f-row"><label>课程名称</label><input id="fName" value="' + esc(v.name) + '" placeholder="如：C语言程序设计"></div>' +
    '<div class="f-2"><div class="f-row"><label>教师</label><input id="fTeacher" value="' + esc(v.teacher) + '"></div>' +
    '<div class="f-row"><label>教室</label><input id="fRoom" value="' + esc(v.room) + '" placeholder="如：实训楼305"></div></div>' +
    '<div class="f-2"><div class="f-row"><label>星期</label><select id="fDay">' + [1, 2, 3, 4, 5, 6, 7].map(d => '<option value="' + d + '"' + (v.day === d ? ' selected' : '') + '>周' + WEEK_CN[d - 1] + '</option>').join('') + '</select></div>' +
    '<div class="f-row"><label>开始节次</label><select id="fStart">' + P.map((r, i) => '<option value="' + (i + 1) + '"' + (v.start === i + 1 ? ' selected' : '') + '>第' + (i + 1) + '节 ' + r[0] + '</option>').join('') + '</select></div></div>' +
    '<div class="f-2"><div class="f-row"><label>连上几节</label><select id="fLen">' + [1, 2, 3, 4].map(n => '<option value="' + n + '"' + (v.len === n ? ' selected' : '') + '>' + n + ' 节</option>').join('') + '</select></div>' +
    '<div class="f-row"><label>周次（如 1-16 或 1-8,10-16）</label><input id="fWeeks" value="' + weeksText(v.weeks) + '"></div></div>' +
    '<div class="btns">' + (c ? '<button class="del" id="fDel">删除</button>' : '') + '<button class="cancel" id="fCancel">取消</button><button class="ok" id="fOk">保存</button></div>');
  mask.querySelector('#fCancel').onclick = closeSheet;
  if (c) mask.querySelector('#fDel').onclick = () => {
    S.courses = S.courses.filter(x => x.id !== editId);
    save(); closeSheet(); renderAll(); pushReminders(); toast('已删除');
  };
  mask.querySelector('#fOk').onclick = () => {
    const name = mask.querySelector('#fName').value.trim();
    if (!name) { toast('课程名不能为空'); return; }
    const obj = {
      id: c ? c.id : uid(), name,
      teacher: mask.querySelector('#fTeacher').value.trim(),
      room: mask.querySelector('#fRoom').value.trim(),
      day: +mask.querySelector('#fDay').value,
      start: +mask.querySelector('#fStart').value,
      len: +mask.querySelector('#fLen').value,
      weeks: parseWeeks(mask.querySelector('#fWeeks').value),
      source: c ? c.source : 'manual'
    };
    if (obj.start + obj.len - 1 > periods().length) { toast('超出当天节次范围'); return; }
    if (c) S.courses = S.courses.map(x => x.id === editId ? obj : x);
    else S.courses.push(obj);
    save(); closeSheet(); renderAll(); pushReminders(); toast('已保存');
  };
}

/* ---------- 从学习通导入课表（分享链接 → 原生解析 → 预览 → 适配现有课表） ---------- */
let cxSeq = 0, cxPendingToken = '', cxSheetSeq = 0;

function chaoxingSig(c) {
  return [c.name, c.day, c.start, c.len, weeksText(c.weeks)].join('|');
}

function parseChaoxingWeeks(str, maxWeek, weekType) {
  const set = {};
  String(str || '').split(/[,，、\s]+/).forEach(s => {
    const n = parseInt(s, 10);
    if (!(n > 0) || (maxWeek && n > maxWeek)) return;
    if (weekType === 1 && n % 2 === 0) return; // 单周
    if (weekType === 0 && n % 2 === 1) return; // 双周
    set[n] = 1;
  });
  const arr = Object.keys(set).map(Number).sort((a, b) => a - b);
  if (!arr.length) return [[1, maxWeek || 16, weekType === 1 ? 1 : weekType === 0 ? 2 : 0]];
  const ranges = [];
  let s = arr[0], prev = arr[0], step = 0, cnt = 1;
  const flush = () => {
    if (cnt === 1) ranges.push([s, s, 0]);
    else if (step === 2) ranges.push([s, prev, s % 2 === 1 ? 1 : 2]);
    else ranges.push([s, prev, 0]);
  };
  for (let i = 1; i < arr.length; i++) {
    const n = arr[i], d = n - prev;
    if (step === 0 && (d === 1 || d === 2)) {
      step = d; prev = n; cnt++;
    } else if ((step === 1 && d === 1) || (step === 2 && d === 2)) {
      prev = n; cnt++;
    } else {
      flush();
      s = n; prev = n; step = 0; cnt = 1;
    }
  }
  flush();
  return ranges;
}

function normalizeChaoxingLessons(resp) {
  const cur = (resp && resp.curriculum) || {};
  const maxWeek = parseInt(cur.maxWeek, 10) || 0;
  const seen = {};
  const out = [];
  ((resp && resp.lessons) || []).forEach(x => {
    const name = String(x && x.name != null ? x.name : '').replace(/\s+/g, ' ').trim();
    const day = parseInt(x && x.dayOfWeek, 10);
    const start = parseInt(x && x.beginNumber, 10);
    if (!name || !(day >= 1 && day <= 7) || !(start >= 1)) return;
    let len = parseInt(x.length, 10);
    if (!(len >= 1)) len = 1;
    const weeks = parseChaoxingWeeks(x.weeks, maxWeek, parseInt(x.weekType, 10));
    const room = String(x.location || x.onlineLocation || '').replace(/\s+/g, ' ').trim();
    const teacher = String(x.teacherName || '').replace(/\s+/g, ' ').trim();
    const c = { name, teacher, room, day, start, len, weeks, source: 'chaoxing' };
    const sig = chaoxingSig(c);
    if (seen[sig]) return;
    seen[sig] = 1;
    out.push(c);
  });
  out.sort((a, b) => a.day - b.day || a.start - b.start || a.name.localeCompare(b.name, 'zh-CN'));
  return out;
}

function chaoxingAdaptCourses(list) {
  if (!list.length) return { courses: [], switched: null, clipped: 0 };
  let maxEnd = 0;
  list.forEach(c => { maxEnd = Math.max(maxEnd, c.start + c.len - 1); });
  let tpl = templateOf(S.season);
  let switched = null;
  if (maxEnd > tpl.rows.length) {
    const fit = PERIOD_TEMPLATES.find(t => t.rows.length >= maxEnd) || PERIOD_TEMPLATES[PERIOD_TEMPLATES.length - 1];
    if (fit.id !== S.season) { switched = fit; tpl = fit; }
  }
  const maxLen = tpl.rows.length;
  let clipped = 0;
  const courses = list.map(c => {
    let start = c.start, len = c.len, over = false;
    if (start > maxLen) { start = maxLen; over = true; }
    if (start + len - 1 > maxLen) { len = Math.max(1, maxLen - start + 1); over = true; }
    if (over) clipped++;
    return Object.assign({}, c, { start, len });
  });
  return { courses, switched, clipped };
}

function weeksOverlap(a, b) {
  for (const ra of (a || [])) {
    for (const rb of (b || [])) {
      const lo = Math.max(ra[0], rb[0]), hi = Math.min(ra[1], rb[1]);
      for (let w = lo; w <= hi; w++) {
        if (inWeeks([ra], w) && inWeeks([rb], w)) return true;
      }
    }
  }
  return false;
}

function coursesOverlap(a, b) {
  if (a.day !== b.day) return false;
  const a1 = a.start, a2 = a.start + a.len - 1;
  const b1 = b.start, b2 = b.start + b.len - 1;
  if (a2 < b1 || b2 < a1) return false;
  return weeksOverlap(a.weeks, b.weeks);
}

function chaoxingAnalyzeRows(imp, existing) {
  const pool = (existing || []).slice();
  const seen = {};
  pool.forEach(c => { seen[chaoxingSig(c)] = 1; });
  return imp.map(c => {
    const row = Object.assign({}, c, { dup: false, conflict: false });
    const sig = chaoxingSig(row);
    if (seen[sig]) { row.dup = true; return row; }
    seen[sig] = 1;
    row.conflict = pool.some(x => coursesOverlap(x, row));
    pool.push(row);
    return row;
  });
}

function openChaoxingSheet() {
  const sheetId = ++cxSheetSeq;
  cxPendingToken = '';
  const mask = openSheet('<div id="cxBody"></div>');
  const sheet = mask.querySelector('.sheet');
  const drawInput = () => {
    sheet.innerHTML =
      '<h3>从学习通导入课表</h3>' +
      '<div class="muted" style="line-height:1.8">直接登录学习通账号，自动读取你账号里的课表，不用从电脑复制链接。登录在超星官方页面完成，账号密码不经过本 App、也不会被保存；登录状态只留在本机。</div>' +
      '<button type="button" class="cx-login-btn" id="cxLogin">登录学习通并自动导入</button>' +
      '<div class="cx-or"><span>或者粘贴课表分享链接</span></div>' +
      '<div class="f-row"><label>学习通课表分享链接</label>' +
      '<textarea id="cxLink" placeholder="https://kb.chaoxing.com/res/app/curriculum/schedule.html?curriculumUuid=..."></textarea></div>' +
      '<div class="cx-status" id="cxStatus"></div>' +
      '<div class="btns"><button type="button" class="cancel" id="cxCancel">取消</button><button type="button" class="ok" id="cxParse">解析链接</button></div>';
    const status = sheet.querySelector('#cxStatus');
    const input = sheet.querySelector('#cxLink');
    const btn = sheet.querySelector('#cxParse');
    const loginBtn = sheet.querySelector('#cxLogin');
    sheet.querySelector('#cxCancel').onclick = () => { cxPendingToken = ''; closeSheet(); };
    loginBtn.onclick = () => {
      const token = 'cx' + (++cxSeq);
      cxPendingToken = token;
      btn.disabled = true;
      loginBtn.disabled = true;
      status.className = 'cx-status';
      status.textContent = '正在打开学习通登录页…';
      try {
        if (window.KB && KB.loginChaoxing) KB.loginChaoxing(token);
        else throw new Error('no bridge');
      } catch (e) {
        if (cxPendingToken === token) cxPendingToken = '';
        btn.disabled = false;
        loginBtn.disabled = false;
        status.className = 'cx-status bad';
        status.textContent = '当前环境不支持登录学习通，请在 App 内使用';
      }
    };
    btn.onclick = () => {
      const link = input.value.trim();
      if (!link) { status.className = 'cx-status bad'; status.textContent = '先把学习通课表的分享链接粘贴进来'; return; }
      const token = 'cx' + (++cxSeq);
      cxPendingToken = token;
      btn.disabled = true;
      loginBtn.disabled = true;
      status.className = 'cx-status';
      status.textContent = '正在获取学习通课表…';
      try {
        if (window.KB && KB.importChaoxing) KB.importChaoxing(link, token);
        else throw new Error('no bridge');
      } catch (e) {
        if (cxPendingToken === token) cxPendingToken = '';
        btn.disabled = false;
        loginBtn.disabled = false;
        status.className = 'cx-status bad';
        status.textContent = '当前环境不支持联网解析，请在 App 内使用';
      }
    };
  };
  drawInput();
  window.KB_onChaoxingStage = function (token, stage) {
    if (sheetId !== cxSheetSeq) return;
    if (token && cxPendingToken && token !== cxPendingToken) return;
    const status = sheet.querySelector('#cxStatus');
    if (!status) return;
    if (stage === 'fetch') {
      status.className = 'cx-status';
      status.textContent = '登录成功，正在按周读取学习通课表…';
    }
  };
  window.KB_onChaoxing = function (r, token) {
    if (sheetId !== cxSheetSeq) return;
    if (token && cxPendingToken && token !== cxPendingToken) return;
    if (token === cxPendingToken) cxPendingToken = '';
    const status = sheet.querySelector('#cxStatus');
    const btn = sheet.querySelector('#cxParse');
    const loginBtn = sheet.querySelector('#cxLogin');
    if (!status || !btn) return;
    btn.disabled = false;
    if (loginBtn) loginBtn.disabled = false;
    if (!r || !r.ok) {
      if (r && r.code === 'cancel') {
        status.className = 'cx-status';
        status.textContent = '已取消学习通登录';
        return;
      }
      status.className = 'cx-status bad';
      status.textContent = (r && r.err) || '解析失败，请检查链接是否完整';
      return;
    }
    const parsed = normalizeChaoxingLessons(r);
    if (!parsed.length) {
      status.className = 'cx-status bad';
      status.textContent = '链接能打开，但里面没有可识别的课程（课程名、星期或节次为空）';
      return;
    }
    drawPreview(r, parsed);
  };
  function drawPreview(resp, parsed) {
    const cur = resp.curriculum || {};
    const adapted = chaoxingAdaptCourses(parsed);
    const year = parseInt(cur.schoolYear, 10);
    const termName = year ? (year + '-' + (year + 1) + ' 第' + (String(cur.semester) === '2' ? '2' : '1') + '学期') : '';
    const findSemByName = name => {
      const norm = s => String(s || '').replace(/\s+/g, '');
      const key = norm(name);
      return (S.semesters || []).find(x => norm(x.name) === key) || null;
    };
    const targetSem = termName ? findSemByName(termName) : null;
    const targetIsNew = !!(termName && !targetSem);
    const targetNewStart = targetIsNew ? nextSemesterDefaultStart() : '';
    const targetCourses = targetSem ? targetSem.courses : (targetIsNew ? [] : S.courses);
    const rows = chaoxingAnalyzeRows(adapted.courses, targetCourses);
    const ready = rows.filter(x => !x.dup);
    const dupN = rows.length - ready.length;
    const conflictN = ready.filter(x => x.conflict).length;
    const baseStart = targetSem ? targetSem.start : (targetIsNew ? targetNewStart : S.semesterStart);
    const alignDate = cur.firstWeekDate && cur.firstWeekDate !== baseStart ? cur.firstWeekDate : '';
    const hasOther = targetCourses.some(c => c.source !== 'chaoxing');
    const alignDefault = !!alignDate && !hasOther;
    const term = termName || '当前选中的学期';
    const meta = [term];
    if (cur.currentWeek) meta.push('当前第 ' + cur.currentWeek + ' 周');
    meta.push(rows.length + ' 条课程安排');
    let html = '<h3>从学习通导入课表</h3>' +
      '<div class="cx-meta">' + esc(meta.join(' · ')) + '</div>' +
      '<div class="cx-list">' + rows.map(c => {
        const end = c.start + c.len - 1;
        const range = end === c.start ? '第' + c.start + '节' : '第' + c.start + '-' + end + '节';
        const extra = weeksText(c.weeks) + '周 · ' + (c.room || '教室未定') + (c.teacher ? ' · ' + c.teacher : '');
        let tag = '';
        if (c.dup) tag = '<span class="cx-tag dup">已存在</span>';
        else if (c.conflict) tag = '<span class="cx-tag warn">冲突</span>';
        return '<div class="cx-row">' +
          '<div class="cx-when">周' + WEEK_CN[c.day - 1] + '<br>' + range + '</div>' +
          '<div class="cx-info"><b>' + esc(c.name) + '</b><small>' + esc(extra) + '</small></div>' +
          tag + '</div>';
      }).join('') + '</div>';
    const notes = [];
    if (dupN) notes.push('已存在 ' + dupN + ' 条，自动跳过');
    if (conflictN) notes.push(conflictN + ' 条与现有课表时间冲突，已标出');
    if (targetIsNew) notes.push('将新建学期「' + termName + '」并切换过去');
    else if (targetSem && targetSem.id !== S.activeSemId) notes.push('将切换到已有学期「' + targetSem.name + '」');
    if (adapted.switched) notes.push('将自动切换到「' + adapted.switched.label + '」作息模板');
    if (adapted.clipped) notes.push(adapted.clipped + ' 条超出模板节次，已压缩到末节');
    if (notes.length) html += '<div class="cx-note">' + esc(notes.join('；')) + '</div>';
    if (alignDate) {
      html += '<label class="switch-row cx-align"><span>按学习通第 1 周对齐开学日期（' + alignDate + '）' +
        (hasOther ? '<br><small class="muted">该学期已有其他来源课程，勾选会同时改变它们的周次</small>' : '') +
        '</span><input type="checkbox" id="cxAlign"' + (alignDefault ? ' checked' : '') + '></label>';
    }
    html += '<div class="btns"><button type="button" class="cancel" id="cxBack">返回</button>' +
      '<button type="button" class="ok" id="cxOk"' + (ready.length ? '' : ' disabled') + '>' +
      (ready.length ? '确认导入（' + ready.length + '）' : '没有新课程可导入') + '</button></div>';
    sheet.innerHTML = html;
    sheet.querySelector('#cxBack').onclick = () => { cxPendingToken = ''; drawInput(); };
    const okBtn = sheet.querySelector('#cxOk');
    okBtn.onclick = () => {
      if (!ready.length) return;
      const alignEl = sheet.querySelector('#cxAlign');
      const useAlign = !!(alignEl && alignEl.checked && alignDate);
      const add = ready.map(c => ({
        id: uid(), name: c.name, teacher: c.teacher, room: c.room,
        day: c.day, start: c.start, len: c.len, weeks: c.weeks, source: 'chaoxing'
      }));
      syncActiveSemester();
      let switchedName = '';
      let dest = targetSem;
      if (termName) {
        if (!dest) {
          dest = {
            id: 'sem_' + uid(), name: termName,
            start: useAlign ? alignDate : targetNewStart,
            courses: [], exams: []
          };
          S.semesters.push(dest);
        } else if (useAlign) {
          dest.start = alignDate;
        }
        if (S.activeSemId !== dest.id) {
          S.activeSemId = dest.id;
          S.courses = dest.courses || [];
          S.exams = dest.exams || [];
          S.semesterStart = dest.start;
          switchedName = dest.name;
        } else if (useAlign) {
          S.semesterStart = alignDate;
        }
      } else if (useAlign) {
        S.semesterStart = alignDate;
      }
      if (adapted.switched) S.season = adapted.switched.id;
      S.courses = S.courses.concat(add);
      save();
      closeSheet();
      weekOffset = 0; gradeTerm = '';
      renderAll();
      pushReminders();
      const parts = ['已导入 ' + add.length + ' 条学习通课程'];
      if (dupN) parts.push('跳过 ' + dupN + ' 条重复');
      if (conflictN) parts.push(conflictN + ' 条冲突');
      if (switchedName) parts.push('已切换到「' + switchedName + '」');
      if (adapted.switched) parts.push('已切到 ' + adapted.switched.label + ' 模板');
      if (useAlign) parts.push('开学日期已对齐 ' + alignDate);
      toast(parts.join(' · '));
    };
  }
}

function openExamSheet(editId) {
  const e = editId ? S.exams.find(x => x.id === editId) : null;
  const v = e || { name: '', date: fmtYMD(addDays(new Date(), 7)), time: '09:00-11:00', room: '', seat: '' };
  const mask = openSheet(
    '<h3>' + (e ? '编辑考试' : '添加考试') + '</h3>' +
    '<div class="f-row"><label>考试名称</label><input id="eName" value="' + esc(v.name) + '"></div>' +
    '<div class="f-2"><div class="f-row"><label>日期</label><input type="date" id="eDate" value="' + v.date + '" readonly></div>' +
    '<div class="f-row"><label>时间</label><input id="eTime" value="' + esc(v.time) + '" placeholder="09:00-11:00"></div></div>' +
    '<div class="f-2"><div class="f-row"><label>地点</label><input id="eRoom" value="' + esc(v.room) + '"></div>' +
    '<div class="f-row"><label>座位号</label><input id="eSeat" value="' + esc(v.seat) + '"></div></div>' +
    '<div class="btns">' + (e ? '<button class="del" id="eDel">删除</button>' : '') + '<button class="cancel" id="eCancel">取消</button><button class="ok" id="eOk">保存</button></div>');
  mask.querySelector('#eCancel').onclick = closeSheet;
  if (e) mask.querySelector('#eDel').onclick = () => { S.exams = S.exams.filter(x => x.id !== editId); save(); closeSheet(); renderAll(); toast('已删除'); };
  mask.querySelector('#eOk').onclick = () => {
    const name = mask.querySelector('#eName').value.trim();
    const date = mask.querySelector('#eDate').value;
    if (!name || !date) { toast('名称和日期必填'); return; }
    const obj = { id: e ? e.id : uid(), name, date, time: mask.querySelector('#eTime').value.trim(), room: mask.querySelector('#eRoom').value.trim(), seat: mask.querySelector('#eSeat').value.trim(), source: e ? e.source : 'manual' };
    if (e) S.exams = S.exams.map(x => x.id === editId ? obj : x); else S.exams.push(obj);
    save(); closeSheet(); renderAll(); toast('已保存');
  };
}

function openCdSheet() {
  const mask = openSheet(
    '<h3>添加倒数纪念日</h3>' +
    '<div class="f-row"><label>名称</label><input id="cName" placeholder="如：她的生日 / 专升本考试"></div>' +
    '<div class="f-row"><label>日期</label><input type="date" id="cDate" value="' + fmtYMD(addDays(new Date(), 30)) + '" readonly></div>' +
    '<div class="btns"><button class="cancel" id="cCancel">取消</button><button class="ok" id="cOk">保存</button></div>');
  mask.querySelector('#cCancel').onclick = closeSheet;
  mask.querySelector('#cOk').onclick = () => {
    const name = mask.querySelector('#cName').value.trim();
    const date = mask.querySelector('#cDate').value;
    if (!name || !date) { toast('名称和日期必填'); return; }
    S.countdowns.push({ id: uid(), name, date });
    save(); closeSheet(); renderAll(); toast('已添加');
  };
}

/* ---------- 添加/编辑学校（探测 + 适配） ---------- */
let probeState = null; // 本次弹窗内最近一次探测结果

function openSingleSchoolSheet() {
  const p = ACTIVE || PROFILES[0];
  if (!p) { toast('学校档案未初始化'); return; }
  const zfWeb = isZfWebAuthProfile(p);
  const useAccount = p.vendor === 'zf' && !zfWeb;
  if (!useAccount) {
    const mask = openSheet(
      '<h3>' + esc(p.school) + '</h3>' +
      '<div class="muted" style="line-height:1.8">' +
      (zfWeb
        ? '本校使用新版统一身份认证：到「学校与教务」点「立即同步教务」，在 App 内官方网页登录即可；登录状态过期时重新登录一次，App 不保存账号密码。'
        : '本校使用 App 内网页登录导入：到「学校与教务」点「网页登录并读取课表」，在官方网页登录并打开课表查询页后读取；App 不保存账号密码。') +
      '</div><div class="btns"><button class="ok" id="sCancel">关闭</button></div>');
    mask.querySelector('#sCancel').onclick = closeSheet;
    return;
  }
  const mask = openSheet(
    '<h3>' + esc(p.school) + '</h3>' +
    '<div class="f-row"><label>学校</label><input value="' + esc(p.school) + '" readonly></div>' +
    '<div class="f-row"><label>教务系统</label><input value="' + esc(p.base || SCHOOL.base || '') + '" readonly></div>' +
    '<div class="f-row" style="margin-top:12px"><label>学号</label><input id="sUser" value="' + esc(p.user || '') + '" placeholder="教务系统学号"></div>' +
    '<div class="f-row"><label>教务密码</label><input type="password" id="sPass" placeholder="' + (p.hasPass ? '已保存，留空则不修改' : '教务系统密码') + '"></div>' +
    '<div class="muted" style="line-height:1.7">密码经 AES/GCM 加密后仅存本机（密钥在系统密钥库），直连学校教务，不经过任何私人服务器。开发者接触不到。</div>' +
    '<div class="btns"><button class="cancel" id="sCancel">取消</button><button class="ok" id="sSave">保存</button></div>');
  mask.querySelector('#sCancel').onclick = closeSheet;
  mask.querySelector('#sSave').onclick = () => {
    const user = mask.querySelector('#sUser').value.trim();
    const pass = mask.querySelector('#sPass').value;
    const payload = {
      id: p.id, school: p.school || SCHOOL.school,
      base: SCHOOL.base || p.base || '', apiRoot: SCHOOL.apiRoot || p.apiRoot || '',
      vendor: 'zf', ssoUrl: SCHOOL.ssoUrl || p.ssoUrl || '',
      user: user || p.user || '', pass: pass
    };
    try { KB.saveProfile(JSON.stringify(payload)); } catch (e) { toast('保存失败：' + e); return; }
    refreshProfiles();
    S = load(); weekOffset = 0; gradeTerm = '';
    closeSheet(); renderAll(); renderWeather(); pushReminders();
    if (ACTIVE && ACTIVE.vendor === 'zf' && ACTIVE.hasPass) {
      toast('已保存，正在同步…');
      doSync(true);
    } else {
      toast('已保存');
    }
  };
}

function openSchoolSheet(editId) {
  if (IS_SINGLE) { openSingleSchoolSheet(); return; }
  const p = editId ? PROFILES.find(x => x.id === editId) : null;
  probeState = null;
  const isZf = !!(p && p.vendor === 'zf');
  const isWeb = !!(p && isWebVendor(p.vendor));
  const isZfWeb = !!(isZf && isZfWebAuthProfile(p));
  if (isZf) probeState = { ok: true, vendor: 'zf', base: p.base, apiRoot: p.apiRoot, captcha: false, sso: !!p.ssoUrl, ssoUrl: p.ssoUrl || '' };
  if (isWeb) {
    const preset = ((p.base || '').toLowerCase().indexOf('scuec.edu.cn') >= 0 || (p.school || '').indexOf('中南民') >= 0) ? 'scuec' : '';
    probeState = { ok: true, vendor: 'web', base: p.base, apiRoot: p.apiRoot || '', ssoUrl: p.ssoUrl || '', webLogin: true, preset: preset };
  }
  let initialOut;
  if (isZfWeb) {
    initialOut = '<div class="muted">该校（柳职大）已改用新版统一身份认证，同步时在 App 内网页登录一次即可，不保存账号密码。如果改了网址，点「重新探测」重新识别。</div>';
  } else if (isZf) {
    initialOut = '<div class="muted">已绑定正方教务。如果改了网址，点「重新探测」重新识别；不改账号密码的话密码留空即可。</div>';
  } else if (isWeb) {
    initialOut = '<div class="muted">已绑定网页登录导入（App 内登录，不保存密码）。不用填学号密码；保存后到「设置 → 学校与教务」点「网页登录并读取课表」。</div>';
  } else if (p) {
    initialOut = '<div class="muted">当前是手动档案、只存在本机。填教务入口网址后点「探测教务系统」，识别到正方新版可自动同步，其他学校也能用网页登录导入（App 内登录后读取课表）。</div>';
  } else {
    initialOut = '<div class="muted">填好教务网址后点上面按钮，会自动识别：正方新版走账号同步，其他学校走网页登录导入。</div>';
  }
  const mask = openSheet(
    '<h3>' + (p ? '编辑学校' : '添加学校') + '</h3>' +
    '<div class="f-row"><label>学校名称</label><input id="sName" value="' + esc(p ? p.school : '') + '" placeholder="如：广西现代职业技术学院"></div>' +
    '<div class="f-row"><label>教务系统网址（正方登录页，或学校教务 / 统一认证入口网址，不是学校官网首页）</label><input id="sUrl" value="' + esc(p ? p.base : '') + '" placeholder="如：http://xjw.xxx.edu.cn 或 https://ssfw.scuec.edu.cn/ssfw/index.do"></div>' +
    '<button class="primary" id="sProbe">' + (isZf || isWeb ? '重新探测' : '探测教务系统') + '</button>' +
    '<div id="probeOut" class="probe-out">' + initialOut + '</div>' +
    '<div class="cx-note">保存后请到「设置 → 学期与提醒」按该校校历填写开学日期（第 1 周周一）；填错会让周次整体错位。</div>' +
    '<div id="accFields"' + ((isZf && !isZfWeb) ? '' : ' hidden') + '>' +
      '<div class="f-row" style="margin-top:12px"><label>学号</label><input id="sUser" value="' + esc(p ? p.user : '') + '" placeholder="教务系统学号"></div>' +
      '<div class="f-row"><label>教务密码</label><input type="password" id="sPass" placeholder="' + (p && p.hasPass ? '已保存，留空则不修改' : '教务系统密码') + '"></div>' +
      '<div class="muted" style="line-height:1.7">密码经 AES/GCM 加密后仅存本机（密钥在系统密钥库），直连你填写的学校教务，不经过任何私人服务器。开发者接触不到。</div>' +
    '</div>' +
    '<div class="btns"><button class="cancel" id="sCancel">取消</button><button class="ok" id="sSave">保存</button></div>');

  mask.querySelector('#sCancel').onclick = closeSheet;

  mask.querySelector('#sProbe').onclick = () => {
    const url = mask.querySelector('#sUrl').value.trim();
    if (!url) { toast('请先填写教务系统网址'); return; }
    if (!window.KB) { toast('浏览器预览模式无法探测'); return; }
    probeState = null;
    const b = mask.querySelector('#sProbe');
    b.disabled = true; b.textContent = '探测中…';
    mask.querySelector('#probeOut').innerHTML = '<span class="muted">正在连接 ' + esc(url) + ' …</span>';
    mask.querySelector('#accFields').hidden = true;
    KB.probeSchool(url);
  };

  mask.querySelector('#sSave').onclick = () => {
    const name = mask.querySelector('#sName').value.trim();
    const urlRaw = mask.querySelector('#sUrl').value.trim();
    if (!name) { toast('请填写学校名称'); return; }
    const acc = mask.querySelector('#accFields');
    const accShown = !acc.hidden;
    const user = accShown ? mask.querySelector('#sUser').value.trim() : ((p && p.user) ? p.user : '');
    const pass = accShown ? mask.querySelector('#sPass').value : '';
    let payload = { id: p ? p.id : '', school: name };
    let note = '';

    if (probeState && probeState.ok && probeState.vendor === 'web') {
      // 任意学校：网页登录导入，不填也不存账号密码（中南民大 base/apiRoot/ssoUrl 用官方预置值）
      payload.base = probeState.base || urlRaw;
      payload.apiRoot = probeState.apiRoot || '';
      payload.vendor = 'web';
      payload.ssoUrl = probeState.ssoUrl || '';
      payload.user = user || (p && p.user) || '';
      payload.pass = '';
    } else if (probeState && probeState.ok && probeState.vendor === 'zf' && !probeState.captcha) {
      // 探测成功：绑定为正方案
      payload.base = probeState.base || urlRaw;
      payload.apiRoot = probeState.apiRoot;
      payload.vendor = 'zf';
      payload.ssoUrl = probeState.sso ? (probeState.ssoUrl || urlRaw) : '';
      payload.user = user || (isZf && p ? p.user : '');
      payload.pass = pass;
    } else if (isWeb) {
      // 原本就是网页登录导入档案：重新探测失败也保留原配置，绝不降级成手动档案
      payload.base = p.base || urlRaw;
      payload.apiRoot = p.apiRoot || '';
      payload.vendor = 'web';
      payload.ssoUrl = p.ssoUrl || '';
      payload.user = user || p.user || '';
      payload.pass = '';
      if (probeState && !probeState.ok) note = '（重新探测未通过，已保留原配置）';
    } else if (isZf) {
      // 原本就是正方档案：无论这次重新探测成功与否，都保留原教务配置，绝不降级丢绑定
      payload.base = p.base; payload.apiRoot = p.apiRoot; payload.vendor = 'zf';
      payload.ssoUrl = p.ssoUrl || '';
      payload.user = user || p.user; payload.pass = pass;
      if (probeState && !probeState.ok) note = '（重新探测未通过，已保留原教务配置）';
    } else {
      // 新学校探测未通过 / CAS / 需要验证码 / 没探测：保存为手动档案（本地排课，不联网）
      payload.base = '';
      payload.apiRoot = '';
      payload.vendor = 'manual';
      payload.user = '';
      payload.pass = '';
      if (probeState && probeState.ok && probeState.captcha) note = '（该校需要验证码，已存为手动档案）';
    }

    try { KB.saveProfile(JSON.stringify(payload)); } catch (e) { toast('保存失败：' + e); return; }
    refreshProfiles();
    S = load(); weekOffset = 0; gradeTerm = '';
    closeSheet(); renderAll(); renderWeather(); pushReminders();
    if (ACTIVE && ACTIVE.vendor === 'zf' && (ACTIVE.hasPass || isZfWebAuthProfile(ACTIVE))) {
      const zfWeb = isZfWebAuthProfile(ACTIVE);
      toast(note ? '已保存' + note : (zfWeb ? '已保存，正在打开新版统一身份认证…' : '已保存，正在同步…'));
      doSync(zfWeb);
    }
    else if (ACTIVE && isWebVendor(ACTIVE.vendor)) {
      if (!p) { toast('已保存，正在打开网页登录…'); doSync(); }
      else toast('已保存' + note + '，点「网页登录并读取课表」开始导入');
    }
    else if (ACTIVE && ACTIVE.vendor === 'manual') toast('已保存为手动档案' + note + '：本地排课，不联网');
    else toast('已保存' + note);
  };
}

/* 原生探测回调 */
window.KB_onProbe = function (r) {
  const out = document.querySelector('#probeOut');
  const btn = document.querySelector('#sProbe');
  const acc = document.querySelector('#accFields');
  if (!out) return; // 弹窗已关
  if (btn) { btn.disabled = false; btn.textContent = '重新探测'; }
  probeState = r || { ok: false, type: 'net', err: '探测无返回' };
  if (r && r.ok && r.vendor === 'web') {
    const nm = document.querySelector('#sName');
    const isPreset = r.preset === 'scuec';
    if (nm && !nm.value.trim()) {
      if (r.schoolName) nm.value = r.schoolName;
      else if (r.base) nm.value = hostOfUrl(r.base) || '';
    }
    if (isPreset) {
      out.innerHTML = '<div class="ok">✓ 识别为中南民族大学（统一身份认证 + 教务网页登录导入）</div>' +
        '<div class="muted">该校教务走统一身份认证，不支持账号密码自动同步，App 不收集也不保存你的密码。</div>' +
        '<div class="muted">点「保存」后，在「设置 → 学校与教务」点「网页登录并读取课表」：在 App 内登录 → 打开课表查询页 → 点「读取本页课表」。</div>';
    } else {
      out.innerHTML = '<div class="ok">✓ 可用网页登录导入（App 内打开学校页面，不保存密码）</div>' +
        (r.base ? '<div class="muted">教务入口：' + esc(hostOfUrl(r.base) || r.base) + '</div>' : '') +
        '<div class="muted">App 不自动填账号密码：点「保存」后到「设置 → 学校与教务」点「网页登录并读取课表」，在官方网页里自己登录并打开「课表查询 / 我的课表」，再点「读取本页课表」。</div>' +
        '<div class="muted">入口最好填教务系统首页或能跳转到统一认证的教务地址，不要填单独的登录页（登录后可能不会自动跳回教务）。</div>';
    }
    acc.hidden = true;
  } else if (r && r.ok && r.vendor === 'zf') {
    if (r.captcha) {
      out.innerHTML = '<div class="ok">✓ 识别为正方新版教务，但该校登录需要验证码</div>' +
        '<div class="bad">当前版本无法自动过验证码。可以保存为手动档案（课表在「课表」页手动添加）；验证码适配后续版本加入。</div>';
      acc.hidden = true;
    } else if (r.sso) {
      const webAuth = isZfWebAuthText([r.ssoUrl, r.apiRoot, r.base].join(' '));
      if (webAuth) {
        out.innerHTML = '<div class="ok">✓ 识别为正方新版教务（新版统一身份认证 · 网页登录同步）</div>' +
          '<div class="muted">接口地址：' + esc(r.apiRoot || '') + '</div>' +
          '<div class="muted">该校新版统一身份认证带动态安全校验，不再用账号密码直连；保存后会在 App 内打开官方登录页，由你本人登录（密码 / 短信 / 扫码均可）。</div>' +
          '<div class="muted">登录成功后自动同步课表、成绩、考试，不保存账号密码。</div>';
        acc.hidden = true;
      } else {
        out.innerHTML = '<div class="ok">✓ 识别为正方新版教务（统一身份认证登录）</div>' +
          '<div class="muted">接口地址：' + esc(r.apiRoot) + '</div>' +
          '<div class="muted">学号密码填学校「统一身份认证 / 门户」的学号密码（不是你单独设的教务密码）。</div>' +
          '<div class="muted">填学号密码 → 保存并同步；不填 → 保存为未绑定档案，之后再绑。</div>';
        acc.hidden = false;
        const u = document.querySelector('#sUser');
        if (u && !u.value) u.focus();
      }
    } else {
      out.innerHTML = '<div class="ok">✓ 识别为正方新版教务（直登，无验证码）</div>' +
        '<div class="muted">接口地址：' + esc(r.apiRoot) + '</div>' +
        '<div class="muted">填学号密码 → 保存并同步；不填 → 保存为未绑定档案，之后再绑。</div>';
      acc.hidden = false;
      const u = document.querySelector('#sUser');
      if (u && !u.value) u.focus();
    }
  } else if (r && r.type === 'cas') {
    out.innerHTML = '<div class="bad">✗ 检测到统一身份认证（CAS 单点登录），当前版本暂不支持自动同步</div>' +
      '<div class="muted">' + esc(r.err || '') + '</div>' +
      '<div class="muted">点「保存」会存成手动档案（本地排课，不联网）。课表可在「课表」页手动添加。</div>';
    acc.hidden = true;
  } else if (r && r.type === 'unknown') {
    let sg = '';
    if (r.suggest && r.suggest.length) {
      sg = '<div class="muted" style="margin-top:4px">在该网站上发现疑似教务入口，点一下填入网址框：</div>' +
        r.suggest.map(u => '<div><a href="javascript:void(0)" data-url="' + esc(u) + '">' + esc(u) + '</a></div>').join('');
    }
    out.innerHTML = '<div class="bad">✗ 没识别到正方新版教务</div>' +
      '<div class="muted">' + esc(r.err || '') + '</div>' + sg +
      '<div class="muted">确认填的是教务系统地址（不是学校官网首页）；也可以点「保存」存成手动档案。</div>';
    acc.hidden = true;
  } else {
    out.innerHTML = '<div class="bad">✗ ' + esc((r && r.err) || '探测失败') + '</div>' +
      '<div class="muted">确认该网址能在手机浏览器打开；也可以点「保存」存成手动档案（本地排课）。</div>';
    acc.hidden = true;
  }
  Array.from(out.querySelectorAll('a[data-url]')).forEach(a => a.onclick = () => {
    const u = document.querySelector('#sUrl');
    if (u) { u.value = a.dataset.url; toast('已填入，点「重新探测」'); }
  });
};

/* ---------- 隐私声明 / 连接白名单 ---------- */
const PRIVACY_TEXT =
  '本应用无后台服务器。正方/学习通账号密码或登录状态仅存本机；采用「网页登录导入」的学校（如中南民族大学）或新版统一身份认证的学校（如柳州职业技术大学）在 App 内打开学校官方网页，由你本人在网页里输入账号密码，App 不保存账号密码、不抓取登录请求；柳职大只在本机复用网页登录后的教务会话读取课表、成绩、考试，中南民大只读取你主动打开并点击「读取本页课表」的课表页面。课表数据直连学校教务系统获取，开发者无法接触你的任何数据。<br><br>' +
  '对外连接白名单：你填写的学校教务入口及其学校主域名下的登录 / 教务页面（走统一身份认证时还会连接学校的 SSO 登录页，如柳职大 authserver.lzzy.net / zfjw.lzzy.net；中南民族大学会连接 id.scuec.edu.cn 统一身份认证、ssfw.scuec.edu.cn 教务师生端、ehall.scuec.edu.cn 信息门户、webvpn.scuec.edu.cn 网页 VPN 等你主动选择的官方入口）；仅在你主动使用「从学习通导入课表」时，连接超星官方域名——登录时打开官方登录页 passport2.chaoxing.com（及其静态资源域名），登录后由本机带着会话 Cookie 请求 kb.chaoxing.com 读取你的课表；也可以不登录、只粘贴课表分享链接解析公开数据。学习通登录状态仅保存在本机 WebView 中，本 App 不上传账号密码、Cookie 或本地课表；仅在天气开关开启时，额外连接公共天气接口 api.open-meteo.com；检查更新时连接 GitHub 公共接口 api.github.com 读取最新版本号与更新说明；下载更新时从 GitHub Release 下载 APK 到本机并校验签名，不携带任何本地数据（自动检查可在「关于」里关闭）。<br><br>' +
  '注意：教务网站若为 HTTP 明文传输，公共网络下存在被窃听可能，建议在校园网或移动流量下同步。<br><br>' +
  '本应用为个人开发的第三方工具，非学校官方出品，数据以教务系统为准。';

function privacyHTML() {
  if (!IS_SINGLE) return PRIVACY_TEXT;
  const isWeb = isWebVendor(SCHOOL.vendor);
  const isWebAuth = SCHOOL.vendor === 'zf' && isZfWebAuthProfile(SCHOOL);
  const mode = isWeb
    ? '本应用采用 App 内网页登录导入：在 App 内打开学校官方网页，由你本人登录并打开课表页后读取本页课表；App 不保存你的账号密码，不抓取登录请求。'
    : (isWebAuth
      ? '本应用通过 App 内学校官方统一身份认证网页登录，由你本人完成登录（密码 / 短信 / 扫码均可），App 不保存账号密码，只在本机复用登录后的教务会话读取课表、成绩、考试。'
      : '教务账号密码经 AES/GCM 加密后仅存本机（密钥在 AndroidKeyStore），App 直接连接学校教务系统及统一身份认证系统（authserver.gxxd.net.cn）读取课表、成绩、考试，开发者接触不到你的账号密码。');
  const wl = SCHOOL.whitelistText || (SCHOOL.base || '');
  const tagNote = UPDATE_TAG_PREFIX ? '本应用专属前缀「' + esc(UPDATE_TAG_PREFIX) + '」的 Release' : 'Release';
  return '本应用是「' + esc(SCHOOL.school) + '」单校版，个人开发，非学校官方出品。本应用无后台服务器。' + mode +
    '课表数据直连学校教务系统获取，开发者无法接触你的任何数据。<br><br>' +
    '对外连接白名单：' + esc(wl) + '；仅在你主动使用「从学习通导入课表」时，连接超星官方域名——登录时打开官方登录页 passport2.chaoxing.com（及其静态资源域名），登录后由本机带着会话 Cookie 请求 kb.chaoxing.com 读取你的课表；也可以不登录、只粘贴课表分享链接解析公开数据。学习通登录状态仅保存在本机 WebView 中，不上传账号密码、Cookie 或本地课表；仅在天气开关开启时，额外连接公共天气接口 api.open-meteo.com；检查更新时连接 GitHub 公共接口 api.github.com 读取公开仓库 ' + esc(UPDATE_REPO) + ' 中' + tagNote + '的版本号与更新说明；下载更新时从 GitHub Release 下载 APK 到本机并校验包名、签名，不携带任何本地数据（自动检查可在「关于」里关闭）。<br><br>' +
    '注意：教务网站若为 HTTP 明文传输，公共网络下存在被窃听可能，建议在校园网或移动流量下同步。<br><br>' +
    '本应用为个人开发的第三方工具，非学校官方出品，数据以教务系统为准。';
}

function openPrivacySheet(first) {
  const mask = openSheet(
    '<h3>隐私声明</h3>' +
    '<div class="privacy-text">' + privacyHTML() + '</div>' +
    '<div class="btns"><button class="cancel" id="pvWl">连接白名单</button><button class="ok" id="pvOk">' + (first ? '我已了解' : '关闭') + '</button></div>');
  mask.querySelector('#pvWl').onclick = () => openWhitelistSheet();
  mask.querySelector('#pvOk').onclick = () => {
    if (first) { localStorage.setItem('gxxd_privacy_ack_v2', '1'); setTimeout(autoCheckUpdate, 700); }
    closeSheet();
  };
  // 首启弹窗点遮罩也视为已知悉
  mask.addEventListener('click', e => {
    if (e.target === mask && first) {
      localStorage.setItem('gxxd_privacy_ack_v2', '1');
      setTimeout(autoCheckUpdate, 700);
    }
  });
}

function whitelistContentHtml() {
  const items = [];
  PROFILES.forEach(pr => {
    if (pr.vendor === 'zf' && pr.base) {
      items.push('<div class="wl-item"><b>' + esc(pr.school) + '（学校教务）</b>' +
        '<div class="muted">' + esc(pr.base) + (pr.apiRoot && pr.apiRoot !== pr.base ? ' · 接口 ' + esc(pr.apiRoot) : '') +
        (pr.ssoUrl ? ' · 统一身份认证 ' + esc(pr.ssoUrl.replace(/^https?:\/\//, '')) : '') + '</div></div>');
    } else if (isWebVendor(pr.vendor)) {
      const isPreset = ((pr.base || '').toLowerCase().indexOf('scuec.edu.cn') >= 0 || (pr.school || '').indexOf('中南民') >= 0);
      if (isPreset) {
        items.push('<div class="wl-item"><b>' + esc(pr.school) + '（网页登录导入）</b>' +
          '<div class="muted">统一身份认证 id.scuec.edu.cn · 教务师生端 ssfw.scuec.edu.cn · 信息门户 ehall.scuec.edu.cn · 网页 VPN webvpn.scuec.edu.cn（按你在网页登录页选择的线路连接，不保存账号密码）</div></div>');
      } else {
        items.push('<div class="wl-item"><b>' + esc(pr.school) + '（网页登录导入）</b>' +
          '<div class="muted">' + esc(pr.base || '') + ' 及该校主域名下的登录 / 教务页面（只打开你主动操作的入口，不保存账号密码）</div></div>');
      }
    }
  });
  if (!items.length) items.push('<div class="wl-item"><span class="muted">尚未添加学校教务地址</span></div>');
  items.push('<div class="wl-item"><b>学习通官方登录页与课表 kb.chaoxing.com（仅主动导入时）</b>' +
    '<div class="muted">点「登录学习通并自动导入」时打开超星官方登录页（passport2.chaoxing.com 等超星域名），登录后由本机读取你的课表；或粘贴课表分享链接直接读取公开课表。登录会话仅保存在本机，不上传账号密码、Cookie 或本地课表。</div></div>');
  items.push('<div class="wl-item"><b>天气接口 api.open-meteo.com（默认关闭）</b>' +
    '<div class="muted">仅在「设置 → 外观与今日页」里手动开启后才请求；关闭时 App 不发生任何天气请求。</div></div>');
  items.push('<div class="wl-item"><b>GitHub 更新检查与下载（默认开启）</b>' +
    '<div class="muted">打开 App 或点「检查更新」时读取公开仓库 ' + esc(UPDATE_REPO) + ' 中' + (UPDATE_TAG_PREFIX ? '前缀为 ' + esc(UPDATE_TAG_PREFIX) + ' 的专属 Release' : '最新 Release') + '版本号与更新说明；点「去下载」时从 GitHub Release 下载 APK 到本机并校验签名，再交给系统安装器安装；不上传任何本地数据，自动检查可在「设置 → 关于」里关闭。</div></div>');
  const log = (window.KB && KB.requestLog) ? KB.requestLog() : '';
  return '<div>' + items.join('') + '</div>' +
    '<div class="wl-title">最近一次同步实际请求的地址</div>' +
    '<pre class="wl-log">' + esc(log || '（尚未同步过）') + '</pre>';
}
function openWhitelistSheet() {
  const mask = openSheet(
    '<h3>连接白名单</h3>' +
    '<div class="muted" style="line-height:1.8">本 App 没有后台服务器，开发者接触不到你的数据。代码里全部的对外连接只有下面这些：</div>' +
    whitelistContentHtml() +
    '<div class="btns"><button class="ok" id="wlClose">关闭</button></div>');
  mask.querySelector('#wlClose').onclick = closeSheet;
}

/* ---------- 关于 / 检查更新 ---------- */
const UPDATE_REPO = SCHOOL.updateRepo || 'lixiaaaaa123/jiaowu-kebiao';
const UPDATE_TAG_PREFIX = SCHOOL.updateTagPrefix || '';
const UPDATE_PAGE = 'https://github.com/' + UPDATE_REPO + '/releases' + (UPDATE_TAG_PREFIX ? '' : '/latest');
const APP_AUTHOR = 'Lux_';
const APP_QQ = '2899381628';
function appVer() {
  try {
    const v = (window.KB && KB.appVersion) ? String(KB.appVersion()) : '';
    return (v && v !== 'preview') ? v : '1.0.0';
  } catch (e) { return '1.0.0'; }
}
function verParts(v) {
  const m = String(v || '').match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  return m ? [+(m[1] || 0), +(m[2] || 0), +(m[3] || 0)] : [0, 0, 0];
}
function cmpVer(a, b) {
  const x = verParts(a), y = verParts(b);
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  }
  return 0;
}
let updBusy = false, updManual = false, updAutoTried = false;
function setUpdStatus(msg, cls) {
  const el = $('#updStatus');
  if (!el) return;
  el.textContent = msg || '';
  el.className = 'upd-status' + (cls ? ' ' + cls : '');
}
function copyText(text, okMsg) {
  const fallback = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      toast(ok ? okMsg : ('复制失败：' + text));
    } catch (e) { toast('复制失败：' + text); }
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast(okMsg)).catch(fallback);
  } else fallback();
}
function openAboutSheet() {
  const ver = appVer();
  const mask = openSheet(
    '<h3>关于</h3>' +
    '<div class="ab-head"><img src="avatar.jpg" alt="Lux_"><div><b>' + esc(APP_AUTHOR) + '</b>' +
      '<small>' + esc(APP_NAME) + ' v' + esc(ver) + ' · 个人开发 · 非学校官方</small></div></div>' +
    '<div class="ab-info">' +
      '<div class="set-row"><span>作者</span><span>' + esc(APP_AUTHOR) + '</span></div>' +
      '<div class="set-row"><span>版本号</span><span>v' + esc(ver) + '</span></div>' +
      '<div class="set-row"><span>编程语言</span><span class="ab-lang">Java（Android 原生）<br>HTML / CSS / JavaScript（界面）</span></div>' +
      '<div class="set-row"><span>反馈 QQ</span><button type="button" class="mini" id="abCopyQq">复制 ' + esc(APP_QQ) + '</button></div>' +
    '</div>' +
    '<div class="ab-info">' +
      '<div class="set-row"><span>自动检查更新（打开 App 时）</span><input type="checkbox" id="autoUpdateChk"></div>' +
      '<div class="set-row"><span>手动检查更新</span><button type="button" class="mini" id="checkUpdateBtn">检查更新</button></div>' +
    '</div>' +
    '<div class="upd-status" id="updStatus">当前版本 v' + esc(ver) + '</div>' +
    '<div class="ab-foot">无后台服务器 · 课表数据直连学校教务系统，开发者接触不到你的任何数据。检查更新与下载更新包只访问 GitHub Releases，下载后校验签名再调起系统安装器，不上传任何本地数据。</div>' +
    '<div class="btns"><button class="ok" id="abClose">关闭</button></div>');
  const chk = mask.querySelector('#autoUpdateChk');
  chk.checked = S.autoUpdateCheck !== false;
  chk.onchange = () => {
    S.autoUpdateCheck = !!chk.checked;
    save();
    toast(S.autoUpdateCheck ? '自动检查更新已开启' : '自动检查更新已关闭');
  };
  mask.querySelector('#abCopyQq').onclick = () => copyText(APP_QQ, '已复制反馈 QQ：' + APP_QQ);
  mask.querySelector('#checkUpdateBtn').onclick = () => checkUpdate(true);
  mask.querySelector('#abClose').onclick = closeSheet;
}
function checkUpdate(manual) {
  if (updBusy) { if (manual) toast('正在检查更新，请稍等'); return; }
  if (!window.KB || typeof KB.checkUpdate !== 'function') { if (manual) toast('当前环境不支持检查更新'); return; }
  updBusy = true;
  updManual = !!manual;
  if (manual) {
    setUpdStatus('正在检查更新…', '');
    const b = $('#checkUpdateBtn');
    if (b) b.disabled = true;
  }
  try {
    KB.checkUpdate(UPDATE_REPO, UPDATE_TAG_PREFIX);
  } catch (e) {
    updBusy = false;
    if (manual) { setUpdStatus('检查更新失败：' + e, 'bad'); toast('检查更新失败'); }
  }
}
function fmtUpdateNotes(s) {
  return String(s || '').replace(/\r\n/g, '\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '· ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
function showUpdateSheet(r) {
  const ver = appVer();
  const tag = r && r.tag ? String(r.tag) : '新版本';
  const notes = fmtUpdateNotes(r && r.notes ? r.notes : '') || '修复已知问题并优化体验。';
  updInfo = { tag: tag, apkUrl: (r && r.apkUrl) ? String(r.apkUrl) : '', page: (r && r.page) ? String(r.page) : UPDATE_PAGE };
  openSheet(
    '<h3>发现新版本 ' + esc(tag) + '</h3>' +
    '<div class="muted" style="line-height:1.8">当前版本 v' + esc(ver) + ' → 最新版本 ' + esc(tag) + '</div>' +
    '<div class="upd-notes">' + esc(notes) + '</div>' +
    '<div class="upd-dl" id="updDl" hidden>' +
      '<div class="upd-bar" id="updBar"><i id="updBarFill"></i></div>' +
      '<div class="upd-dl-row" id="updDlRow"><span id="updDlMsg">准备下载…</span><b id="updDlPct"></b></div>' +
    '</div>' +
    '<div class="btns" id="updBtns"></div>');
  setUpdButtons('download');
}
let updInfo = { tag: '', apkUrl: '', page: '' };
function fmtSize(n) {
  n = Number(n) || 0;
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
  if (n >= 1024) return Math.round(n / 1024) + ' KB';
  return n + ' B';
}
function openUpdateInBrowser() {
  let url = (updInfo && (updInfo.apkUrl || updInfo.page)) || UPDATE_PAGE;
  if (updInfo && updInfo.apkUrl && String(updInfo.apkUrl).indexOf('https://github.com/') === 0) {
    url = 'https://gh-proxy.com/' + updInfo.apkUrl + (String(updInfo.apkUrl).indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now();
  }
  try {
    if (window.KB && KB.openExternal) KB.openExternal(url);
    else if (window.open) window.open(url, '_blank');
  } catch (e) { toast('打开浏览器失败'); }
}
function setUpdButtons(kind) {
  const box = $('#updBtns');
  if (!box) return;
  if (kind === 'downloading') box.innerHTML = '<button class="cancel" id="updCancel">取消下载</button>';
  else if (kind === 'ready') box.innerHTML = '<button class="cancel" id="updLater">稍后</button><button class="ok" id="updInstall">安装</button>';
  else if (kind === 'retry') box.innerHTML = '<button class="cancel" id="updBrowser">浏览器打开</button><button class="ok" id="updRetry">重试</button>';
  else box.innerHTML = '<button class="cancel" id="updLater">稍后</button><button class="ok" id="updGo">去下载</button>';
  const later = $('#updLater'); if (later) later.onclick = closeSheet;
  const go = $('#updGo'); if (go) go.onclick = startUpdateDownload;
  const retry = $('#updRetry'); if (retry) retry.onclick = startUpdateDownload;
  const browser = $('#updBrowser'); if (browser) browser.onclick = openUpdateInBrowser;
  const cancel = $('#updCancel'); if (cancel) cancel.onclick = () => {
    const b = $('#updCancel'); if (b) { b.disabled = true; b.textContent = '正在取消…'; }
    try { if (window.KB && KB.cancelUpdateDownload) KB.cancelUpdateDownload(); } catch (e) {}
  };
  const install = $('#updInstall'); if (install) install.onclick = () => {
    try { if (window.KB && KB.installUpdate) KB.installUpdate(); } catch (e) { toast('调起安装失败'); }
  };
}
function setUpdDl(phase, ev) {
  const box = $('#updDl');
  if (!box) return;
  box.hidden = false;
  const bar = $('#updBar'), fill = $('#updBarFill'), row = $('#updDlRow'), msg = $('#updDlMsg'), pct = $('#updDlPct');
  if (!bar || !fill || !row || !msg || !pct) return;
  const p = ev ? Number(ev.percent) : 0;
  row.className = 'upd-dl-row';
  if (phase === 'start') {
    bar.classList.remove('indet'); fill.style.width = '0%'; msg.textContent = (ev && ev.msg) || '开始下载更新包…'; pct.textContent = '';
  } else if (phase === 'progress') {
    if (p >= 0 && !isNaN(p)) {
      bar.classList.remove('indet'); fill.style.width = Math.max(0, Math.min(100, p)) + '%'; pct.textContent = Math.round(p) + '%';
    } else {
      bar.classList.add('indet'); pct.textContent = '';
    }
    msg.textContent = '已下载 ' + fmtSize(ev && ev.downloaded) + (ev && ev.total > 0 ? ' / ' + fmtSize(ev.total) : '');
  } else if (phase === 'verify') {
    bar.classList.remove('indet'); fill.style.width = '100%'; pct.textContent = '100%'; msg.textContent = '下载完成，正在校验安装包…';
  } else if (phase === 'done') {
    bar.classList.remove('indet'); fill.style.width = '100%'; pct.textContent = '100%'; row.className = 'upd-dl-row ok'; msg.textContent = '下载完成，正在调起安装…'; setUpdButtons('ready');
  } else if (phase === 'installing') {
    row.className = 'upd-dl-row ok'; msg.textContent = '已调起系统安装界面，请点击“安装”'; setUpdButtons('ready');
  } else if (phase === 'permission') {
    msg.textContent = '请在系统设置中允许“安装未知应用”，返回后自动安装'; setUpdButtons('ready');
  } else if (phase === 'permission_denied') {
    row.className = 'upd-dl-row bad'; msg.textContent = '未开启安装权限，可点击“安装”重新授权'; setUpdButtons('ready');
  } else if (phase === 'cancelled') {
    bar.classList.remove('indet'); fill.style.width = '0%'; pct.textContent = ''; msg.textContent = '已取消下载'; setUpdButtons('download');
  } else if (phase === 'error') {
    bar.classList.remove('indet'); fill.style.width = '0%'; row.className = 'upd-dl-row bad'; msg.textContent = (ev && ev.err) || '下载失败'; pct.textContent = ''; setUpdButtons('retry');
  }
}
function startUpdateDownload() {
  if (!updInfo.apkUrl) {
    try {
      if (window.KB && KB.openExternal) KB.openExternal(updInfo.page || UPDATE_PAGE);
      else if (window.open) window.open(updInfo.page || UPDATE_PAGE, '_blank');
    } catch (e) { toast('打开下载页失败'); }
    closeSheet();
    return;
  }
  if (!window.KB || typeof KB.downloadUpdate !== 'function') { toast('当前版本不支持应用内下载'); return; }
  setUpdDl('start', null);
  setUpdButtons('downloading');
  try { KB.downloadUpdate(updInfo.apkUrl); } catch (e) { setUpdDl('error', { err: '启动下载失败：' + e }); }
}
window.KB_onUpdateDownload = function (ev) {
  const phase = ev && ev.phase ? ev.phase : '';
  if (!phase) return;
  if ($('#updDl')) setUpdDl(phase, ev);
  else if (phase === 'error') toast((ev && ev.err) || '下载更新失败');
};
window.KB_onUpdate = function (r) {
  const manual = updManual;
  updBusy = false; updManual = false;
  const btn = $('#checkUpdateBtn');
  if (btn) btn.disabled = false;
  if (!r || !r.ok) {
    if (manual) {
      const msg = '检查更新失败：' + ((r && r.err) || '网络错误');
      setUpdStatus(msg, 'bad');
      toast(msg);
    }
    return;
  }
  const cmp = cmpVer(r.tag, appVer());
  if (cmp > 0) {
    if (manual) setUpdStatus('发现新版本 ' + r.tag + '，正在打开下载选项…', 'ok');
    showUpdateSheet(r);
  } else if (manual) {
    setUpdStatus('已是最新版本 v' + appVer(), 'ok');
    toast('已是最新版本 v' + appVer());
  }
};
window.KB_onToastMsg = function (msg) { toast(msg || ''); };
function autoCheckUpdate() {
  if (updAutoTried) return;
  if (!S || S.autoUpdateCheck === false) return;
  if (!localStorage.getItem('gxxd_privacy_ack_v2')) return;
  if (!window.KB || typeof KB.checkUpdate !== 'function') return;
  updAutoTried = true;
  checkUpdate(false);
}

/* ---------- 学校档案操作 ---------- */
function switchSchool(id) {
  if (IS_SINGLE) return;
  if (ACTIVE && ACTIVE.id === id) return;
  save();
  try {
    const a = KB.switchProfile(id);
    ACTIVE = a ? JSON.parse(a) : null;
  } catch (e) { toast('切换失败：' + e); return; }
  refreshProfiles();
  S = load(); weekOffset = 0; gradeTerm = '';
  renderAll(); renderWeather(); pushReminders();
  toast('已切换到 ' + (ACTIVE ? ACTIVE.school : ''));
}

function confirmRemoveSchool(id) {
  const p = PROFILES.find(x => x.id === id);
  if (!p) return;
  const mask = openSheet(
    '<h3>删除「' + esc(p.school) + '」？</h3>' +
    '<div class="muted" style="line-height:1.8">该学校保存的账号（含加密密码）和本机同步来的课表、成绩、考试将一并删除，不可恢复。</div>' +
    '<div class="btns"><button class="cancel" id="rmCancel">取消</button><button class="del" id="rmOk">删除</button></div>');
  mask.querySelector('#rmCancel').onclick = closeSheet;
  mask.querySelector('#rmOk').onclick = () => {
    try {
      localStorage.removeItem('gxxd_state_v2_' + id);
      const a = KB.removeProfile(id);
      ACTIVE = a ? JSON.parse(a) : null;
    } catch (e) { toast('删除失败：' + e); return; }
    refreshProfiles();
    S = load(); weekOffset = 0; gradeTerm = '';
    if (!ACTIVE && (S.lastErr || S.lastSync)) { S.lastErr = ''; S.lastSync = 0; save(); }
    closeSheet(); renderAll(); renderWeather(); pushReminders(); toast('已删除');
  };
}

/* ---------- 删除学习通导入的课表 ---------- */
function confirmClearChaoxing() {
  const list = S.courses.filter(c => c.source === 'chaoxing');
  if (!list.length) { toast('当前学期没有学习通课程'); return; }
  const sm = activeSem();
  const mask = openSheet(
    '<h3>删除学习通课表？</h3>' +
    '<div class="muted" style="line-height:1.8">将删除当前学期' + (sm ? '「' + esc(sm.name) + '」' : '') + '中从学习通导入的 <b>' + list.length + '</b> 条课程；教务同步的课程、手动添加的课程和考试安排都不受影响。</div>' +
    '<div class="btns"><button class="cancel" id="cxClearCancel">取消</button><button class="del" id="cxClearOk">删除</button></div>');
  mask.querySelector('#cxClearCancel').onclick = closeSheet;
  mask.querySelector('#cxClearOk').onclick = () => {
    S.courses = S.courses.filter(c => c.source !== 'chaoxing');
    save(); closeSheet(); renderAll(); pushReminders();
    toast('已删除 ' + list.length + ' 条学习通课程');
  };
}

/* ---------- 教务同步 ---------- */
let syncing = false;
let manualSyncPending = false;
function setSyncHint(show, first) {
  const h = $('#syncHint');
  if (!h) return;
  if (!show) { h.style.display = 'none'; h.textContent = ''; return; }
  h.textContent = first
    ? '首次同步可能慢一些（约 10–30 秒）：如果手机网络解析不了学校域名，App 要自动换路查 IP、重新建立加密连接并完成登录；成功后下次会复用连接并记住地址，会快很多。'
    : '正在同步：会复用已建立的连接和记住的学校地址，通常几秒完成。首次同步慢是因为要自动查 IP、重新建立加密连接并完成登录。';
  h.style.display = 'block';
}
function doSync(manual) {
  if (syncing) { toast('正在同步，请稍等'); return; }
  if (!window.KB) { toast('浏览器预览模式：请在App内同步'); return; }
  if (!ACTIVE) { openSchoolSheet(); return; }
  if (isWebVendor(ACTIVE.vendor)) {
    if (typeof KB.loginWeb === 'function') {
      toast('正在打开网页登录…');
      KB.loginWeb();
    } else if (typeof KB.loginScuec === 'function') {
      toast('正在打开网页登录…');
      KB.loginScuec();
    } else {
      toast('当前设备不支持网页登录导入，请在App内使用');
    }
    return;
  }
  if (ACTIVE.vendor !== 'zf') {
    toast('当前是手动档案（不联网），点「编辑」可改成教务档案');
    openSchoolSheet(ACTIVE.id); return;
  }
  if (!ACTIVE.hasPass && !isZfWebAuthProfile(ACTIVE)) {
    toast('还没绑定学号密码，点「编辑」补上');
    openSchoolSheet(ACTIVE.id); return;
  }
  const firstSync = !S.lastSync;
  syncing = true;
  manualSyncPending = !!manual;
  if (manual) {
    setSyncHint(true, firstSync);
    toast(isZfWebAuthProfile(ACTIVE) ? '正在检查教务登录状态…' : (firstSync ? '正在同步，首次较慢（原因见下方提醒）…' : '正在登录教务并同步…'));
  } else {
    toast(isZfWebAuthProfile(ACTIVE) ? '正在检查教务登录状态…' : '正在登录教务并同步…');
  }
  const sb = $('#syncBtn');
  if (sb) { sb.textContent = '同步中…'; sb.disabled = true; }
  KB.syncNow();
}
window.KB_onSync = function (r) {
  const wasManual = manualSyncPending;
  manualSyncPending = false;
  syncing = false;
  setSyncHint(false);
  const sb = $('#syncBtn');
  if (sb) { sb.textContent = '立即同步教务'; sb.disabled = false; }
  if (r && r.code === 'cancel') {
    renderMe(); toast(r.err || '已取消登录，未同步'); return;
  }
  if (r && r.needWebLogin) {
    if (wasManual && typeof KB.loginWeb === 'function') {
      S.lastErr = ''; save(); renderMe();
      toast('请在 App 内网页里登录新版统一身份认证…');
      KB.loginWeb();
      return;
    }
    S.lastErr = r.err || '请点「立即同步教务」在网页里重新登录一次';
    save(); toast(S.lastErr); renderMe(); return;
  }
  if (!r || !r.ok) {
    S.lastErr = (r && r.err) || '未知错误（回调无err字段）';
    save(); toast('同步失败：' + S.lastErr); renderMe(); return;
  }
  S.lastErr = '';
  // 课表
  const kbList = (r.kb && (r.kb.kbList || r.kb.items)) || [];
  const courses = [];
  const seen = {};
  kbList.forEach(k => {
    let rawName = String(k.kcmc || '').trim();
    if (!rawName && k.jxbmc) rawName = String(k.jxbmc).replace(/-\d{3,4}$/, '');
    if (!rawName) rawName = String(k.cdmc || '').trim();
    const name = cleanCourseName(rawName);
    if (!name) return;
    const per = parseCoursePeriod(k);
    const day = parseInt(k.xqj || k.xq || '1', 10) || 1;
    const c = {
      id: uid(), name,
      teacher: k.xm || k.jgxm || k.jsxm || '',
      room: k.cdmc || k.jxdd || '',
      day,
      start: per.start, len: per.len,
      weeks: parseWeeks(k.zcd || k.qsz || '1-20'),
      source: 'jw'
    };
    // 教务里偶有同课同时间不同教室的重复条目（如虚拟教室 901/902），按 课名+星期+节次 去重
    const key = name + '|' + day + '|' + c.start + '|' + c.len + '|' + JSON.stringify(c.weeks);
    if (seen[key]) return;
    seen[key] = 1;
    courses.push(c);
  });
  // 成绩
  const cjItems = (r.cj && (r.cj.items || r.cj.list)) || [];
  const grades = cjItems.map(g => ({
    name: g.kcmc || g.kcmmc || '', score: String(g.cj || g.zpcj || ''),
    credit: g.xf || '', gpa: g.jd || '', kind: g.kcxzmc || g.kcxz || g.ksxzmc || '',
    xnm: g.xnm || '', xqm: g.xqm || ''
  })).filter(g => g.name);
  // 考试
  const ksItems = (r.ks && (r.ks.items || r.ks.list)) || [];
  const exams = ksItems.map(k => {
    const sj = String(k.kssj || k.ksrq || '');
    const dm = sj.match(/(\d{4}-\d{2}-\d{2})/);
    const tm = sj.match(/(\d{1,2}:\d{2}\s*[-–~]\s*\d{1,2}:\d{2})/);
    return {
      id: uid(), name: k.kcmc || k.ksmc || k.km || '',
      batch: k.ksmc && k.kcmc && k.ksmc !== k.kcmc ? k.ksmc : '',
      date: dm ? dm[1] : '', time: tm ? tm[1].replace(/\s/g, '') : (k.kssj || ''),
      room: k.cdmc || k.ksdd || '', seat: k.zwh || '', source: 'jw'
    };
  }).filter(e => e.name && e.date);
  // 演示数据不混进真实课表：同步成功就清掉（含旧版没标记的演示数据）
  const demoClean = clearDemoData();
  if (courses.length) S.courses = S.courses.filter(c => c.source !== 'jw').concat(courses);
  // 课表节次超过当前作息模板：自动切到能装下的最接近模板（9/10/11/12 节）
  let switched = '';
  if (courses.length) {
    const maxP = Math.max(...courses.map(c => c.start + c.len - 1));
    if (maxP > periods().length) {
      const fit = preferredTemplateFor(maxP);
      if (fit) {
        S.season = fit.id;
        switched = ' · 已自动切换到「' + fit.label + '」模板（' + fit.short + '）';
      } else {
        switched = ' · 课表最多 ' + periods().length + ' 节，超出的节次未显示';
      }
    }
  }
  if (grades.length) S.grades = grades;
  if (exams.length) S.exams = S.exams.filter(e => e.source !== 'jw').concat(exams);
  S.lastSync = Date.now();
  save(); renderAll(); pushReminders();
  const demoNote = demoClean.total ? ' · 已清除演示数据' : '';
  toast('同步完成：课表' + courses.length + '门 · 成绩' + grades.length + '条 · 考试' + exams.length + '场' + switched + demoNote);
};

/* 通用网页登录导入：App 内登录后，「读取本页课表」把解析结果回调到这里 */
window.KB_onWebImport = function (r) {
  if (r && r.code === 'cancel') { renderMe(); toast('已取消，未导入课表'); return; }
  if (!r || !r.ok) {
    const msg = (r && r.err) || '没读到课表';
    S.lastErr = msg;
    save(); renderMe(); toast('读取失败：' + msg);
    return;
  }
  const list = r.courses || [];
  const courses = [];
  const seen = {};
  list.forEach(k => {
    const name = cleanCourseName(String(k.name || '').trim());
    if (!name) return;
    let day = parseInt(k.day, 10) || 1;
    if (day < 1 || day > 7) day = 1;
    let start = parseInt(k.start, 10) || 1;
    let len = parseInt(k.len, 10) || 1;
    if (start < 1) start = 1;
    if (len < 1) len = 1;
    let weeks = Array.isArray(k.weeks) ? k.weeks.filter(w => Array.isArray(w) && w.length >= 2) : [];
    if (!weeks.length) weeks = [[1, 20, 0]];
    const key = name + '|' + day + '|' + start + '|' + len + '|' + JSON.stringify(weeks);
    if (seen[key]) return;
    seen[key] = 1;
    courses.push({
      id: uid(), name,
      teacher: String(k.teacher || '').trim(),
      room: String(k.room || '').trim(),
      day, start, len, weeks,
      source: 'jw'
    });
  });
  if (!courses.length) {
    S.lastErr = '页面里没解析出课程：请先点开教务的课表查询页，再点「读取本页课表」';
    save(); renderMe(); toast('读取失败：' + S.lastErr);
    return;
  }
  S.lastErr = '';
  const demoClean = clearDemoData();
  S.courses = S.courses.filter(c => c.source !== 'jw').concat(courses);
  // 课表节次超过当前作息模板：自动切到能装下的最接近模板
  let switched = '';
  const maxP = Math.max(...courses.map(c => c.start + c.len - 1));
  if (maxP > periods().length) {
    const fit = preferredTemplateFor(maxP);
    if (fit) { S.season = fit.id; switched = ' · 已切到「' + fit.label + '」模板'; }
  }
  S.lastSync = Date.now();
  save(); renderAll(); pushReminders();
  const guessed = list.filter(k => k && k.weeksGuessed).length;
  toast('已导入课表 ' + courses.length + ' 门' + switched +
    (guessed ? '（' + guessed + ' 门页面没写周次，按1-20周算）' : '') +
    (demoClean.total ? ' · 已清除演示数据' : ''));
};
window.KB_onScuecImport = window.KB_onWebImport; // 兼容旧版原生回调名

/* ---------- 上课提醒与倒计时 ---------- */
function buildClassCountdownPlan(now) {
  const plan = [];
  if (!S || !S.countdownNotifyOn) return plan;
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let d = 0; d < 7; d++) {
    const date = addDays(base, d);
    coursesOn(date).forEach(c => {
      const len = Math.max(1, c.len || 1);
      const s = pDate(date, c.start, 's');
      const e = pDate(date, c.start + len - 1, 'e');
      if (!s || !e || e.getTime() <= now.getTime() + 1000) return;
      plan.push({
        start: s.getTime(), end: e.getTime(),
        name: String(c.name || '课程'), room: String(c.room || ''),
        period: c.start, len
      });
    });
  }
  plan.sort((a, b) => a.start - b.start || a.end - b.end);
  return plan;
}
function pushClassCountdown() {
  if (!window.KB || typeof KB.setClassCountdown !== 'function') return;
  const on = !!S.countdownNotifyOn;
  KB.setClassCountdownEnabled(on);
  if (!on) return;
  try { KB.setClassCountdown(JSON.stringify(buildClassCountdownPlan(new Date()))); } catch (e) {}
}
function pushReminders() {
  pushClassCountdown();
  if (!window.KB) return;
  KB.setRemindEnabled(!!S.remindOn);
  if (!S.remindOn) return;
  const now = new Date();
  const plan = [];
  for (let d = 0; d < 7; d++) {
    const date = addDays(now, d);
    coursesOn(date).forEach(c => {
      const s = pDate(date, c.start, 's');
      if (!s) return;
      const ts = s.getTime() - S.lead * 60000;
      if (ts > Date.now()) {
        plan.push({
          ts, title: '上课提醒 · ' + c.name,
          text: (c.room ? c.room + ' · ' : '') + pFirst(c.start) + ' 开始（第' + c.start + '-' + (c.start + c.len - 1) + '节），提前' + S.lead + '分钟提醒'
        });
      }
    });
  }
  plan.sort((a, b) => a.ts - b.ts);
  KB.setReminders(JSON.stringify(plan));
}
/* 通知栏倒计时点击后由原生调用：切回今日页 */
window.KB_openToday = function () {
  try {
    closeSheet();
    showTab('today');
  } catch (e) {}
};

/* ---------- 演示数据（单独标记；同步教务或手动清除时一起删掉） ---------- */
const DEMO_COURSE_SEED = [
  ['C语言程序设计', '韦老师', '实训楼305', 1, 1, 2, [[1, 16]]],
  ['大学英语', '李老师', '教学楼201', 1, 3, 2, [[1, 16]]],
  ['计算机网络基础', '覃老师', '实训楼402', 2, 1, 2, [[1, 16]]],
  ['高等数学', '黄老师', '教学楼103', 2, 3, 2, [[1, 16]]],
  ['数字逻辑设计', '莫老师', '实训楼208', 3, 1, 2, [[1, 16]]],
  ['体育', '陈老师', '田径场', 3, 5, 2, [[1, 16]]],
  ['思想道德与法治', '陆老师', '教学楼501', 4, 1, 2, [[1, 12]]],
  ['Python程序设计', '韦老师', '实训楼305', 4, 3, 2, [[1, 16]]],
  ['电工电子技术', '谭老师', '实训楼106', 5, 1, 2, [[1, 16]]],
  ['新时代英语', '李老师', '教学楼201', 5, 3, 2, [[1, 16]]]
];
const DEMO_EXAM_SEED = [
  { name: 'C语言程序设计 期末', date: '2027-01-05', time: '09:00-11:00', room: '教学楼103', seat: '23' },
  { name: '高等数学 期末', date: '2027-01-07', time: '15:00-17:00', room: '教学楼201', seat: '11' },
  { name: '大学英语 期末', date: '2027-01-09', time: '09:00-11:00', room: '教学楼501', seat: '08' }
];
const DEMO_GRADE_SEED = [
  { name: 'C语言程序设计', score: '88', credit: '4', gpa: '3.7', kind: '必修', xnm: '2026', xqm: '3' },
  { name: '大学英语', score: '82', credit: '3', gpa: '3.2', kind: '必修', xnm: '2026', xqm: '3' },
  { name: '高等数学', score: '76', credit: '4', gpa: '2.7', kind: '必修', xnm: '2026', xqm: '3' },
  { name: '计算机网络基础', score: '91', credit: '3', gpa: '4.0', kind: '必修', xnm: '2026', xqm: '3' },
  { name: '体育', score: '85', credit: '1', gpa: '3.5', kind: '必修', xnm: '2026', xqm: '3' },
  { name: '数字逻辑设计', score: '79', credit: '3', gpa: '2.9', kind: '必修', xnm: '2026', xqm: '3' }
];
const DEMO_COUNTDOWN_SEED = [
  { name: '元旦', date: '2027-01-01' },
  { name: '寒假开始', date: '2027-01-15' }
];
function demoWeeksKey(w) {
  return JSON.stringify((w || []).map(x => [Number(x[0]), Number(x[1]), Number(x[2] || 0)]));
}
function demoCourseSig(c) {
  return [c.name || '', c.teacher || '', c.room || '', Number(c.day), Number(c.start), Number(c.len), demoWeeksKey(c.weeks)].join('|');
}
function demoExamSig(e) {
  return [e.name || '', e.date || '', e.time || '', e.room || '', e.seat || ''].join('|');
}
function demoGradeSig(g) {
  return [g.name || '', String(g.score == null ? '' : g.score), String(g.credit == null ? '' : g.credit),
    String(g.gpa == null ? '' : g.gpa), g.kind || '', String(g.xnm || ''), String(g.xqm || '')].join('|');
}
function demoCountdownSig(d) { return [d.name || '', d.date || ''].join('|'); }
const DEMO_COURSE_SIGS = new Set(DEMO_COURSE_SEED.map(x => demoCourseSig({ name: x[0], teacher: x[1], room: x[2], day: x[3], start: x[4], len: x[5], weeks: x[6] })));
const DEMO_EXAM_SIGS = new Set(DEMO_EXAM_SEED.map(demoExamSig));
const DEMO_GRADE_SIGS = new Set(DEMO_GRADE_SEED.map(demoGradeSig));
const DEMO_COUNTDOWN_SIGS = new Set(DEMO_COUNTDOWN_SEED.map(demoCountdownSig));

// v2.1.9 及以前载入的演示数据没有 demo 标记；用整套指纹判断，避免误删真实教务/学习通数据
function hasLegacyDemoFingerprint() {
  let c = 0, g = 0, e = 0, cd = 0;
  S.courses.forEach(x => { if (x.source !== 'jw' && x.source !== 'chaoxing' && x.source !== 'demo' && !x.demo && DEMO_COURSE_SIGS.has(demoCourseSig(x))) c++; });
  S.grades.forEach(x => { if (!x.demo && x.source !== 'demo' && DEMO_GRADE_SIGS.has(demoGradeSig(x))) g++; });
  S.exams.forEach(x => { if (x.source !== 'jw' && x.source !== 'demo' && !x.demo && DEMO_EXAM_SIGS.has(demoExamSig(x))) e++; });
  S.countdowns.forEach(x => { if (!x.demo && x.source !== 'demo' && DEMO_COUNTDOWN_SIGS.has(demoCountdownSig(x))) cd++; });
  return c >= 3 || g >= 3 || e >= 2 || cd >= 2;
}
function clearDemoData() {
  const legacy = hasLegacyDemoFingerprint();
  const isTagged = x => !!(x && (x.demo === true || x.source === 'demo'));
  const isDemoCourse = x => isTagged(x) || (legacy && x.source !== 'jw' && x.source !== 'chaoxing' && DEMO_COURSE_SIGS.has(demoCourseSig(x)));
  const isDemoGrade = x => isTagged(x) || (legacy && DEMO_GRADE_SIGS.has(demoGradeSig(x)));
  const isDemoExam = x => isTagged(x) || (legacy && x.source !== 'jw' && DEMO_EXAM_SIGS.has(demoExamSig(x)));
  const isDemoCountdown = x => isTagged(x) || (legacy && DEMO_COUNTDOWN_SIGS.has(demoCountdownSig(x)));
  const before = { courses: S.courses.length, grades: S.grades.length, exams: S.exams.length, countdowns: S.countdowns.length };
  S.courses = S.courses.filter(x => !isDemoCourse(x));
  S.grades = S.grades.filter(x => !isDemoGrade(x));
  S.exams = S.exams.filter(x => !isDemoExam(x));
  S.countdowns = S.countdowns.filter(x => !isDemoCountdown(x));
  const res = {
    courses: before.courses - S.courses.length,
    grades: before.grades - S.grades.length,
    exams: before.exams - S.exams.length,
    countdowns: before.countdowns - S.countdowns.length
  };
  res.total = res.courses + res.grades + res.exams + res.countdowns;
  return res;
}
function clearDemoDataManual() {
  const res = clearDemoData();
  if (!res.total) { toast('当前没有演示数据'); return; }
  save(); renderAll(); pushReminders();
  const parts = [];
  if (res.courses) parts.push('课表' + res.courses + '门');
  if (res.grades) parts.push('成绩' + res.grades + '条');
  if (res.exams) parts.push('考试' + res.exams + '场');
  if (res.countdowns) parts.push('倒数日' + res.countdowns + '个');
  toast('已清除演示数据：' + parts.join('、'));
}
function loadDemo() {
  const mk = (name, teacher, room, day, start, len, weeks) => ({ id: uid(), name, teacher, room, day, start, len, weeks, source: 'demo', demo: true });
  S.courses = DEMO_COURSE_SEED.map(x => mk(x[0], x[1], x[2], x[3], x[4], x[5], x[6]));
  S.exams = DEMO_EXAM_SEED.map(x => Object.assign({ id: uid(), demo: true, source: 'demo' }, x));
  S.grades = DEMO_GRADE_SEED.map(x => Object.assign({ demo: true }, x));
  S.countdowns = DEMO_COUNTDOWN_SEED.map(x => Object.assign({ id: uid(), demo: true }, x));
  save(); renderAll(); pushReminders(); toast('演示数据已载入（可在下方清除）');
}

/* ---------- 路由与事件 ---------- */
let settingsView = 'root';
let settingsStack = [];
let settingsScroll = { root: 0 };
function showSettingsView(key) {
  key = key || 'root';
  if (key !== 'root' && !document.getElementById('setSub-' + key)) key = 'root';
  if (settingsView !== key) settingsScroll[settingsView] = $('#main').scrollTop;
  settingsView = key;
  $$('#page-me .set-view').forEach(v => v.classList.toggle('on', v.id === (key === 'root' ? 'setRoot' : 'setSub-' + key)));
  document.body.classList.toggle('set-sub-open', key !== 'root');
  if (key === 'whitelist') {
    const wb = $('#whitelistBody');
    if (wb) wb.innerHTML = whitelistContentHtml();
  }
  $('#main').scrollTop = settingsScroll[key] || 0;
}
function openSettingsSub(key) {
  if (!key || !document.getElementById('setSub-' + key) || settingsView === key) return;
  if (settingsView === 'root') settingsStack = [key];
  else settingsStack.push(key);
  showSettingsView(key);
}
function goSettingsBack() {
  if (settingsView === 'root') return;
  settingsStack.pop();
  showSettingsView(settingsStack.length ? settingsStack[settingsStack.length - 1] : 'root');
}
window.KB_onAndroidBack = function () {
  const mask = document.querySelector('#modalRoot .mask');
  if (mask && !mask.classList.contains('sheet-out')) { closeSheet(); return true; }
  const me = $('#page-me');
  if (me && me.classList.contains('on') && settingsView !== 'root') { goSettingsBack(); return true; }
  return false;
};
const TAB_ORDER = ['today', 'week', 'grade', 'exam', 'me'];
let tabPillInited = false;
function moveTabPill(index, animate) {
  const pill = $('#tabPill');
  if (!pill || index < 0) return;
  if (!animate) {
    pill.classList.add('no-anim');
    pill.style.transform = 'translate3d(' + (index * 100) + '%,0,0)';
    void pill.offsetWidth;
    requestAnimationFrame(() => pill.classList.remove('no-anim'));
    return;
  }
  pill.style.transform = 'translate3d(' + (index * 100) + '%,0,0)';
}
function showTab(t) {
  const oldBtn = $('#tabbar button.on');
  const prev = oldBtn ? oldBtn.dataset.tab : '';
  const from = TAB_ORDER.indexOf(prev), to = TAB_ORDER.indexOf(t);
  const dir = from >= 0 && to < from ? -1 : 1;
  if (to >= 0 && (!tabPillInited || to !== from)) moveTabPill(to, tabPillInited && from >= 0);
  tabPillInited = true;
  $$('#tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  $$('.page').forEach(p => {
    const on = p.id === 'page-' + t;
    p.classList.toggle('on', on);
    p.classList.remove('page-enter');
    if (on) {
      p.style.setProperty('--page-x', (t === prev ? 0 : dir * 8) + 'px');
      void p.offsetWidth;
      if (t !== prev) p.classList.add('page-enter');
    }
  });
  $('#main').classList.toggle('week-fit', t === 'week');
  $('#main').scrollTop = 0;
  document.body.dataset.tab = t;
  document.body.classList.toggle('week-tab', t === 'week');
  if (t === 'week') renderWeek();
  if (t === 'today') renderToday();
  if (t === 'me') { settingsStack = []; settingsView = 'root'; settingsScroll = { root: 0 }; showSettingsView('root'); renderMe(); }
  renderTopbar();
}
const STATUS_BAR_STYLE = {
  default: ['#1e40af', false],
  dark: ['#161b26', false],
  glass: ['#3b5a8f', false],
  ios: ['#f9f9fb', true],
  mamba: ['#41206b', false],
  eva: ['#10131a', false],
  nailong: ['#FFD84D', true]
};
function syncStatusBar() {
  try {
    if (!window.KB || !KB.setStatusBar) return;
    const v = STATUS_BAR_STYLE[S.theme] || STATUS_BAR_STYLE.default;
    KB.setStatusBar(v[0], v[1]);
  } catch (e) {}
}
function renderAll() {
  document.body.dataset.theme = S.theme;
  syncStatusBar();
  renderTemplatePanel(); renderToday(); renderWeek(); renderGrade(); renderExam(); renderMe();
}
/* ---------- 按键反馈：点击音效 + 轻震动 ---------- */
let _tapAc = null;
function playTapSound() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!_tapAc) _tapAc = new AC();
    if (_tapAc.state === 'suspended') _tapAc.resume();
    const t = _tapAc.currentTime;
    const o = _tapAc.createOscillator();
    const g = _tapAc.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(1180, t);
    o.frequency.exponentialRampToValueAtTime(620, t + 0.05);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.14, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
    o.connect(g); g.connect(_tapAc.destination);
    o.start(t); o.stop(t + 0.075);
  } catch (e) {}
}
function vibrateTap(ms) {
  try { if (window.KB && KB.vibrate) { KB.vibrate(ms || 12); return; } } catch (e) {}
  try { if (navigator.vibrate) navigator.vibrate(ms || 12); } catch (e) {}
}
function tapFeedback() {
  if (S && S.soundOn) playTapSound();
  if (S && S.vibrateOn) vibrateTap(12);
}
function bindEvents() {
  $$('#tabbar button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
  $('#wPrev').onclick = () => slideWeek(-1);
  $('#wNext').onclick = () => slideWeek(1);
  $('#wNow').onclick = () => { if (weekOffset !== 0) { weekOffset = 0; renderWeek(); } };
  $('#wTplBtn').onclick = openWeekTemplateSheet;
  $('#tplToggle').onclick = toggleTemplatePanel;
  $('#tplOpts').addEventListener('click', e => {
    const b = e.target.closest('.tpl-opt');
    if (b) applyTemplate(b.dataset.tpl);
  });
  initWeekSwipe();
  $('#gridWrap').addEventListener('click', e => {
    if (weekSwiped || weekSliding) return;
    const exam = e.target.closest('.g-exam');
    if (exam) { openExamSheet(exam.dataset.id); return; }
    const course = e.target.closest('.g-course');
    if (course) { openCourseSheet(null, course.dataset.id); return; }
    const cell = e.target.closest('.g-cell');
    if (cell) openCourseSheet({ day: +cell.dataset.day, p: +cell.dataset.p });
  });
  $('#gradeChips').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    gradeTerm = b.dataset.t === '全部' ? '' : b.dataset.t;
    renderGrade();
  });
  $('#addExam').onclick = () => openExamSheet();
  $('#examList').addEventListener('click', e => {
    const card = e.target.closest('.ex-card');
    if (card) openExamSheet(card.dataset.id);
  });
  // 学校档案
  $('#addSchoolBtn').onclick = () => openSchoolSheet();
  $('#schoolBox').addEventListener('click', e => {
    const row = e.target.closest('.pf-row');
    if (!row) return;
    const id = row.dataset.id;
    const btn = e.target.closest('button');
    if (btn) {
      if (btn.dataset.act === 'edit') openSchoolSheet(id);
      else if (btn.dataset.act === 'del') confirmRemoveSchool(id);
      return;
    }
    switchSchool(id);
  });
  // 学习通导入入口（设置页主入口 + 今日/课表空状态辅助入口）
  $('#cxImportBtn').onclick = openChaoxingSheet;
  $('#clearCxBtn').onclick = confirmClearChaoxing;
  $('#todayList').addEventListener('click', e => {
    if (e.target.closest('#todayCxImport')) openChaoxingSheet();
  });
  $('#weekHint').addEventListener('click', e => {
    if (e.target.closest('#weekCxImport')) openChaoxingSheet();
  });
  // 设置主页与二级页导航
  $$('#setRoot .set-item').forEach(b => b.onclick = () => openSettingsSub(b.dataset.sub));
  $$('.set-back').forEach(b => b.onclick = goSettingsBack);
  // 同步与设置
  $('#syncBtn').onclick = () => doSync(true);
  $('#autoSync').onchange = e => { S.autoSync = e.target.checked; save(); };
  document.addEventListener('click', e => {
    const inp = e.target && e.target.closest ? e.target.closest('input[type="date"]') : null;
    if (inp && inp.readOnly) { e.preventDefault(); openDatePicker(inp); }
  });
  // 拦截原生 select 弹窗，改用跟随主题的下拉面板
  document.addEventListener('touchstart', e => {
    const sel = e.target && e.target.closest ? e.target.closest('select') : null;
    if (!sel) return;
    e.preventDefault();
    openSelectPicker(sel);
  }, { capture: true, passive: false });
  document.addEventListener('click', e => {
    const sel = e.target && e.target.closest ? e.target.closest('select') : null;
    if (!sel) return;
    e.preventDefault(); e.stopPropagation();
    if (Date.now() - _pickOpenAt > 600) openSelectPicker(sel);
  }, true);
  const addSemBtn = $('#addSemBtn');
  if (addSemBtn) addSemBtn.onclick = () => openSemesterSheet();
  const semList = $('#semList');
  if (semList) semList.addEventListener('click', e => {
    const row = e.target.closest('.sem-row');
    const btn = e.target.closest('button[data-sem-act]');
    if (!row || !btn) return;
    const id = row.dataset.id;
    if (btn.dataset.semAct === 'switch') switchSemester(id);
    else if (btn.dataset.semAct === 'edit') openSemesterSheet(id);
  });
  $('#remindOn').onchange = e => { S.remindOn = e.target.checked; save(); renderMe(); pushReminders(); toast(S.remindOn ? '上课提醒已开启' : '上课提醒已关闭'); };
  $('#lead').onchange = e => { S.lead = +e.target.value; save(); renderMe(); pushReminders(); };
  $('#testNotify').onclick = () => { if (window.KB) KB.testNotify(); toast('已发送测试通知'); };
  const cdnToggle = $('#countdownNotifyOn');
  if (cdnToggle) cdnToggle.onchange = e => {
    S.countdownNotifyOn = e.target.checked; save(); renderMe(); pushClassCountdown();
    toast(S.countdownNotifyOn ? '上课倒计时通知已开启' : '上课倒计时通知已关闭');
  };
  const cdnTest = $('#testClassCountdown');
  if (cdnTest) cdnTest.onclick = () => {
    if (window.KB && KB.testClassCountdown) KB.testClassCountdown();
    toast('已发送倒计时通知预览');
  };
  $('#soundOn').onchange = e => { S.soundOn = e.target.checked; save(); renderMe(); if (S.soundOn) tapFeedback(); toast(S.soundOn ? '按键音效已开启' : '按键音效已关闭'); };
  $('#vibrateOn').onchange = e => { S.vibrateOn = e.target.checked; save(); renderMe(); if (S.vibrateOn) tapFeedback(); toast(S.vibrateOn ? '按键震动已开启' : '按键震动已关闭'); };
  // 全局按键反馈：点按钮/卡片/开关时发一声短促的“嗒”并轻震一下
  document.addEventListener('click', e => {
    const t = e.target;
    if (!t || !t.closest) return;
    const el = t.closest('button, .ex-card, .cd-row, .tl-item, input[type="checkbox"], input[type="radio"], select');
    if (!el || el.disabled) return;
    tapFeedback();
  }, true);
  $('#weatherOn').onchange = e => { S.weatherOn = e.target.checked; save(); renderMe(); renderWeather(); toast(S.weatherOn ? '天气已开启：可在今日页天气卡片手动选择城市' : '天气已关闭：不再发出任何天气请求'); };
  $('#weatherCard').addEventListener('click', e => {
    if (e.target.closest('#wCityBtn')) openWeatherCitySheet();
  });
  $('#privacyBtn').onclick = () => openSettingsSub('privacy');
  $('#privacyWlBtn').onclick = () => openSettingsSub('whitelist');
  $('#whitelistBtn').onclick = () => openSettingsSub('whitelist');
  const abCopy = $('#abCopyQq');
  if (abCopy) abCopy.onclick = () => copyText(APP_QQ, '已复制反馈 QQ：' + APP_QQ);
  const auck = $('#autoUpdateChk');
  if (auck) auck.onchange = () => {
    S.autoUpdateCheck = !!auck.checked;
    save();
    toast(S.autoUpdateCheck ? '自动检查更新已开启' : '自动检查更新已关闭');
  };
  const cub = $('#checkUpdateBtn');
  if (cub) cub.onclick = () => checkUpdate(true);
  $$('#themePick button').forEach(b => b.onclick = () => { S.theme = b.dataset.t; save(); document.body.dataset.theme = S.theme; syncStatusBar(); renderMe(); });
  $('#addCd').onclick = openCdSheet;
  $('#cdList').addEventListener('click', e => {
    const b = e.target.closest('button[data-cd]');
    if (b) { S.countdowns = S.countdowns.filter(c => c.id !== b.dataset.cd); save(); renderAll(); }
  });
  $('#demoBtn').onclick = loadDemo;
  $('#clearDemoBtn').onclick = clearDemoDataManual;
  $('#wipeBtn').onclick = () => {
    const mask = openSheet('<h3>清空全部本地数据？</h3><div class="muted" style="line-height:1.8">所有学校档案、账号、课表、成绩、考试、倒数日都会删除，不可恢复。</div><div class="btns"><button class="cancel" id="wCancel">取消</button><button class="del" id="wOk">清空</button></div>');
    mask.querySelector('#wCancel').onclick = closeSheet;
    mask.querySelector('#wOk').onclick = () => {
      const keep = localStorage.getItem('gxxd_privacy_ack_v2');
      localStorage.clear();
      if (keep) localStorage.setItem('gxxd_privacy_ack_v2', keep);
      localStorage.setItem('gxxd_v2_migrated', '1');
      if (window.KB && KB.clearAll) KB.clearAll();
      ensureSingleProfile();
      refreshProfiles();
      S = load(); weekOffset = 0; gradeTerm = '';
      closeSheet(); renderAll(); renderWeather(); pushReminders(); toast('已清空');
    };
  };
}

/* ---------- 浏览器预览兜底（无原生桥时） ---------- */
if (!window.KB) {
  window.KB = {
    getProfiles: () => '[]', getActiveProfile: () => '',
    saveProfile() { throw new Error('浏览器预览模式不支持保存学校'); },
    switchProfile: () => '', removeProfile: () => '', clearAll() {},
    probeSchool() { setTimeout(() => window.KB_onProbe({ ok: false, type: 'net', err: '浏览器预览模式，请在 App 内探测' }), 200); },
    syncNow() { setTimeout(() => window.KB_onSync({ ok: false, err: '浏览器预览模式，请在App内同步' }), 300); },
    importChaoxing(link, token) { setTimeout(() => window.KB_onChaoxing({ ok: false, err: '浏览器预览模式无法联网解析，请在 App 内使用' }, token), 200); },
    loginChaoxing(token) { setTimeout(() => window.KB_onChaoxing({ ok: false, err: '浏览器预览模式不支持登录学习通，请在 App 内使用' }, token), 200); },
    loginWeb() { setTimeout(() => window.KB_onWebImport({ ok: false, err: '浏览器预览模式不支持网页登录，请在 App 内使用' }), 200); },
    loginScuec() { setTimeout(() => window.KB_onWebImport({ ok: false, err: '浏览器预览模式不支持网页登录，请在 App 内使用' }), 200); },
    syncLog: () => '', requestLog: () => '',
    setReminders() {}, setRemindEnabled() {}, getRemindEnabled: () => true,
    setClassCountdown() {}, setClassCountdownEnabled() {}, getClassCountdownEnabled: () => false,
    testClassCountdown() {},
    testNotify() {}, appVersion: () => 'preview', vibrate() {},
    checkUpdate() { setTimeout(() => window.KB_onUpdate({ ok: false, err: '浏览器预览模式无法检查更新' }), 200); },
    downloadUpdate() { setTimeout(() => window.KB_onUpdateDownload({ phase: 'error', err: '浏览器预览模式无法下载更新' }), 200); },
    cancelUpdateDownload() {}, installUpdate() {},
    openExternal() {}
  };
}

/* ---------- 启动 ---------- */
document.title = APP_NAME;
ensureSingleProfile();
refreshProfiles();
(function migrateV1() {
  if (localStorage.getItem('gxxd_v2_migrated')) return;
  const old = localStorage.getItem('gxxd_state_v1');
  if (old && !localStorage.getItem(stateKey())) localStorage.setItem(stateKey(), old);
  localStorage.setItem('gxxd_v2_migrated', '1');
})();
S = load();
// 没有当前学校时，不显示上一次（v1 迁移过来的）残留报错
if (!ACTIVE && (S.lastErr || S.lastSync)) { S.lastErr = ''; S.lastSync = 0; save(); }
bindEvents();
renderAll();
renderWeather();
pushReminders();
const setFoot = document.querySelector('.set-foot');
if (setFoot) setFoot.innerHTML = esc(APP_NAME) + ' v<span id="ver">' + esc(appVer()) + '</span> · 所有数据只保存在这台设备上';
$('#ver').textContent = appVer();
showTab('today');
setInterval(() => { renderToday(); if ($('#page-week').classList.contains('on')) renderWeek(); }, 30000);
window.addEventListener('resize', () => { if ($('#page-week').classList.contains('on')) renderWeek(); });
// 首次启动（v2 第一次运行也算）必弹隐私声明
if (!localStorage.getItem('gxxd_privacy_ack_v2')) setTimeout(() => openPrivacySheet(true), 400);
// 自动检查更新：默认开启（隐私声明确认后再检查）
setTimeout(autoCheckUpdate, 2400);
// 自动同步：当前学校是正方档案且有账号
if (ACTIVE && ACTIVE.vendor === 'zf' && (ACTIVE.hasPass || isZfWebAuthProfile(ACTIVE)) && S.autoSync && Date.now() - S.lastSync > 6 * 3600000) {
  setTimeout(() => doSync(false), 1200);
}