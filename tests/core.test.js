/* 自动化测试：node tests/core.test.js */
'use strict';
const assert = require('node:assert/strict');
const core = require('../app/src/main/assets/core.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('PASS  ' + name);
  } catch (e) {
    console.error('FAIL  ' + name);
    console.error(e && e.stack ? e.stack : e);
    process.exitCode = 1;
  }
}

const P12 = core.periods('p12'); // 柳职大 5+4+3：第3-5节 = 10:05-12:15
const at = (h, m, s = 0) => new Date(2026, 11, 23, h, m, s);
const course = (start, len, name = '测试课') => ({ start, len, name, room: '402' });

/* ---------- 课表解析 ---------- */
test('课名清洗：去掉 [15] / 【03】 / (第1-2节) 后缀', () => {
  assert.equal(core.cleanCourseName('大学英语[15]'), '大学英语');
  assert.equal(core.cleanCourseName('军事理论【03】'), '军事理论');
  assert.equal(core.cleanCourseName('思想道德与法治(第1-2节)'), '思想道德与法治');
  assert.equal(core.cleanCourseName('体育（篮球）'), '体育（篮球）');
});

test('节次解析：6-8节 / 第3节 / 纯数字 / 四位数字', () => {
  assert.deepEqual(core.parsePeriodText('6-8节'), { start: 6, len: 3 });
  assert.deepEqual(core.parsePeriodText('第3节'), { start: 3, len: 1 });
  assert.deepEqual(core.parsePeriodText('12'), { start: 12, len: 2 });
  assert.deepEqual(core.parsePeriodText('0305'), { start: 3, len: 3 });
  assert.equal(core.parsePeriodText('1-16周'), null);
});

test('parseCoursePeriod 优先 jc/jcs，不被 jcor 脏字段带偏', () => {
  assert.deepEqual(core.parseCoursePeriod({ jc: '6-8节', jcor: '6-9' }), { start: 6, len: 3 });
  assert.deepEqual(core.parseCoursePeriod({ jcs: '第1-2节', jc: '' }), { start: 1, len: 2 });
  assert.deepEqual(core.parseCoursePeriod({}), { start: 1, len: 2 });
});

test('周次解析：单周 / 双周 / 多段 / 空值默认', () => {
  assert.deepEqual(core.parseWeeks('4周,7-9周,14-16周'), [[4, 4, 0], [7, 9, 0], [14, 16, 0]]);
  assert.deepEqual(core.parseWeeks('10-14周(双)'), [[10, 14, 2]]);
  assert.deepEqual(core.parseWeeks('1-15周(单)'), [[1, 15, 1]]);
  assert.deepEqual(core.parseWeeks(''), [[1, 20, 0]]);
});

test('inWeeks 单双周过滤', () => {
  assert.equal(core.inWeeks([[1, 16, 2]], 14), true);
  assert.equal(core.inWeeks([[1, 16, 2]], 15), false);
  assert.equal(core.inWeeks([[1, 16, 1]], 15), true);
  assert.equal(core.inWeeks([[17, 17, 0]], 16), false);
});

/* ---------- 单节课状态 ---------- */
const military = course(3, 3, '军事理论'); // 10:05-12:15

test('courseState：上课前是 upcoming', () => {
  const st = core.courseState(military, at(9, 0), P12);
  assert.equal(st.state, 'upcoming');
  assert.equal(st.minutesToStart, 65);
});

test('courseState：开始前一秒仍是 upcoming', () => {
  const st = core.courseState(military, at(10, 4, 59), P12);
  assert.equal(st.state, 'upcoming');
  assert.equal(st.minutesToStart, 1);
});

test('courseState：刚到点 / 上课中是 live', () => {
  assert.equal(core.courseState(military, at(10, 5), P12).state, 'live');
  const st = core.courseState(military, at(10, 55), P12);
  assert.equal(st.state, 'live');
  assert.equal(st.minutesToEnd, 80);
  assert.ok(st.progress > 0.38 && st.progress < 0.39);
});

test('courseState：下课后一秒才是 done', () => {
  assert.equal(core.courseState(military, at(12, 15, 1), P12).state, 'done');
  assert.equal(core.courseState(military, at(13, 0), P12).state, 'done');
});

/* ---------- 当天整体状态（今日页卡片） ---------- */
test('dayState：还没上课显示 next，不会提前显示已结束', () => {
  const ds = core.dayState([military], at(9, 0), P12);
  assert.equal(ds.phase, 'next');
  assert.equal(ds.course.name, '军事理论');
  assert.equal(ds.minutesToStart, 65);
  assert.equal(ds.allEnded, false);
});

test('dayState：上课中显示 live，而不是已结束（回归 bug）', () => {
  const ds = core.dayState([military], at(10, 55), P12);
  assert.equal(ds.phase, 'live');
  assert.equal(ds.course.name, '军事理论');
  assert.equal(ds.minutesToEnd, 80);
  assert.equal(ds.allEnded, false);
});

test('dayState：课间显示下一节', () => {
  const c1 = course(1, 2, '早八课'); // 08:20-09:45
  const ds = core.dayState([c1, military], at(9, 50), P12);
  assert.equal(ds.phase, 'next');
  assert.equal(ds.course.name, '军事理论');
  assert.equal(ds.minutesToStart, 15);
});

test('dayState：全部上完才显示 ended', () => {
  const ds = core.dayState([military], at(12, 16), P12);
  assert.equal(ds.phase, 'ended');
  assert.equal(ds.allEnded, true);
});

test('dayState：无课返回 none；无效节次不会误报已结束', () => {
  assert.equal(core.dayState([], at(10, 0), P12).phase, 'none');
  const bad = core.dayState([course(99, 1)], at(23, 0), P12);
  assert.equal(bad.phase, 'none');
  assert.equal(bad.allEnded, false);
});

/* ---------- 作息定位 / 红线位置（课表页共用） ---------- */
test('periodAt：首节前 / 上课中 / 课间 / 末节后', () => {
  assert.equal(core.periodAt(core.toMin('08:00'), P12).phase, 'before');
  const mid = core.periodAt(core.toMin('10:25'), P12); // 第3节 10:05-10:45 正中
  assert.equal(mid.phase, 'class');
  assert.equal(mid.index, 2);
  assert.ok(Math.abs(mid.frac - 0.5) < 1e-6);
  const brk = core.periodAt(core.toMin('10:47'), P12); // 10:45-10:50 课间
  assert.equal(brk.phase, 'break');
  assert.equal(brk.index, 2);
  assert.ok(Math.abs(brk.frac - 0.4) < 1e-6);
  assert.equal(core.periodAt(core.toMin('22:00'), P12).phase, 'after');
});

test('nowlineY：首节前/末节后隐藏，课中课间单调递增', () => {
  const rowH = 58;
  assert.equal(core.nowlineY(core.toMin('07:00'), P12, rowH), null);
  assert.equal(core.nowlineY(core.toMin('08:19'), P12, rowH), null);
  const yStart = core.nowlineY(core.toMin('08:20'), P12, rowH);
  assert.equal(typeof yStart, 'number');
  const yEnd = core.nowlineY(core.toMin('21:40'), P12, rowH);
  assert.equal(typeof yEnd, 'number');
  assert.equal(core.nowlineY(core.toMin('21:41'), P12, rowH), null);
  assert.equal(core.nowlineY(core.toMin('22:30'), P12, rowH), null);
  assert.equal(core.nowlineY(core.toMin('08:20'), [], rowH), null);
  const samples = ['08:20', '08:40', '09:00', '09:03', '10:25', '12:15', '14:30', '18:00', '21:40']
    .map(t => core.nowlineY(core.toMin(t), P12, rowH));
  for (let i = 1; i < samples.length; i++) {
    assert.equal(typeof samples[i], 'number');
    assert.ok(samples[i] >= samples[i - 1], 'nowlineY 应单调递增');
  }
});

test('今日页和红线使用同一份作息模板与当前时间', () => {
  const now = at(10, 55);
  const ds = core.dayState([military], now, P12);
  const pa = core.periodAt(core.nowMinutes(now), P12);
  assert.equal(ds.phase, 'live');
  assert.equal(pa.phase, 'class');
  assert.equal(pa.index, 3); // 10:55 在第4节（10:50-11:30）
});

console.log('\n共 ' + passed + ' 项通过' + (process.exitCode ? '（有失败项）' : ''));