/* Morrowlane Performance Monitor
 * Reads every figure from the Google Sheet at load time. Nothing here is data:
 * only the Sheet's address, column names, formulas and threshold rules. */
(function () {
  'use strict';

  // ---------------------------------------------------------------- config
  const SHEET_ID = '1FOrhcgDGuPIgQowaoYeDS3izkK2-2DaFmNRkTSpF1es';
  // Tabs are addressed by their permanent id (gid), so renaming a tab does not break the site.
  const TABS = {
    coordinators: { gid: '1422047496', name: 'Coordinator Activity' },
    monthly: { gid: '1731940043', name: 'Monthly Performance' },
    goals: { gid: '647639830', name: '2026 Goals' },
  };
  const AUTO_REFRESH_MS = 10 * 60 * 1000;
  // Alternate spellings of market names used in the Sheet.
  const MARKET_ALIASES = { 'mpls': 'Minneapolis', 'mpls.': 'Minneapolis' };

  // Threshold rules agreed with leadership. Values are compared after rounding to one decimal,
  // so the number shown always matches its color.
  const higher = (green, yellow) => v => (v >= green ? 'green' : v >= yellow ? 'yellow' : 'red');
  const lower = (green, yellow) => v => (v <= green ? 'green' : v <= yellow ? 'yellow' : 'red');
  const KPIS = {
    completion: { label: 'Completion rate', unit: '%', rule: higher(92, 85), target: 92, better: 'up',
      green: '92% or higher', yellow: '85% to under 92%', red: 'Under 85%',
      how: 'Requests completed ÷ requests assigned (Coordinator Activity, year to date)' },
    sla: { label: 'SLA met', unit: '%', rule: higher(90, 85), target: 90, better: 'up',
      green: '90% or higher', yellow: '85% to under 90%', red: 'Under 85%',
      how: 'Completed within SLA ÷ requests completed (Coordinator Activity, year to date). Monthly chart: SLA Met (%) column.' },
    resolution: { label: 'Avg resolution time', unit: ' hrs', rule: lower(36, 40), target: 36, better: 'down',
      green: '36 hours or less', yellow: 'Over 36 up to 40 hours', red: 'Over 40 hours',
      how: 'Average of coordinators’ Average Resolution Time (Coordinator Activity). Monthly chart: Monthly Performance.' },
    satisfaction: { label: 'Client satisfaction', unit: '%', rule: higher(92, 85), target: 92, better: 'up',
      green: '92% or higher', yellow: '85% to under 92%', red: 'Under 85%',
      how: 'Average of coordinators’ Client Satisfaction (Coordinator Activity). Monthly chart: Monthly Performance.' },
    repeat: { label: 'Repeat issue rate', unit: '%', rule: lower(8, 10), target: 8, better: 'down',
      green: '8% or less', yellow: 'Over 8% up to 10%', red: 'Over 10%',
      how: 'Repeat issues ÷ requests received × 100 (Monthly Performance; year to date = sum of months)' },
  };
  const SCORE_KPIS = ['completion', 'sla', 'resolution', 'satisfaction', 'repeat'];
  const TREND_KPIS = ['satisfaction', 'sla', 'resolution', 'repeat'];
  const SERIES_VARS = ['--series-1', '--series-2', '--series-3', '--series-4'];
  const STATUS_ICON = { green: '✓', yellow: '!', red: '✕', nodata: '–' };
  const STATUS_WORD = { green: 'On target', yellow: 'Watch', red: 'Off target', nodata: 'No data' };
  const STATUS_RANK = { red: 0, yellow: 1, nodata: 2, green: 3 };

  // --------------------------------------------------------------- helpers
  const $ = id => document.getElementById(id);
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'style') n.style.cssText = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false)
      n.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
    return n;
  }
  const SVGNS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs, text) {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
    if (text != null) n.textContent = text;
    return n;
  }
  const r1 = v => (v == null || !isFinite(v) ? null : Math.round(v * 10) / 10);
  const isNum = v => typeof v === 'number' && isFinite(v);
  const fmtInt = v => (isNum(v) ? Math.round(v).toLocaleString('en-US') : 'No data');
  function fmt(kpi, v) {
    if (!isNum(v)) return 'No data';
    const x = r1(v);
    return (Number.isInteger(x) ? String(x) : x.toFixed(1)) + KPIS[kpi].unit;
  }
  const statusOf = (kpi, v) => (isNum(v) ? KPIS[kpi].rule(r1(v)) : 'nodata');
  const sum = a => a.reduce((s, x) => s + x, 0);
  function mean(vals) { const n = vals.filter(isNum); return n.length ? sum(n) / n.length : null; }
  function ratio(num, den, scale) { return isNum(num) && isNum(den) && den > 0 ? (num / den) * (scale || 1) : null; }
  const normKey = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  function canonMarket(s) {
    const t = String(s || '').trim();
    return MARKET_ALIASES[t.toLowerCase()] || t;
  }
  function cssVar(name) { return getComputedStyle(document.querySelector('.viz-root')).getPropertyValue(name).trim(); }

  function statusChip(kpi, v) {
    const s = statusOf(kpi, v);
    return el('span', { class: 'st ' + s, title: STATUS_WORD[s] },
      el('span', { class: 'ic', 'aria-hidden': 'true' }, STATUS_ICON[s]),
      el('span', null, fmt(kpi, v)),
      el('span', { class: 'lbl' }, STATUS_WORD[s]));
  }
  function progress(actual, goal) {
    const pct = ratio(actual, goal, 100);
    return el('div', { class: 'progress' },
      el('div', { class: 'nums' }, fmtInt(actual), el('span', { class: 'of' }, ' of ' + fmtInt(goal) + (isNum(pct) ? ' · ' + Math.round(pct) + '%' : ''))),
      el('div', { class: 'bar', 'aria-hidden': 'true' }, el('span', { style: 'width:' + Math.min(100, pct || 0) + '%' })));
  }

  // ------------------------------------------------------------- data load
  async function fetchTab(tab) {
    const url = 'https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/gviz/tq?tqx=out:json&gid=' + tab.gid + '&_=' + Date.now();
    let res;
    try { res = await fetch(url, { cache: 'no-store' }); }
    catch (e) { throw new Error('Could not reach Google Sheets to read the “' + tab.name + '” tab. Check your connection and that the Sheet is still shared as “anyone with the link can view”.'); }
    if (!res.ok) throw new Error('Google Sheets returned an error (' + res.status + ') for the “' + tab.name + '” tab.');
    const text = await res.text();
    const start = text.indexOf('{'), end = text.lastIndexOf('}');
    if (start < 0) throw new Error('The “' + tab.name + '” tab could not be read. The Sheet may no longer be shared publicly.');
    const json = JSON.parse(text.slice(start, end + 1));
    if (json.status === 'error') throw new Error('Google Sheets could not return the “' + tab.name + '” tab: ' + ((json.errors || [])[0] || {}).detailed_message);
    const labels = json.table.cols.map(c => normKey(c.label));
    const rows = json.table.rows.map(r => (r.c || []).map(cell => (cell == null ? null : cell.v)));
    return { tab, labels, rawLabels: json.table.cols.map(c => c.label || ''), rows };
  }

  // Column headers may carry the tab's title text in front of them, so match on how the label ends.
  function colIndex(t, header) {
    const h = normKey(header);
    const i = t.labels.findIndex(l => l === h || l.endsWith(' ' + h));
    if (i < 0) throw new Error('The “' + t.tab.name + '” tab no longer has a column named “' + header + '”. Restore that header in the Sheet so the dashboard can read it.');
    return i;
  }
  function numOrNull(v) {
    if (isNum(v)) return v;
    if (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v.replace(/[,%]/g, '')))) return Number(v.replace(/[,%]/g, ''));
    return null;
  }
  function parseDate(v) {
    if (typeof v === 'string') {
      const m = /^Date\((\d+),(\d+),(\d+)/.exec(v);
      if (m) return new Date(+m[1], +m[2], +m[3]);
      const d = new Date('1 ' + v);
      if (!isNaN(d)) return d;
    }
    return null;
  }

  function readCoordinators(t) {
    const c = {
      market: colIndex(t, 'Market'), name: colIndex(t, 'Workplace Coordinator'),
      assigned: colIndex(t, 'Requests Assigned (YTD)'), completed: colIndex(t, 'Requests Completed (YTD)'),
      completedGoal: colIndex(t, 'Requests Completed (FY Goal)'), withinSla: colIndex(t, 'Completed Within SLA (YTD)'),
      visits: colIndex(t, 'Site Visits (YTD)'), visitsGoal: colIndex(t, 'Site Visits (FY Goal)'),
      resolution: colIndex(t, 'Average Resolution Time (Hours)'), satisfaction: colIndex(t, 'Client Satisfaction (%)'),
    };
    const list = t.rows.filter(r => r[c.market] && r[c.name]).map(r => {
      const o = { market: canonMarket(r[c.market]), name: String(r[c.name]).trim() };
      for (const k of ['assigned', 'completed', 'completedGoal', 'withinSla', 'visits', 'visitsGoal', 'resolution', 'satisfaction']) o[k] = numOrNull(r[c[k]]);
      o.completion = ratio(o.completed, o.assigned, 100);
      o.sla = ratio(o.withinSla, o.completed, 100);
      return o;
    });
    const titleText = t.rawLabels[c.market] || '';
    const m = /through\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/i.exec(titleText);
    return { list, asOf: m ? m[1] : null };
  }

  function readMonthly(t) {
    const c = {
      market: colIndex(t, 'Market'), month: colIndex(t, 'Month'), received: colIndex(t, 'Requests Received'),
      completed: colIndex(t, 'Requests Completed'), resolution: colIndex(t, 'Average Resolution Time (Hours)'),
      satisfaction: colIndex(t, 'Client Satisfaction (%)'), sla: colIndex(t, 'SLA Met (%)'), repeats: colIndex(t, 'Repeat Issues'),
    };
    return t.rows.filter(r => r[c.market] && parseDate(r[c.month])).map(r => {
      const o = { market: canonMarket(r[c.market]), date: parseDate(r[c.month]) };
      for (const k of ['received', 'completed', 'resolution', 'satisfaction', 'sla', 'repeats']) o[k] = numOrNull(r[c[k]]);
      o.repeat = ratio(o.repeats, o.received, 100);
      return o;
    });
  }

  function readGoals(t) {
    const c = { market: colIndex(t, 'Market'), completed: colIndex(t, 'Completed Requests (FY Goal)'), visits: colIndex(t, 'Site Visits (FY Goal)') };
    const byMarket = {}; let total = null;
    for (const r of t.rows) {
      if (!r[c.market]) continue;
      const g = { completed: numOrNull(r[c.completed]), visits: numOrNull(r[c.visits]) };
      if (/^total$/i.test(String(r[c.market]).trim())) total = g; else byMarket[canonMarket(r[c.market])] = g;
    }
    return { byMarket, total };
  }

  // --------------------------------------------------------------- compute
  function compute(coord, monthly, goals) {
    const markets = [];
    for (const x of coord.list) if (!markets.includes(x.market)) markets.push(x.market);
    for (const x of monthly) if (!markets.includes(x.market)) markets.push(x.market);

    function aggregate(people, months, goal) {
      const s = k => { const v = people.map(p => p[k]).filter(isNum); return v.length ? sum(v) : null; };
      const completed = s('completed'), assigned = s('assigned');
      const repMonths = months.filter(m => isNum(m.repeats) && isNum(m.received));
      return {
        completion: ratio(completed, assigned, 100),
        sla: ratio(s('withinSla'), completed, 100),
        resolution: mean(people.map(p => p.resolution)),
        satisfaction: mean(people.map(p => p.satisfaction)),
        repeat: repMonths.length ? ratio(sum(repMonths.map(m => m.repeats)), sum(repMonths.map(m => m.received)), 100) : null,
        completed, visits: s('visits'),
        completedGoal: goal && isNum(goal.completed) ? goal.completed : s('completedGoal'),
        visitsGoal: goal && isNum(goal.visits) ? goal.visits : s('visitsGoal'),
      };
    }
    const byMarket = {};
    for (const mk of markets) {
      byMarket[mk] = aggregate(coord.list.filter(p => p.market === mk), monthly.filter(m => m.market === mk), goals.byMarket[mk]);
    }
    const company = aggregate(coord.list, monthly, goals.total);

    const months = [...new Set(monthly.map(m => m.date.getTime()))].sort((a, b) => a - b).map(t => new Date(t));
    const series = {};
    for (const mk of markets) {
      series[mk] = months.map(d => monthly.find(m => m.market === mk && m.date.getTime() === d.getTime()) || null);
    }
    return { markets, byMarket, company, months, series, coordinators: coord.list };
  }

  const monthLabel = d => d.toLocaleString('en-US', { month: 'short', year: 'numeric' });
  const monthShort = d => d.toLocaleString('en-US', { month: 'short' });

  // Change between the first and last month that have a value, for one market and measure.
  function changeOf(model, mk, kpi) {
    const pts = model.series[mk].map((r, i) => ({ v: r ? r[kpi] : null, d: model.months[i] })).filter(p => isNum(p.v));
    if (pts.length < 2) return null;
    const a = pts[0], b = pts[pts.length - 1];
    const delta = r1(b.v) - r1(a.v);
    const dir = Math.abs(delta) < 0.05 ? 'flat' : ((delta > 0) === (KPIS[kpi].better === 'up') ? 'improving' : 'worsening');
    return { from: a, to: b, delta, dir };
  }
  function changeText(kpi, ch) {
    const d = r1(Math.abs(ch.delta));
    const unit = KPIS[kpi].unit.trim() === '%' ? (d === 1 ? ' pt' : ' pts') : (d === 1 ? ' hr' : KPIS[kpi].unit);
    const sign = ch.delta > 0 ? '+' : ch.delta < 0 ? '−' : '';
    return sign + (Number.isInteger(d) ? d : d.toFixed(1)) + unit + ' since ' + monthShort(ch.from.d) + ' (' + ch.dir + ')';
  }

  // ---------------------------------------------------------------- render
  function renderHeader(model, coordAsOf) {
    const latest = model.months[model.months.length - 1];
    const parts = [];
    if (coordAsOf) parts.push('Year-to-date figures through ' + coordAsOf);
    if (latest) parts.push('monthly results through ' + monthLabel(latest));
    $('asof').textContent = parts.length ? parts.join('; ') + '.' : 'Live data from the Google Sheet.';
    $('loaded').textContent = 'Loaded ' + new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  function marketIssues(row) {
    return SCORE_KPIS.filter(k => statusOf(k, row[k]) !== 'green');
  }

  function renderScorecard(model) {
    const head = el('tr', null, el('th', { scope: 'col' }, 'Market'),
      SCORE_KPIS.map(k => el('th', { scope: 'col' }, KPIS[k].label)),
      el('th', { scope: 'col' }, 'Completed requests vs 2026 goal'), el('th', { scope: 'col' }, 'Site visits vs 2026 goal'));
    const row = (name, d, cls) => {
      const issues = marketIssues(d);
      const nod = issues.filter(k => statusOf(k, d[k]) === 'nodata').length;
      const off = issues.length - nod;
      const label = off === 0 && nod === 0 ? 'Meeting all 5 targets' : off === 0 ? 'Meeting all reported targets' : off + ' of 5 need attention';
      return el('tr', { class: cls },
        el('th', { scope: 'row' }, el('span', { class: 'market-name' }, name), el('span', { class: 'market-status' }, label)),
        SCORE_KPIS.map(k => el('td', null, statusChip(k, d[k]))),
        el('td', null, progress(d.completed, d.completedGoal)), el('td', null, progress(d.visits, d.visitsGoal)));
    };
    const body = el('tbody', null, model.markets.map(mk => row(mk, model.byMarket[mk])), row('All markets', model.company, 'total'));
    $('scorecard').replaceChildren(el('table', null, el('caption', { class: 'sub', style: 'text-align:left;padding:8px 12px' }, 'Year to date. Service measures from Coordinator Activity; repeat issue rate from Monthly Performance.'), el('thead', null, head), body));

    const meeting = model.markets.filter(mk => marketIssues(model.byMarket[mk]).length === 0);
    $('goals-lede').textContent = meeting.length + ' of ' + model.markets.length + ' markets are meeting all five service targets' +
      (meeting.length ? ': ' + meeting.join(', ') + '.' : '.');
  }

  function renderAttention(model) {
    const cards = [];
    const latestIdx = model.months.length - 1;
    const latest = model.months[latestIdx];
    for (const mk of model.markets) {
      const d = model.byMarket[mk];
      const items = SCORE_KPIS.map(k => ({ k, s: statusOf(k, d[k]), v: d[k] })).filter(x => x.s !== 'green')
        .sort((a, b) => STATUS_RANK[a.s] - STATUS_RANK[b.s]);
      // Latest month warnings for measures that are green year to date.
      const recent = [];
      if (latest) for (const k of TREND_KPIS) {
        if (items.some(x => x.k === k)) continue;
        const rec = model.series[mk][latestIdx];
        const v = rec ? rec[k] : null;
        const s = statusOf(k, v);
        if (s === 'red' || s === 'yellow' || s === 'nodata') recent.push({ k, s, v });
      }
      if (!items.length && !recent.length) continue;
      const li = [];
      for (const x of items) {
        const ch = TREND_KPIS.includes(x.k) ? changeOf(model, mk, x.k) : null;
        li.push(el('li', null, el('div', null, el('strong', null, KPIS[x.k].label + ' '), statusChip(x.k, x.v)),
          el('span', { class: 'why' }, 'Year to date. Green is ' + KPIS[x.k].green.toLowerCase() + '.' + (ch ? ' Monthly: ' + changeText(x.k, ch) + '.' : ''))));
      }
      for (const x of recent) {
        li.push(el('li', null, el('div', null, el('strong', null, KPIS[x.k].label + ', ' + monthLabel(latest) + ' '), statusChip(x.k, x.v)),
          el('span', { class: 'why' }, x.s === 'nodata' ? 'Cell is blank in the Sheet for the latest month.' : 'Year to date is on target, but the latest month is not.')));
      }
      cards.push({ rank: Math.min(...items.concat(recent).map(x => STATUS_RANK[x.s])), n: items.length, node: el('div', { class: 'attn' }, el('h3', null, mk), el('ul', null, li)) });
    }
    cards.sort((a, b) => a.rank - b.rank || b.n - a.n);

    // Coordinators with any red measure.
    const reds = [];
    for (const p of model.coordinators) {
      const bad = SCORE_KPIS.filter(k => k !== 'repeat' && statusOf(k, p[k]) === 'red');
      if (bad.length) reds.push(el('li', null, el('div', null, el('strong', null, p.name), ' · ' + p.market),
        el('div', null, bad.map(k => [el('span', { class: 'why' }, KPIS[k].label + ' '), statusChip(k, p[k]), ' ']))));
    }
    const nodes = cards.map(c => c.node);
    if (reds.length) nodes.push(el('div', { class: 'attn' }, el('h3', null, 'Coordinators with a red measure'), el('ul', null, reds)));
    const clean = model.markets.filter(mk => !cards.some(c => c.node.querySelector('h3').textContent === mk));
    if (clean.length) nodes.push(el('div', { class: 'attn ok' }, el('h3', null, 'No action needed'),
      el('p', { style: 'margin:0;font-size:14px' }, clean.join(', ') + (clean.length === 1 ? ' is' : ' are') + ' on target for every measure, year to date and in the latest month.')));
    $('attention').replaceChildren(...nodes);
  }

  function niceTicks(lo, hi, count) {
    const span = hi - lo || 1;
    const step0 = span / count, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0);
    const start = Math.floor(lo / step) * step, end = Math.ceil(hi / step) * step;
    const ticks = []; for (let v = start; v <= end + step / 2; v += step) ticks.push(r1(v));
    return ticks;
  }

  function renderTrend(model, kpi, colors) {
    const K = KPIS[kpi];
    const W = 560, H = 230, M = { l: 40, r: 96, t: 10, b: 26 };
    const iw = W - M.l - M.r, ih = H - M.t - M.b;
    const n = model.months.length;
    const vals = [];
    for (const mk of model.markets) for (const r of model.series[mk]) if (r && isNum(r[kpi])) vals.push(r[kpi]);
    vals.push(K.target);
    const ticks = niceTicks(Math.min(...vals), Math.max(...vals), 4);
    const y0 = ticks[0], y1 = ticks[ticks.length - 1];
    const x = i => M.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
    const y = v => M.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;

    const svg = sv('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': K.label + ' by market, monthly', tabindex: '0' });
    for (const t of ticks) {
      svg.appendChild(sv('line', { x1: M.l, x2: M.l + iw, y1: y(t), y2: y(t), stroke: cssVar('--grid'), 'stroke-width': 1 }));
      svg.appendChild(sv('text', { x: M.l - 6, y: y(t) + 4, 'text-anchor': 'end', 'font-size': 11, fill: cssVar('--text-secondary') }, String(t)));
    }
    svg.appendChild(sv('line', { x1: M.l, x2: M.l + iw, y1: M.t + ih, y2: M.t + ih, stroke: cssVar('--axis'), 'stroke-width': 1 }));
    model.months.forEach((d, i) => svg.appendChild(sv('text', { x: x(i), y: H - 8, 'text-anchor': 'middle', 'font-size': 11, fill: cssVar('--text-secondary') }, monthShort(d))));
    // Target (green threshold)
    svg.appendChild(sv('line', { x1: M.l, x2: M.l + iw, y1: y(K.target), y2: y(K.target), stroke: cssVar('--text-secondary'), 'stroke-width': 1.5, 'stroke-dasharray': '4 3' }));

    const ends = [];
    model.markets.forEach((mk, si) => {
      const color = colors[si];
      let path = '', pen = false, last = null;
      model.series[mk].forEach((r, i) => {
        const v = r ? r[kpi] : null;
        if (isNum(v)) { path += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); pen = true; last = { i, v }; } else pen = false;
      });
      svg.appendChild(sv('path', { d: path, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      // isolated points (neighbours missing) still need a visible mark
      model.series[mk].forEach((r, i) => {
        const v = r ? r[kpi] : null;
        const prev = model.series[mk][i - 1], next = model.series[mk][i + 1];
        const lonely = isNum(v) && !(prev && isNum(prev[kpi])) && !(next && isNum(next[kpi]));
        if (lonely) svg.appendChild(sv('circle', { cx: x(i), cy: y(v), r: 4, fill: color, stroke: cssVar('--surface-1'), 'stroke-width': 2 }));
      });
      if (last) ends.push({ mk, color, i: last.i, v: last.v, ty: y(last.v) });
    });
    // Direct labels at line ends, nudged apart so they never overlap.
    ends.sort((a, b) => a.ty - b.ty);
    for (let i = 1; i < ends.length; i++) if (ends[i].ty - ends[i - 1].ty < 13) ends[i].ty = ends[i - 1].ty + 13;
    for (const e of ends) {
      svg.appendChild(sv('circle', { cx: x(e.i), cy: y(e.v), r: 4, fill: e.color, stroke: cssVar('--surface-1'), 'stroke-width': 2 }));
      svg.appendChild(sv('text', { x: M.l + iw + 10, y: e.ty + 4, 'font-size': 11, fill: cssVar('--text-primary') }, e.mk));
    }

    // Hover / keyboard crosshair
    const cross = sv('line', { y1: M.t, y2: M.t + ih, stroke: cssVar('--axis'), 'stroke-width': 1, visibility: 'hidden' });
    svg.appendChild(cross);
    const hit = sv('rect', { x: M.l - 10, y: M.t, width: iw + 20, height: ih, fill: 'transparent' });
    svg.appendChild(hit);
    let cur = -1;
    const show = (i, cx, cy) => {
      cur = i; cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      const rows = model.markets.map((mk, si) => ({ mk, color: colors[si], v: model.series[mk][i] ? model.series[mk][i][kpi] : null }))
        .sort((a, b) => (isNum(b.v) ? b.v : -1e9) - (isNum(a.v) ? a.v : -1e9));
      const tt = $('tooltip');
      tt.replaceChildren(el('div', { class: 'tt-h' }, monthLabel(model.months[i]) + ' · ' + K.label),
        rows.map(r => el('div', { class: 'tt-r' }, el('span', { class: 'tt-k', style: 'background:' + r.color }),
          el('strong', null, fmt(kpi, r.v)), el('span', { class: 'tt-n' }, r.mk + (isNum(r.v) ? ' · ' + STATUS_WORD[statusOf(kpi, r.v)] : '')))),
        el('div', { class: 'tt-r' }, el('span', { class: 'tt-k', style: 'background:#888' }), el('strong', null, fmt(kpi, K.target)), el('span', { class: 'tt-n' }, 'Green threshold')));
      tt.hidden = false;
      const bw = tt.offsetWidth, bh = tt.offsetHeight;
      let left = cx + 14, top = cy - bh / 2;
      if (left + bw > window.innerWidth - 8) left = cx - bw - 14;
      top = Math.max(8, Math.min(top, window.innerHeight - bh - 8));
      tt.style.left = left + 'px'; tt.style.top = top + 'px';
    };
    const hide = () => { cross.setAttribute('visibility', 'hidden'); $('tooltip').hidden = true; cur = -1; };
    hit.addEventListener('pointermove', ev => {
      const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
      const p = pt.matrixTransform(svg.getScreenCTM().inverse());
      const i = Math.max(0, Math.min(n - 1, Math.round(((p.x - M.l) / (iw || 1)) * (n - 1))));
      show(i, ev.clientX, ev.clientY);
    });
    hit.addEventListener('pointerleave', hide);
    svg.addEventListener('blur', hide);
    svg.addEventListener('keydown', ev => {
      if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
      ev.preventDefault();
      const i = Math.max(0, Math.min(n - 1, (cur < 0 ? n - 1 : cur + (ev.key === 'ArrowRight' ? 1 : -1))));
      const b = svg.getBoundingClientRect();
      show(i, b.left + (x(i) / W) * b.width, b.top + b.height / 3);
    });

    const legend = el('div', { class: 'legend' },
      model.markets.map((mk, si) => el('span', { class: 'key' }, el('span', { class: 'swatch', style: 'background:' + colors[si] }), mk)),
      el('span', { class: 'key' }, el('span', { class: 'swatch dash' }), 'Green threshold (' + K.green.toLowerCase() + ')'));
    const changes = el('div', { class: 'changes' }, model.markets.map(mk => {
      const ch = changeOf(model, mk, kpi);
      return ch ? el('span', null, el('strong', null, mk + ': '), changeText(kpi, ch)) : null;
    }));
    const table = el('table', null,
      el('thead', null, el('tr', null, el('th', null, 'Month'), model.markets.map(mk => el('th', { class: 'num' }, mk)))),
      el('tbody', null, model.months.map((d, i) => el('tr', null, el('td', null, monthLabel(d)),
        model.markets.map(mk => { const r = model.series[mk][i]; return el('td', { class: 'num' }, fmt(kpi, r ? r[kpi] : null)); })))));
    return el('div', { class: 'chart' }, el('h3', null, K.label),
      el('p', { class: 'csub' }, kpi === 'repeat' ? 'Repeat issues ÷ requests received, %' : kpi === 'resolution' ? 'Hours; lower is better' : 'Percent; higher is better'),
      legend, svg, changes, el('details', null, el('summary', null, 'Show as table'), table));
  }

  function renderTrends(model) {
    const colors = SERIES_VARS.map(cssVar);
    // More than four markets would exceed the validated palette; fold extras to grey.
    while (colors.length < model.markets.length) colors.push(cssVar('--text-secondary'));
    $('trends').replaceChildren(...TREND_KPIS.map(k => renderTrend(model, k, colors)));
  }

  function renderCoordinators(model) {
    const cols = ['completion', 'sla', 'resolution', 'satisfaction'];
    const head = el('tr', null, el('th', null, 'Market'), el('th', null, 'Coordinator'), el('th', { class: 'num' }, 'Assigned (YTD)'),
      cols.map(k => el('th', null, KPIS[k].label)), el('th', null, 'Completed vs FY goal'), el('th', null, 'Site visits vs FY goal'));
    const body = el('tbody', null, model.markets.flatMap(mk => model.coordinators.filter(p => p.market === mk).map(p =>
      el('tr', null, el('td', null, p.market), el('td', null, p.name), el('td', { class: 'num' }, fmtInt(p.assigned)),
        cols.map(k => el('td', null, statusChip(k, p[k]))), el('td', null, progress(p.completed, p.completedGoal)), el('td', null, progress(p.visits, p.visitsGoal))))));
    $('coordinators').replaceChildren(el('table', null, el('thead', null, head), body));
  }

  function renderLegend() {
    const head = el('tr', null, ['Measure', 'Green', 'Yellow', 'Red', 'How it is calculated'].map(t => el('th', null, t)));
    const chip = (s, t) => el('span', { class: 'st ' + s }, el('span', { class: 'ic', 'aria-hidden': 'true' }, STATUS_ICON[s]), el('span', null, t));
    const body = el('tbody', null, SCORE_KPIS.map(k => el('tr', null, el('td', null, KPIS[k].label),
      el('td', null, chip('green', KPIS[k].green)), el('td', null, chip('yellow', KPIS[k].yellow)), el('td', null, chip('red', KPIS[k].red)),
      el('td', { class: 'why', style: 'font-size:13px' }, KPIS[k].how))),
      el('tr', null, el('td', null, 'Blank cells'), el('td', { colspan: 3 }, chip('nodata', 'No data')), el('td', { style: 'font-size:13px' }, 'Shown as “No data” and left out of averages and totals.')));
    $('legend').replaceChildren(el('table', null, el('thead', null, head), body));
  }

  // ------------------------------------------------------------------ main
  let loading = false;
  async function load() {
    if (loading) return;
    loading = true;
    const btn = $('refresh');
    btn.disabled = true; btn.textContent = 'Refreshing…';
    $('app').setAttribute('aria-busy', 'true');
    try {
      const [ct, mt, gt] = await Promise.all([fetchTab(TABS.coordinators), fetchTab(TABS.monthly), fetchTab(TABS.goals)]);
      const coord = readCoordinators(ct), monthly = readMonthly(mt), goals = readGoals(gt);
      if (!coord.list.length) throw new Error('The “Coordinator Activity” tab has no coordinator rows.');
      const model = compute(coord, monthly, goals);
      renderHeader(model, coord.asOf);
      renderScorecard(model);
      renderAttention(model);
      renderTrends(model);
      renderCoordinators(model);
      renderLegend();
      $('error').hidden = true;
      $('app').hidden = false;
    } catch (e) {
      console.error(e);
      $('error').textContent = 'The dashboard could not load current data. ' + e.message;
      $('error').hidden = false;
      // Never leave stale or partial figures on screen.
      $('app').hidden = true;
      $('asof').textContent = 'No data loaded.';
      $('loaded').textContent = '';
    } finally {
      loading = false;
      btn.disabled = false; btn.textContent = 'Refresh data';
      $('app').setAttribute('aria-busy', 'false');
    }
  }

  $('refresh').addEventListener('click', load);
  setInterval(() => { if (!document.hidden) load(); }, AUTO_REFRESH_MS);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', load);
  load();
})();
