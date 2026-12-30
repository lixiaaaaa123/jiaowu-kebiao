/* 教务课表公共核心逻辑：作息时间、课程状态、课表解析。浏览器与 Node 测试共用，不依赖 DOM。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KbCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const WEEK_HEAD_H = 42, WEEK_GAP = 0;

  /* ---------- 作息模板（9/10/11/12 节，每所学校档案各存一份） ---------- */
  const PERIOD_TEMPLATES = [
    {
      id: 'p9', label: '9 节', tag: '高职 / 老校区', short: '4+4+1', span: '08:00–21:00',
      rows: [['08:00', '08:45'], ['08:55', '09:40'], ['10:00', '10:45'], ['10:55', '11:40'],
             ['14:30', '15:15'], ['15:25', '16:10'], ['16:20', '17:05'], ['19:30', '20:15'], ['20:25', '21:00']]
    },
    {
      id: 'p10', label: '10 节', tag: '普通本科常见', short: '4+4+2', span: '08:00–20:40',
      rows: [['08:00', '08:45'], ['08:55', '09:40'], ['10:00', '10:45'], ['10:55', '11:40'],
             ['14:00', '14:45'], ['14:55', '15:40'], ['15:50', '16:35'], ['16:45', '17:30'],
             ['19:00', '19:45'], ['19:55', '20:40']]
    },
    {
      id: 'p11', label: '11 节', tag: '晚课多（北方民大）', short: '4+4+3', span: '08:00–21:35',
      rows: [['08:00', '08:45'], ['08:55', '09:40'], ['10:10', '10:55'], ['11:05', '11:50'],
             ['14:00', '14:45'], ['14:55', '15:40'], ['16:10', '16:55'], ['17:05', '17:50'],
             ['19:00', '19:45'], ['19:55', '20:40'], ['20:50', '21:35']]
    },
    {
      id: 'p12', label: '12 节', tag: '柳职大 5+4+3', short: '5+4+3', span: '08:20–21:40',
      rows: [['08:20', '09:00'], ['09:05', '09:45'], ['10:05', '10:45'], ['10:50', '11:30'], ['11:35', '12:15'],
             ['14:30', '15:10'], ['15:15', '15:55'], ['16:15', '16:55'], ['17:00', '17:40'],
             ['19:30', '20:10'], ['20:15', '20:55'], ['21:00', '21:40']]
    },
    {
      id: 'scuec', label: '11 节', tag: '中南民大官方', short: '4+4+3', span: '08:00–21:05',
      rows: [['08:00', '08:45'], ['08:55', '09:40'], ['10:00', '10:45'], ['10:55', '11:40'],
             ['14:10', '14:55'], ['15:05', '15:50'], ['16:00', '16:45'], ['16:55', '17:40'],
             ['18:40', '19:25'], ['19:30', '20:15'], ['20:20', '21:05']]
    }
  ];
  const PERIODS = {};
  PERIOD_TEMPLATES.forEach(t => { PERIODS[t.id] = t.rows; });
  const LEGACY_SEASON = { winter: 'p9', summer: 'p9', liuzhi: 'p12' };
  const DEFAULT_TEMPLATE = 'p9';
  const templateOf = id => PERIOD_TEMPLATES.find(t => t.id === id) || PERIOD_TEMPLATES[0];
  const periods = season => PERIODS[season] || PERIOD_TEMPLATES[0].rows;

  /* ---------- 课表解析（纯函数） ---------- */
  function cleanCourseName(raw) {
    let name = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
    let prev;
    do {
      prev = name;
      name = name.replace(/\s*[（(]\s*第?\s*\d{1,2}\s*(?:[-–—~至]\s*\d{1,2})?\s*节\s*[)）]\s*$/, '').trim();
      name = name.replace(/\s*[\[【]\s*\d{1,3}\s*[\]】]\s*$/, '').trim();
    } while (name && name !== prev);
    return name || String(raw == null ? '' : raw).trim();
  }

  function parsePeriodText(txt) {
    const raw = String(txt == null ? '' : txt).trim();
    if (!raw) return null;
    let m = raw.match(/(?:第\s*)?(\d{1,2})\s*(?:[-–—~至]\s*(\d{1,2}))?\s*节/);
    if (m) {
      const a = parseInt(m[1], 10), b = m[2] ? parseInt(m[2], 10) : a;
      if (a >= 1 && b >= a) return { start: a, len: b - a + 1 };
    }
    if (/周/.test(raw)) return null;
    m = raw.match(/^(\d{1,2})\s*[-–—~至]\s*(\d{1,2})$/);
    if (m) {
      const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
      if (a >= 1 && b >= a) return { start: a, len: b - a + 1 };
    }
    if (/^\d{4}$/.test(raw)) {
      const a = parseInt(raw.slice(0, 2), 10), b = parseInt(raw.slice(2), 10);
      if (a >= 1 && b >= a) return { start: a, len: b - a + 1 };
    }
    if (/^\d{1,2}$/.test(raw)) return { start: parseInt(raw, 10), len: 2 };
    return null;
  }

  function parseCoursePeriod(k) {
    const fields = [k.jc, k.jcs, k.jcor, k.sksj];
    for (let i = 0; i < fields.length; i++) {
      const p = parsePeriodText(fields[i]);
      if (!p || p.start < 1) continue;
      const start = Math.min(14, p.start);
      const end = Math.max(start, Math.min(14, p.start + p.len - 1));
      return { start, len: end - start + 1 };
    }
    return { start: 1, len: 2 };
  }

  function parseWeeks(txt) {
    const out = [];
    String(txt || '').split(/[,，、]/).forEach(seg => {
      let s = seg.trim().replace(/第/g, '').replace(/[（(]\s*周\s*[）)]/g, '').replace(/周/g, '').trim();
      if (!s) return;
      let parity = 0;
      if (/单/.test(s)) { parity = 1; s = s.replace(/[（(]?\s*单\s*[）)]?/g, ''); }
      else if (/双/.test(s)) { parity = 2; s = s.replace(/[（(]?\s*双\s*[）)]?/g, ''); }
      s = s.trim();
      const m = s.match(/^(\d+)\s*[-–~]\s*(\d+)$/);
      if (m) out.push([+m[1], +m[2], parity]);
      else if (/^\d+$/.test(s)) out.push([+s, +s, parity]);
    });
    return out.length ? out : [[1, 20, 0]];
  }

  function inWeeks(ranges, w) {
    return (ranges || []).some(r => w >= r[0] && w <= r[1] &&
      (!r[2] || (r[2] === 1 ? w % 2 === 1 : w % 2 === 0)));
  }

  /* ---------- 时间工具 ---------- */
  const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };

  function pTime(rows, p, which) {
    const row = (rows || [])[p - 1];
    if (!row) return null;
    const [h, m] = row[which === 's' ? 0 : 1].split(':').map(Number);
    return { h, m };
  }
  function pDate(date, p, which, rows) {
    const t = pTime(rows, p, which);
    if (!t) return null;
    return new Date(date.getFullYear(), date.getMonth(), date.getDate(), t.h, t.m);
  }
  const periodFirst = (rows, p) => { const r = (rows || [])[p - 1]; return r ? r[0] : ''; };
  const periodLast = (rows, p) => { const r = (rows || [])[p - 1]; return r ? r[1] : ''; };

  /** 当前时间在作息表中的位置：before / class / break / after，以及当前节次与进度 */
  function periodAt(mins, rows) {
    const n = rows ? rows.length : 0;
    if (!n) return { index: -1, phase: 'none', frac: 0 };
    if (mins < toMin(rows[0][0])) return { index: 0, phase: 'before', frac: 0 };
    for (let i = 0; i < n; i++) {
      const s = toMin(rows[i][0]), e = toMin(rows[i][1]);
      if (mins >= s && mins <= e) {
        const frac = (mins - s) / Math.max(1, e - s);
        return { index: i, phase: 'class', frac: Math.max(0, Math.min(1, frac)) };
      }
      if (i < n - 1) {
        const ns = toMin(rows[i + 1][0]);
        if (mins > e && mins < ns) {
          const frac = (mins - e) / Math.max(1, ns - e);
          return { index: i, phase: 'break', frac: Math.max(0, Math.min(1, frac)), nextIndex: i + 1 };
        }
      }
    }
    return { index: n - 1, phase: 'after', frac: 1 };
  }

  function nowMinutes(date) {
    return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60 + date.getMilliseconds() / 60000;
  }

  /** 单门课在当前时刻的状态：upcoming / live / done / unknown */
  function courseState(course, now, rows) {
    const startTxt = periodFirst(rows, course.start);
    const endTxt = periodLast(rows, (course.start || 1) + (course.len || 1) - 1);
    if (!startTxt || !endTxt) return { state: 'unknown', progress: 0, minutesToStart: 0, minutesToEnd: 0 };
    const s = toMin(startTxt), e = toMin(endTxt);
    const cur = nowMinutes(now);
    const minutesToStart = Math.max(0, Math.ceil(s - cur));
    const minutesToEnd = Math.max(0, Math.ceil(e - cur));
    if (cur < s) return { state: 'upcoming', progress: 0, minutesToStart, minutesToEnd: 0, startMin: s, endMin: e };
    if (cur > e) return { state: 'done', progress: 1, minutesToStart: 0, minutesToEnd: 0, startMin: s, endMin: e };
    return {
      state: 'live',
      progress: Math.max(0, Math.min(1, (cur - s) / Math.max(1, e - s))),
      minutesToStart: 0,
      minutesToEnd,
      startMin: s,
      endMin: e
    };
  }

  /**
   * 当天课程整体状态：live（正在上课）/ next（下一节未开始）/ ended（全部已结束）/ none（无课或数据无效）
   * 只有当天所有课程都明确为 done 时才会返回 ended。
   */
  function dayState(courses, now, rows) {
    const list = (courses || []).slice().sort((a, b) => (a.start || 0) - (b.start || 0));
    if (!list.length) return { phase: 'none', course: null, minutesToEnd: 0, minutesToStart: 0, allEnded: false };
    const items = list.map(c => ({ course: c, info: courseState(c, now, rows) }));
    const live = items.find(x => x.info.state === 'live');
    if (live) {
      return {
        phase: 'live', course: live.course, minutesToEnd: live.info.minutesToEnd,
        minutesToStart: 0, progress: live.info.progress, allEnded: false
      };
    }
    const next = items.find(x => x.info.state === 'upcoming');
    if (next) {
      return {
        phase: 'next', course: next.course, minutesToEnd: 0,
        minutesToStart: next.info.minutesToStart, progress: 0, allEnded: false
      };
    }
    if (items.every(x => x.info.state === 'done')) {
      return { phase: 'ended', course: null, minutesToEnd: 0, minutesToStart: 0, progress: 1, allEnded: true };
    }
    return { phase: 'none', course: null, minutesToEnd: 0, minutesToStart: 0, progress: 0, allEnded: false };
  }

  /** 当前时间线纵向位置（与今日页共用 periodAt 与同一份作息模板）；首节前/末节后返回 null（隐藏红线） */
  function nowlineY(mins, rows, rowH) {
    const n = rows ? rows.length : 0;
    if (!n) return null;
    const lh = (rowH < 46 ? 10 : 10.5) * 1.5;
    const rowTop = i => WEEK_HEAD_H + WEEK_GAP + i * (rowH + WEEK_GAP);
    const startY = i => rowTop(i) + rowH / 2 - lh / 2;
    const endY = i => rowTop(i) + rowH / 2 + lh / 2;
    const st = periodAt(mins, rows);
    if (st.phase === 'class') return startY(st.index) + st.frac * lh;
    if (st.phase === 'break') return endY(st.index) + st.frac * (startY(st.index + 1) - endY(st.index));
    return null;
  }

  return {
    WEEK_HEAD_H, WEEK_GAP,
    PERIOD_TEMPLATES, PERIODS, LEGACY_SEASON, DEFAULT_TEMPLATE,
    templateOf, periods,
    cleanCourseName, parsePeriodText, parseCoursePeriod, parseWeeks, inWeeks,
    toMin, pTime, pDate, periodFirst, periodLast,
    periodAt, nowMinutes, courseState, dayState, nowlineY
  };
});