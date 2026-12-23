(function () {
  'use strict';
  try {
    var BLOCK_TAGS = {
      div: 1, p: 1, li: 1, tr: 1, td: 1, th: 1, table: 1, ul: 1, ol: 1,
      section: 1, article: 1, h1: 1, h2: 1, h3: 1, h4: 1, h5: 1, h6: 1, blockquote: 1, pre: 1
    };

    function nodeText(node) {
      if (!node) return '';
      if (node.nodeType === 3) return node.nodeValue || '';
      if (node.nodeType !== 1) return '';
      var tag = (node.tagName || '').toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') return '';
      if (tag === 'br') return '\n';
      var s = '';
      var ch = node.childNodes || [];
      for (var i = 0; i < ch.length; i++) {
        var part = nodeText(ch[i]);
        if (!part) continue;
        if (ch[i].nodeType === 1 && !BLOCK_TAGS[(ch[i].tagName || '').toLowerCase()]) {
          if (s && !/[ \t\n]$/.test(s) && !/^[ \t\n]/.test(part)) s += ' ';
          s += part;
          if (!/[ \t\n]$/.test(s)) s += ' ';
        } else {
          s += part;
        }
      }
      if (BLOCK_TAGS[tag]) s = '\n' + s + '\n';
      return s;
    }

    function clean(s) {
      return String(s == null ? '' : s)
        .replace(/\u00a0/g, ' ')
        .replace(/\r/g, '')
        .split('\n')
        .map(function (x) { return x.replace(/[ \t\u3000]+/g, ' ').trim(); })
        .filter(function (x) { return x.length > 0 && x !== '-'; })
        .join('\n');
    }

    function oneLine(s) {
      return clean(s).replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function compact(s) {
      return oneLine(s).replace(/\s+/g, '');
    }

    function toHalf(s) {
      return String(s == null ? '' : s).replace(/[０-９]/g, function (c) {
        return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
      });
    }

    function normWeeks(s) {
      return toHalf(s)
        .replace(/[～~—–−﹣至到]/g, '-')
        .replace(/，/g, ',')
        .replace(/、/g, ',')
        .replace(/（/g, '(')
        .replace(/）/g, ')')
        .replace(/［\[【]/g, '[')
        .replace(/［\]】]/g, ']');
    }

    var CN = {
      '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7,
      '八': 8, '九': 9, '十': 10, '十一': 11, '十二': 12, '十三': 13, '十四': 14,
      '十五': 15, '十六': 16
    };

    function cnToInt(s) {
      var t = String(s || '').trim();
      if (/^\d+$/.test(t)) return parseInt(t, 10);
      return CN[t] || 0;
    }

    function parseDay(text) {
      var t = String(text || '').replace(/\s+/g, '');
      var m = t.match(/(?:星期|周|礼拜)([一二三四五六日天1-7])/);
      if (!m) return 0;
      var v = m[1];
      if (/[1-7]/.test(v)) return parseInt(v, 10);
      if (v === '日' || v === '天') return 7;
      return cnToInt(v);
    }

    function parseDayCell(text) {
      var t = compact(text);
      if (/^[1-7]$/.test(t)) return parseInt(t, 10);
      if (/^[一二三四五六日天]$/.test(t)) {
        return t === '日' || t === '天' ? 7 : cnToInt(t);
      }
      return parseDay(t);
    }

    var WEEK_RE = /(?:第\s*)?(\d{1,2}(?:\s*-\s*\d{1,2})?(?:\s*,\s*\d{1,2}(?:\s*-\s*\d{1,2})?)*)\s*(?:\(\s*(单|双|单周|双周)\s*\))?\s*周(?:次)?(?:\s*\(\s*(单|双|单周|双周)\s*\))?/g;

    function parityFrom(s) {
      s = String(s || '');
      if (/单/.test(s)) return 1;
      if (/双/.test(s)) return 2;
      return 0;
    }

    function parseRangesList(numStr, parity) {
      var out = [];
      var segs = String(numStr || '').split(',');
      for (var i = 0; i < segs.length; i++) {
        var s = segs[i].replace(/\s+/g, '');
        if (!s) continue;
        var m = s.match(/^(\d{1,2})-(\d{1,2})$/);
        if (m) {
          var a = parseInt(m[1], 10), b = parseInt(m[2], 10);
          if (a > b) { var t = a; a = b; b = t; }
          if (a >= 1 && b <= 30) out.push([a, b, parity]);
        } else if (/^\d{1,2}$/.test(s)) {
          var n = parseInt(s, 10);
          if (n >= 1 && n <= 30) out.push([n, n, parity]);
        }
      }
      return out;
    }

    function findWeeks(text) {
      var src = normWeeks(text);
      var out = [];
      var m;
      WEEK_RE.lastIndex = 0;
      while ((m = WEEK_RE.exec(src)) !== null) {
        var parity = parityFrom(m[2] || m[3] || '');
        var ranges = parseRangesList(m[1], parity);
        for (var i = 0; i < ranges.length; i++) out.push(ranges[i]);
        if (m.index === WEEK_RE.lastIndex) WEEK_RE.lastIndex++;
      }
      // 周次: 1-16（没写“周”字）
      if (!out.length) {
        var m2 = src.match(/周次\s*[:：]?\s*([0-9,\-\s()单双]+)/);
        if (m2) {
          var raw = m2[1];
          out = parseRangesList(raw.replace(/\([^)]*\)/g, '').replace(/\s+/g, ''), parityFrom(raw));
        }
      }
      // 去重
      var seen = {}, res = [];
      for (var j = 0; j < out.length; j++) {
        var k = out[j].join('|');
        if (!seen[k]) { seen[k] = 1; res.push(out[j]); }
      }
      return { found: res.length > 0, ranges: res };
    }

    function weekCount(text) {
      return findWeeks(text).ranges.length;
    }

    function parseWeekCell(text) {
      var r = findWeeks(text);
      if (r.found) return r;
      // 周次列里只写 1-16 / 1-8,10-16 / 1-16(单)，没有“周”字
      var src = normWeeks(text);
      var parity = parityFrom(src);
      var stripped = src
        .replace(/\([^)]*\)/g, ' ')
        .replace(/单周|双周|单|双/g, ' ')
        .replace(/\s+/g, '');
      if (/^\d{1,2}(?:\s*-\s*\d{1,2})?(?:,\d{1,2}(?:\s*-\s*\d{1,2})?)*$/.test(stripped)) {
        var ranges = parseRangesList(stripped, parity);
        if (ranges.length) return { found: true, ranges: ranges };
      }
      return { found: false, ranges: [] };
    }

    function weeksToText(ranges) {
      return (ranges || []).map(function (r) {
        return (r[0] === r[1] ? r[0] : r[0] + '-' + r[1]) + (r[2] === 1 ? '(单)' : r[2] === 2 ? '(双)' : '');
      }).join(',');
    }

    function parsePeriod(raw, allowBare) {
      var s = normWeeks(String(raw || '').replace(/\n/g, ' '));
      var m;
      // 1-2节 / 第1-2节
      m = s.match(/第?\s*(\d{1,2})\s*-\s*(\d{1,2})\s*节/);
      if (m) return fixPeriod(parseInt(m[1], 10), parseInt(m[2], 10));
      // 5,6节（相邻两节）
      m = s.match(/第?\s*(\d{1,2})\s*,\s*(\d{1,2})\s*节/);
      if (m) {
        var ca = parseInt(m[1], 10), cb = parseInt(m[2], 10);
        if (cb === ca + 1) return fixPeriod(ca, cb);
        return { start: ca, len: 1 };
      }
      // 第一-二节
      m = s.match(/第?\s*([一二三四五六七八九十]{1,3})\s*-\s*第?\s*([一二三四五六七八九十]{1,3})\s*节/);
      if (m) return fixPeriod(cnToInt(m[1]), cnToInt(m[2]));
      // 第3节 / 3节
      m = s.match(/第\s*(\d{1,2})\s*节/);
      if (m) return { start: parseInt(m[1], 10), len: 1 };
      m = s.match(/第\s*([一二三四五六七八九十]{1,3})\s*节/);
      if (m) return { start: cnToInt(m[1]), len: 1 };
      // 第一大节 / 第2大节（按 2 小节一大节近似）
      m = s.match(/第?\s*([一二三四五六七八九十\d]{1,3})\s*大节/);
      if (m) {
        var big = cnToInt(m[1]);
        if (big >= 1) return { start: (big - 1) * 2 + 1, len: 2 };
      }
      if (allowBare) {
        var t = compact(s);
        m = t.match(/^(\d{1,2})-(\d{1,2})$/);
        if (m) return fixPeriod(parseInt(m[1], 10), parseInt(m[2], 10));
        m = t.match(/^(\d{1,2})(?:节)?$/);
        if (m) {
          var n = parseInt(m[1], 10);
          if (n >= 1 && n <= 14) return { start: n, len: 1 };
        }
        m = t.match(/^([一二三四五六七八九十]{1,3})(?:节)?$/);
        if (m) {
          var c = cnToInt(m[1]);
          if (c >= 1 && c <= 14) return { start: c, len: 1 };
        }
      }
      return null;
    }

    function fixPeriod(a, b) {
      if (!a || a < 1 || a > 14) return null;
      if (!b || b < a) b = a;
      if (b > 14) b = 14;
      return { start: a, len: b - a + 1 };
    }

    function stripWeekTokens(line) {
      var s = normWeeks(line);
      WEEK_RE.lastIndex = 0;
      s = s.replace(WEEK_RE, ' ');
      s = s.replace(/\(\s*(单|双|单周|双周)\s*\)/g, ' ');
      return s.replace(/\s+/g, ' ').trim();
    }

    function extractLabel(text, labels) {
      for (var i = 0; i < labels.length; i++) {
        var re = new RegExp('(?:' + labels[i] + ')\\s*[:：]\\s*([^\\n,，;；]{1,30})');
        var m = String(text || '').match(re);
        if (m && m[1] && m[1].trim()) return m[1].trim();
      }
      return '';
    }

    function isNoiseLine(s) {
      var t = compact(s);
      if (!t) return true;
      if (/^(必修|选修|限选|任选|理论|实践|实训|实验|考查|考试|正常|是|否|无|空|备注)$/.test(t)) return true;
      if (/^(学分|学时|总学时|周学时|考核方式|课程性质|课程类别|选课课号|教学班|人数)\s*[:：]?/.test(t)) return true;
      if (/^\d+(\.\d+)?(学分|学时)?$/.test(t)) return true;
      return false;
    }

    function isRoomish(s) {
      var t = compact(s);
      if (!t) return false;
      if (/[楼室阶馆场栋区]|校区|教室|实验室|体育场|操场|机房/.test(t)) return true;
      if (/^[A-Za-z]?\d{1,4}[A-Za-z]?(?:-\d{1,4})?$/.test(t)) return true;
      if (/[A-Za-z]{1,3}\d{1,4}/.test(t) && t.length <= 16) return true;
      return false;
    }

    function isTeacherish(s) {
      var t = compact(s);
      if (!t) return false;
      if (/^(教授|副教授|讲师|助教|老师|教师)$/.test(t)) return false;
      if (isRoomish(t)) return false;
      return /^[\u4e00-\u9fa5·]{2,6}(?:[,，、][\u4e00-\u9fa5·]{2,6})*$/.test(t);
    }

    function isNoiseName(s) {
      var t = compact(s);
      if (!t) return true;
      if (/^(星期|周次|节次|时间|上午|下午|中午|晚上|备注|无|空|休息|午休|课程|课程名称|科目|合计|小计)$/.test(t)) return true;
      if (/^[\d\-.,，、\s]+$/.test(t)) return true;
      if (t.length > 60) return true;
      return false;
    }

    function parseBlockSingle(block, ctx, forcedWeeks) {
      var raw = clean(block);
      if (!raw) return null;
      var wk = forcedWeeks && forcedWeeks.length
        ? { found: true, ranges: forcedWeeks }
        : findWeeks(raw);
      var teacher = extractLabel(raw, ['任课教师', '授课教师', '教师', '老师']);
      var room = extractLabel(raw, ['上课地点', '教室名称', '教室', '地点', '场地']);

      var rawLines = raw.split('\n');
      var lines = [];
      for (var i = 0; i < rawLines.length; i++) {
        var ln = stripWeekTokens(rawLines[i]);
        if (!ln) continue;
        ln = ln.replace(/^(课程名称|课程名|科目|任课教师|授课教师|教师|老师|上课地点|教室名称|教室|地点|场地)\s*[:：]\s*/, '').trim();
        if (!ln || isNoiseLine(ln)) continue;
        // 去掉行尾孤立的 (单)/(双)
        ln = ln.replace(/[\(（]\s*(单|双|单周|双周)\s*[\)）]\s*$/, '').trim();
        if (!ln) continue;
        lines.push(ln);
      }
      if (!lines.length) return null;

      var name = lines[0];
      var rest = lines.slice(1);

      // 整格只有一行：按空格拆字段（课程名 教师 周次 教室）
      if (lines.length === 1 && /\s/.test(name)) {
        var toks = name.split(/\s+/).filter(function (x) { return x; });
        if (toks.length >= 2) {
          name = toks.shift();
          for (var j = 0; j < toks.length; j++) {
            var tk = toks[j];
            if (!teacher && isTeacherish(tk)) teacher = tk;
            else if (!room && isRoomish(tk)) room = tk;
          }
        }
      }

      if (!teacher) {
        for (var a = 0; a < rest.length; a++) {
          if (compact(rest[a]) === compact(name)) continue;
          if (isTeacherish(rest[a]) && !isNoiseLine(rest[a])) { teacher = rest[a]; break; }
        }
      }
      if (!room) {
        for (var b = rest.length - 1; b >= 0; b--) {
          if (isRoomish(rest[b])) { room = rest[b]; break; }
        }
      }

      name = name.replace(/^[\s\-•·]+|[\s\-]+$/g, '');
      if (isNoiseName(name)) return null;

      var weeks = wk.found ? wk.ranges : [[1, 20, 0]];
      var guessed = !wk.found;
      return {
        name: name,
        teacher: teacher || '',
        room: room || '',
        day: ctx.day,
        start: ctx.start,
        len: ctx.len,
        weeks: weeks,
        weeksText: weeksToText(weeks),
        weeksGuessed: guessed,
        source: ctx.source || 'jw',
        raw: raw.length > 160 ? raw.slice(0, 160) : raw
      };
    }

    function parseCellCourses(text, ctx, forcedWeeks) {
      var raw = clean(text);
      if (!raw) return [];
      var blocks = raw.split(/\n\s*\n+/);
      var out = [];
      for (var i = 0; i < blocks.length; i++) {
        var c = parseBlockSingle(blocks[i], ctx, forcedWeeks);
        if (c) out.push(c);
      }
      return out;
    }

    function titleText(t) {
      try {
        var raw = String(t || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
        // 有些页面把换行/尖括号转义后放进 title
        raw = raw.replace(/&#(10|13|x0a|x0d);/gi, '\n')
          .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&');
        return clean(raw);
      } catch (e) { return ''; }
    }

    function cellText(el) {
      var s = clean(nodeText(el));
      var extras = [];
      try {
        var own = el.getAttribute && el.getAttribute('title');
        if (own) extras.push(titleText(own));
        var titled = el.querySelectorAll ? el.querySelectorAll('[title]') : [];
        for (var i = 0; i < titled.length; i++) extras.push(titleText(titled[i].getAttribute('title')));
      } catch (e) {}
      for (var j = 0; j < extras.length; j++) {
        var nt = extras[j];
        if (!nt || weekCount(nt) === 0) continue;
        var have = {};
        var cur = s ? s.split('\n') : [];
        for (var c = 0; c < cur.length; c++) have[compact(cur[c])] = 1;
        var nlines = nt.split('\n');
        var kept = [];
        for (var n = 0; n < nlines.length; n++) {
          var k = compact(nlines[n]);
          if (!k || have[k]) continue;
          have[k] = 1;
          kept.push(nlines[n]);
        }
        if (kept.length) s = s ? (s + '\n' + kept.join('\n')) : kept.join('\n');
      }
      return clean(s);
    }

    function collectWeekBlocks(el) {
      if (!el || el.nodeType !== 1) return [];
      var full = nodeText(el);
      if (weekCount(full) === 0) return [];
      var kids = [];
      for (var i = 0; i < el.children.length; i++) {
        var k = el.children[i];
        if (weekCount(nodeText(k)) > 0) kids.push(k);
      }
      if (kids.length >= 2) {
        var res = [];
        for (var j = 0; j < kids.length; j++) {
          var sub = collectWeekBlocks(kids[j]);
          for (var q = 0; q < sub.length; q++) res.push(sub[q]);
        }
        if (res.length) return res;
      } else if (kids.length === 1) {
        var kt = cellText(kids[0]);
        var ft = clean(full);
        if (kt && kt.length >= ft.length * 0.8) {
          var sub2 = collectWeekBlocks(kids[0]);
          if (sub2.length) return sub2;
        }
      }
      return [full];
    }

    function tableMatrix(table) {
      var rows = [];
      try {
        rows = Array.prototype.slice.call(table.rows || []);
      } catch (e) {
        try { rows = Array.prototype.slice.call(table.querySelectorAll('tr')); } catch (e2) { rows = []; }
      }
      if (!rows.length) return null;
      var occ = {};
      var items = [];
      var maxCols = 0;
      for (var r = 0; r < rows.length; r++) {
        var tr = rows[r];
        var tds = [];
        var ch = tr.children || [];
        for (var k = 0; k < ch.length; k++) {
          var tag = (ch[k].tagName || '').toUpperCase();
          if (tag === 'TD' || tag === 'TH') tds.push(ch[k]);
        }
        var c = 0;
        for (var i = 0; i < tds.length; i++) {
          var el = tds[i];
          while (occ[r + '_' + c]) c++;
          var cs = parseInt(el.getAttribute('colspan') || '1', 10);
          var rs = parseInt(el.getAttribute('rowspan') || '1', 10);
          if (!(cs > 0)) cs = 1;
          if (!(rs > 0)) rs = 1;
          if (cs > 30) cs = 30;
          if (rs > 60) rs = 60;
          var item = { el: el, r: r, c: c, rs: rs, cs: cs, text: cellText(el) };
          items.push(item);
          for (var rr = r; rr < r + rs && rr < rows.length; rr++) {
            for (var cc = c; cc < c + cs; cc++) occ[rr + '_' + cc] = item;
          }
          c += cs;
          if (c > maxCols) maxCols = c;
        }
      }
      return { rows: rows, occ: occ, items: items, maxCols: maxCols };
    }

    function gridHeader(mx) {
      var best = null;
      var limit = Math.min(mx.rows.length, 8);
      for (var r = 0; r < limit; r++) {
        var dayCols = {};
        var count = 0;
        for (var i = 0; i < mx.items.length; i++) {
          var it = mx.items[i];
          if (it.r !== r) continue;
          var cp = compact(it.text);
          if (!cp || cp.length > 16) continue;
          if (/节|时间|上午|下午|备注/.test(cp)) continue;
          var d = parseDay(cp);
          if (!d) continue;
          for (var c = it.c; c < it.c + it.cs; c++) {
            if (dayCols[c] === undefined) count++;
            dayCols[c] = d;
          }
        }
        if (count >= 3 && (!best || count > best.count)) {
          best = { headerRow: r, dayCols: dayCols, count: count };
        }
      }
      return best;
    }

    function parseGridTable(table) {
      var mx = tableMatrix(table);
      if (!mx) return [];
      var hd = gridHeader(mx);
      if (!hd) return [];
      var minDayCol = 999;
      for (var key in hd.dayCols) {
        if (Object.prototype.hasOwnProperty.call(hd.dayCols, key)) {
          var colNum = parseInt(key, 10);
          if (colNum < minDayCol) minDayCol = colNum;
        }
      }
      if (minDayCol === 999) return [];

      var starts = {}, lens = {};
      var bodyRows = [];
      var unlabeled = 0;
      for (var r = hd.headerRow + 1; r < mx.rows.length; r++) {
        var rawParts = [];
        for (var i = 0; i < mx.items.length; i++) {
          var it = mx.items[i];
          if (it.r === r && it.c < minDayCol) rawParts.push(oneLine(it.text));
        }
        var rowRaw = rawParts.join(' ').trim();
        var p = parsePeriod(rowRaw, true);
        if (!p) {
          var cp = compact(rowRaw);
          if (/^第?([1-9]|1[0-4])节?$/.test(cp)) {
            var n = parseInt(cp.replace(/[^\d]/g, ''), 10);
            if (n >= 1 && n <= 14) p = { start: n, len: 1 };
          } else if (/^[一二三四五六七八九十]{1,2}$/.test(cp)) {
            var cn = cnToInt(cp);
            if (cn >= 1 && cn <= 14) p = { start: cn, len: 1 };
          }
        }
        if (p) {
          starts[r] = p.start;
          lens[r] = p.len;
          bodyRows.push(r);
        } else {
          starts[r] = 0;
          lens[r] = 0;
          if (rowRaw) unlabeled++;
        }
      }
      // 完全没有节次标签：表格仅有 8-14 行时按第 1 节起顺排
      if (!bodyRows.length && mx.rows.length - hd.headerRow - 1 >= 6 && mx.rows.length - hd.headerRow - 1 <= 14) {
        for (var sr = hd.headerRow + 1; sr < mx.rows.length; sr++) {
          starts[sr] = sr - hd.headerRow;
          lens[sr] = 1;
        }
      }

      var out = [];
      var seenItem = [];
      for (var row = hd.headerRow + 1; row < mx.rows.length; row++) {
        var start = starts[row];
        if (!start) continue;
        var rowLen = lens[row] || 1;
        for (var dayColKey in hd.dayCols) {
          if (!Object.prototype.hasOwnProperty.call(hd.dayCols, dayColKey)) continue;
          var c = parseInt(dayColKey, 10);
          var cell = mx.occ[row + '_' + c];
          if (!cell) continue;
          if (cell.r !== row) continue; // 只在课程块起始行处理一次
          if (seenItem.indexOf(cell) >= 0) continue;
          seenItem.push(cell);
          var text = cell.text;
          if (!text) continue;
          var day = hd.dayCols[dayColKey];
          var st = start;
          var ln = Math.max(1, rowLen, cell.rs);
          var cp2 = parsePeriod(text.replace(/\n/g, ' '), false);
          if (cp2) {
            st = cp2.start;
            ln = Math.max(cp2.len, cell.rs > 1 && lens[row] === 1 ? cell.rs : cp2.len);
          }
          if (ln > 6) ln = 6;
          var blocks = collectWeekBlocks(cell.el);
          var texts = [];
          for (var b = 0; b < blocks.length; b++) texts.push(blocks[b]);
          if (!texts.length && text) texts.push(text);
          for (var tb = 0; tb < texts.length; tb++) {
            var list = parseCellCourses(texts[tb], { day: day, start: st, len: ln, source: 'jw' }, null);
            for (var x = 0; x < list.length; x++) out.push(list[x]);
          }
        }
      }
      return out;
    }

    function headerKind(text) {
      var t = compact(text);
      if (!t) return '';
      if (/^(课程名称|课程名|科目|科目名称|教学班名称)$/.test(t)) return 'name';
      if (/课程/.test(t) && !/(代码|编号|性质|类别|属性|学分|学时|模块|群|班|教师|老师|周次|时间|地点|教室)/.test(t) && t.length <= 8) return 'name';
      if (/(任课教师|授课教师|教师|老师)/.test(t) && t.length <= 12) return 'teacher';
      if (/(起止周|周次|上课周)/.test(t) && t.length <= 12) return 'weeks';
      if (/^(开始节|起始节|起始节次)/.test(t)) return 'start';
      if (/^(结束节|终止节|结束节次)/.test(t)) return 'end';
      if (/^(星期|周几|星期几|上课星期|上课周几)/.test(t) && t.length <= 12) return 'day';
      if (/(节次|上课节次|节数)/.test(t) && !/考试|考勤/.test(t) && t.length <= 12) return 'period';
      if (/^(上课时间|时间)$/.test(t) && t.length <= 12) return 'when';
      if (/(上课地点|地点|教室|场地|教室名称)/.test(t) && !/校区/.test(t) && t.length <= 12) return 'room';
      return '';
    }

    function mapFromHeaderItems(items) {
      var map = {};
      for (var i = 0; i < items.length; i++) {
        var k = headerKind(items[i].text);
        if (k && map[k] === undefined) map[k] = items[i].c;
      }
      return map;
    }

    function courseFromListCells(get, fullText, opts) {
      var name = oneLine(get('name')).replace(/^(课程名称|课程名|科目)\s*[:：]\s*/, '');
      if (!name || isNoiseName(name)) return null;
      var dayText = get('day'), whenText = get('when'), periodText = get('period');
      var weeksText = get('weeks'), startText = get('start'), endText = get('end');
      var teacher = oneLine(get('teacher')), room = oneLine(get('room'));
      var day = parseDayCell(dayText) || parseDay(whenText) || parseDay(fullText);
      if (!day) return null;
      var p = null;
      var sN = compact(startText).replace(/[^\d]/g, '');
      var eN = compact(endText).replace(/[^\d]/g, '');
      if (sN && eN) {
        p = fixPeriod(parseInt(sN, 10), parseInt(eN, 10));
      }
      if (!p && periodText) p = parsePeriod(periodText, true);
      if (!p && whenText) p = parsePeriod(whenText, true);
      if (!p) p = parsePeriod(fullText, false);
      if (!p) return null;
      var wk = parseWeekCell(weeksText || whenText || fullText);
      var weeks = wk.found ? wk.ranges : [[1, 20, 0]];
      if (!teacher) teacher = extractLabel(fullText, ['任课教师', '授课教师', '教师', '老师']);
      if (!room) room = extractLabel(fullText, ['上课地点', '教室名称', '教室', '地点', '场地']);
      if (!room) {
        var cells = opts && opts.cells ? opts.cells : [];
        for (var i = cells.length - 1; i >= 0; i--) {
          if (cells[i] && cells[i] !== name && isRoomish(cells[i])) { room = oneLine(cells[i]); break; }
        }
      }
      if (!teacher) {
        var cells2 = opts && opts.cells ? opts.cells : [];
        for (var j = 0; j < cells2.length; j++) {
          if (cells2[j] && cells2[j] !== name && isTeacherish(cells2[j])) { teacher = oneLine(cells2[j]); break; }
        }
      }
      return {
        name: name, teacher: teacher || '', room: room || '',
        day: day, start: p.start, len: p.len,
        weeks: weeks, weeksText: weeksToText(weeks),
        weeksGuessed: !wk.found, source: 'jw',
        raw: oneLine(fullText).slice(0, 160)
      };
    }

    function parseListTable(table) {
      var mx = tableMatrix(table);
      if (!mx || mx.rows.length < 2) return [];
      if (gridHeader(mx)) return []; // 周课表交给 parseGridTable
      var best = null;
      var limit = Math.min(mx.rows.length, 4);
      for (var r = 0; r < limit; r++) {
        var items = [];
        for (var i = 0; i < mx.items.length; i++) {
          if (mx.items[i].r === r) items.push(mx.items[i]);
        }
        var map = mapFromHeaderItems(items);
        var score = Object.keys(map).length;
        if (map.name !== undefined && (map.day !== undefined || map.period !== undefined || map.when !== undefined || map.start !== undefined)) {
          if (!best || score > best.score) best = { row: r, map: map, score: score };
        }
      }
      if (!best) return [];
      var out = [];
      for (var rr = best.row + 1; rr < mx.rows.length; rr++) {
        var get = function (kind) {
          var col = best.map[kind];
          if (col === undefined) return '';
          var cell = mx.occ[rr + '_' + col];
          return cell ? cell.text : '';
        };
        var nameCell = get('name');
        if (!nameCell || headerKind(nameCell) === 'name') continue;
        var cells = [];
        for (var ii = 0; ii < mx.items.length; ii++) {
          var it = mx.items[ii];
          if (it.r === rr && it.text) cells.push(oneLine(it.text));
        }
        var fullText = clean(cells.join('\n'));
        var c = courseFromListCells(get, fullText, { cells: cells });
        if (c) out.push(c);
      }
      return out;
    }

    function parseExtGrid(doc) {
      var out = [];
      var hdrs = [];
      try {
        hdrs = Array.prototype.slice.call(doc.querySelectorAll('.x-grid3-hd-inner, .x-grid-hd-inner, .x-column-header-text, .x-grid-header-inner'));
      } catch (e) { hdrs = []; }
      var map = {};
      var hdrTexts = [];
      for (var h = 0; h < hdrs.length; h++) {
        var htext = oneLine(hdrs[h].innerText || hdrs[h].textContent || nodeText(hdrs[h]));
        hdrTexts.push(htext);
        var kind = headerKind(htext);
        if (kind && map[kind] === undefined) map[kind] = h;
      }
      var rows = [];
      try {
        rows = Array.prototype.slice.call(doc.querySelectorAll('.x-grid3-row, .x-grid-row'));
      } catch (e) { rows = []; }

      // ExtJS 周课表：表头是 星期一...星期日，每行是一个节次
      var extDayCols = {}, extDayCount = 0;
      for (var hi = 0; hi < hdrTexts.length; hi++) {
        var hc = compact(hdrTexts[hi]);
        if (!hc || hc.length > 16 || /节|时间|备注/.test(hc)) continue;
        var hdDay = parseDay(hc);
        if (hdDay) { extDayCols[hi] = hdDay; extDayCount++; }
      }
      if (extDayCount >= 3 && rows.length) {
        var extMinDay = 999;
        for (var dk in extDayCols) {
          if (Object.prototype.hasOwnProperty.call(extDayCols, dk) && parseInt(dk, 10) < extMinDay) extMinDay = parseInt(dk, 10);
        }
        for (var gr = 0; gr < rows.length; gr++) {
          var gcs = rows[gr].querySelectorAll('.x-grid3-cell-inner, .x-grid-cell-inner');
          if (!gcs.length) gcs = rows[gr].querySelectorAll('.x-grid3-col, .x-grid-cell');
          var gcells = [];
          for (var gk = 0; gk < gcs.length; gk++) gcells.push(clean(nodeText(gcs[gk])));
          if (!gcells.length) continue;
          var labelParts = [];
          for (var lc = 0; lc < extMinDay && lc < gcells.length; lc++) labelParts.push(oneLine(gcells[lc]));
          var gp = parsePeriod(labelParts.join(' '), true);
          if (!gp && rows.length >= 6 && rows.length <= 14) gp = { start: gr + 1, len: 1 };
          if (!gp) continue;
          for (var dcKey in extDayCols) {
            if (!Object.prototype.hasOwnProperty.call(extDayCols, dcKey)) continue;
            var dc = parseInt(dcKey, 10);
            var ctext = gcells[dc] || '';
            if (!ctext) continue;
            var gStart = gp.start, gLen = Math.max(1, gp.len);
            var cellP = parsePeriod(ctext.replace(/\n/g, ' '), false);
            if (cellP) { gStart = cellP.start; gLen = cellP.len; }
            if (gLen > 6) gLen = 6;
            var glist = parseCellCourses(ctext, { day: extDayCols[dcKey], start: gStart, len: gLen, source: 'jw' }, null);
            for (var gx = 0; gx < glist.length; gx++) out.push(glist[gx]);
          }
        }
        return out;
      }

      for (var r = 0; r < rows.length; r++) {
        var row = rows[r];
        var cs = row.querySelectorAll('.x-grid3-cell-inner, .x-grid-cell-inner');
        if (!cs.length) cs = row.querySelectorAll('.x-grid3-col, .x-grid-cell');
        var cells = [];
        for (var k = 0; k < cs.length; k++) cells.push(oneLine(nodeText(cs[k])));
        if (!cells.length) continue;
        var get = function (kind) {
          return map[kind] !== undefined ? (cells[map[kind]] || '') : '';
        };
        var full = clean(cells.join('\n'));
        var c = courseFromListCells(get, full, { cells: cells });
        if (c) { out.push(c); continue; }
        // 没有表头映射时按内容猜列
        var nameGuess = '', teacherGuess = '', roomGuess = '', whenGuess = '';
        for (var i = 0; i < cells.length; i++) {
          var t = cells[i];
          if (!t) continue;
          if (!whenGuess && (parseDay(t) || parsePeriod(t, true))) whenGuess += ' ' + t;
          if (!nameGuess && t.length >= 2 && !isRoomish(t) && !findWeeks(t).found && !parseDay(t) && !parsePeriod(t, true) && !isTeacherish(t)) nameGuess = t;
          if (!teacherGuess && isTeacherish(t)) teacherGuess = t;
          if (!roomGuess && isRoomish(t) && !parseDay(t)) roomGuess = t;
        }
        if (nameGuess && whenGuess) {
          var d = parseDay(whenGuess) || parseDay(full);
          var p = parsePeriod(whenGuess, true) || parsePeriod(full, true);
          var wk = parseWeekCell(full);
          if (d && p) {
            out.push({
              name: nameGuess, teacher: teacherGuess, room: roomGuess,
              day: d, start: p.start, len: p.len,
              weeks: wk.found ? wk.ranges : [[1, 20, 0]], weeksText: weeksToText(wk.found ? wk.ranges : [[1, 20, 0]]),
              weeksGuessed: !wk.found, source: 'jw', raw: oneLine(full).slice(0, 160)
            });
          }
        }
      }
      return out;
    }

    function parseFreeText(doc) {
      var out = [];
      var els = [];
      try { els = Array.prototype.slice.call(doc.querySelectorAll('div, li, p, span, td')); } catch (e) { els = []; }
      var limit = Math.min(els.length, 2500);
      for (var i = 0; i < limit; i++) {
        var el = els[i];
        var t = clean(nodeText(el));
        if (!t || t.length < 10 || t.length > 260) continue;
        if (!findWeeks(t).found) continue;
        var d = parseDay(t);
        var p = parsePeriod(t.replace(/\n/g, ' '), false);
        if (!d || !p) continue;
        var childHas = false;
        for (var c = 0; c < el.children.length; c++) {
          var ct = clean(nodeText(el.children[c]));
          if (!ct) continue;
          if (findWeeks(ct).found && parseDay(ct) && parsePeriod(ct.replace(/\n/g, ' '), false)) { childHas = true; break; }
        }
        if (childHas) continue;
        var list = parseCellCourses(t, { day: d, start: p.start, len: p.len, source: 'jw' }, null);
        for (var x = 0; x < list.length; x++) {
          if (list[x].name && list[x].name.length <= 30) out.push(list[x]);
        }
      }
      return out;
    }

    // ---------- 收集所有文档（含同源 iframe） ----------
    var docs = [];
    function addDoc(d, label) {
      try { if (d && d.body) docs.push({ doc: d, label: label }); } catch (e) {}
    }
    addDoc(document, 'main');
    function collectFrames(d, prefix, depth) {
      if (depth > 2) return;
      var fs = [];
      try { fs = d.querySelectorAll('iframe, frame'); } catch (e) { fs = []; }
      for (var i = 0; i < fs.length; i++) {
        try {
          var cd = fs[i].contentDocument;
          if (cd && cd.body) {
            addDoc(cd, prefix + 'frame' + i);
            collectFrames(cd, prefix + 'frame' + i + '.', depth + 1);
          }
        } catch (e) {}
      }
    }
    collectFrames(document, '', 0);

    var all = [];
    var diag = {
      url: location.href, title: document.title || '', frames: docs.length,
      tables: 0, gridTables: 0, listTables: 0, extRows: 0, freeParsed: 0,
      gridCount: 0, listCount: 0, extCount: 0, freeCount: 0, text: ''
    };
    var gridCount = 0, listCount = 0, extCount = 0, freeCount = 0;

    for (var di = 0; di < docs.length; di++) {
      var d = docs[di].doc;
      var tables = [];
      try { tables = Array.prototype.slice.call(d.querySelectorAll('table')); } catch (e) { tables = []; }
      diag.tables += tables.length;
      for (var ti = 0; ti < tables.length; ti++) {
        var tb = tables[ti];
        var g = parseGridTable(tb);
        if (g.length) { gridCount++; diag.gridTables++; for (var gi = 0; gi < g.length; gi++) all.push(g[gi]); }
        var li = parseListTable(tb);
        if (li.length) { listCount++; diag.listTables++; for (var lj = 0; lj < li.length; lj++) all.push(li[lj]); }
      }
      var ex = parseExtGrid(d);
      if (ex.length) { extCount++; for (var ei = 0; ei < ex.length; ei++) all.push(ex[ei]); }
    }
    if (!all.length && document && document.body) {
      var fr = parseFreeText(document);
      if (fr.length) { freeCount++; for (var fi = 0; fi < fr.length; fi++) all.push(fr[fi]); }
    }
    diag.gridCount = gridCount;
    diag.listCount = listCount;
    diag.extCount = extCount;
    diag.freeCount = freeCount;

    // 去重：同名同星期同节次同周次只留一条
    var dedup = [], seen = {};
    for (var ai = 0; ai < all.length; ai++) {
      var c = all[ai];
      if (!c || !c.name || !(c.day >= 1 && c.day <= 7) || !(c.start >= 1)) continue;
      if (!c.weeks || !c.weeks.length) c.weeks = [[1, 20, 0]];
      var key = [c.name, c.day, c.start, c.len, weeksToText(c.weeks)].join('|');
      if (seen[key]) continue;
      seen[key] = 1;
      dedup.push(c);
    }

    diag.title = document.title || '';
    diag.url = location.href;
    try {
      var bt = clean(nodeText(document.body));
      diag.text = bt.length > 7000 ? bt.slice(0, 7000) : bt;
    } catch (e) {}

    return JSON.stringify({
      ok: dedup.length > 0,
      err: dedup.length ? '' : '没认出课表页（页面标题：' + (document.title || '无') + '，发现 ' + diag.tables + ' 个表格）',
      courses: dedup,
      diag: diag
    });
  } catch (e) {
    return JSON.stringify({
      ok: false, err: '解析脚本出错：' + (e && e.message ? e.message : e),
      courses: [], diag: { text: '' }
    });
  }
})()