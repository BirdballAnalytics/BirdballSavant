/* BirdballSavant — Boston College Baseball TrackMan site.
   All stats are computed in the browser from the pitch-level files that
   scripts/build.py writes to data/. */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const S = { meta: null, players: [], pidx: new Map(), seasons: {}, season: null, sort: {}, ui: {} };

/* ---------- constants ---------- */
const MIN_PA = 5;   // hitters: plate appearances; pitchers: batters faced
const PT = {
  FF: { n: 'Four-Seam', c: '#d22d49' }, SI: { n: 'Sinker', c: '#ef8b00' }, FC: { n: 'Cutter', c: '#933f2c' },
  SL: { n: 'Slider', c: '#c4b000' }, ST: { n: 'Sweeper', c: '#b07d1c' }, CU: { n: 'Curveball', c: '#00a6c2' },
  CH: { n: 'Changeup', c: '#1fa83a' }, FS: { n: 'Splitter', c: '#3a9a9a' }, KN: { n: 'Knuckleball', c: '#6a3bd1' },
  UN: { n: 'Untagged', c: '#9c8975' },
};
const PT_ORDER = ['FF', 'SI', 'FC', 'SL', 'ST', 'CU', 'CH', 'FS', 'KN', 'UN'];
const GROUP = { FF: 'Fastballs', SI: 'Fastballs', FC: 'Fastballs', SL: 'Breaking', ST: 'Breaking', CU: 'Breaking', KN: 'Breaking', CH: 'Offspeed', FS: 'Offspeed', UN: 'Other' };
const WT = { BB: 0.69, HBP: 0.72, '1B': 0.89, '2B': 1.27, '3B': 1.62, HR: 2.10 };
const ZW = 0.83, ZB = 1.5, ZT = 3.5;           // strike zone (ft): half-width incl. ball, bottom, top
const RES_NAME = { '1B': 'Single', '2B': 'Double', '3B': 'Triple', HR: 'Home Run', BB: 'Walk', HBP: 'Hit by Pitch', K: 'Strikeout', OUT: 'Out', SF: 'Sac Fly', SH: 'Sac Bunt', ROE: 'Reached on Error', FC: "Fielder's Choice" };
const CALL_NAME = { B: 'Ball', IB: 'Intentional Ball', C: 'Called Strike', S: 'Swinging Strike', F: 'Foul', X: 'In Play', H: 'Hit by Pitch', U: '—' };
const HT_NAME = { GB: 'Ground ball', LD: 'Line drive', FB: 'Fly ball', PU: 'Popup', BU: 'Bunt' };

/* ---------- formatting ---------- */
const F = {
  avg: v => v == null || !isFinite(v) ? '—' : (v >= 1 ? v.toFixed(3) : v.toFixed(3).replace(/^0/, '')),
  pct: v => v == null || !isFinite(v) ? '—' : (v * 100).toFixed(1),
  f1: v => v == null || !isFinite(v) ? '—' : v.toFixed(1),
  f2: v => v == null || !isFinite(v) ? '—' : v.toFixed(2),
  int: v => v == null || !isFinite(v) ? '—' : Math.round(v).toLocaleString(),
  ip: outs => outs == null ? '—' : `${Math.floor(outs / 3)}.${outs % 3}`,
  str: v => v == null || v === '' ? '—' : esc(v),
};
const fmtDate = (d, long) => {
  const [y, m, dd] = d.split('-').map(Number);
  const dt = new Date(y, m - 1, dd);
  return dt.toLocaleDateString('en-US', long ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
};
const teamName = c => (S.meta && S.meta.teams[c]) || c || '';
const isBC = c => c === (S.meta?.bc || 'BOC_EAG');
const pname = i => S.players[i]?.n || '?';
const plink = i => `<a href="#player-${esc(S.players[i].k)}">${esc(niceName(S.players[i].n))}</a>`;
const niceName = n => { const m = String(n).match(/^([^,]+),\s*(.+)$/); return m ? `${m[2]} ${m[1]}` : n; };
const sum = a => a.reduce((x, y) => x + y, 0);
const mean = a => a.length ? sum(a) / a.length : null;
const ls = {
  get(k, d) { try { const v = localStorage.getItem('bbs:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('bbs:' + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

/* ---------- loading ---------- */
async function getJSON(u) {
  const r = await fetch(u, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`Could not load ${u} (${r.status})`);
  return r.json();
}
async function loadMeta() {
  [S.meta] = await Promise.all([getJSON('data/meta.json'), sbCfg()]);
  S.players = S.meta.players;
  S.players.forEach((p, i) => S.pidx.set(p.k, i));
  const saved = ls.get('season', null);
  const ids = S.meta.seasons.map(s => s.id);
  S.season = ids.includes(saved) ? saved : ids[ids.length - 1];
  const nn = $('#nav-ncaa'); if (nn) nn.hidden = !(S.meta.ncaa?.years || []).length;
  const vr = S.meta.video?.report, nv = $('#nav-video');
  if (nv) nv.hidden = !(vr && (vr.pitches || vr.pas || vr.games || vr.players || vr.other));
  const fb = $('#foot-built');
  if (fb && S.meta.built) fb.textContent = 'Data updated ' + new Date(S.meta.built).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function zone13(px, pz) {
  if (px == null || pz == null) return null;
  if (Math.abs(px) <= ZW && pz >= ZB && pz <= ZT) {
    const col = Math.min(2, Math.max(0, Math.floor((px + ZW) / (2 * ZW / 3))));
    const row = Math.min(2, Math.max(0, Math.floor((ZT - pz) / ((ZT - ZB) / 3))));
    return row * 3 + col + 1;
  }
  const top = pz >= (ZB + ZT) / 2;
  return px < 0 ? (top ? 11 : 13) : (top ? 12 : 14);
}
async function loadSeason(id) {
  if (S.seasons[id]) return S.seasons[id];
  const m = S.meta.seasons.find(s => s.id === id);
  const j = await getJSON('data/' + m.file);
  const c = j.cols, keys = Object.keys(c), n = c.g.length, rows = new Array(n);
  for (let i = 0; i < n; i++) {
    const o = { sid: id };
    for (const k of keys) o[k] = c[k][i];
    o.sw = o.c === 'S' || o.c === 'F' || o.c === 'X';
    o.wh = o.c === 'S';
    o.z = zone13(o.px, o.pz);
    o.iz = o.z == null ? null : o.z <= 9;
    o.d = j.games[o.g].d;
    rows[i] = o;
  }
  const byP = new Map(), byH = new Map();
  for (const r of rows) {
    if (!byP.has(r.p)) byP.set(r.p, []); byP.get(r.p).push(r);
    if (!byH.has(r.h)) byH.set(r.h, []); byH.get(r.h).push(r);
  }
  const se = { id, label: j.label, games: j.games, rows, byP, byH, cache: {}, clips: j.clips || [] };
  S.seasons[id] = se;
  await prepHitPlus(se);
  return se;
}
const seasonLabel = id => S.meta.seasons.find(s => s.id === id)?.label || id;

/* ---------- stats engine ---------- */
// Barrel = TruMedia's definition: 95+ mph at a launch angle of 10°–30° (same everywhere, Hit+ included).
function isBarrel(ev, la) { return ev != null && la != null && ev >= 95 && la >= 10 && la <= 30; }
const AB_EVENTS = new Set(['1B', '2B', '3B', 'HR', 'K', 'OUT', 'ROE', 'FC']);
function quantile(arr, q) { if (!arr.length) return null; const a = [...arr].sort((x, y) => x - y); const i = (a.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return a[lo] + (a[hi] - a[lo]) * (i - lo); }

/* One pass over pitches (from a hitter's or pitcher's side). */
function stats(rows) {
  const t = { pitches: 0, PA: 0, AB: 0, H: 0, '1B': 0, '2B': 0, '3B': 0, HR: 0, BB: 0, HBP: 0, K: 0, SF: 0, SH: 0, ROE: 0, TB: 0,
    wsum: 0, xwsum: 0, xbasum: 0, xslgsum: 0, bbe: 0, evs: [], las: [], hh: 0, brl: 0, ss: 0, gb: 0, ld: 0, fb: 0, pu: 0, htN: 0,
    pull: 0, cent: 0, oppo: 0, dirN: 0, pullAir: 0, pullFB: 0, sw: 0, wh: 0, zn: 0, zsw: 0, zcon: 0, ozn: 0, osw: 0, ocon: 0, locN: 0, fpN: 0, fps: 0, fpk: 0, csw: 0,
    bats: [], runs: 0, outs: 0, games: new Set(), dists: [], ntPA: 0, tAB: 0, tden: 0,
    fast: 0, vats: [], ideal: 0, hats: [], sqN: 0, sq: 0, blast: 0, k2PA: 0, k2W: 0,
    rvN: 0, rv: 0, rvSw: 0, rvTk: 0 };
  for (const r of rows) {
    t.games.add(r.sid + ':' + r.g);
    const nt = r.nt === 1;          // results-only PA with no tracking at all
    if (!r.nt) {                     // pitch-by-pitch TrackMan rows only
    t.pitches++;
    if (r.sw) { t.sw++; if (r.wh) t.wh++; }
    if (r.iz === true) { t.zn++; t.locN++; if (r.sw) { t.zsw++; if (!r.wh) t.zcon++; } }
    else if (r.iz === false) { t.ozn++; t.locN++; if (r.sw) { t.osw++; if (!r.wh) t.ocon++; } }
    if (r.ppa === 1) { t.fpN++; if (r.sw) t.fps++; if (r.c === 'C' || r.c === 'S' || r.c === 'F' || r.c === 'X') t.fpk++; }
    if (r.c === 'C' || r.c === 'S') t.csw++;
    if (r.rv != null && r.az != null && r.c !== 'IB' && r.c !== 'U') { t.rvN++; t.rv += r.rv; if (r.sw) t.rvSw += r.rv; else t.rvTk += r.rv; }
    if (r.bat != null && r.bat >= 50 && r.bat <= 95 && r.sw) {
      t.bats.push(r.bat);
      if (r.bat >= 75) t.fast++;
      if (r.vat != null) { t.vats.push(r.vat); if (r.vat >= 5 && r.vat <= 20) t.ideal++; }
      if (r.hat != null && r.bs) t.hats.push(r.bs === 'L' ? r.hat : -r.hat);
      if (r.c === 'X' && r.ev != null && r.v != null && r.ht !== 'BU') {
        const sqPct = r.ev / (1.23 * r.bat + 0.23 * r.v);
        t.sqN++; if (sqPct >= 0.8) t.sq++; if (sqPct * 100 + r.bat >= 164) t.blast++;
      }
    }
    t.runs += r.rs || 0; t.outs += r.oop || 0; if (r.r === 'K' && !r.oop) t.outs++;
    }
    if (r.c === 'X' && r.ht !== 'BU') {
      if (r.ev != null) {
        t.bbe++; t.evs.push(r.ev);
        if (r.ev >= 95) t.hh++;
        if (r.la != null) { t.las.push(r.la); if (r.la >= 8 && r.la <= 32) t.ss++; if (isBarrel(r.ev, r.la)) t.brl++; }
      }
      if (r.ht) { t.htN++; if (r.ht === 'GB') t.gb++; else if (r.ht === 'LD') t.ld++; else if (r.ht === 'FB') t.fb++; else if (r.ht === 'PU') t.pu++; }
      if (r.dir != null && r.bs) {
        t.dirN++;
        const pull = r.bs === 'R' ? r.dir < -15 : r.dir > 15, oppo = r.bs === 'R' ? r.dir > 15 : r.dir < -15;
        if (pull) { t.pull++; if (r.la != null && r.la >= 10) t.pullAir++; if (r.la != null && r.la >= 25 && r.la <= 50) t.pullFB++; } else if (oppo) t.oppo++; else t.cent++;
      }
      if (r.dist != null && r.la != null && r.la > 10) t.dists.push(r.dist);
    }
    const e = r.r; if (!e) continue;
    t.PA++;
    if (r.k2 === 1) { t.k2PA++; if (e !== 'K') t.k2W++; }
    if (nt) t.ntPA++;
    else { if (AB_EVENTS.has(e)) t.tAB++; if (e === 'BB' || e === 'HBP' || e === 'SF' || AB_EVENTS.has(e)) t.tden++; }
    if (e in t) t[e]++;
    if (AB_EVENTS.has(e)) t.AB++;
    if (e === '1B' || e === '2B' || e === '3B' || e === 'HR') { t.H++; t.TB += { '1B': 1, '2B': 2, '3B': 3, HR: 4 }[e]; }
    if (e !== 'SH') {
      t.wsum += WT[e] || 0;
      if (!nt) {
        if (e === 'BB' || e === 'HBP') t.xwsum += WT[e];
        else if (r.c === 'X') t.xwsum += r.xw ?? (WT[e] || 0);
      }
    }
    if (!nt && r.c === 'X' && AB_EVENTS.has(e)) { t.xbasum += r.xba ?? 0; t.xslgsum += r.xslg ?? 0; }
  }
  const d = (a, b) => b > 0 ? a / b : null;
  const wden = t.AB + t.BB + t.SF + t.HBP;
  const o = {
    G: t.games.size, pitches: t.pitches, PA: t.PA, AB: t.AB, H: t.H, '1B': t['1B'], '2B': t['2B'], '3B': t['3B'], HR: t.HR, BB: t.BB, HBP: t.HBP, K: t.K, SF: t.SF, SH: t.SH, ROE: t.ROE, TB: t.TB,
    avg: d(t.H, t.AB), obp: d(t.H + t.BB + t.HBP, t.AB + t.BB + t.HBP + t.SF), slg: d(t.TB, t.AB),
    woba: d(t.wsum, wden), xwoba: d(t.xwsum, t.tden), xba: d(t.xbasum, t.tAB), xslg: d(t.xslgsum, t.tAB), ntPA: t.ntPA,
    babip: d(t.H - t.HR, t.AB - t.K - t.HR + t.SF),
    kPct: d(t.K, t.PA), bbPct: d(t.BB, t.PA),
    bbe: t.bbe, avgEV: mean(t.evs), maxEV: t.evs.length ? Math.max(...t.evs) : null, ev90: quantile(t.evs, 0.9), avgLA: mean(t.las),
    hhPct: d(t.hh, t.bbe), brlPct: d(t.brl, t.bbe), brl: t.brl, ssPct: d(t.ss, t.las.length),
    gbPct: d(t.gb, t.htN), ldPct: d(t.ld, t.htN), fbPct: d(t.fb, t.htN), puPct: d(t.pu, t.htN),
    pullPct: d(t.pull, t.dirN), centPct: d(t.cent, t.dirN), oppoPct: d(t.oppo, t.dirN), pullAir: d(t.pullAir, t.dirN), pullFB: d(t.pullFB, t.dirN),
    swing: d(t.sw, t.pitches), whiff: d(t.wh, t.sw), zone: d(t.zn, t.locN), zswing: d(t.zsw, t.zn), chase: d(t.osw, t.ozn),
    zcontact: d(t.zcon, t.zsw), contact: d(t.sw - t.wh, t.sw), fpSwing: d(t.fps, t.fpN), fpStrike: d(t.fpk, t.fpN), csw: d(t.csw, t.pitches),
    batSpd: t.bats.length ? mean(t.bats) : null, maxBat: t.bats.length ? Math.max(...t.bats) : null, swingsTracked: t.bats.length,
    batTop: t.bats.length ? mean([...t.bats].sort((a, b) => b - a).slice(0, Math.max(1, Math.ceil(t.bats.length * 0.1)))) : null,
    fastPct: t.bats.length ? t.fast / t.bats.length : null,
    attackAngle: t.vats.length ? mean(t.vats) : null, idealAA: t.vats.length ? t.ideal / t.vats.length : null,
    attackDir: t.hats.length ? mean(t.hats) : null,
    k2win: d(t.k2W, t.k2PA), k2PA: t.k2PA, k2W: t.k2W,
    sqPct: t.sqN ? t.sq / t.sqN : null, blastPct: t.sqN ? t.blast / t.sqN : null, contactsTracked: t.sqN,
    rv: t.rvN ? t.rv : null, rvSwing: t.rvN ? t.rvSw : null, rvTake: t.rvN ? t.rvTk : null,
    rv100: t.rvN ? 100 * t.rv / t.rvN : null, rvPitches: t.rvN,
    hh: t.hh, runs: t.runs, outs: t.outs, maxDist: t.dists.length ? Math.max(...t.dists) : null,
  };
  o.ops = o.obp != null && o.slg != null ? o.obp + o.slg : null;
  o.iso = o.slg != null && o.avg != null ? o.slg - o.avg : null;
  o.kbb = o.kPct != null ? o.kPct - o.bbPct : null;
  o.wobaDiff = o.xwoba != null && o.woba != null && !t.ntPA ? o.woba - o.xwoba : null;
  return o;
}
function pitchShape(rows) {
  const fb = rows.filter(r => (r.pt === 'FF' || r.pt === 'SI') && r.v != null);
  const prim = (() => { const ff = fb.filter(r => r.pt === 'FF').length, si = fb.length - ff; return ff >= si ? 'FF' : 'SI'; })();
  const pf = fb.filter(r => r.pt === prim);
  const v = rows.map(r => r.v).filter(x => x != null);
  return {
    fbVelo: mean(fb.map(r => r.v)), fbMax: fb.length ? Math.max(...fb.map(r => r.v)) : null,
    maxVelo: v.length ? Math.max(...v) : null,
    fbSpin: mean(pf.map(r => r.spin).filter(x => x != null)), fbIVB: mean(pf.map(r => r.ivb).filter(x => x != null)),
    ext: mean(rows.map(r => r.ext).filter(x => x != null)),
  };
}
// Expected movement (from the build): what this pitch type usually does for pitchers with the same
// arm slot and velocity. dIVB > 0 = more carry / less drop than expected; dHB is in arm-side terms
// (> 0 = more arm-side run, < 0 = more glove-side sweep), so it reads the same for lefties and righties.
function xMove(a) {
  const ok = a.filter(r => r.xivb != null && r.xhb != null && r.ivb != null && r.hb != null);
  if (!ok.length) return { xivb: null, xhb: null, divb: null, dhb: null };
  const arm = r => (r.th === 'L' ? -1 : 1);
  return {
    xivb: mean(ok.map(r => r.xivb)), xhb: mean(ok.map(r => r.xhb)),
    divb: mean(ok.map(r => r.ivb - r.xivb)), dhb: mean(ok.map(r => (r.hb - r.xhb) * arm(r))),
  };
}
const fmtD = v => (v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1));
const XMOV_COLS = [
  { k: 'divb', label: 'IVB vs x', fmt: fmtD, tip: 'Induced vertical break compared with what the same pitch type does for pitchers with this arm slot and velocity. + = more carry (or less drop) than expected, in inches.' },
  { k: 'dhb', label: 'HB vs x', fmt: fmtD, tip: 'Horizontal break compared with what is expected for this arm slot and velocity, in arm-side terms. + = more arm-side run, − = more glove-side sweep, in inches.' },
];
function arsenal(rows) {
  const total = rows.length, by = {};
  for (const r of rows) (by[r.pt] = by[r.pt] || []).push(r);
  const vsR = rows.filter(r => r.bs === 'R').length, vsL = rows.filter(r => r.bs === 'L').length;
  return PT_ORDER.filter(k => by[k]).map(k => {
    const a = by[k], st = stats(a), nn = f => a.map(f).filter(x => x != null);
    const two = a.filter(r => r.s === 2);
    return {
      pt: k, n: a.length, use: a.length / total,
      useR: vsR ? a.filter(r => r.bs === 'R').length / vsR : null, useL: vsL ? a.filter(r => r.bs === 'L').length / vsL : null,
      v: mean(nn(r => r.v)), vmax: nn(r => r.v).length ? Math.max(...nn(r => r.v)) : null, spin: mean(nn(r => r.spin)),
      ivb: mean(nn(r => r.ivb)), hb: mean(nn(r => r.hb)), vaa: mean(nn(r => r.vaa)), ext: mean(nn(r => r.ext)),
      ...xMove(a),
      rh: mean(nn(r => r.rh)), rs: mean(nn(r => r.rsd)), axis: mean(nn(r => r.ax)),
      whiff: st.whiff, csw: st.csw, chase: st.chase, zone: st.zone, avgEV: st.avgEV, hhPct: st.hhPct,
      xwoba: st.xwoba, woba: st.woba, xba: st.xba, ba: st.avg, PA: st.PA, K: st.K,
      putaway: two.length ? two.filter(r => r.r === 'K').length / two.length : null,
      ...gradesOf(a), ...pitcherRV(a),
    };
  });
}

/* Season tables of BC hitters / pitchers, with qualification thresholds. */
/* ---------- Hit+ (Baseball America), scaled to the TruMedia D1 pool ---------- */
// The scale (means, SDs, weights) is built from every D1 hitter by scripts/trumedia.py + hitplus.py.
// BC hitters TruMedia has (spring) use TruMedia's own number; everyone else (fall, or not in
// TruMedia) is scored from TrackMan with the same scale, after a calibration step that lines up
// TrackMan's inputs with TruMedia's using BC hitters who appear in both.
const HP_GROUPS = { FB: ['FF', 'SI', 'FC'], BR: ['SL', 'ST', 'CU', 'KN'], OS: ['CH', 'FS'] };
const normName = n => { const m = String(n).match(/^([^,]+),\s*(.+)$/); return (m ? `${m[2]} ${m[1]}` : String(n)).toLowerCase().replace(/[^a-z]/g, ''); };
function hpInputs(rows, scale) {
  const out = {};
  for (const g of scale.groups) {
    const a = rows.filter(r => !r.nt && (g === 'ALL' || (HP_GROUPS[g] || []).includes(r.pt)));
    const sw = a.filter(r => r.sw), oz = a.filter(r => r.iz === false);
    const bbe = a.filter(r => r.c === 'X' && r.ev != null && r.ht !== 'BU');
    const evs = bbe.map(r => r.ev);
    const evIn = scale.inputs?.ev90 || '', hh = evIn.includes('%');
    const evStat = v => (hh ? v.filter(x => x >= 95).length / v.length : /^MaxExitVel/i.test(evIn) ? Math.max(...v) : /^ExitVel$/i.test(evIn) ? mean(v) : quantile(v, 0.9));
    out[g] = {
      n: a.filter(r => r.r).length,
      contact: sw.length ? 1 - sw.filter(r => r.wh).length / sw.length : null,
      chase: oz.length ? oz.filter(r => r.sw).length / oz.length : null,
      barrel: bbe.length ? bbe.filter(r => isBarrel(r.ev, r.la)).length / bbe.length : null,
      ev90: evs.length ? evStat(evs) : null,
      xwobacon: bbe.filter(r => r.xw != null).length ? mean(bbe.filter(r => r.xw != null).map(r => r.xw)) : null,
    };
  }
  return out;
}
function hpScore(mg, scale, calib) {
  const gs = {};
  for (const g of scale.groups) {
    const per = scale.per[g] || {}, m = mg[g] || {}; let zs = 0, ws = 0;
    for (const d of scale.metrics) {
      const p = per[d.k]; if (!p) continue;
      let x = m[d.k]; const n = m.n || 0;
      if (x == null) x = p.mean; else if (calib?.[g]?.[d.k] != null) x += calib[g][d.k];
      const xr = (n * x + d.kreg * p.mean) / (n + d.kreg);
      zs += p.w * d.dir * (xr - p.mean) / p.sd; ws += p.w;
    }
    if (ws) gs[g] = 100 + 10 * (zs / ws - scale.comp[g].mean) / scale.comp[g].sd;
  }
  const v = Object.values(gs); if (!v.length) return null;
  return { hit: 100 + 10 * (mean(v) - scale.final.mean) / scale.final.sd, groups: gs };
}
// average gap between TruMedia's inputs and TrackMan's for BC hitters in both (spring of that year)
function hpCalibration(scale, spring) {
  if (!spring || !scale.bc) return null;
  const byName = new Map();
  for (const [i] of spring.byH) if (S.players[i].bc) byName.set(normName(S.players[i].n), i);
  const acc = {};
  for (const [tmName, groups] of Object.entries(scale.bc)) {
    const i = byName.get(normName(tmName)); if (i == null) continue;
    const mine = hpInputs(spring.byH.get(i), scale);
    for (const g of scale.groups) for (const d of scale.metrics) {
      const a = groups[g]?.[d.k], b = mine[g]?.[d.k], n = Math.min(groups[g]?.n || 0, mine[g]?.n || 0);
      if (a == null || b == null || !n) continue;
      const o = ((acc[g] = acc[g] || {})[d.k] = acc[g][d.k] || { s: 0, n: 0, p: 0 }); o.s += n * (a - b); o.n += n; o.p++;
    }
  }
  const out = {};
  for (const g in acc) for (const k in acc[g]) if (acc[g][k].p >= 5) (out[g] = out[g] || {})[k] = acc[g][k].s / acc[g][k].n;
  return Object.keys(out).length ? out : null;
}
async function prepHitPlus(se) {
  se.hitPlus = new Map();
  try {
    const year = ncaaYearFor(se.id); if (year == null) return;
    const j = await loadNcaa(year), scale = j?.hitplus; if (!scale) return;
    const springId = `${year}-spring`;
    const spring = S.meta.seasons.some(s => s.id === springId) ? (se.id === springId ? se : await loadSeason(springId)) : null;
    const calib = hpCalibration(scale, spring);
    const tm = new Map();
    if (se.id === springId && j.hitting) for (const o of j.hitting.list) if (/boston college/i.test(o.team || '') && o['Hit+'] != null) tm.set(normName(o.name), o);
    for (const [i, rows] of se.byH) {
      const p = S.players[i]; if (!p.bc) continue;
      const sc = hpScore(hpInputs(rows, scale), scale, calib); if (!sc) continue;
      const t = tm.get(normName(p.n));
      const tg = t ? Object.fromEntries(scale.groups.filter(g => t[`Hit+ ${g}`] != null).map(g => [g, t[`Hit+ ${g}`]])) : null;
      se.hitPlus.set(i, t ? { hit: t['Hit+'], groups: tg, src: 'TruMedia', year } : { hit: sc.hit, groups: sc.groups, src: 'TrackMan', year, calibrated: !!calib });
    }
  } catch (err) { console.warn('Hit+ unavailable', err); }
}
const hpVal = (se, i) => se.hitPlus?.get(i)?.hit ?? null;

// Swing/Take grades (Baseball Savant run values): run value per 100 pitches on the 20-80 scale.
//   season: against every hitter in the season's data (BC and opponents) with 40+ pitches
//   game:   against every hitter-game in the season's data with 8+ pitches
const rvUsable = r => r.rv != null && r.az != null && !r.nt && r.c !== 'IB' && r.c !== 'U';
function rvPool(se, perGame) {
  const key = perGame ? 'rvGamePool' : 'rvPool';
  if (se.cache[key]) return se.cache[key];
  const acc = new Map();
  for (const r of se.rows) {
    if (!rvUsable(r)) continue;
    const k = perGame ? r.h + '|' + r.g : r.h; const o = acc.get(k) || { n: 0, s: 0 }; o.n++; o.s += r.rv; acc.set(k, o);
  }
  const v = [...acc.values()].filter(o => o.n >= (perGame ? 8 : 40)).map(o => 100 * o.s / o.n);
  const m = mean(v), sd = v.length > 2 ? Math.sqrt(mean(v.map(x => (x - m) ** 2))) : null;
  return (se.cache[key] = { mean: m, sd, n: v.length, min: perGame ? 8 : 40 });
}
function rvGrade(se, rows, perGame) {
  const g = rows.filter(rvUsable), dp = rvPool(se, perGame);
  if (g.length < dp.min || !dp.sd) return null;
  return Math.max(20, Math.min(80, 50 + 10 * (100 * sum(g.map(r => r.rv)) / g.length - dp.mean) / dp.sd));
}
const AZ_NAME = ['Heart', 'Shadow', 'Chase', 'Waste'];
// One pitch, Savant style: its region, swing or take, and the run value of what happened
function pitchRV(r) {
  if (!rvUsable(r)) return null;
  const act = r.sw ? 'Swing' : 'Take';
  const cls = r.rv >= 0.005 ? 'pos' : r.rv <= -0.005 ? 'neg' : 'zero';
  return { act, zone: AZ_NAME[r.az], k: r.az, rv: r.rv, cls };
}
// Good or bad decision (game pages). Judged on the decision, not the outcome: for the pitch's
// region and count, did the hitter pick the option (swing or take) that is worth more runs on
// average across this season's data? A good swing that lines out is still a good decision.
function decisionTable(se) {
  if (se.cache.decTab) return se.cache.decTab;
  const t = new Map(), add = (k, v) => { const o = t.get(k) || { n: 0, s: 0 }; o.n++; o.s += v; t.set(k, o); };
  for (const r of se.rows) {
    if (!rvUsable(r)) continue;
    const a = r.sw ? 'S' : 'T';
    add(`${r.az}|${r.b}-${r.s}|${a}`, r.rv); add(`${r.az}|${r.s === 2 ? '2' : 'x'}|${a}`, r.rv); add(`${r.az}||${a}`, r.rv);
  }
  return (se.cache.decTab = t);
}
// The hitter's damage map: xwOBA on contact in each of the 13 zones (the "Damage" heat map on
// his player page), regressed toward his own overall level so a zone with 2 balls in play
// doesn't swing the call. League map = every hitter of the same side this season.
const isDmgBall = r => r.c === 'X' && r.xw != null && r.px != null && !r.nt && r.ht !== 'BU';
const DMG_K = 8, DMG_RUNS = 0.35;   // regression in balls in play; runs per swing for 1.000 of xwOBAcon
function damageMaps(se) {
  if (se.cache.dmg) return se.cache.dmg;
  const lg = {}, hit = new Map(), add = (o, k, v) => { const c = o[k] || (o[k] = { n: 0, s: 0 }); c.n++; c.s += v; };
  for (const r of se.rows) {
    if (!isDmgBall(r)) continue;
    const z = zone13(-r.px, r.pz), sd = r.bs || 'R';
    add(lg, sd + z, r.xw); add(lg, sd, r.xw);
    const h = hit.get(r.h) || {}; add(h, z, r.xw); add(h, 'all', r.xw); add(h, 'lg', 0); hit.set(r.h, h);
  }
  return (se.cache.dmg = { lg, hit });
}
function hitterDamage(se, r) {
  const m = damageMaps(se), z = zone13(-r.px, r.pz); if (z == null) return null;
  const sd = r.bs || 'R', L = m.lg[sd + z], LA = m.lg[sd], H = m.hit.get(r.h) || {};
  if (!L || !LA || L.n < 10) return null;
  const lgZ = L.s / L.n, lgAll = LA.s / LA.n;
  const hisAll = H.all ? (H.all.s + DMG_K * lgAll) / (H.all.n + DMG_K) : lgAll;   // his overall, regressed to league
  const prior = lgZ + (hisAll - lgAll), hz = H[z];
  const his = hz ? (hz.s + DMG_K * prior) / (hz.n + DMG_K) : prior;
  return { z, his, lg: lgZ, n: hz ? hz.n : 0 };
}
function pitchDecision(se, r) {
  if (!rvUsable(r)) return null;
  const t = decisionTable(se), mine = r.sw ? 'S' : 'T', other = r.sw ? 'T' : 'S';
  let diff = null;
  for (const c of [`${r.b}-${r.s}`, r.s === 2 ? '2' : 'x', '']) {   // exact count, then 2-strike/not, then zone only
    const a = t.get(`${r.az}|${c}|${mine}`), b = t.get(`${r.az}|${c}|${other}`);
    if (a && b && a.n >= 15 && b.n >= 15) { diff = a.s / a.n - b.s / b.n; break; }
  }
  if (diff == null) diff = r.az <= 1 ? (r.sw ? 1 : -1) : (r.sw ? -1 : 1);   // no data: swing at strikes, take balls
  const base = diff;
  // cross-reference his damage map: a hot zone makes swinging worth more, a cold zone less
  const dm = hitterDamage(se, r);
  if (dm) diff += (r.sw ? 1 : -1) * DMG_RUNS * (dm.his - dm.lg);
  return { good: diff >= -0.003, zone: AZ_NAME[r.az], k: r.az, act: r.sw ? 'Swing' : 'Take', dm, flipped: (base >= -0.003) !== (diff >= -0.003) };
}
function decisionStats(se, rows) {
  const d = rows.map(r => pitchDecision(se, r)).filter(Boolean);
  const good = d.filter(x => x.good).length;
  return { n: d.length, good, pct: d.length ? good / d.length : null,
    badSw: d.filter(x => !x.good && x.act === 'Swing').length, badTk: d.filter(x => !x.good && x.act === 'Take').length };
}
const decTxt = ds => ds.n ? `${ds.good}/${ds.n}` : '—';
function decCell(se, r, role = 'hit') {
  const d = pitchDecision(se, r); if (!d) return '<td class="l muted">—</td>';
  const chip = `<span class="az-chip az-chip-sm" style="background:${AZ[d.k].soft}">${d.zone} · ${d.act}</span>`;
  if (role === 'pit') return `<td class="l">${chip}</td>`;
  const heat = d.dm ? (d.dm.his - d.dm.lg >= 0.04 ? 'hot' : d.dm.his - d.dm.lg <= -0.04 ? 'cold' : 'average') : null;
  const dmTxt = d.dm ? `<br>His damage there: ${F.avg(d.dm.his)} xwOBA on contact (${heat} zone; league ${F.avg(d.dm.lg)}${d.dm.n ? `, ${d.dm.n} ball${d.dm.n === 1 ? '' : 's'} in play` : ', no balls in play yet'})` : '';
  const why = (d.good ? `<b>Good ${d.act.toLowerCase()}</b>: ${d.act === 'Swing' ? 'swinging' : 'taking'} is the better choice`
    : `<b>Bad ${d.act.toLowerCase()}</b>: ${d.act === 'Swing' ? 'taking' : 'swinging'} was the better choice`) + ` on a ${d.zone.toLowerCase()} pitch in a ${r.b}-${r.s} count${dmTxt}`
    + (d.flipped ? `<br><i>His damage map changed this call</i>` : '');
  return `<td class="l">${chip} <span class="dec-v ${d.good ? 'good' : 'bad'}" data-tip="${esc(why)}">${d.good ? '✓ Good' : '✗ Bad'}</span></td>`;
}

function seasonHitters(se) {
  if (se.cache.hit) return se.cache.hit;
  const out = [];
  for (const [i, rows] of se.byH) {
    const p = S.players[i]; if (!p.bc) continue;
    const st = stats(rows); if (!st.PA) continue;
    out.push({ i, name: p.n, ...st, bats: p.b, hitPlus: hpVal(se, i) });
  }
  const q = MIN_PA;   // qualifying minimum for rate stats, leaderboards and percentiles
  out.forEach(o => o.q = o.PA >= q);
  out.forEach(o => { o.rvGrade = rvGrade(se, se.byH.get(o.i) || [], false); });
  return (se.cache.hit = { rows: out, q });
}
function seasonPitchers(se, side = 'all') {   // side: 'all', 'L' (vs LHH) or 'R' (vs RHH)
  const ck = side === 'all' ? 'pit' : 'pit' + side;
  if (se.cache[ck]) return se.cache[ck];
  const out = [];
  for (const [i, all] of se.byP) {
    const p = S.players[i]; if (!p.bc) continue;
    const rows = side === 'all' ? all : all.filter(r => r.bs === side);
    if (!rows.length) continue;
    const st = stats(rows);
    out.push({ i, name: p.n, ...st, ...pitchShape(rows), ...gradesOf(rows), vaax: vaaX(se, rows), throws: p.th });
  }
  const q = MIN_PA;   // qualifying minimum for rate stats, leaderboards and percentiles
  out.forEach(o => o.q = o.PA >= q);
  return (se.cache[ck] = { rows: out, q });
}
function percentile(v, pool, dir) {
  const vals = pool.filter(x => x != null && isFinite(x));
  if (v == null || !vals.length) return null;
  let below = 0, eq = 0;
  for (const x of vals) { if (dir > 0 ? x < v : x > v) below++; else if (x === v) eq++; }
  return Math.max(1, Math.min(100, Math.round(100 * (below + 0.5 * eq) / vals.length)));
}

/* ---------- small UI helpers ---------- */
function pctColor(p) {
  const css = getComputedStyle(document.documentElement);
  const parse = h => { h = h.trim().replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
  const lo = parse(css.getPropertyValue('--pct-lo')), mid = parse(css.getPropertyValue('--pct-mid')), hi = parse(css.getPropertyValue('--pct-hi'));
  const t = p / 100, [a, b, u] = t < 0.5 ? [lo, mid, t / 0.5] : [mid, hi, (t - 0.5) / 0.5];
  const c = a.map((x, i) => Math.round(x + (b[i] - x) * u));
  return `rgb(${c.join(',')})`;
}
function seasonSelect(id, onchange, list) {
  const opts = (list || S.meta.seasons.map(s => s.id)).map(sid => `<option value="${esc(sid)}" ${sid === S.season ? 'selected' : ''}>${esc(seasonLabel(sid))}</option>`).join('');
  setTimeout(() => { const el = document.getElementById(id); if (el) el.onchange = () => onchange(el.value); });
  return `<select id="${id}" aria-label="Season">${opts}</select>`;
}
function setSeason(id) { S.season = id; ls.set('season', id); }
function segmented(id, options, value, onchange) {
  setTimeout(() => {
    const el = document.getElementById(id); if (!el) return;
    el.onclick = e => { const b = e.target.closest('button'); if (b) onchange(b.dataset.v); };
  });
  return `<div class="seg" id="${id}" role="group">${options.map(([v, l]) => `<button type="button" data-v="${esc(v)}" class="${v === value ? 'on' : ''}" aria-pressed="${v === value}">${esc(l)}</button>`).join('')}</div>`;
}
function resBadge(r, c) {
  if (!r) return c ? `<span class="muted">${esc(CALL_NAME[c] || c)}</span>` : '';
  const cls = r === 'HR' ? 'res hr' : ['1B', '2B', '3B'].includes(r) ? 'res hit' : 'res';
  return `<span class="${cls}">${esc(RES_NAME[r] || r)}</span>`;
}
const ptDot = k => `<span class="ptdot" style="background:${PT[k]?.c || '#999'}"></span>`;

/* Sortable table. cols: {k,label,fmt,tip,l,get,asc,link} */
function table(id, cols, data, opts = {}) {
  const st = S.sort[id] || (S.sort[id] = { k: opts.sort || null, asc: !!opts.asc });
  const render = () => {
    const col = cols.find(c => c.k === st.k);
    let rows = [...data];
    if (col && !opts.nosort) {
      const g = col.get || (r => r[col.k]);
      rows.sort((a, b) => {
        const x = g(a), y = g(b);
        if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
        const cmp = typeof x === 'string' ? x.localeCompare(y) : x - y;
        return st.asc ? cmp : -cmp;
      });
    }
    const head = cols.map(c => `<th data-k="${c.k}" class="${c.l ? 'l ' : ''}${opts.nosort ? 'nosort ' : ''}${st.k === c.k ? 'sorted ' + (st.asc ? 'asc' : '') : ''}" ${c.tip ? `title="${esc(c.tip)}"` : ''} scope="col">${esc(c.label)}</th>`).join('');
    if (opts.limit) rows = rows.slice(0, opts.limit);
    const body = rows.map(r => `<tr class="${r._cls || ''}">${cols.map(c => {
      const v = c.get ? c.get(r) : r[c.k];
      const html = c.html ? c.html(r) : (c.fmt ? c.fmt(v) : F.str(v));
      return `<td class="${c.l ? 'l' : ''}${r.q === false && c.k === 'name' ? ' nq' : ''}">${html}</td>`;
    }).join('')}</tr>`).join('');
    const totals = opts.totals || (opts.total ? [opts.total] : []);
    const foot = totals.map(tt => `<tr class="tot">${cols.map(c => { const v = c.get ? c.get(tt) : tt[c.k]; return `<td class="${c.l ? 'l' : ''}">${c.k === cols[0].k ? esc(tt._label || 'Total') : (c.totHtml ? c.totHtml(tt) : c.html && tt._html ? c.html(tt) : c.fmt ? c.fmt(v) : F.str(v))}</td>`; }).join('')}</tr>`).join('');
    const el = document.getElementById(id);
    if (el) el.innerHTML = `<table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td class="l" colspan="${cols.length}"><span class="empty">No rows match.</span></td></tr>`}${foot}</tbody></table>`;
  };
  setTimeout(() => {
    const el = document.getElementById(id); if (!el) return;
    render();
    if (!opts.nosort) el.onclick = e => {
      const th = e.target.closest('th'); if (!th) return;
      const k = th.dataset.k, c = cols.find(x => x.k === k);
      if (st.k === k) st.asc = !st.asc; else { st.k = k; st.asc = c?.asc ?? (c?.l ? true : false); }
      render();
    };
  });
  return `<div class="tbl-wrap" id="${id}"></div>`;
}

/* ---------- column sets ---------- */
const nameCol = { k: 'name', label: 'Player', l: true, html: r => plink(r.i), get: r => r.name };
const C = {
  G: { k: 'G', label: 'G', fmt: F.int, tip: 'Games with tracked pitches' },
  PA: { k: 'PA', label: 'PA', fmt: F.int }, AB: { k: 'AB', label: 'AB', fmt: F.int }, H: { k: 'H', label: 'H', fmt: F.int },
  '2B': { k: '2B', label: '2B', fmt: F.int }, '3B': { k: '3B', label: '3B', fmt: F.int }, HR: { k: 'HR', label: 'HR', fmt: F.int },
  BB: { k: 'BB', label: 'BB', fmt: F.int }, K: { k: 'K', label: 'SO', fmt: F.int }, HBP: { k: 'HBP', label: 'HBP', fmt: F.int },
  avg: { k: 'avg', label: 'AVG', fmt: F.avg }, obp: { k: 'obp', label: 'OBP', fmt: F.avg }, slg: { k: 'slg', label: 'SLG', fmt: F.avg },
  ops: { k: 'ops', label: 'OPS', fmt: F.avg }, iso: { k: 'iso', label: 'ISO', fmt: F.avg }, babip: { k: 'babip', label: 'BABIP', fmt: F.avg },
  hitPlus: { k: 'hitPlus', label: 'Hit+', fmt: v => (v == null ? '—' : Math.round(v)), tip: 'Baseball America\'s Hit+: contact, EV90, chase, barrel and xwOBA on contact by pitch type, scaled to all D1 hitters in the TruMedia pull. 100 = D1 average; every 10 points = 1 standard deviation.' },
  woba: { k: 'woba', label: 'wOBA', fmt: F.avg }, xwoba: { k: 'xwoba', label: 'xwOBA', fmt: F.avg, tip: 'Expected wOBA from exit velocity and launch angle' },
  xba: { k: 'xba', label: 'xBA', fmt: F.avg }, xslg: { k: 'xslg', label: 'xSLG', fmt: F.avg },
  wobaDiff: { k: 'wobaDiff', label: 'wOBA−xwOBA', fmt: v => v == null ? '—' : (v >= 0 ? '+' : '−') + F.avg(Math.abs(v)) },
  kPct: { k: 'kPct', label: 'K%', fmt: F.pct }, bbPct: { k: 'bbPct', label: 'BB%', fmt: F.pct }, kbb: { k: 'kbb', label: 'K−BB%', fmt: F.pct },
  bbe: { k: 'bbe', label: 'BBE', fmt: F.int, tip: 'Tracked batted-ball events (no bunts)' },
  avgEV: { k: 'avgEV', label: 'Avg EV', fmt: F.f1 }, maxEV: { k: 'maxEV', label: 'Max EV', fmt: F.f1 }, ev90: { k: 'ev90', label: 'EV90', fmt: F.f1, tip: '90th-percentile exit velocity' },
  avgLA: { k: 'avgLA', label: 'LA', fmt: F.f1, tip: 'Average launch angle' }, ssPct: { k: 'ssPct', label: 'Sweet Spot%', fmt: F.pct, tip: 'Launch angle 8°–32°' },
  brlPct: { k: 'brlPct', label: 'Barrel%', fmt: F.pct }, brl: { k: 'brl', label: 'Barrels', fmt: F.int }, hhPct: { k: 'hhPct', label: 'Hard Hit%', fmt: F.pct, tip: 'Exit velocity 95+ mph' },
  gbPct: { k: 'gbPct', label: 'GB%', fmt: F.pct }, ldPct: { k: 'ldPct', label: 'LD%', fmt: F.pct }, fbPct: { k: 'fbPct', label: 'FB%', fmt: F.pct }, puPct: { k: 'puPct', label: 'PU%', fmt: F.pct },
  pullPct: { k: 'pullPct', label: 'Pull%', fmt: F.pct }, centPct: { k: 'centPct', label: 'Straight%', fmt: F.pct }, oppoPct: { k: 'oppoPct', label: 'Oppo%', fmt: F.pct },
  pullAir: { k: 'pullAir', label: 'Pulled Air%', fmt: F.pct, tip: 'Share of batted balls pulled in the air (launch angle 10°+): the best batted-ball predictor of power' },
  pullFB: { k: 'pullFB', label: 'Pulled FB%', fmt: F.pct, tip: 'Share of batted balls that are pulled fly balls (25°–50°)' },
  stuffP: { k: 'stuffP', label: 'Stuff+', html: r => plusBadge(r.stuffP), get: r => r.stuffP, tip: 'Pitch quality from its flight alone (see Glossary). 100 = average pitch in our data' },
  locP: { k: 'locP', label: 'Location+', html: r => plusBadge(r.locP), get: r => r.locP, tip: 'Quality of his spots for the count (see Glossary). 100 = average' },
  pitchP: { k: 'pitchP', label: 'Pitching+', html: r => plusBadge(r.pitchP), get: r => r.pitchP, tip: 'Stuff and location together (see Glossary). 100 = average' },
  vaax: { k: 'vaax', label: 'FB VAA vs x', fmt: v => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}°`), tip: 'Four-seam approach angle compared with what is expected at the same plate height. + = flatter than expected, which plays up at the top of the zone' },
  pitches: { k: 'pitches', label: 'Pitches', fmt: F.int },
  swing: { k: 'swing', label: 'Swing%', fmt: F.pct }, zone: { k: 'zone', label: 'Zone%', fmt: F.pct }, zswing: { k: 'zswing', label: 'Z-Swing%', fmt: F.pct },
  chase: { k: 'chase', label: 'Chase%', fmt: F.pct, tip: 'Swings at pitches outside the zone' }, whiff: { k: 'whiff', label: 'Whiff%', fmt: F.pct, tip: 'Misses per swing' },
  zcontact: { k: 'zcontact', label: 'Z-Contact%', fmt: F.pct }, contact: { k: 'contact', label: 'Contact%', fmt: F.pct },
  rv: { k: 'rv', label: 'Run Value', fmt: v => fmtRV(v), tip: 'Runs added by the hitter across every pitch seen, from the count-and-base-out run value matrix (+ = good for the hitter)' },
  rvP: { k: 'rvP', label: 'Run Value', get: r => (r.rv == null ? null : -r.rv), fmt: v => fmtRV(v), tip: 'Runs saved by the pitcher across every pitch thrown, from the count-and-base-out run value matrix (+ = good for the pitcher)' },
  rvSwing: { k: 'rvSwing', label: 'Swing RV', fmt: v => fmtRV(v), tip: 'Swing runs: run value of every pitch he swung at (Baseball Savant Swing/Take)' },
  rvTake: { k: 'rvTake', label: 'Take RV', fmt: v => fmtRV(v), tip: 'Take runs: run value of every pitch he took (Baseball Savant Swing/Take)' },
  rv100: { k: 'rv100', label: 'RV/100', fmt: v => fmtRV(v, 2), tip: 'Swing/take run value per 100 pitches seen' },
  rvGrade: { k: 'rvGrade', label: 'Swing/Take', fmt: v => (v == null ? '—' : Math.round(v)), tip: 'Swing/Take grade on the 20-80 scale from run value per 100 pitches: 50 = average hitter in this season\'s data, 60 = one SD better' },
  fpSwing: { k: 'fpSwing', label: '1st-Pitch Swing%', fmt: F.pct }, fpStrike: { k: 'fpStrike', label: 'F-Strike%', fmt: F.pct }, csw: { k: 'csw', label: 'CSW%', fmt: F.pct, tip: 'Called strikes + whiffs per pitch' },
  batSpd: { k: 'batSpd', label: 'Bat Speed', fmt: F.f1, tip: 'Average of tracked swings between 50 and 95 mph' }, maxBat: { k: 'maxBat', label: 'Max Bat Spd', fmt: F.f1 },
  ip: { k: 'outs', label: 'IP', fmt: F.ip, tip: 'From TrackMan outs; approximate' }, runs: { k: 'runs', label: 'R', fmt: F.int, tip: 'Runs scored on plays (not earned runs)' },
  fbVelo: { k: 'fbVelo', label: 'FB Velo', fmt: F.f1, tip: 'Average four-seam + sinker velocity' }, fbMax: { k: 'fbMax', label: 'FB Max', fmt: F.f1 },
  fbSpin: { k: 'fbSpin', label: 'FB Spin', fmt: F.int }, fbIVB: { k: 'fbIVB', label: 'FB IVB', fmt: F.f1 }, ext: { k: 'ext', label: 'Ext.', fmt: F.f1 },
  maxDist: { k: 'maxDist', label: 'Max Dist', fmt: F.int },
  k2win: { k: 'k2win', label: '2K Win%', fmt: F.pct, tip: 'Plate appearances that reached two strikes and did not end in a strikeout' },
  swingsTracked: { k: 'swingsTracked', label: 'Swings', fmt: F.int, tip: 'Swings with bat tracking (50–95 mph)' },
  batTop: { k: 'batTop', label: 'Top-10% Bat Spd', fmt: F.f1, tip: 'Average of the fastest 10% of tracked swings' },
  fastPct: { k: 'fastPct', label: 'Fast-Swing%', fmt: F.pct, tip: 'Share of tracked swings at 75+ mph' },
  attackAngle: { k: 'attackAngle', label: 'Attack Angle', fmt: F.f1, tip: 'Average vertical attack angle at contact (°)' },
  idealAA: { k: 'idealAA', label: 'Ideal AA%', fmt: F.pct, tip: 'Swings with an attack angle of 5°–20°' },
  attackDir: { k: 'attackDir', label: 'Attack Dir.', fmt: v => v == null ? '—' : `${Math.abs(v).toFixed(1)}° ${v >= 0 ? 'pull' : 'oppo'}`, tip: 'Average horizontal attack angle, toward the pull or opposite field' },
  sqPct: { k: 'sqPct', label: 'Squared-Up%', fmt: F.pct, tip: 'Contact reaching 80%+ of the max exit velo possible from the bat and pitch speed' },
  blastPct: { k: 'blastPct', label: 'Blast%', fmt: F.pct, tip: 'Contact where squared-up % × 100 + bat speed ≥ 164' },
};
const cols = (...ks) => ks.map(k => C[k]);
function fmtRV(v, nd = 1) { if (v == null || !isFinite(v)) return '—'; const x = +v.toFixed(nd); return (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(nd); }
const HIT_VIEWS = {
  standard: ['Standard', cols('G', 'PA', 'AB', 'H', '2B', '3B', 'HR', 'BB', 'K', 'HBP', 'avg', 'obp', 'slg', 'ops', 'iso', 'babip', 'woba', 'hitPlus')],
  statcast: ['Batted Ball', cols('PA', 'hitPlus', 'bbe', 'avgEV', 'ev90', 'maxEV', 'avgLA', 'ssPct', 'brl', 'brlPct', 'hhPct', 'pullPct', 'pullAir', 'xba', 'xslg', 'woba', 'xwoba', 'wobaDiff', 'batSpd', 'maxBat')],
  discipline: ['Plate Discipline', cols('PA', 'pitches', 'kPct', 'bbPct', 'k2win', 'swing', 'zswing', 'chase', 'whiff', 'zcontact', 'contact', 'fpSwing', 'rv', 'rvSwing', 'rvTake', 'rv100', 'rvGrade')],
  profile: ['Batted-Ball Profile', cols('bbe', 'gbPct', 'ldPct', 'fbPct', 'puPct', 'pullPct', 'centPct', 'oppoPct', 'maxDist')],
  bat: ['Bat Tracking', cols('swingsTracked', 'batSpd', 'batTop', 'maxBat', 'fastPct', 'attackAngle', 'idealAA', 'attackDir', 'sqPct', 'blastPct', 'avgEV', 'hhPct')],
};
const PIT_VIEWS = {
  standard: ['Standard', cols('G', 'ip', 'PA', 'pitches', 'H', 'HR', 'BB', 'K', 'HBP', 'runs', 'avg', 'obp', 'slg', 'woba', 'kPct', 'bbPct', 'kbb')],
  statcast: ['Contact Allowed', cols('PA', 'bbe', 'avgEV', 'maxEV', 'avgLA', 'brlPct', 'hhPct', 'gbPct', 'xba', 'xslg', 'woba', 'xwoba', 'wobaDiff')],
  stuff: ['Stuff & Command', cols('pitches', 'stuffP', 'locP', 'pitchP', 'fbVelo', 'fbMax', 'fbSpin', 'fbIVB', 'vaax', 'ext', 'zone', 'chase', 'whiff', 'csw', 'fpStrike', 'kPct', 'bbPct', 'rvP')],
};
const HIT_PCT = [
  ['Hit+', 'hitPlus', 1, v => Math.round(v)], ['xwOBA', 'xwoba', 1, F.avg], ['xBA', 'xba', 1, F.avg], ['xSLG', 'xslg', 1, F.avg], ['Avg Exit Velo', 'avgEV', 1, F.f1], ['Max Exit Velo', 'maxEV', 1, F.f1],
  ['Barrel %', 'brlPct', 1, F.pct], ['Hard-Hit %', 'hhPct', 1, F.pct], ['Sweet-Spot %', 'ssPct', 1, F.pct], ['Bat Speed', 'batSpd', 1, F.f1],
  ['Chase %', 'chase', -1, F.pct], ['Whiff %', 'whiff', -1, F.pct], ['K %', 'kPct', -1, F.pct], ['BB %', 'bbPct', 1, F.pct],
  ['Swing/Take RV', 'rv100', 1, v => fmtRV(v, 2)],
];
const PIT_PCT = [
  ['Stuff+', 'stuffP', 1, v => Math.round(v)], ['Location+', 'locP', 1, v => Math.round(v)], ['Pitching+', 'pitchP', 1, v => Math.round(v)],
  ['xwOBA', 'xwoba', -1, F.avg], ['xBA', 'xba', -1, F.avg], ['Fastball Velo', 'fbVelo', 1, F.f1], ['Avg Exit Velo', 'avgEV', -1, F.f1],
  ['Chase %', 'chase', 1, F.pct], ['Whiff %', 'whiff', 1, F.pct], ['K %', 'kPct', 1, F.pct], ['BB %', 'bbPct', -1, F.pct],
  ['Barrel %', 'brlPct', -1, F.pct], ['Hard-Hit %', 'hhPct', -1, F.pct], ['GB %', 'gbPct', 1, F.pct], ['Extension', 'ext', 1, F.f1], ['Fastball Spin', 'fbSpin', 1, F.int],
];

function pctBars(defs, me, pool, alt) {
  const rows = defs.map(([lab, k, dir, fmt]) => {
    const v = me[k];
    const altVals = alt && alt.values(k);
    const useAlt = altVals && altVals.length;
    const p = percentile(v, useAlt ? altVals : pool.map(o => o[k]), dir);
    const tag = alt && !useAlt ? ' <span class="muted small" title="Not available from TruMedia, ranked against BC">BC</span>' : '';
    if (p == null) return `<div class="pct-row na"><span class="lab">${lab}${tag}</span><div class="pct-track"></div><span class="val">—</span></div>`;
    const col = pctColor(p);
    return `<div class="pct-row${me.q ? '' : ' nq'}" title="${esc(lab)}: ${esc(fmt(v))} — ${p}th percentile among ${useAlt ? 'qualified Power 4 players' : 'qualified BC players'}">
      <span class="lab">${lab}${tag}</span>
      <div class="pct-track"><span class="pct-tick" style="left:50%"></span><span class="pct-fill" style="width:${p}%;background:${col}"></span><span class="pct-bub" style="left:${p}%;background:${col}">${p}</span></div>
      <span class="val">${fmt(v)}</span></div>`;
  }).join('');
  return `<div class="pct-scale"><div></div><div><span>Poor</span><span>Average</span><span>Great</span></div><div></div></div><div class="pct-list">${rows}</div>`;
}

/* ---------- SVG charts ---------- */
function svg(w, h, inner, label) { return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">${inner}</svg>`; }
const RES_COLOR = { '1B': '#2f8f5b', '2B': '#2e5fb4', '3B': '#8a4fc9', HR: '#d1293d', OUT: '#9a9496' };
function resGroup(r) { return ['1B', '2B', '3B', 'HR'].includes(r) ? r : 'OUT'; }

function sprayChart(rows, opts = {}) {
  const W = 420, H = 380, hx = 210, hy = 355, s = 0.78;
  const pt = (d, a) => [hx + s * d * Math.sin(a * Math.PI / 180), hy - s * d * Math.cos(a * Math.PI / 180)];
  const fence = []; for (let a = -45; a <= 45; a += 3) fence.push(pt(330 + 70 * Math.cos(a * 2 * Math.PI / 180), a));
  const dirt = []; for (let a = -45; a <= 45; a += 5) dirt.push(pt(150, a));
  let g = `<path class="field" d="M${hx},${hy} L${fence.map(p => p.map(n => n.toFixed(1)).join(',')).join(' L')} Z"/>`;
  g += `<path class="dirt" d="M${hx},${hy} L${dirt.map(p => p.map(n => n.toFixed(1)).join(',')).join(' L')} Z"/>`;
  const b1 = pt(90, 45), b2 = pt(127.3, 0), b3 = pt(90, -45);
  g += `<path class="ax" d="M${hx},${hy} L${b1.join(',')} L${b2.join(',')} L${b3.join(',')} Z"/>`;
  const bb = rows.filter(r => r.c === 'X' && r.dir != null && r.dist != null && r.ht !== 'BU');
  const mode = opts.color || 'result', many = bb.length > 250;
  const HT_COLOR = { GB: '#b07d1c', LD: '#d1293d', FB: '#2e5fb4', PU: '#8a4fc9', '': '#9a9496' };
  const evColor = ev => ev == null ? '#9a9496' : pctColor(Math.max(0, Math.min(100, (ev - 60) / 50 * 100)));
  const ordered = mode === 'result' ? [...bb].sort((a, b) => (resGroup(a.r) === 'OUT') - (resGroup(b.r) === 'OUT')).reverse() : mode === 'ev' ? [...bb].sort((a, b) => (a.ev ?? 0) - (b.ev ?? 0)) : bb;
  g += ordered.map(r => {
    const res = resGroup(r.r);
    // TrackMan's distance on grounders is where tracking stopped, so draw them at a set depth
    const grounder = r.ht === 'GB' || (r.ht === '' && r.la != null && r.la < 10);
    const evT = Math.max(0, Math.min(1, ((r.ev ?? 80) - 50) / 60));
    const dist = grounder ? Math.max(r.dist, res === 'OUT' ? 80 + evT * 75 : 145 + evT * 100) : r.dist;
    const [x, y] = pt(Math.min(dist, 460), Math.max(-50, Math.min(50, r.dir)));
    const fill = mode === 'ev' ? evColor(r.ev) : mode === 'ht' ? HT_COLOR[r.ht || ''] : RES_COLOR[res];
    const rad = (many ? 0.75 : 1) * (mode === 'result' && res === 'OUT' ? 3.2 : 4);
    const op = mode === 'result' && res === 'OUT' ? .5 : .85;
    const who = opts.showBatter ? `${esc(niceName(pname(r.h)))} · ` : '';
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rad}" fill="${fill}" fill-opacity="${op}"><title>${who}${esc(RES_NAME[r.r] || r.r)} · ${F.f1(r.ev)} mph, ${F.f1(r.la)}°, ${F.int(r.dist)} ft · ${esc(fmtDate(r.d))} vs ${esc(niceName(pname(r.p)))}</title></circle>`;
  }).join('');
  let leg;
  if (mode === 'ev') leg = `<div class="legend"><span>Exit velo</span><span style="display:inline-flex;align-items:center;gap:6px">60<i style="width:120px;height:9px;border-radius:5px;background:linear-gradient(90deg,${evColor(60)},${evColor(85)},${evColor(110)})"></i>110+ mph</span><span>${bb.length} batted balls</span></div>`;
  else if (mode === 'ht') leg = `<div class="legend">${['GB', 'LD', 'FB', 'PU'].map(k => `<span><i style="background:${HT_COLOR[k]}"></i>${HT_NAME[k]}</span>`).join('')}<span>${bb.length} batted balls</span></div>`;
  else leg = `<div class="legend">${['1B', '2B', '3B', 'HR', 'OUT'].map(k => `<span><i style="background:${RES_COLOR[k]}"></i>${k === 'OUT' ? 'Out / other' : RES_NAME[k]}</span>`).join('')}<span>${bb.length} batted balls</span></div>`;
  return svg(W, H, g, 'Spray chart') + leg;
}

function zoneChart(rows, metric, side) {
  const W = 300, H = 330, x0 = 150, sx = 72, zy = v => 300 - (v - 0.6) * 72;
  const X = v => x0 + v * sx;
  const zs = {};
  // mirrored left/right = catcher's view
  for (const r of rows) { const z = r.px == null ? null : zone13(-r.px, r.pz); if (z == null) continue; (zs[z] = zs[z] || []).push(r); }
  const val = list => {
    if (!list || !list.length) return null;
    const st = stats(list);
    switch (metric) {
      case 'pitches': return list.length;
      case 'swing': return st.swing; case 'whiff': return st.whiff;
      case 'xwoba': return st.PA >= 2 ? st.xwoba : null;
      case 'ev': return st.avgEV; case 'ba': return st.AB >= 2 ? st.avg : null;
      case 'dmg': { const b = list.filter(isDmgBall); return b.length >= 2 ? mean(b.map(r => r.xw)) : null; }
    }
  };
  const fmt = { pitches: F.int, swing: F.pct, whiff: F.pct, xwoba: F.avg, ev: F.f1, ba: F.avg, dmg: F.avg }[metric];
  const vals = {}; for (const z of [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14]) vals[z] = val(zs[z]);
  const nums = Object.values(vals).filter(v => v != null);
  const lo = Math.min(...nums), hi = Math.max(...nums);
  const color = v => {
    if (v == null) return 'var(--surface-2)';
    const t = hi > lo ? (v - lo) / (hi - lo) : .5;
    return pctColor(Math.round((side === 'pit' && metric !== 'pitches' && metric !== 'swing' && metric !== 'whiff' ? 1 - t : t) * 100));
  };
  const txt = (x, y, v) => v == null ? '' : `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="middle" style="fill:#fff;font-weight:700;font-size:12px;paint-order:stroke;stroke:rgba(0,0,0,.35);stroke-width:2px">${fmt(v)}</text>`;
  const ox0 = -1.55, ox1 = 1.55, oz0 = 0.85, oz1 = 4.15, mz = (ZB + ZT) / 2;
  let g = '';
  const quad = [[11, ox0, 0, mz, oz1], [12, 0, ox1, mz, oz1], [13, ox0, 0, oz0, mz], [14, 0, ox1, oz0, mz]];
  for (const [z, a, b, c, d] of quad) {
    g += `<rect x="${X(a)}" y="${zy(d)}" width="${X(b) - X(a)}" height="${zy(c) - zy(d)}" fill="${color(vals[z])}" stroke="var(--surface)" stroke-width="2"/>`;
    const tx = (X(a) + X(b)) / 2 + (z === 11 || z === 13 ? -32 : 32), ty = (zy(c) + zy(d)) / 2 + (z <= 12 ? -34 : 34);
    g += txt(tx, ty, vals[z]);
  }
  const cw = (2 * ZW) / 3, ch = (ZT - ZB) / 3;
  for (let i = 0; i < 9; i++) {
    const r = Math.floor(i / 3), c = i % 3, xa = -ZW + c * cw, zt = ZT - r * ch;
    g += `<rect x="${X(xa)}" y="${zy(zt)}" width="${X(xa + cw) - X(xa)}" height="${zy(zt - ch) - zy(zt)}" fill="${color(vals[i + 1])}" stroke="var(--surface)" stroke-width="2"/>`;
    g += txt(X(xa + cw / 2), zy(zt - ch / 2), vals[i + 1]);
  }
  g += `<rect class="zone" x="${X(-ZW)}" y="${zy(ZT)}" width="${X(ZW) - X(-ZW)}" height="${zy(ZB) - zy(ZT)}"/>`;
  g += `<path class="plate" d="M${X(-0.71)},${zy(0.62)} h${0.71 * 2 * sx} l-6,6 l${-(0.71 * 2 * sx - 12) / 2},6 l${-(0.71 * 2 * sx - 12) / 2},-6 Z"/>`;
  return svg(W, H, g, 'Strike zone chart, catcher\'s view');
}

// TrackMan PlateLocSide is positive toward the third-base side, so plotting it as-is gives the
// pitcher's view. catcher = true mirrors it.
function locationChart(rows, active, catcher = false) {
  const W = 300, H = 330, sgn = catcher ? -1 : 1, X = v => 150 + sgn * v * 60, Y = v => 310 - v * 60;
  let g = `<rect class="zone" x="${Math.min(X(-ZW), X(ZW))}" y="${Y(ZT)}" width="${Math.abs(X(ZW) - X(-ZW))}" height="${Y(ZB) - Y(ZT)}"/>`;
  for (let i = 1; i < 3; i++) {
    g += `<line class="grid" x1="${X(-ZW + i * 2 * ZW / 3)}" x2="${X(-ZW + i * 2 * ZW / 3)}" y1="${Y(ZT)}" y2="${Y(ZB)}"/>`;
    g += `<line class="grid" y1="${Y(ZB + i * (ZT - ZB) / 3)}" y2="${Y(ZB + i * (ZT - ZB) / 3)}" x1="${X(-ZW)}" x2="${X(ZW)}"/>`;
  }
  // home plate: pitcher's view = point away from the viewer (up); catcher's view = point toward the viewer (down)
  const pl = 150 - 0.71 * 60, pw = 1.42 * 60, py = Y(0.25);
  g += catcher
    ? `<path class="plate" d="M${pl},${py} h${pw} v6 l-${pw / 2},6 l-${pw / 2},-6 Z"/>`
    : `<path class="plate" d="M${pl},${py + 12} h${pw} v-6 l-${pw / 2},-6 l-${pw / 2},6 Z"/>`;
  const pts = rows.filter(r => r.px != null && r.pz != null && active.has(r.pt));
  g += pts.map(r => `<circle cx="${X(Math.max(-2.4, Math.min(2.4, r.px))).toFixed(1)}" cy="${Y(Math.max(-0.2, Math.min(5.2, r.pz))).toFixed(1)}" r="3" fill="${PT[r.pt].c}" fill-opacity=".55"><title>${PT[r.pt].n} ${F.f1(r.v)} mph · ${esc(CALL_NAME[r.c])}${r.r ? ' · ' + esc(RES_NAME[r.r]) : ''}</title></circle>`).join('');
  return svg(W, H, g, catcher ? 'Pitch locations, catcher\'s view' : 'Pitch locations, pitcher\'s view');
}

function movementChart(rows, active, opts = {}) {   // opts.season: season pitches -> show season averages instead of expected
  const W = 360, H = 360, m = 30, R = 28;
  const X = v => m + (v + R) / (2 * R) * (W - 2 * m), Y = v => H - m - (v + R) / (2 * R) * (H - 2 * m);
  let g = '';
  for (let v = -R + 8; v <= R; v += 10) { g += `<line class="grid" x1="${X(v)}" x2="${X(v)}" y1="${Y(-R)}" y2="${Y(R)}"/><line class="grid" y1="${Y(v)}" y2="${Y(v)}" x1="${X(-R)}" x2="${X(R)}"/>`; }
  g += `<line class="ax" x1="${X(0)}" x2="${X(0)}" y1="${Y(-R)}" y2="${Y(R)}"/><line class="ax" y1="${Y(0)}" y2="${Y(0)}" x1="${X(-R)}" x2="${X(R)}"/>`;
  for (const v of [-20, -10, 10, 20]) { g += `<text x="${X(v)}" y="${Y(0) + 13}" text-anchor="middle">${v}</text><text x="${X(0) - 5}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`; }
  g += `<text x="${W / 2}" y="${H - 6}" text-anchor="middle">Horizontal break (in) · pitcher's view</text>`;
  g += `<text x="10" y="${H / 2}" text-anchor="middle" transform="rotate(-90 10 ${H / 2})">Induced vertical break (in)</text>`;
  const pts = rows.filter(r => r.hb != null && r.ivb != null && active.has(r.pt));
  g += pts.map(r => `<circle cx="${X(Math.max(-R, Math.min(R, r.hb))).toFixed(1)}" cy="${Y(Math.max(-R, Math.min(R, r.ivb))).toFixed(1)}" r="2.6" fill="${PT[r.pt].c}" fill-opacity=".45"><title>${PT[r.pt].n} ${F.f1(r.v)} mph · IVB ${F.f1(r.ivb)} · HB ${F.f1(r.hb)}</title></circle>`).join('');
  const by = {}; pts.forEach(r => (by[r.pt] = by[r.pt] || []).push(r));
  const clampR = v => Math.max(-R, Math.min(R, v));
  for (const k in by) {
    const a = by[k], hx = mean(a.map(r => r.hb)), vy = mean(a.map(r => r.ivb)), xm = opts.season ? {} : xMove(a);
    const sa = opts.season ? opts.season.filter(r => r.pt === k && r.hb != null && r.ivb != null) : null;
    if (sa && sa.length >= 3) {   // season average: hollow ring, joined to tonight's average
      const sx = mean(sa.map(r => r.hb)), sy = mean(sa.map(r => r.ivb)), ex = X(clampR(sx)), ey = Y(clampR(sy));
      g += `<line x1="${ex.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${X(hx).toFixed(1)}" y2="${Y(vy).toFixed(1)}" stroke="${PT[k].c}" stroke-width="1.6" stroke-opacity=".7"/>`;
      g += `<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="7.5" fill="var(--surface)" fill-opacity=".6" stroke="${PT[k].c}" stroke-width="2.4" data-tip="${esc(`<b>${esc(PT[k].n)}: season average</b><br>IVB ${F.f1(sy)} · HB ${F.f1(sx)}<br><span class='muted'>${sa.length} pitches</span>`)}"/>`;
      a._season = { ivb: sy, hb: sx };
    }
    if (xm.xivb != null) {
      const ex = X(clampR(xm.xhb)), ey = Y(clampR(xm.xivb));
      g += `<line x1="${ex.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${X(hx).toFixed(1)}" y2="${Y(vy).toFixed(1)}" stroke="var(--surface)" stroke-width="4"/><line x1="${ex.toFixed(1)}" y1="${ey.toFixed(1)}" x2="${X(hx).toFixed(1)}" y2="${Y(vy).toFixed(1)}" stroke="${PT[k].c}" stroke-width="1.8" stroke-dasharray="3 3"/>`;
      g += `<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="7" fill="var(--surface)" fill-opacity=".55" stroke="var(--surface)" stroke-width="5"/>`;
      g += `<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="7" fill="none" stroke="${PT[k].c}" stroke-width="2.2" stroke-dasharray="3 2" data-tip="${esc(`<b>${esc(PT[k].n)}: expected</b><br>IVB ${F.f1(xm.xivb)} · HB ${F.f1(xm.xhb)}<br><span class='muted'>for this arm slot and velo</span>`)}"/>`;
    }
    g += `<circle cx="${X(hx)}" cy="${Y(vy)}" r="8" fill="${PT[k].c}" stroke="var(--surface)" stroke-width="2.5" data-tip="${esc(`<b>${esc(PT[k].n)} ${opts.season ? 'this game' : 'average'}</b><br>IVB ${F.f1(vy)} · HB ${F.f1(hx)}${xm.divb != null ? `<br>vs expected: IVB ${fmtD(xm.divb)} · HB ${fmtD(xm.dhb)} (arm side +)` : ''}${a._season ? `<br>vs season: IVB ${fmtD(vy - a._season.ivb)} · HB ${fmtD(hx - a._season.hb)}` : ''}`)}"/>`;
  }
  return svg(W, H, g, 'Pitch movement chart');
}

function releaseChart(rows, active) {
  const W = 360, H = 260, m = 30;
  const X = v => m + (v + 4) / 8 * (W - 2 * m), Y = v => H - m - (v - 2) / 6 * (H - 2 * m);
  let g = '';
  for (let v = -4; v <= 4; v += 1) g += `<line class="grid" x1="${X(v)}" x2="${X(v)}" y1="${Y(2)}" y2="${Y(8)}"/>${v % 2 === 0 ? `<text x="${X(v)}" y="${H - m + 14}" text-anchor="middle">${v}</text>` : ''}`;
  for (let v = 2; v <= 8; v += 1) g += `<line class="grid" y1="${Y(v)}" y2="${Y(v)}" x1="${X(-4)}" x2="${X(4)}"/><text x="${m - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
  g += `<line class="ax" x1="${X(0)}" x2="${X(0)}" y1="${Y(2)}" y2="${Y(8)}"/>`;
  g += `<text x="${W / 2}" y="${H - 2}" text-anchor="middle">Release side (ft) · pitcher's view</text>`;
  const pts = rows.filter(r => r.rsd != null && r.rh != null && active.has(r.pt));
  g += pts.map(r => `<circle cx="${X(Math.max(-4, Math.min(4, r.rsd))).toFixed(1)}" cy="${Y(Math.max(2, Math.min(8, r.rh))).toFixed(1)}" r="2.4" fill="${PT[r.pt].c}" fill-opacity=".45"><title>${PT[r.pt].n} · height ${F.f2(r.rh)} ft, side ${F.f2(r.rsd)} ft, ext ${F.f2(r.ext)} ft</title></circle>`).join('');
  return svg(W, H, g, 'Release point chart');
}

function evlaChart(rows) {
  const W = 380, H = 280, m = 34;
  const X = v => m + (v + 40) / 110 * (W - m - 12), Y = v => H - m - (v - 40) / 80 * (H - m - 12);
  let g = '';
  g += `<rect class="brl" x="${X(8)}" y="${Y(120)}" width="${X(32) - X(8)}" height="${Y(95) - Y(120)}"><title>95+ mph at 8°–32° launch angle</title></rect>`;
  for (let v = -40; v <= 70; v += 10) g += `<line class="grid" x1="${X(v)}" x2="${X(v)}" y1="${Y(40)}" y2="${Y(120)}"/>${v % 20 === 0 ? `<text x="${X(v)}" y="${H - m + 14}" text-anchor="middle">${v}°</text>` : ''}`;
  for (let v = 40; v <= 120; v += 10) g += `<line class="grid" y1="${Y(v)}" y2="${Y(v)}" x1="${X(-40)}" x2="${X(70)}"/>${v % 20 === 0 ? `<text x="${m - 5}" y="${Y(v) + 4}" text-anchor="end">${v}</text>` : ''}`;
  g += `<text x="${(W + m) / 2}" y="${H - 4}" text-anchor="middle">Launch angle</text><text x="10" y="${H / 2 - 10}" text-anchor="middle" transform="rotate(-90 10 ${H / 2 - 10})">Exit velo (mph)</text>`;
  const bb = rows.filter(r => r.c === 'X' && r.ev != null && r.la != null && r.ht !== 'BU');
  g += bb.map(r => { const res = resGroup(r.r); return `<circle cx="${X(Math.max(-40, Math.min(70, r.la))).toFixed(1)}" cy="${Y(Math.max(40, Math.min(120, r.ev))).toFixed(1)}" r="3.4" fill="${RES_COLOR[res]}" fill-opacity="${res === 'OUT' ? .5 : .9}"><title>${esc(RES_NAME[r.r] || '')} · ${F.f1(r.ev)} mph at ${F.f1(r.la)}°</title></circle>`; }).join('');
  return svg(W, H, g, 'Exit velocity vs launch angle');
}

function veloTrend(rows, games) {
  const byG = new Map();
  for (const r of rows) if (r.v != null) { const key = r.sid + ':' + r.g; if (!byG.has(key)) byG.set(key, { d: r.d, g: r.g, rows: [] }); byG.get(key).rows.push(r); }
  const gl = [...byG.values()].sort((a, b) => a.d.localeCompare(b.d) || a.g - b.g);
  if (gl.length < 2) return '<p class="empty">Velocity trends appear once a pitcher has two or more outings.</p>';
  const types = PT_ORDER.filter(k => rows.some(r => r.pt === k && r.v != null) && k !== 'UN');
  const series = types.map(k => ({ k, pts: gl.map((g, i) => { const v = g.rows.filter(r => r.pt === k).map(r => r.v); return v.length ? [i, mean(v)] : null; }).filter(Boolean) })).filter(s => s.pts.length);
  const all = series.flatMap(s => s.pts.map(p => p[1]));
  const lo = Math.floor(Math.min(...all) - 1), hi = Math.ceil(Math.max(...all) + 1);
  const W = 560, H = 230, m = 36;
  const X = i => m + (gl.length === 1 ? 0 : i / (gl.length - 1)) * (W - m - 14), Y = v => H - 28 - (v - lo) / (hi - lo) * (H - 46);
  let g = '';
  const step = Math.max(1, Math.round((hi - lo) / 5));
  for (let v = lo; v <= hi; v += step) g += `<line class="grid" x1="${m}" x2="${W - 14}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${m - 5}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
  const every = Math.max(1, Math.ceil(gl.length / 7));
  gl.forEach((x, i) => { if (i % every === 0 || i === gl.length - 1) g += `<text x="${X(i)}" y="${H - 8}" text-anchor="middle">${esc(fmtDate(x.d))}</text>`; });
  for (const s of series) {
    g += `<path d="M${s.pts.map(([i, v]) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' L')}" fill="none" stroke="${PT[s.k].c}" stroke-width="2"/>`;
    g += s.pts.map(([i, v]) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="3" fill="${PT[s.k].c}"><title>${PT[s.k].n} ${F.f1(v)} mph · ${esc(fmtDate(gl[i].d))}</title></circle>`).join('');
  }
  return `<div class="chart-box" style="max-width:760px">${svg(W, H, g, 'Velocity by outing')}</div>` + `<div class="legend">${series.map(s => `<span><i style="background:${PT[s.k].c}"></i>${PT[s.k].n}</span>`).join('')}</div>`;
}

function usageByCount(rows) {
  const buckets = [
    ['First pitch', r => r.b === 0 && r.s === 0], ['Pitcher ahead', r => r.s > r.b], ['Even', r => r.s === r.b && !(r.b === 0 && r.s === 0)],
    ['Batter ahead', r => r.b > r.s], ['Two strikes', r => r.s === 2],
  ];
  const sideBlock = (lab, side) => {
    const rs = rows.filter(r => r.bs === side); if (!rs.length) return '';
    return `<div><h3 style="margin-bottom:8px">vs ${lab}</h3><div class="usage">${buckets.map(([n, f]) => {
      const a = rs.filter(f); if (!a.length) return '';
      const segs = PT_ORDER.map(k => [k, a.filter(r => r.pt === k).length / a.length]).filter(x => x[1] > 0);
      return `<div class="usage-row"><span>${n}</span><div class="usage-bar">${segs.map(([k, v]) => `<span style="width:${(v * 100).toFixed(1)}%;background:${PT[k].c}" title="${PT[k].n} ${(v * 100).toFixed(0)}%"></span>`).join('')}</div><span class="muted num">${a.length}</span></div>`;
    }).join('')}</div></div>`;
  };
  return `<div class="grid2">${sideBlock('RHH', 'R')}${sideBlock('LHH', 'L')}</div>`;
}

function ptChips(id, types, active, onchange) {
  setTimeout(() => {
    const el = document.getElementById(id); if (!el) return;
    el.onclick = e => { const b = e.target.closest('.chip'); if (!b) return; const k = b.dataset.k; if (active.has(k)) active.delete(k); else active.add(k); onchange(); };
  });
  return `<div class="chips" id="${id}">${types.map(k => `<button type="button" class="chip ${active.has(k) ? '' : 'off'}" data-k="${k}" aria-pressed="${active.has(k)}">${ptDot(k)}${PT[k].n}</button>`).join('')}</div>`;
}

/* ---------- bat tracking charts ---------- */
function niceTicks(lo, hi, n = 5) {
  const span = hi - lo || 1, raw = span / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(st => span / st <= n + 1);
  const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}
const lastName = n => String(n).split(',')[0];
function placeLabels(items, W, H) {
  // items: {x, y, r, text}; tries right, left, above, below; skips if every spot collides
  const boxes = [], out = [];
  const hit = (a) => boxes.some(b => a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1) || a.x1 < 0 || a.x2 > W || a.y1 < 0 || a.y2 > H;
  for (const it of items) boxes.push({ x1: it.x - it.r, x2: it.x + it.r, y1: it.y - it.r, y2: it.y + it.r });
  for (const it of items) {
    const w = it.text.length * 6.2 + 2, h = 12;
    const spots = [[it.x + it.r + 3, it.y + 4, 'start'], [it.x - it.r - 3, it.y + 4, 'end'], [it.x, it.y - it.r - 4, 'middle'], [it.x, it.y + it.r + 12, 'middle']];
    for (const [lx, ly, anchor] of spots) {
      const x1 = anchor === 'start' ? lx : anchor === 'end' ? lx - w : lx - w / 2;
      const b = { x1, x2: x1 + w, y1: ly - 10, y2: ly - 10 + h };
      if (!hit(b)) { boxes.push(b); out.push(`<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" class="dlab">${esc(it.text)}</text>`); break; }
    }
  }
  return out.join('');
}
function scatterFrame(W, H, m, xs, ys, xTitle, yTitle, xFmt, yFmt) {
  let g = '';
  for (const v of ys.ticks) g += `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${ys.f(v)}" y2="${ys.f(v)}"/><text x="${m.l - 6}" y="${ys.f(v) + 4}" text-anchor="end">${yFmt(v)}</text>`;
  for (const v of xs.ticks) g += `<line class="grid" y1="${m.t}" y2="${H - m.b}" x1="${xs.f(v)}" x2="${xs.f(v)}"/><text x="${xs.f(v)}" y="${H - m.b + 15}" text-anchor="middle">${xFmt(v)}</text>`;
  g += `<text x="${(m.l + W - m.r) / 2}" y="${H - 4}" text-anchor="middle" class="ttl">${xTitle}</text>`;
  g += `<text x="12" y="${(m.t + H - m.b) / 2}" text-anchor="middle" class="ttl" transform="rotate(-90 12 ${(m.t + H - m.b) / 2})">${yTitle}</text>`;
  return g;
}
function scale(lo, hi, a, b, n) { const ticks = niceTicks(lo, hi, n); const L = Math.min(lo, ticks[0]), Hh = Math.max(hi, ticks[ticks.length - 1]); return { ticks, lo: L, hi: Hh, f: v => a + (v - L) / (Hh - L || 1) * (b - a) }; }

function batCharts(se, data) {
  const pl = data.filter(o => o.PA >= MIN_PA && o.swingsTracked > 0 && o.batSpd != null);
  if (pl.length < 2) return `<p class="empty">Charts appear once at least two hitters with ${MIN_PA}+ PA have tracked swings this season.</p>`;
  const team = stats(se.rows.filter(r => isBC(S.players[r.h]?.t)));

  // 1. Bat speed vs squared-up %
  const sq = pl.filter(o => o.sqPct != null);
  let c1 = '';
  if (sq.length >= 2) {
    const W = 560, H = 380, m = { l: 48, r: 18, t: 18, b: 40 };
    const xv = sq.map(o => o.batSpd), yv = sq.map(o => o.sqPct);
    const xs = scale(Math.min(...xv) - 1, Math.max(...xv) + 1, m.l, W - m.r, 6);
    const ys = scale(Math.max(0, Math.min(...yv) - .05), Math.min(1, Math.max(...yv) + .05), H - m.b, m.t, 5);
    const maxSw = Math.max(...sq.map(o => o.swingsTracked));
    let g = scatterFrame(W, H, m, xs, ys, 'Average bat speed (mph)', 'Squared-up % (per contact)', v => v, v => Math.round(v * 100) + '%');
    const tx = xs.f(team.batSpd), ty = ys.f(team.sqPct);
    g += `<line class="avgline" x1="${tx}" x2="${tx}" y1="${m.t}" y2="${H - m.b}"/><line class="avgline" x1="${m.l}" x2="${W - m.r}" y1="${ty}" y2="${ty}"/>`;
    g += `<text x="${W - m.r - 4}" y="${m.t + 12}" text-anchor="end" class="qlab">Fast &amp; square</text><text x="${m.l + 4}" y="${m.t + 12}" class="qlab">Square, slower bat</text>`;
    g += `<text x="${W - m.r - 4}" y="${H - m.b - 6}" text-anchor="end" class="qlab">Fast, not square</text><text x="${m.l + 4}" y="${H - m.b - 6}" class="qlab">Slower, not square</text>`;
    const items = sq.map(o => ({ o, x: xs.f(o.batSpd), y: ys.f(o.sqPct), r: 4 + 6 * Math.sqrt(o.swingsTracked / maxSw), text: lastName(o.name) }));
    g += items.map(it => `<circle cx="${it.x.toFixed(1)}" cy="${it.y.toFixed(1)}" r="${it.r.toFixed(1)}" class="dot" data-tip="${esc(`<b>${esc(niceName(it.o.name))}</b><br>Bat speed ${F.f1(it.o.batSpd)} mph<br>Squared-up ${F.pct(it.o.sqPct)}%<br>Blast ${F.pct(it.o.blastPct)}%<br>${it.o.swingsTracked} tracked swings`)}"/>`).join('');
    g += placeLabels(items, W, H);
    c1 = `<div class="panel"><div class="panel-h"><h2>Bat speed vs. squared-up</h2><span class="note">Dashed lines = BC average · dot size = tracked swings</span></div>${svg(W, H, g, 'Bat speed versus squared-up rate')}</div>`;
  }

  // 2. Swing path: attack angle vs attack direction
  const sp = pl.filter(o => o.attackAngle != null && o.attackDir != null);
  let c2 = '';
  if (sp.length >= 2) {
    const W = 560, H = 380, m = { l: 48, r: 18, t: 18, b: 40 };
    const xv = sp.map(o => o.attackDir), yv = sp.map(o => o.attackAngle);
    const xr = Math.max(8, ...xv.map(Math.abs)) + 2;
    const xs = scale(-xr, xr, m.l, W - m.r, 6);
    const ys = scale(Math.min(0, ...yv) - 2, Math.max(24, ...yv) + 2, H - m.b, m.t, 6);
    let g = `<rect x="${m.l}" y="${ys.f(20)}" width="${W - m.r - m.l}" height="${ys.f(5) - ys.f(20)}" class="band"/><text x="${m.l + 6}" y="${ys.f(5) - 6}" class="qlab">Ideal attack angle 5°–20°</text>`;
    g += scatterFrame(W, H, m, xs, ys, '← Opposite field · Attack direction (°) · Pull side →', 'Attack angle (°)', v => Math.abs(v), v => v + '°');
    g += `<line class="avgline" x1="${xs.f(0)}" x2="${xs.f(0)}" y1="${m.t}" y2="${H - m.b}"/>`;
    const items = sp.map(o => ({ o, x: xs.f(o.attackDir), y: ys.f(o.attackAngle), r: 6, text: lastName(o.name) }));
    g += items.map(it => `<circle cx="${it.x.toFixed(1)}" cy="${it.y.toFixed(1)}" r="${it.r}" class="dot" data-tip="${esc(`<b>${esc(niceName(it.o.name))}</b><br>Attack angle ${F.f1(it.o.attackAngle)}°<br>Ideal AA ${F.pct(it.o.idealAA)}%<br>Attack direction ${Math.abs(it.o.attackDir).toFixed(1)}° ${it.o.attackDir >= 0 ? 'pull' : 'oppo'}`)}"/>`).join('');
    g += placeLabels(items, W, H);
    c2 = `<div class="panel"><div class="panel-h"><h2>Swing path</h2><span class="note">Average attack angle and direction at contact</span></div>${svg(W, H, g, 'Attack angle versus attack direction')}</div>`;
  }

  // 3. Bat speed distribution by hitter
  const rowsP = [...pl].sort((a, b) => b.batSpd - a.batSpd);
  const swings = new Map(rowsP.map(o => [o.i, (se.byH.get(o.i) || []).filter(r => r.bat != null && r.bat >= 50 && r.bat <= 95 && r.sw).map(r => r.bat)]));
  const allSw = [...swings.values()].flat();
  const W = 1100, rowH = 26, m = { l: 150, r: 24, t: 10, b: 36 }, H = m.t + rowsP.length * rowH + m.b;
  const xs = scale(Math.floor(Math.min(...allSw)), Math.ceil(Math.max(...allSw)), m.l, W - m.r, 8);
  let g = '';
  for (const v of xs.ticks) g += `<line class="grid" x1="${xs.f(v)}" x2="${xs.f(v)}" y1="${m.t}" y2="${H - m.b}"/><text x="${xs.f(v)}" y="${H - m.b + 15}" text-anchor="middle">${v}</text>`;
  g += `<line class="avgline" x1="${xs.f(team.batSpd)}" x2="${xs.f(team.batSpd)}" y1="${m.t}" y2="${H - m.b}"/>`;
  g += `<text x="${(m.l + W - m.r) / 2}" y="${H - 4}" text-anchor="middle" class="ttl">Bat speed (mph) · dashed line = BC average ${F.f1(team.batSpd)}</text>`;
  rowsP.forEach((o, k) => {
    const cy = m.t + k * rowH + rowH / 2;
    if (k % 2 === 0) g += `<rect x="${m.l}" y="${cy - rowH / 2}" width="${W - m.r - m.l}" height="${rowH}" class="stripe"/>`;
    g += `<text x="${m.l - 10}" y="${cy + 4}" text-anchor="end" class="rowlab">${esc(niceName(o.name))}</text>`;
    const sw = swings.get(o.i) || [];
    g += sw.map((v, n) => `<circle cx="${xs.f(v).toFixed(1)}" cy="${(cy + ((n * 7) % 11) - 5).toFixed(1)}" r="2.6" class="swing"/>`).join('');
    g += `<rect x="${(xs.f(o.batTop) - 1.5).toFixed(1)}" y="${cy - 9}" width="3" height="18" rx="1.5" class="topmark" data-tip="${esc(`<b>${esc(niceName(o.name))}</b><br>Top-10% bat speed ${F.f1(o.batTop)} mph`)}"/>`;
    g += `<rect x="${(xs.f(o.batSpd) - 6).toFixed(1)}" y="${cy - 6}" width="12" height="12" rx="2" transform="rotate(45 ${xs.f(o.batSpd).toFixed(1)} ${cy})" class="avgmark" data-tip="${esc(`<b>${esc(niceName(o.name))}</b><br>Average ${F.f1(o.batSpd)} mph · max ${F.f1(o.maxBat)}<br>Fast-swing ${F.pct(o.fastPct)}% · ${o.swingsTracked} swings`)}"/>`;
  });
  const c3 = `<div class="panel"><div class="panel-h"><h2>Bat speed by hitter</h2><span class="note">Each dot is one tracked swing (50–95 mph)</span></div>
    <div style="overflow-x:auto">${svg(W, H, g, 'Bat speed distribution by hitter').replace('class="chart"', 'class="chart" style="min-width:640px"')}</div>
    <div class="legend"><span><i class="lg-swing"></i>Swing</span><span><i class="lg-avg"></i>Average</span><span><i class="lg-top"></i>Top-10% average</span></div></div>`;
  return `<section class="grid2">${c1}${c2}</section>${c3}<p class="muted small" style="margin:0">Charts include hitters with ${MIN_PA}+ PA who have tracked swings and meet the Min PA filter above.</p>`;
}

/* ---------- bat tracking: single hitter ---------- */
function playerBatCharts(i, se) {
  const sw = (se.byH.get(i) || []).filter(r => r.bat != null && r.bat >= 50 && r.bat <= 95 && r.sw);
  const me = stats(se.byH.get(i) || []);
  if (me.PA < MIN_PA || !sw.length) return '';
  const team = stats(se.rows.filter(r => isBC(S.players[r.h]?.t)));
  const nm = esc(niceName(pname(i)));

  // 1. Bat speed distribution (2 mph bins)
  const lo = 50, hi = 95, bw = 2.5, nb = Math.ceil((hi - lo) / bw);
  const bins = Array(nb).fill(0); sw.forEach(r => bins[Math.min(nb - 1, Math.floor((r.bat - lo) / bw))]++);
  const first = bins.findIndex(v => v > 0), last = nb - 1 - [...bins].reverse().findIndex(v => v > 0);
  const b0 = Math.max(0, Math.min(first, Math.floor((team.batSpd - lo) / bw)) - 1), b1 = Math.min(nb - 1, Math.max(last, Math.floor((team.batSpd - lo) / bw)) + 1);
  {
    var W1 = 420, H1 = 340, m = { l: 36, r: 12, t: 26, b: 40 };
    const xA = lo + b0 * bw, xB = lo + (b1 + 1) * bw;
    const X = v => m.l + (v - xA) / (xB - xA) * (W1 - m.l - m.r);
    const ymax = Math.max(...bins), yt = niceTicks(0, ymax, 4), ytop = Math.max(ymax, yt[yt.length - 1]);
    const Y = v => H1 - m.b - v / ytop * (H1 - m.t - m.b);
    var g1 = '';
    for (const v of yt) g1 += `<line class="grid" x1="${m.l}" x2="${W1 - m.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
    for (let k = b0; k <= b1 + 1; k++) { const v = lo + k * bw; if (Number.isInteger(v) && v % 5 === 0) g1 += `<text x="${X(v)}" y="${H1 - m.b + 15}" text-anchor="middle">${v}</text>`; }
    for (let k = b0; k <= b1; k++) {
      if (!bins[k]) continue;
      const x0 = X(lo + k * bw) + 1, x1 = X(lo + (k + 1) * bw) - 1, y = Y(bins[k]), yb = Y(0), r = Math.min(4, (x1 - x0) / 2, yb - y);
      const fast = lo + k * bw >= 75;
      g1 += `<path class="${fast ? 'bar fast' : 'bar'}" d="M${x0},${yb} V${y + r} Q${x0},${y} ${x0 + r},${y} H${x1 - r} Q${x1},${y} ${x1},${y + r} V${yb} Z" data-tip="${esc(`<b>${(lo + k * bw).toFixed(1)}–${(lo + (k + 1) * bw).toFixed(1)} mph</b><br>${bins[k]} swing${bins[k] === 1 ? '' : 's'}`)}"/>`;
    }
    g1 += `<line class="avgline" x1="${X(team.batSpd)}" x2="${X(team.batSpd)}" y1="${m.t - 8}" y2="${H1 - m.b}"/><text x="${X(team.batSpd) + (me.batSpd >= team.batSpd ? -5 : 5)}" y="${m.t - 2}" text-anchor="${me.batSpd >= team.batSpd ? 'end' : 'start'}" class="qlab">BC ${F.f1(team.batSpd)}</text>`;
    g1 += `<line class="meline" x1="${X(me.batSpd)}" x2="${X(me.batSpd)}" y1="${m.t}" y2="${H1 - m.b}"/>`;
    g1 += `<rect x="${(X(me.batSpd) - 6).toFixed(1)}" y="${m.t - 6}" width="12" height="12" rx="2" transform="rotate(45 ${X(me.batSpd).toFixed(1)} ${m.t})" class="avgmark" data-tip="${esc(`<b>${nm}</b><br>Average ${F.f1(me.batSpd)} mph<br>Top-10% ${F.f1(me.batTop)} · max ${F.f1(me.maxBat)}`)}"/>`;
    g1 += `<text x="${(m.l + W1 - m.r) / 2}" y="${H1 - 4}" text-anchor="middle" class="ttl">Bat speed (mph)</text>`;
  }
  const c1 = `<div class="panel"><div class="panel-h"><h2>Bat speed</h2><span class="note">${sw.length} tracked swings · ${esc(se.label)}</span></div>${svg(W1, H1, g1, 'Bat speed distribution')}
    <div class="legend"><span><i class="lg-bar"></i>Swings</span><span><i class="lg-bar fast"></i>75+ mph (fast swing)</span><span><i class="lg-avg"></i>${nm} average</span><span><i class="lg-dash"></i>BC average</span></div></div>`;

  // 2. Swing path, one dot per swing
  const pts = sw.filter(r => r.vat != null && r.hat != null && r.bs).map(r => ({ r, x: r.bs === 'L' ? r.hat : -r.hat, y: r.vat }));
  let c2 = '';
  if (pts.length) {
    const W = 420, H = 340, m = { l: 44, r: 12, t: 18, b: 40 };
    const xr = Math.min(60, Math.max(20, ...pts.map(p => Math.abs(p.x)))) + 2;
    const ys = scale(Math.max(-30, Math.min(-5, ...pts.map(p => p.y))) - 2, Math.min(50, Math.max(30, ...pts.map(p => p.y))) + 2, H - m.b, m.t, 6);
    const xs = scale(-xr, xr, m.l, W - m.r, 6);
    const clampX = v => Math.max(-xr, Math.min(xr, v)), clampY = v => Math.max(ys.ticks[0], Math.min(ys.ticks[ys.ticks.length - 1], v));
    let g = `<rect x="${m.l}" y="${ys.f(20)}" width="${W - m.r - m.l}" height="${ys.f(5) - ys.f(20)}" class="band"/><text x="${m.l + 6}" y="${ys.f(5) - 6}" class="qlab">Ideal attack angle 5°–20°</text>`;
    g += scatterFrame(W, H, m, xs, ys, '← Oppo · Attack direction (°) · Pull →', 'Attack angle (°)', v => Math.abs(v), v => v + '°');
    g += `<line class="avgline" x1="${xs.f(0)}" x2="${xs.f(0)}" y1="${m.t}" y2="${H - m.b}"/>`;
    g += pts.map(p => `<circle cx="${xs.f(clampX(p.x)).toFixed(1)}" cy="${ys.f(clampY(p.y)).toFixed(1)}" r="4" class="${p.r.c === 'X' ? 'sdot inplay' : 'sdot'}" data-tip="${esc(`${esc(fmtDate(p.r.d))} · ${esc(PT[p.r.pt]?.n || '')}<br>Bat ${F.f1(p.r.bat)} mph · AA ${F.f1(p.y)}°<br>${Math.abs(p.x).toFixed(1)}° ${p.x >= 0 ? 'pull' : 'oppo'} · ${esc(p.r.r ? RES_NAME[p.r.r] : CALL_NAME[p.r.c])}`)}"/>`).join('');
    g += `<rect x="${(xs.f(me.attackDir) - 7).toFixed(1)}" y="${(ys.f(me.attackAngle) - 7).toFixed(1)}" width="14" height="14" rx="2" transform="rotate(45 ${xs.f(me.attackDir).toFixed(1)} ${ys.f(me.attackAngle).toFixed(1)})" class="avgmark" data-tip="${esc(`<b>${nm} average</b><br>Attack angle ${F.f1(me.attackAngle)}° · ideal ${F.pct(me.idealAA)}%<br>${Math.abs(me.attackDir).toFixed(1)}° ${me.attackDir >= 0 ? 'pull' : 'oppo'}`)}"/>`;
    c2 = `<div class="panel"><div class="panel-h"><h2>Swing path</h2><span class="note">One dot per tracked swing</span></div>${svg(W, H, g, 'Swing path')}
      <div class="legend"><span><i class="lg-in"></i>Ball in play</span><span><i class="lg-out"></i>Foul or miss</span><span><i class="lg-avg"></i>Average</span></div></div>`;
  }

  // 3. Bat speed vs squared-up %, one dot per tracked contact
  const con = sw.filter(r => r.c === 'X' && r.ev != null && r.v != null && r.ht !== 'BU').map(r => ({ r, x: r.bat, y: r.ev / (1.23 * r.bat + 0.23 * r.v) }));
  let c3 = '';
  if (con.length) {
    const W = 420, H = 340, m = { l: 44, r: 12, t: 18, b: 40 };
    const xs = scale(Math.min(...con.map(p => p.x)) - 1, Math.max(...con.map(p => p.x)) + 1, m.l, W - m.r, 6);
    const yLo = Math.max(0, Math.min(0.6, Math.floor(Math.min(...con.map(p => p.y)) * 10) / 10));
    const ys = scale(yLo, 1.1, H - m.b, m.t, 5);
    const cl = v => Math.max(ys.lo, Math.min(ys.hi, v));
    // blast region: squared-up% x 100 + bat speed >= 164  ->  y >= (164 - x) / 100
    const xA = xs.lo, xB = xs.hi;
    let g = `<path class="blast" d="M${xs.f(xA)},${ys.f(cl((164 - xA) / 100))} L${xs.f(xB)},${ys.f(cl((164 - xB) / 100))} L${xs.f(xB)},${ys.f(ys.hi)} L${xs.f(xA)},${ys.f(ys.hi)} Z"/>`;
    g += scatterFrame(W, H, m, xs, ys, 'Bat speed (mph)', 'Squared-up %', v => v, v => Math.round(v * 100) + '%');
    g += `<line class="avgline" x1="${m.l}" x2="${W - m.r}" y1="${ys.f(0.8)}" y2="${ys.f(0.8)}"/><text x="${W - m.r - 4}" y="${ys.f(0.8) + 14}" text-anchor="end" class="qlab">Squared up (80%)</text>`;
    g += `<text x="${W - m.r - 4}" y="${ys.f(ys.hi) + 14}" text-anchor="end" class="qlab">Blast zone</text>`;
    g += con.sort((a, b) => (resGroup(b.r.r) === 'OUT') - (resGroup(a.r.r) === 'OUT')).map(p => { const rg = resGroup(p.r.r); return `<circle cx="${xs.f(p.x).toFixed(1)}" cy="${ys.f(cl(p.y)).toFixed(1)}" r="${rg === 'OUT' ? 4 : 5}" fill="${RES_COLOR[rg]}" fill-opacity="${rg === 'OUT' ? .55 : .9}" class="cdot" data-tip="${esc(`${esc(fmtDate(p.r.d))} · ${esc(RES_NAME[p.r.r] || p.r.r)}<br>Bat ${F.f1(p.x)} mph · squared-up ${Math.round(p.y * 100)}%<br>${F.f1(p.r.ev)} mph EV at ${F.f1(p.r.la)}°`)}"/>`; }).join('');
    c3 = `<div class="panel"><div class="panel-h"><h2>Bat speed &amp; squared-up</h2><span class="note">One dot per tracked ball in play · squared-up ${F.pct(me.sqPct)}% · blast ${F.pct(me.blastPct)}%</span></div>${svg(W, H, g, 'Bat speed versus squared-up rate per contact')}
      <div class="legend">${['1B', '2B', '3B', 'HR', 'OUT'].map(k => `<span><i style="background:${RES_COLOR[k]}"></i>${k === 'OUT' ? 'Out / other' : RES_NAME[k]}</span>`).join('')}</div></div>`;
  }
  return `<section class="grid3 batgrid">${c1}${c2}${c3}</section>`;
}

/* ---------- pages ---------- */
// Same layout everywhere: Home / Hitting / Defense / Video / Profile tabs (top menu on desktop, bottom bar on phones);
// everything except Glossary lives under the Hitting tab. (BC pitching was removed from the site.)
const isApp = () => document.documentElement.classList.contains('standalone');
const SUBNAV = {
  hitting: [['hitting', 'Leaderboard'], ['scout', 'Scouting'], ['spray', 'Spray chart'], ['games', 'Games'], ['search', 'Pitch search'], ['ncaa', 'NCAA']],
  defense: [['defense', 'Defensive chart'], ['def-catch', 'Catching'], ['def-if', 'Infield defense'], ['def-of', 'Outfield defense']],
};
const SEC_OF = { hitting: 'hitting', spray: 'hitting', scout: 'hitting', defense: 'defense', 'def-catch': 'defense', 'def-if': 'defense', 'def-of': 'defense' };
function sectionFor(h) {   // which tab a page belongs to (null = Home / Video / Profile / Glossary)
  if (SEC_OF[h]) return SEC_OF[h];
  if (['games', 'search', 'ncaa'].includes(h) || h.startsWith('game-') || h.startsWith('ncaa-p-') || h.startsWith('scout-') || h.startsWith('pg-')) return 'hitting';
  return null;
}
function enterSection(sec, page) {   // a sub-tab was tapped: point shared pages at this side
  S.section = 'hitting'; ls.set('section', 'hitting');
}
function drawSubnav(h) {
  const el = $('#subnav'); if (!el) return;
  const page = h && h.startsWith('scout-') ? 'scout' : (h || 'home'), s0 = sectionFor(page), sec = s0 && SUBNAV[s0] && SUBNAV[s0].some(([k]) => k === page) ? s0 : null;
  if (!sec) { el.hidden = true; el.innerHTML = ''; return; }
  const items = SUBNAV[sec].filter(([k]) => k !== 'ncaa' || (S.meta.ncaa?.years || []).length);
  el.innerHTML = items.map(([k, l]) => `<a href="#${k}" data-sec="${sec}" data-page="${k}" class="${k === page ? 'on' : ''}">${l}</a>`).join('');
  el.hidden = false;
  const on = $('a.on', el); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
document.addEventListener('click', e => {
  const a = e.target.closest('#subnav a, #tabbar a, #nav a'); if (!a) return;
  const sec = a.dataset.sec || (a.dataset.tab === 'hitting' ? 'hitting' : null);
  if (sec) enterSection(sec, a.dataset.page || a.dataset.tab);
});

function setNav(r) {
  // bottom tab bar (home-screen app)
  const h = decodeURIComponent(location.hash.replace(/^#/, '')), me = ls.get('me', null);
  const mine = me && (h === 'player-' + me || (h.startsWith('pg-') && h.endsWith('-' + me)));
  const tab = h === 'profile' || mine ? 'profile' : !h || h === 'home' ? 'home' : h === 'video' ? 'video' : sectionFor(h) || r;
  $$('#tabbar a, #nav a').forEach(a => a.classList.toggle('on', a.dataset.tab ? a.dataset.tab === tab : a.dataset.nav === r));
}

/* ---------- Profile tab: a player picks their name once (saved on this device) ---------- */
// Position players: anyone with BC at-bats, plus roster players without data yet who aren't pitchers
const isHitter = p => p.bc && (p.hit.length > 0 || (p.ro && !/^[RL]HP$|^P$/i.test(p.pos || '')));
async function latestGameOf(i) {
  const p = S.players[i], key = p.k, order = id => S.meta.seasons.findIndex(s => s.id === id);
  const sids = p.hit.filter(id => order(id) >= 0).sort((a, b) => order(b) - order(a));
  for (const sid of sids) {
    const se = await loadSeason(sid); let best = null;
    for (const r of se.byH.get(i) || []) { const g = se.games[r.g]; if (!g || g.nt) continue; if (!best || g.d > best.g.d || (g.d === best.g.d && r.g > best.gi)) best = { g, gi: r.g }; }
    if (best) return { href: `#pg-${sid}-${best.gi}-hit-${key}`, label: `${fmtDate(best.g.d)} ${best.g.opp ? `${best.g.home ? 'vs' : '@'} ${teamName(best.g.opp)}` : 'Intrasquad'}` };
  }
  return null;
}
async function pageProfile() {
  const me = ls.get('me', null), coach = coachOf(me);
  if (coach && !S.ui.pickProfile) return pageCoach(coach.kind, coach.name);
  const i = me != null && !coach ? S.pidx.get(me) : null;
  if (i == null || S.ui.pickProfile) return profilePicker(coach || i != null ? me : null);
  await pagePlayer(me);
  setNav('');
  const latest = await latestGameOf(i);
  app.insertAdjacentHTML('afterbegin', `<div class="me-bar"><span class="me-tag">★ My profile</span>
    ${latest ? `<a class="btn" href="${esc(latest.href)}">Latest game: ${esc(latest.label)} ›</a>` : ''}
    ${await pushButton(me)}<button type="button" class="btn" id="me-change">Change</button></div>`);
  $('#me-change').onclick = () => { S.ui.pickProfile = true; route(); };
  bindPush(me);
}
function profilePicker(cur) {
  setNav('');
  const last = S.meta.seasons[S.meta.seasons.length - 1].id;
  const recent = p => p.ro || p.hit.includes(last);
  const list = S.players.filter(isHitter)
    .sort((a, b) => (recent(b) - recent(a)) || String(a.n).localeCompare(String(b.n)));
  const card = p => `<button type="button" class="me-pick${p.k === cur ? ' on' : ''}" data-k="${esc(p.k)}" data-s="${esc(niceName(p.n).toLowerCase())}">
      <span class="num">${p.num != null ? '#' + esc(p.num) : ''}</span><span class="who"><b>${esc(niceName(p.n))}</b><span class="role">${esc(p.pos || 'Hitter')}${recent(p) ? '' : ' · earlier seasons'}</span></span></button>`;
  app.innerHTML = `<div class="phead"><div><span class="eyebrow">Profile</span><h1>${cur ? 'Change your profile' : 'Who are you?'}</h1></div></div>
    <p class="muted" style="margin-top:0">Pick your name to save it as your profile. It's saved on this phone, so the Profile tab opens straight to your page.</p>
    ${['hit'].map(k => `<div class="me-coach"><span class="muted small">Coaches</span>${COACHES.filter(c => c.kind === k).map(c => `<button type="button" class="me-pick${cur === 'coach:' + c.id ? ' on' : ''}" data-k="coach:${c.id}" data-s="${esc(c.name.toLowerCase())}"><span class="num">★</span><span class="who"><b>${esc(c.name)}</b><span class="role">${COACH[k]}</span></span></button>`).join('')}</div>`).join('')}
    <span class="muted small">Players</span>
    <input type="search" class="me-q" id="me-q" placeholder="Search your name" autocomplete="off">
    <div class="me-list" id="me-list">${list.map(card).join('') || '<p class="empty">No BC players yet.</p>'}</div>
    ${cur ? `<div class="me-actions"><button type="button" class="btn" id="me-cancel">Keep current profile</button><button type="button" class="btn" id="me-clear">Remove my profile</button></div>` : ''}`;
  $('#me-q').oninput = e => { const q = e.target.value.trim().toLowerCase(); $$('#me-list .me-pick').forEach(b => b.hidden = q && !b.dataset.s.includes(q)); };
  $$('.me-pick').forEach(b => b.onclick = () => { ls.set('me', b.dataset.k); S.ui.pickProfile = false; checkNew().finally(() => { route(); window.scrollTo(0, 0); }); });
  if (cur) {
    $('#me-cancel').onclick = () => { S.ui.pickProfile = false; route(); };
    $('#me-clear').onclick = () => { try { localStorage.removeItem('bbs:me'); } catch { /* */ } S.ui.pickProfile = false; checkNew(); route(); };
  }
}

/* ---------- Coach dashboards (Profile tab → "I'm a coach") ---------- */
const COACH = { hit: 'Hitting coach' };
// Coaching staff on the Profile tab: each one opens the hitting dashboard
const COACHES = [
  { id: 'creegan', name: 'John Creegan', kind: 'hit' }, { id: 'antonelli', name: 'Matt Antonelli', kind: 'hit' },
  { id: 'housinger', name: 'Jack Housinger', kind: 'hit' }, { id: 'jaksa', name: 'Nick Jaksa', kind: 'hit' },
];
const coachOf = me => COACHES.find(c => me === 'coach:' + c.id) || null;
/* ---------- New coach posts for the player on this phone: Profile-tab badge + banner, and push notifications ----------
   The player picked on the Profile tab is "me". When the site opens (or comes back to the screen) it checks Supabase for
   a development focus or goals posted on his profile since he last looked; his Profile tab gets a red dot and his page a
   banner until he opens it. Push: the player turns on notifications on his profile; the phone's push subscription is
   saved in Supabase (push_subs, through push_subscribe), and the notify-note Edge Function sends a notification when a
   coach saves a note for him (see scripts/supabase-push.sql and supabase/functions/notify-note). */
const NOTE_KIND = { focus: 'development focus', goals: 'goals' };
const myPlayerKey = () => { const me = ls.get('me', null); return me && !coachOf(me) && S.pidx.has(me) ? me : null; };
const isMine = h => { const k = myPlayerKey(); return !!k && (h === 'profile' && !S.ui.pickProfile || h === 'player-' + k); };
S.newPosts = [];
async function checkNew() {
  const k = myPlayerKey(); S.newPosts = [];
  if (k && SB.cfg) try {
    const rows = await sbNotes(`kind=in.(focus,goals)&subject=eq.${encodeURIComponent(k)}&select=kind,by_name,created_at&order=created_at.desc&limit=10`);
    let seen = ls.get('seen:' + k, null);
    if (!seen) { seen = rows[0]?.created_at || new Date().toISOString(); ls.set('seen:' + k, seen); }   // first time on this phone: nothing is "new"
    S.newPosts = rows.filter(r => new Date(r.created_at) > new Date(seen));
    if (S.newPosts.length) { if (S.focusC) delete S.focusC[k]; if (S.goalsC) delete S.goalsC[k]; }
  } catch (err) { console.warn('new posts:', err.message); }
  markNew();
  return S.newPosts.length;
}
function markNew() {
  const n = S.newPosts.length;
  $$('#tabbar a[data-tab="profile"], #nav a[data-tab="profile"]').forEach(a => a.classList.toggle('has-new', n > 0));
  try { if (n && navigator.setAppBadge) navigator.setAppBadge(n).catch(() => {}); else if (!n && navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {}); } catch { /* not supported */ }
}
function showNewBanner(h) {
  if (!isMine(h) || !S.newPosts.length) return;
  const k = myPlayerKey(), posts = S.newPosts, kinds = [...new Set(posts.map(r => r.kind))];
  const who = [...new Set(posts.map(r => r.by_name).filter(Boolean))].join(' and ') || 'Your coaches';
  const when = new Date(posts[0].created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  app.insertAdjacentHTML('afterbegin', `<div class="new-banner"><span class="nb-dot"></span><div><b>New on your profile</b><span>${esc(who)} posted your ${esc(kinds.map(x => NOTE_KIND[x]).join(' and '))} · ${esc(when)}</span></div>
    <button type="button" class="btn" id="nb-go">Read it</button></div>`);
  $('#nb-go').onclick = () => { const el = $(kinds.includes('focus') ? '.focus' : '.gl-panel, .goals') || $('.focus'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  ls.set('seen:' + k, posts[0].created_at); S.newPosts = []; markNew();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !S.meta) return;
  checkNew().then(n => { if (n && isMine(decodeURIComponent(location.hash.replace(/^#/, '')))) route(); });
});

// push notifications
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64uBytes = s => { const b = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };
async function pushSub() { try { const reg = await navigator.serviceWorker.ready; return await reg.pushManager.getSubscription(); } catch { return null; } }
async function pushState(key) {
  if (!SB.cfg?.vapid) return 'none';
  if (!pushSupported()) return isIOS() && !isApp() ? 'ios-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && (await pushSub()) && ls.get('push:player', null) === key ? 'on' : 'off';
}
async function pushOn(key) {
  const perm = await Notification.requestPermission();   // must be the first thing after the tap (iPhone)
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'blocked' : 'Notifications were not allowed.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(SB.cfg.vapid) });
  const j = sub.toJSON();
  await sbRaw('/rest/v1/rpc/push_subscribe', { method: 'POST', body: JSON.stringify({ p_player: key, p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth }) });
  ls.set('push:player', key);
}
async function pushOff() {
  const sub = await pushSub();
  if (sub) { try { await sbRaw('/rest/v1/rpc/push_unsubscribe', { method: 'POST', body: JSON.stringify({ p_endpoint: sub.endpoint }) }); } catch { /* already gone */ } await sub.unsubscribe().catch(() => {}); }
  ls.set('push:player', null);
}
const PUSH_HELP = {
  'ios-install': 'To get notifications on an iPhone, add BirdballSavant to your Home Screen first: tap the Share button in Safari, then "Add to Home Screen". Open it from the new icon and tap this button again.',
  blocked: 'Notifications are turned off for BirdballSavant on this phone. On an iPhone: Settings › Notifications › BirdballSavant › Allow Notifications. On Android: tap the lock icon next to the address (or long-press the app icon) › Notifications. Then come back and tap this button again.',
  unsupported: 'This browser can\'t get notifications. On an iPhone, use the Home Screen app (iOS 16.4 or newer); on Android, use Chrome.',
};
async function pushButton(key) {
  const st = await pushState(key);
  if (st === 'none') return '';
  // a phone that already gets alerts for another player (profile changed): move them to this player
  if (st === 'off' && Notification.permission === 'granted' && ls.get('push:player', null) && (await pushSub())) { try { await pushOn(key); return pushButton(key); } catch { /* fall through */ } }
  return `<button type="button" class="btn${st === 'on' ? ' push-on' : ''}" id="push-btn" data-st="${st}">${st === 'on' ? '🔔 Notifications on' : '🔔 Turn on notifications'}</button>`;
}
function bindPush(key) {
  const b = $('#push-btn'); if (!b) return;
  const box = () => { let el = $('#push-box'); if (!el) { $('.me-bar').insertAdjacentHTML('afterend', '<div class="push-box" id="push-box"></div>'); el = $('#push-box'); } return el; };
  b.onclick = async () => {
    const st = b.dataset.st;
    if (PUSH_HELP[st]) { box().innerHTML = esc(PUSH_HELP[st]); return; }
    if (st === 'on') {
      box().innerHTML = `You'll get a notification when a coach posts your development focus or goals. <button type="button" class="btn" id="push-off">Turn off</button>`;
      $('#push-off').onclick = async () => { await pushOff(); box().textContent = 'Notifications are off on this phone.'; b.dataset.st = 'off'; b.textContent = '🔔 Turn on notifications'; b.classList.remove('push-on'); };
      return;
    }
    b.disabled = true;
    try {
      await pushOn(key);
      b.dataset.st = 'on'; b.textContent = '🔔 Notifications on'; b.classList.add('push-on');
      box().textContent = "Done. You'll get a notification on this phone when a coach posts your development focus or goals.";
    } catch (err) {
      const m = err.message === 'blocked' ? PUSH_HELP.blocked : /Supabase|push_subscribe|function/i.test(err.message) ? 'Notifications aren\'t set up on the server yet. Ask a coach.' : err.message;
      box().textContent = m;
    } finally { b.disabled = false; }
  };
}

function spark(vals, better = 1) {
  const v = vals.map((x, k) => [k, x]).filter(o => o[1] != null && isFinite(o[1]));
  if (v.length < 2) return '';
  const W = 110, H = 26, lo = Math.min(...v.map(o => o[1])), hi = Math.max(...v.map(o => o[1])), n = vals.length - 1 || 1;
  const X = k => 3 + k / n * (W - 6), Y = x => hi > lo ? H - 4 - (x - lo) / (hi - lo) * (H - 8) : H / 2;
  const last = v[v.length - 1], first = v[0], up = (last[1] - first[1]) * better >= 0;
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" aria-hidden="true"><polyline points="${v.map(o => `${X(o[0]).toFixed(1)},${Y(o[1]).toFixed(1)}`).join(' ')}" fill="none" stroke="var(--muted)" stroke-width="1.5"/>
    <circle cx="${X(last[0]).toFixed(1)}" cy="${Y(last[1]).toFixed(1)}" r="3" fill="${up ? 'var(--az-heart)' : 'var(--az-chase)'}"/></svg>`;
}
function deltaTag(now, base, better, fmt, unit = '') {
  if (now == null || base == null || !isFinite(now) || !isFinite(base)) return '<span class="muted">—</span>';
  const d = now - base, good = d * better > 0, tiny = Math.abs(d) < (unit === 'pct' ? 0.005 : unit === 'mph' ? 0.25 : 0.005);
  const txt = unit === 'pct' ? `${d >= 0 ? '+' : '−'}${Math.abs(d * 100).toFixed(1)}` : unit === 'mph' ? `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}` : `${d >= 0 ? '+' : '−'}${fmt(Math.abs(d))}`;
  return `<span class="dlt ${tiny ? '' : good ? 'up' : 'down'}">${tiny ? '•' : good ? '▲' : '▼'} ${txt}</span>`;
}
// One leaderboard card: top 5, the rest in a "show all" fold
function lbCard(title, tip, list, { better = 1, fmt, sub, min = '' } = {}) {
  const rows = list.filter(o => o.v != null && (isFinite(o.v) || o.v === Infinity)).sort((a, b) => better > 0 ? b.v - a.v : a.v - b.v);
  const li = (o, k) => `<li><span class="rk">${k + 1}</span><span class="nm">${plink(o.i)}</span><span class="vl">${fmt(o.v, o)}</span>${sub ? `<span class="sb muted small">${sub(o)}</span>` : ''}</li>`;
  return `<div class="lb-card"><div class="lb-h" ${tip ? `data-tip="${esc(tip)}"` : ''}><b>${esc(title)}</b>${min ? `<span class="muted small">${esc(min)}</span>` : ''}</div>
    ${rows.length ? `<ol class="lb-list">${rows.slice(0, 5).map(li).join('')}</ol>${rows.length > 5 ? `<details class="lb-more"><summary>All ${rows.length}</summary><ol class="lb-list" start="6">${rows.slice(5).map((o, k) => li(o, k + 5)).join('')}</ol></details>` : ''}`
      : '<p class="muted small" style="margin:6px 0 0">No data yet this season.</p>'}</div>`;
}
function bcGamesOf(se, side) {   // [{g, gi, rows}] in date order, BC hitting (side 'h')
  const by = new Map();
  for (const r of se.rows) { if (!isBC(S.players[r[side]]?.t)) continue; if (!by.has(r.g)) by.set(r.g, []); by.get(r.g).push(r); }
  return [...by].map(([gi, rows]) => ({ g: se.games[gi], gi, rows })).filter(o => o.g).sort((a, b) => a.g.d.localeCompare(b.g.d) || a.gi - b.gi);
}
const oppTxt = g => (g.opp ? `${g.home ? 'vs' : '@'} ${teamName(g.opp)}` : 'Intrasquad');

async function pageCoach(kind, who) {
  setNav('');
  const se = await loadSeason(S.season);
  const head = `<div class="phead"><div><span class="eyebrow">${esc(seasonLabel(S.season))} · ★ ${who ? esc(who) + ' · ' : ''}${COACH[kind]}</span><h1>Hitting dashboard</h1></div>
    <div class="controls">${seasonSelect('co-season', v => { setSeason(v); route(); })}<button type="button" class="btn" id="me-change">Change</button></div></div>`;
  app.innerHTML = head + coachHitting(se);
  $('#me-change').onclick = () => { S.ui.pickProfile = true; route(); };
}

// Coach dashboard: how the whole team is doing on the 6 pillars, plus each hitter's pillars
function teamGoalsPanel(se, allRows) {
  const ex = S.meta.execution?.[se.id];
  const tst = stats(allRows);
  const exSum = k => { let a = 0, b = 0; for (const r of ex?.rows || []) { const v = r.vals?.[k]; if (v && v[1]) { a += v[0]; b += v[1]; } } return b ? [a, b] : null; };
  const tv = {
    '3lt2': (x => x ? { v: x[0] / x[1], n: `${F.int(x[0])}/${F.int(x[1])}` } : { v: null, n: ex ? 'no chances yet' : 'no execution chart' })(exSum('3lt2')),
    '32': (x => x ? { v: x[0] / x[1], n: `${F.int(x[0])}/${F.int(x[1])}` } : { v: null, n: ex ? 'no chances yet' : 'no execution chart' })(exSum('32')),
    ratio: { v: tst.BB + tst.HBP - tst.K, n: `${tst.BB + tst.HBP} BB+HBP · ${tst.K} K` },
    hhPct: { v: tst.hhPct, n: `${tst.hh}/${tst.bbe} batted balls` },
    woba: { v: tst.woba, n: `${tst.PA} PA` },
    k2win: { v: tst.k2win, n: `${tst.k2W}/${tst.k2PA} two-strike PA` },
  };
  const okOf = (d, v) => v == null ? null : d.strict ? v > d.goal : v >= d.goal;
  const progOf = (d, v) => v == null ? 0 : d.k === 'ratio' ? (v > 0 ? 1 : Math.max(0, 1 + v / 40)) : v / d.goal;
  let met = 0; const cards = PILLARS.map(d => { const { v, n } = tv[d.k], ok = okOf(d, v); if (ok) met++;
    return goalCard(d.label, v == null ? '<span class="muted">—</span>' : d.fmt(v), d.goalTxt, ok, progOf(d, v), n, d.tip); }).join('');
  // each hitter
  const T = seasonHitters(se), MINPA = 10;
  const hitters = T.rows.filter(o => isBC(S.players[o.i].t) && o.PA >= MINPA).map(o => {
    const pv = pillarValues(o.i, se, stats(se.byH.get(o.i) || []));
    let n = 0, c = 0; for (const d of PILLARS) { const ok = okOf(d, pv[d.k].v); if (ok != null) { c++; if (ok) n++; } }
    return { i: o.i, name: o.name, PA: o.PA, pv, n, c };
  }).sort((a, b) => b.n - a.n || b.PA - a.PA);
  const cell = (d, x) => { const ok = okOf(d, x.v); return `<td class="tg-c ${ok == null ? '' : ok ? 'met' : 'miss'}" title="${esc(x.n)}">${x.v == null ? '—' : d.fmt(x.v)}</td>`; };
  const per = d => { const r = hitters.filter(h => okOf(d, h.pv[d.k].v) != null); return r.length ? `${r.filter(h => okOf(d, h.pv[d.k].v)).length}/${r.length}` : '—'; };
  return `<section class="panel goals"><div class="panel-h"><h2>Team goals</h2><span class="note">${esc(se.label)} · BC hitters · <b>${met} of 6</b> pillars met as a team</span></div>
    <h3 class="gl-h">Pillars of BC offense · team</h3><div class="gl-grid gl-pillars">${cards}</div>
    ${hitters.length ? `<h3 class="gl-h">By hitter <span class="muted small">${MINPA}+ PA · green = goal met · hover a number for the sample</span></h3>
    <div class="tbl-wrap"><table class="tg"><thead><tr><th class="l nosort">Player</th><th class="nosort">PA</th>${PILLARS.map(d => `<th class="nosort">${esc(d.label)}<br><span class="muted small">${esc(d.goalTxt)}</span></th>`).join('')}<th class="nosort">Met</th></tr></thead>
      <tbody>${hitters.map(h => `<tr><td class="l">${plink(h.i)}</td><td>${h.PA}</td>${PILLARS.map(d => cell(d, h.pv[d.k])).join('')}<td><b>${h.n}</b><span class="muted">/${h.c}</span></td></tr>`).join('')}</tbody>
      <tfoot><tr><td class="l"><b>Hitters meeting it</b></td><td></td>${PILLARS.map(d => `<td><b>${per(d)}</b></td>`).join('')}<td></td></tr></tfoot></table></div>` : ''}</section>`;
}
function coachHitting(se) {
  const games = bcGamesOf(se, 'h');
  if (!games.length) return '<p class="empty">No BC at-bats in this season yet.</p>';
  const last = games[games.length - 1], L = last.rows, lst = stats(L), lds = decisionStats(se, L);
  const allRows = se.rows.filter(r => isBC(S.players[r.h]?.t));
  // --- last game at a glance
  const q = gameEveryQueue(last.g, se.rows.filter(r => r.g === last.gi));
  const hitters = [...new Set(L.map(r => r.h))].map(i => { const rs = L.filter(r => r.h === i); return { i, ...stats(rs), dec: decisionStats(se, rs) }; });
  const tiles = [[`${lst.H}-${lst.AB}`, 'H-AB'], [F.int(lst.BB + lst.HBP), 'BB + HBP'], [F.int(lst.K), 'SO'],
    [lst.bbe ? `${lst.hh}/${lst.bbe}` : '—', 'Hard-hit'], [lst.xwoba != null ? F.avg(lst.xwoba) : F.avg(lst.woba), lst.xwoba != null ? 'xwOBA' : 'wOBA'],
    [lst.k2PA ? `${lst.k2W}/${lst.k2PA}` : '—', '2K Win'], [lds.n ? F.pct(lds.pct) + '%' : '—', 'Good decisions']];
  const flagsUp = hitters.filter(o => o.hh >= 2 || o.H >= 2).map(o => `${plink(o.i)} <span class="muted small">(${o.H} H${o.hh ? `, ${o.hh} hard-hit` : ''})</span>`);
  const flagsDn = hitters.filter(o => (o.dec.n >= 8 && o.dec.pct < 0.6) || o.K >= 2).map(o => `${plink(o.i)} <span class="muted small">(${[o.K >= 2 ? `${o.K} K` : '', o.dec.n >= 8 && o.dec.pct < 0.6 ? `${F.pct(o.dec.pct)}% good decisions` : ''].filter(Boolean).join(', ')})</span>`);
  const pbp = o => `<a class="loglink" href="#pg-${se.id}-${last.gi}-hit-${esc(S.players[o.i].k)}">Pitch by pitch ›</a>`;
  const glance = `<section class="panel"><div class="panel-h"><h2>Last game · ${esc(fmtDate(last.g.d))} ${esc(oppTxt(last.g))}</h2>
      <span class="controls" style="margin:0">${q.length ? vbtn(q, `Watch every pitch (${q.length})`, 'btn vbtn-hi') : ''}<a class="btn" href="#game-${se.id}-${last.gi}">Game recap ›</a></span></div>
    <div class="strip">${tiles.map(([v, l]) => `<div class="tile"><div class="tile-v">${v}</div><div class="tile-l">${l}</div></div>`).join('')}</div>
    ${flagsUp.length || flagsDn.length ? `<div class="co-flags">${flagsUp.length ? `<p><span class="dlt up">▲ Standouts</span> ${flagsUp.join(' · ')}</p>` : ''}${flagsDn.length ? `<p><span class="dlt down">▼ Check in</span> ${flagsDn.join(' · ')}</p>` : ''}</div>` : ''}
    ${table('t-co-last', [nameCol, C.PA, C.H, C.BB, C.K, C.maxEV, { k: 'hh', label: 'Hard-hit', fmt: F.int }, { k: 'dp', label: 'Good Dec. %', get: o => o.dec.pct, fmt: F.pct },
      { k: 'k2', label: '2K Win', get: o => (o.k2PA ? o.k2W / o.k2PA : null), html: o => (o.k2PA ? `${o.k2W}/${o.k2PA}` : '—') }, { k: 'pbp', label: '', l: true, get: () => 0, html: pbp }],
      hitters.map(o => ({ ...o, name: S.players[o.i].n })), { nosort: true })}</section>`;

  // --- team trends: last 5 games vs season, game-by-game sparkline (last 10)
  const N = 5, recent = games.slice(-N), recentRows = recent.flatMap(o => o.rows), seasonSt = stats(allRows), recentSt = stats(recentRows);
  const seasonDec = decisionStats(se, allRows), recentDec = decisionStats(se, recentRows);
  const per = games.slice(-10).map(o => ({ st: stats(o.rows), dec: decisionStats(se, o.rows) }));
  const k2 = st => (st.k2PA ? st.k2W / st.k2PA : null);
  const M = [
    ['Good decisions %', recentDec.pct, seasonDec.pct, 1, 'pct', o => o.dec.pct],
    ['Chase %', recentSt.chase, seasonSt.chase, -1, 'pct', o => o.st.chase],
    ['Whiff %', recentSt.whiff, seasonSt.whiff, -1, 'pct', o => o.st.whiff],
    ['K %', recentSt.kPct, seasonSt.kPct, -1, 'pct', o => o.st.kPct],
    ['BB %', recentSt.bbPct, seasonSt.bbPct, 1, 'pct', o => o.st.bbPct],
    ['Hard-hit %', recentSt.hhPct, seasonSt.hhPct, 1, 'pct', o => o.st.hhPct],
    ['wOBA', recentSt.woba, seasonSt.woba, 1, 'avg', o => o.st.woba],
    ['xwOBA', recentSt.xwoba, seasonSt.xwoba, 1, 'avg', o => o.st.xwoba],
    ['2K Win %', k2(recentSt), k2(seasonSt), 1, 'pct', o => k2(o.st)],
  ];
  const fmtM = (v, u) => (u === 'pct' ? (v == null ? '—' : F.pct(v) + '%') : F.avg(v));
  // hot / cold hitters: last 5 games vs their season (xwOBA, wOBA for results-only)
  const hc = [];
  for (const i of new Set(allRows.map(r => r.h))) {
    const rs = recentRows.filter(r => r.h === i); if (rs.length < 2) continue;
    const a = stats(rs), b = stats(allRows.filter(r => r.h === i));
    if (a.PA < 8 || b.PA < 15) continue;
    const m = a.xwoba != null && b.xwoba != null ? 'xwoba' : 'woba';
    if (a[m] == null || b[m] == null) continue;
    hc.push({ i, d: a[m] - b[m], a: a[m], b: b[m], m, PA: a.PA });
  }
  hc.sort((x, y) => y.d - x.d);
  const hcLine = o => `<li>${plink(o.i)} <span class="muted small">${F.avg(o.a)} last ${N} vs ${F.avg(o.b)} season ${o.m === 'xwoba' ? 'xwOBA' : 'wOBA'} · ${o.PA} PA</span></li>`;
  const trends = `<section class="panel"><div class="panel-h"><h2>Team trends</h2><span class="note">BC hitters · last ${recent.length} games (${esc(fmtDate(recent[0].g.d))} – ${esc(fmtDate(last.g.d))}) vs the season · line = last ${per.length} games</span></div>
    <div class="tbl-wrap"><table class="co-trend"><thead><tr><th class="l nosort">Stat</th><th class="nosort">Last ${recent.length}</th><th class="nosort">Season</th><th class="nosort">Change</th><th class="nosort">By game</th></tr></thead><tbody>
    ${M.map(([lab, a, b, better, u, f]) => `<tr><td class="l">${lab}</td><td><b>${fmtM(a, u)}</b></td><td>${fmtM(b, u)}</td><td>${deltaTag(a, b, better, F.avg, u === 'pct' ? 'pct' : '')}</td><td>${spark(per.map(f), better)}</td></tr>`).join('')}
    </tbody></table></div>
    ${hc.length ? `<div class="grid2 co-hc"><div><h3 class="dlt up">▲ Heating up</h3><ol>${hc.filter(o => o.d > 0.02).slice(0, 4).map(hcLine).join('') || '<li class="muted">Nobody well above their season.</li>'}</ol></div>
      <div><h3 class="dlt down">▼ Cooling off</h3><ol>${hc.filter(o => o.d < -0.02).reverse().slice(0, 4).map(hcLine).join('') || '<li class="muted">Nobody well below their season.</li>'}</ol></div></div>` : ''}</section>`;

  // --- leaderboards
  const T = seasonHitters(se), MINQ = Math.max(T.q, 15), qual = T.rows.filter(o => o.PA >= MINQ);
  const { ex, rows: exRows } = execRows(se);
  const exCat = (...keys) => (ex?.cats || []).find(c => keys.includes(c.key) || keys.includes(c.label));
  const exList = c => (c ? exRows.filter(r => r.i != null && r.ex[c.key]?.[1] >= 3).map(r => ({ i: r.i, v: r.ex[c.key][0] / r.ex[c.key][1], n: r.ex[c.key] })) : []);
  const c32lt = exCat('3lt2', '3<2'), c32 = exCat('32', '3-2'), goal = ex?.goal || {};
  const pctFmt = v => `${F.pct(v)}%`, frac = o => `${F.int(o.n[0])}/${F.int(o.n[1])}`;
  const noEx = t => `<div class="lb-card"><div class="lb-h"><b>${esc(t)}</b></div><p class="muted small" style="margin:6px 0 0">No execution chart uploaded for this season.</p></div>`;
  const decAll = T.rows.map(o => ({ i: o.i, d: decisionStats(se, se.byH.get(o.i) || []) })).filter(o => o.d.n >= 40);
  const cards = [
    c32lt ? lbCard('3<2 %', `From the execution chart (${c32lt.a} ÷ ${c32lt.b})${goal[c32lt.key] != null ? ` · goal ${Math.round(goal[c32lt.key] * 100)}%` : ''}`, exList(c32lt), { fmt: pctFmt, sub: frac, min: '3+ chances' }) : noEx('3<2 %'),
    lbCard('Ratio (BB+HBP − K)', 'Walks plus hit-by-pitches minus strikeouts. Higher is better: 4 BB/HBP and 0 K = +4', T.rows.filter(o => o.PA > 0).map(o => ({ i: o.i, v: o.BB + o.HBP - o.K, K: o.K, W: o.BB + o.HBP })),
      { fmt: v => (v > 0 ? '+' + v : v < 0 ? '−' + Math.abs(v) : '0'), sub: o => `${o.W} BB+HBP · ${o.K} K` }),
    lbCard('Hard-hit %', 'Balls in play at 95+ mph', T.rows.filter(o => o.bbe >= 5).map(o => ({ i: o.i, v: o.hhPct, o })), { fmt: pctFmt, sub: x => `${x.o.hh}/${x.o.bbe}`, min: '5+ balls in play' }),
    lbCard('wOBA', 'Weighted on-base average', qual.map(o => ({ i: o.i, v: o.woba, PA: o.PA })), { fmt: F.avg, sub: o => `${o.PA} PA`, min: `${MINQ}+ PA` }),
    c32 ? lbCard('3-2 Win', `From the execution chart (${c32.a} ÷ ${c32.b})${goal[c32.key] != null ? ` · goal ${Math.round(goal[c32.key] * 100)}%` : ''}`, exList(c32), { fmt: pctFmt, sub: frac, min: '3+ chances' }) : noEx('3-2 Win'),
    lbCard('2K Win', 'Two-strike plate appearances that did not end in a strikeout', T.rows.filter(o => o.k2PA >= 5).map(o => ({ i: o.i, v: o.k2W / o.k2PA, n: [o.k2W, o.k2PA] })), { fmt: pctFmt, sub: frac, min: '5+ two-strike PA' }),
    lbCard('Good decisions %', 'Swing/take decisions graded by attack zone, count and each hitter\'s damage map (see Glossary)', decAll.map(o => ({ i: o.i, v: o.d.pct, n: [o.d.good, o.d.n] })), { fmt: pctFmt, sub: frac, min: '40+ pitches' }),
    lbCard('Chase %', 'Swings at pitches out of the zone. Lower is better', T.rows.filter(o => o.pitches >= 40 && o.chase != null).map(o => ({ i: o.i, v: o.chase, n: o.pitches })), { better: -1, fmt: pctFmt, sub: o => `${o.n} pitches`, min: '40+ pitches' }),
  ];
  const boards = `<section><div class="panel-h"><h2>Leaderboards</h2><span class="note">${esc(se.label)}${ex?.updated ? ` · execution chart through ${esc(fmtDate(ex.updated))}` : ''}</span></div><div class="lb-grid">${cards.join('')}</div></section>`;
  return glance + teamGoalsPanel(se, allRows) + trends + boards;
}


// Home: 6 pillars of BC offense leaderboard (same ranking rules as the weekly Top-5 graphic)
//  - tied values share a rank (1, 1, 3); at 100% more chances ranks higher (3/3 > 2/2 > 1/1)
//  - top 5 plus everyone tied with 5th; every rank-1 row is highlighted; TEAM = roster-wide totals
function pillarBoards(se) {
  const T0 = seasonHitters(se), T = T0, ex = S.meta.execution?.[se.id], MINW = Math.max(T.q, 15);
  const pct = v => Math.round(v * 100) + '%', fr = (a, b) => `${F.int(a)}/${F.int(b)}`;
  const sgn = v => (v > 0 ? '+' + v : v < 0 ? '−' + Math.abs(v) : '0');
  // execution chart, summed per player (a number can appear on two rows)
  const exBy = k => { const m = new Map(); let A = 0, B = 0;
    for (const r of ex?.rows || []) { const v = r.vals?.[k]; if (!v || !v[1]) continue; A += v[0]; B += v[1];
      const i = r.k != null ? S.pidx.get(r.k) : undefined; if (i == null) continue;
      const o = m.get(i) || [0, 0]; o[0] += v[0]; o[1] += v[1]; m.set(i, o); }
    return { list: [...m].filter(([, o]) => o[0] >= 1).map(([i, o]) => ({ i, v: o[0] / o[1], n: o[1], sub: fr(o[0], o[1]) })), team: B ? { v: pct(A / B), sub: fr(A, B) } : null };
  };
  const tst = stats(se.rows.filter(r => isBC(S.players[r.h]?.t)));
  const e3 = exBy('3lt2'), e32 = exBy('32');
  const noEx = ex ? 'No chances yet' : 'No execution chart this season';
  const B = [
    { t: '3<2%', s: 'Execution chart', list: e3.list, team: e3.team, empty: noEx },
    { t: 'Ratio', s: 'BB + HBP − K', list: T.rows.filter(o => o.BB + o.HBP >= 1).map(o => ({ i: o.i, v: o.BB + o.HBP - o.K, tb: o.BB + o.HBP, sub: `${o.K} K / ${o.BB + o.HBP} BB+HBP`, int: true })),
      team: { v: sgn(tst.BB + tst.HBP - tst.K), sub: `${tst.K} K / ${tst.BB + tst.HBP} BB+HBP` } },
    { t: 'Hard Hit%', s: '95+ mph exit velo', list: T.rows.filter(o => o.hh >= 1 && o.bbe).map(o => ({ i: o.i, v: o.hh / o.bbe, n: o.bbe, tb: o.avgEV || 0, sub: `${o.hh}/${o.bbe} BBE` })),
      team: tst.bbe ? { v: pct(tst.hh / tst.bbe), sub: `${tst.hh}/${tst.bbe} BBE` } : null },
    { t: 'wOBA', s: `Weighted on-base · ${MINW}+ PA`, list: T.rows.filter(o => o.PA >= MINW && o.woba != null).map(o => ({ i: o.i, v: o.woba, tb: o.PA, sub: `${o.PA} PA`, avg: true })),
      team: tst.PA ? { v: F.avg(tst.woba), sub: `${tst.PA} PA` } : null },
    { t: '3-2 Win%', s: 'Execution chart', list: e32.list, team: e32.team, empty: noEx },
    { t: '2K Win%', s: 'On base or in play with 2 strikes', list: T.rows.filter(o => o.k2W >= 1).map(o => ({ i: o.i, v: o.k2W / o.k2PA, n: o.k2PA, sub: fr(o.k2W, o.k2PA) })),
      team: tst.k2PA ? { v: pct(tst.k2W / tst.k2PA), sub: fr(tst.k2W, tst.k2PA) } : null },
  ];
  const card = b => {
    const key = o => Math.round(o.v * 1e6) + (o.v >= 0.999999 && o.n != null && !o.int ? '|' + o.n : '');
    const L = [...b.list].sort((x, y) => (y.v - x.v) || (x.v >= 0.999999 && !x.int ? (y.n || 0) - (x.n || 0) : 0) || ((y.n || 0) - (x.n || 0)) || ((y.tb || 0) - (x.tb || 0)));
    let rk = 0; L.forEach((o, k) => { o.rk = k && key(o) === key(L[k - 1]) ? L[k - 1].rk : k + 1; rk = o.rk; });
    const show = L.filter(o => o.rk <= 5);
    const val = o => (o.int ? sgn(o.v) : o.avg ? F.avg(o.v) : pct(o.v));
    const rows = show.map(o => `<li class="${o.rk === 1 ? 'lead' : ''}"><span class="rk">${o.rk}</span><span class="nm">${plink(o.i)}</span><span class="vl">${val(o)}<small class="muted">${esc(o.sub)}</small></span></li>`).join('');
    return `<div class="lcard"><h3>${esc(b.t)}${b.team ? `<span class="pl-team">Team <b>${b.team.v}</b> <span class="muted">${esc(b.team.sub)}</span></span>` : ''}</h3>
      <p class="muted small pl-sub">${esc(b.s)}</p><ol>${rows || `<li class="muted">${esc(b.empty || 'No qualifiers yet')}</li>`}</ol></div>`;
  };
  return `<section class="pl-board"><div class="panel-h"><h2>6 Pillars leaders</h2><span class="note">${esc(se.label)} · BC hitters · top 5${ex?.updated ? ` · execution chart through ${esc(fmtDate(ex.updated))}` : ''}</span></div>
    <div class="leaders">${B.map(card).join('')}</div></section>`;
}

async function pageHome() {
  setNav('');
  const se = await loadSeason(S.season), m = S.meta.seasons.find(s => s.id === S.season);
  const H = seasonHitters(se);
  const bcHitRows = se.rows.filter(r => isBC(S.players[r.h]?.t));
  const th = stats(bcHitRows);
  const top = (list, k, n, dir = -1, fmt) => [...list].filter(o => o[k] != null).sort((a, b) => dir < 0 ? b[k] - a[k] : a[k] - b[k]).slice(0, n)
    .map((o, i) => `<li><span class="rk">${i + 1}</span><span class="nm">${plink(o.i)}</span><span class="vl">${fmt(o[k])}</span></li>`).join('') || '<li class="muted">No qualifiers yet</li>';
  const qh = H.rows.filter(o => o.q);
  const hardest = bcHitRows.filter(r => r.c === 'X' && r.ev != null).sort((a, b) => b.ev - a.ev).slice(0, 10)
    .map(r => ({ i: r.h, name: pname(r.h), ev: r.ev, la: r.la, dist: r.dist, r: r.r, d: r.d, g: r.g, pit: r.p }));
  const recent = [...se.games].map((g, gi) => ({ ...g, gi })).reverse().slice(0, 6);
  app.innerHTML = `
  <section class="hero">
    <div class="hero-l">
      <span class="eyebrow">Boston College Baseball</span>
      <h1>Birdball<span>Savant</span></h1>
      <div class="controls"><label for="home-season">Season</label>${seasonSelect('home-season', v => { setSeason(v); route(); })}</div>
    </div>
    <div class="hero-r">
      <span class="eyebrow">${esc(m.label)}</span>
      <div class="facts">
        <div><div class="fact-v">${m.games}</div><div class="fact-l">Games</div></div>
        <div><div class="fact-v">${F.int(bcHitRows.length)}</div><div class="fact-l">Pitches seen</div></div>
        <div><div class="fact-v">${F.int(bcHitRows.filter(r => r.c === 'X' && r.ev != null).length)}</div><div class="fact-l">Batted balls</div></div>
      </div>
      <div class="small" style="opacity:.85">${esc(fmtDate(m.start, true))} – ${esc(fmtDate(m.end, true))}</div>
    </div>
  </section>

  ${pillarBoards(se)}

  <section class="panel"><div class="panel-h"><h2>BC at the plate</h2><a class="small" href="#hitting">Hitting leaderboard</a></div>
    <div class="strip">
      <div class="tile"><div class="tile-v">${F.avg(th.avg)}</div><div class="tile-l">AVG</div></div>
      <div class="tile"><div class="tile-v">${F.avg(th.obp)}</div><div class="tile-l">OBP</div></div>
      <div class="tile"><div class="tile-v">${F.avg(th.slg)}</div><div class="tile-l">SLG</div></div>
      <div class="tile"><div class="tile-v">${F.avg(th.xwoba)}</div><div class="tile-l">xwOBA</div></div>
      <div class="tile"><div class="tile-v">${F.pct(th.hhPct)}</div><div class="tile-l">Hard Hit %</div></div>
      <div class="tile"><div class="tile-v">${F.pct(th.kPct)}</div><div class="tile-l">K %</div></div>
    </div></section>

  <section>
    <div class="panel-h"><h2>Batted-ball leaders</h2><span class="note muted small">${H.q}+ PA</span></div>
    <div class="leaders">
      <div class="lcard"><h3>xwOBA</h3><ol>${top(qh, 'xwoba', 5, -1, F.avg)}</ol></div>
      <div class="lcard"><h3>Avg Exit Velo</h3><ol>${top(qh, 'avgEV', 5, -1, F.f1)}</ol></div>
      <div class="lcard"><h3>Max Exit Velo</h3><ol>${top(qh, 'maxEV', 5, -1, F.f1)}</ol></div>
      <div class="lcard"><h3>Barrel %<span class="muted small" style="font-weight:400">10+ batted balls</span></h3><ol>${[...qh].filter(o => o.bbe >= 10 && o.brlPct != null).sort((a, b) => b.brlPct - a.brlPct || b.brl - a.brl).slice(0, 5)
        .map((o, i) => `<li><span class="rk">${i + 1}</span><span class="nm">${plink(o.i)}</span><span class="vl">${F.pct(o.brlPct)}% <span class="muted small" style="font-weight:400">${o.brl}/${o.bbe}</span></span></li>`).join('') || '<li class="muted">No qualifiers yet</li>'}</ol></div>
    </div>
  </section>

  <section class="grid-pp">
    <div class="panel"><div class="panel-h"><h2>Recent games</h2><a class="small" href="#games">All games</a></div>
      <div class="games-list">${recent.map(g => gameRow(se, g)).join('')}</div></div>
    <div class="panel" style="min-width:0"><div class="panel-h"><h2>Hardest-hit balls</h2><span class="note">BC hitters</span></div>
      ${table('t-hardest', [nameCol, { k: 'ev', label: 'EV', fmt: F.f1 }, { k: 'la', label: 'LA', fmt: F.f1 }, { k: 'dist', label: 'Dist', fmt: F.int },
        { k: 'r', label: 'Result', l: true, html: r => resBadge(r.r) }, { k: 'pit', label: 'Pitcher', l: true, html: r => esc(niceName(pname(r.pit))), get: r => pname(r.pit) },
        { k: 'd', label: 'Date', l: true, html: r => `<a href="#game-${se.id}-${r.g}">${esc(fmtDate(r.d))}</a>`, get: r => r.d }], hardest, { sort: 'ev' })}
    </div>
  </section>`;
}

function gameRow(se, g) {
  const opp = g.opp ? `${g.home ? 'vs' : '@'} ${esc(teamName(g.opp))}` : 'Intrasquad';
  return `<a class="grow" href="#game-${se.id}-${g.gi}"><span class="gd">${esc(fmtDate(g.d))}</span><span class="go">${opp}</span><span class="gm">${g.nt ? `${F.int(g.n)} PA · ${g.bb ? 'results + batted balls' : 'results only'}` : `${F.int(g.n)} pitches`}</span></a>`;
}

function execPct(v) { return v && v[1] ? v[0] / v[1] : null; }
function execCell(v, goal) {
  if (!v || !v[1]) return '<span class="muted">—</span>';
  const p = v[0] / v[1], cls = goal == null ? '' : p >= goal ? 'ok' : 'bad';
  return `<b class="ex ${cls}">${Math.round(p * 100)}%</b> <span class="muted small">${F.int(v[0])}/${F.int(v[1])}</span>`;
}
function execRows(se) {
  const ex = S.meta.execution?.[se.id];
  const T = seasonHitters(se), byI = new Map(T.rows.map(o => [o.i, o]));
  const rows = [], seen = new Set();
  for (const r of ex?.rows || []) {
    const i = r.k != null ? S.pidx.get(r.k) : undefined;
    const st = i != null ? byI.get(i) : null;
    if (i != null) seen.add(i);
    rows.push({ i, name: i != null ? S.players[i].n : r.name, num: r.num, k2W: st?.k2W || 0, k2PA: st?.k2PA || 0, k2win: st?.k2win ?? null, ex: r.vals });
  }
  for (const o of T.rows) if (!seen.has(o.i) && o.k2PA > 0) rows.push({ i: o.i, name: o.name, num: S.players[o.i].num, k2W: o.k2W, k2PA: o.k2PA, k2win: o.k2win, ex: {} });
  return { ex, rows };
}
function pageExecution(se, ui) {
  const { ex, rows } = execRows(se);
  const team = stats(se.rows.filter(r => isBC(S.players[r.h]?.t)));
  const goal = ex?.goal || {};
  const sortVal = v => v && v[1] ? v[0] / v[1] + v[1] * 1e-6 : null;
  const cols = [
    { k: 'name', label: 'Player', l: true, get: r => r.name,
      html: r => `${r.num != null ? `<span class="muted small" style="display:inline-block;min-width:2.2em">#${esc(r.num)}</span>` : '<span style="display:inline-block;min-width:2.2em"></span>'}${r.i != null ? plink(r.i) : esc(niceName(r.name))}` },
    { k: 'k2win', label: '2K Win', tip: 'Plate appearances that reached two strikes and did not end in a strikeout (TrackMan + results-only games)', get: r => r.k2PA ? r.k2W / r.k2PA + r.k2PA * 1e-6 : null,
      html: r => r._goal ? '' : execCell([r.k2W, r.k2PA], null) },
    ...(ex?.cats || []).map(c => ({ k: 'x_' + c.key, label: c.label, tip: `${c.label}: ${c.a} ÷ ${c.b}${goal[c.key] != null ? ` · goal ${Math.round(goal[c.key] * 100)}%` : ''}`,
      get: r => sortVal(r.ex[c.key]),
      html: r => r._goal ? (goal[c.key] != null ? `<b>${Math.round(goal[c.key] * 100)}%</b>` : '') : execCell(r.ex[c.key], goal[c.key]) })),
  ];
  const totals = [{ _label: 'BC total', _html: true, k2W: team.k2W, k2PA: team.k2PA, ex: ex?.team || {} }];
  if (ex && Object.keys(goal).length) totals.push({ _label: 'Goal', _html: true, _goal: true, ex: {} });
  const tid = 't-hit-exec';
  if (!S.sort[tid]) S.sort[tid] = { k: 'k2win', asc: false };
  return `
  <div class="controls"><span class="muted small">${ex ? `Execution chart updated through ${esc(fmtDate(ex.updated || seasonLabel(se.id), true))} · green meets the staff goal, red is below it` : 'No execution chart has been uploaded for this season. 2K Win comes from game data.'}</span></div>
  ${table(tid, cols, rows, { totals })}`;
}

async function pageLeaders(kind) {
  setNav(kind);
  const se = await loadSeason(S.season);
  kind = 'hitting'; const isHit = true;
  const views = isHit ? HIT_VIEWS : PIT_VIEWS;
  const ui = S.ui[kind] || (S.ui[kind] = { view: 'standard', min: null });
  const side = !isHit && (ui.side === 'L' || ui.side === 'R') ? ui.side : 'all';
  const T = isHit ? seasonHitters(se) : seasonPitchers(se, side);
  const sideOk = r => side === 'all' || r.bs === side;
  const min = ui.min ?? T.q;
  const data = T.rows.filter(o => o.PA >= min && (ui.view !== 'bat' || o.swingsTracked > 0));
  const viewOpts = Object.entries(views).map(([k, v]) => [k, v[0]]);
  if (isHit) viewOpts.push(['exec', 'Execution']);
  if (!views[ui.view] && !(isHit && ui.view === 'exec')) ui.view = 'standard';
  if (ui.view === 'exec') {
    app.innerHTML = `
  <div class="phead"><div><span class="eyebrow">${esc(seasonLabel(S.season))} · Boston College</span><h1>Hitting Leaderboard</h1></div>
    <div class="controls">${seasonSelect('lb-season', v => { setSeason(v); route(); })}</div></div>
  <div class="controls">${segmented('lb-view', viewOpts, ui.view, v => { ui.view = v; route(); })}</div>
  ${pageExecution(se, ui)}`;
    return;
  }
  const [vlabel, vcols] = views[ui.view];
  const defSort = isHit ? (ui.view === 'bat' ? 'batSpd' : ui.view === 'discipline' ? 'PA' : ui.view === 'statcast' ? 'xwoba' : 'ops') : (ui.view === 'standard' ? 'outs' : ui.view === 'statcast' ? 'PA' : 'pitches');
  const tid = `t-${kind}-${ui.view}`;
  if (!S.sort[tid]) S.sort[tid] = { k: defSort, asc: false };
  const total = stats(se.rows.filter(r => isBC(S.players[isHit ? r.h : r.p]?.t) && (isHit || sideOk(r))));
  if (!isHit) Object.assign(total, pitchShape(se.rows.filter(r => isBC(S.players[r.p]?.t) && sideOk(r))));
  total._label = side !== 'all' ? `BC total vs ${side}HH` : 'BC total';
  app.innerHTML = `
  <div class="phead"><div><span class="eyebrow">${esc(seasonLabel(S.season))} · Boston College</span><h1>${isHit ? 'Hitting' : 'Pitching'} Leaderboard${side !== 'all' ? ` <span class="h1-sub">vs ${side}HH</span>` : ''}</h1></div>
    <div class="controls">${seasonSelect('lb-season', v => { setSeason(v); route(); })}
      <label for="lb-min">Min ${isHit ? 'PA' : 'BF'}</label><input id="lb-min" type="number" min="0" value="${min}">
    </div></div>
  <div class="controls">${segmented('lb-view', viewOpts, ui.view, v => { ui.view = v; route(); })}
    ${!isHit ? segmented('lb-side', [['all', 'All batters'], ['L', 'vs LHH'], ['R', 'vs RHH']], side, v => { ui.side = v; route(); }) : ''}
    ${ui.view === 'bat' ? `<span class="muted small">Bat tracking was on in ${new Set(se.rows.filter(r => r.bat != null).map(r => r.g)).size} of ${se.games.length} games this season</span>` : ''}
    <span class="muted small">${data.length} of ${T.rows.length} players · qualified = ${T.q}+ ${isHit ? 'PA' : 'batters faced'} · click a column to sort${isHit && se.games.some(g => g.nt) ? ` · includes ${se.games.filter(g => g.nt).length} results-only game(s) in counting stats` : ''}</span></div>
  ${isHit && ui.view === 'bat' ? batCharts(se, data) : ''}
  ${!isHit && side !== 'all' ? `<p class="muted small" style="margin:0 0 6px">Only pitches to ${side === 'L' ? 'left' : 'right'}-handed batters (switch hitters count by the side they batted from). Min BF and the qualifying line use batters faced on this side.</p>` : ''}
  ${table(tid, [nameCol, ...(isHit ? [{ k: 'bats', label: 'B', fmt: F.str }] : [{ k: 'throws', label: 'T', fmt: F.str }]), ...vcols], data, { total })}`;
  const mi = $('#lb-min'); mi.onchange = () => { ui.min = Math.max(0, +mi.value || 0); route(); };
}


async function pageSpray() {
  setNav('spray');
  const se = await loadSeason(S.season);
  const f = S.ui.spray || (S.ui.spray = { bat: '', res: '', ht: '', bs: '', th: '', grp: '', minEV: '', color: 'result' });
  const opt = (arr, v) => arr.map(([k, l]) => `<option value="${esc(k)}" ${String(v) === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const qualH = new Set(seasonHitters(se).rows.filter(o => o.q).map(o => o.i));
  const batters = [...se.byH.keys()].filter(i => qualH.has(i) && se.byH.get(i).some(r => r.c === 'X' && r.dir != null)).sort((a, b) => pname(a).localeCompare(pname(b)));
  app.innerHTML = `
  <div class="phead"><div><span class="eyebrow">${esc(seasonLabel(S.season))} · Boston College hitters with ${MIN_PA}+ PA</span><h1>Spray Chart</h1></div>
    <div class="controls">${seasonSelect('sp-season', v => { setSeason(v); route(); })}</div></div>
  <form class="panel filters" id="sp-form">
    <label>Batter<select name="bat"><option value="">All BC hitters</option>${opt(batters.map(i => [i, niceName(pname(i))]), f.bat)}</select></label>
    <label>Result<select name="res"><option value="">Any</option>${opt([['hit', 'Hits'], ['xbh', 'Extra-base hits'], ['HR', 'Home runs'], ['out', 'Outs / other']], f.res)}</select></label>
    <label>Batted-ball type<select name="ht"><option value="">Any</option>${opt([['GB', 'Ground balls'], ['LD', 'Line drives'], ['FB', 'Fly balls'], ['PU', 'Popups']], f.ht)}</select></label>
    <label>Batter side<select name="bs"><option value="">Any</option>${opt([['R', 'RHH'], ['L', 'LHH']], f.bs)}</select></label>
    <label>Pitcher hand<select name="th"><option value="">Any</option>${opt([['R', 'vs RHP'], ['L', 'vs LHP']], f.th)}</select></label>
    <label>Pitch type<select name="grp"><option value="">Any</option>${opt([['Fastballs', 'Fastballs'], ['Breaking', 'Breaking balls'], ['Offspeed', 'Offspeed']], f.grp)}</select></label>
    <label>Min exit velo<input name="minEV" type="number" min="0" max="130" value="${esc(f.minEV)}"></label>
    <label>Color by<select name="color">${opt([['result', 'Result'], ['ev', 'Exit velo'], ['ht', 'Batted-ball type']], f.color)}</select></label>
  </form>
  <section class="grid-pp" style="align-items:start">
    <div class="panel"><div id="sp-chart" class="chart-box" style="max-width:640px"></div></div>
    <div style="display:grid;gap:16px;min-width:0" id="sp-side"></div>
  </section>`;
  const form = $('#sp-form');
  const run = () => {
    for (const [k, v] of new FormData(form)) f[k] = v;
    const rows = se.rows.filter(r => {
      if (!qualH.has(r.h) || r.c !== 'X' || r.ht === 'BU') return false;
      if (f.bat !== '' && r.h !== +f.bat) return false;
      const hit = ['1B', '2B', '3B', 'HR'].includes(r.r);
      if (f.res === 'hit' && !hit) return false;
      if (f.res === 'xbh' && !['2B', '3B', 'HR'].includes(r.r)) return false;
      if (f.res === 'HR' && r.r !== 'HR') return false;
      if (f.res === 'out' && hit) return false;
      if (f.ht && r.ht !== f.ht) return false;
      if (f.bs && r.bs !== f.bs) return false;
      if (f.th && r.th !== f.th) return false;
      if (f.grp && GROUP[r.pt] !== f.grp) return false;
      if (f.minEV !== '' && !(r.ev != null && r.ev >= +f.minEV)) return false;
      return true;
    });
    const plotted = rows.filter(r => r.dir != null && r.dist != null);
    const st = stats(rows);
    const hits = rows.filter(r => ['1B', '2B', '3B', 'HR'].includes(r.r)).length;
    $('#sp-chart').innerHTML = sprayChart(plotted, { color: f.color, showBatter: f.bat === '' });
    const byB = new Map(); rows.forEach(r => { if (!byB.has(r.h)) byB.set(r.h, []); byB.get(r.h).push(r); });
    const list = [...byB].map(([i, a]) => ({ i, name: pname(i), ...stats(a), n: a.length }));
    $('#sp-side').innerHTML = `
      <div class="strip">
        <div class="tile"><div class="tile-v">${F.int(rows.length)}</div><div class="tile-l">Balls in play</div></div>
        <div class="tile"><div class="tile-v">${F.int(hits)}</div><div class="tile-l">Hits</div></div>
        <div class="tile"><div class="tile-v">${F.avg(rows.length ? hits / rows.length : null)}</div><div class="tile-l">Avg on contact</div></div>
        <div class="tile"><div class="tile-v">${F.f1(st.avgEV)}</div><div class="tile-l">Avg EV</div></div>
        <div class="tile"><div class="tile-v">${F.pct(st.hhPct)}</div><div class="tile-l">Hard Hit %</div></div>
        <div class="tile"><div class="tile-v">${F.pct(st.brlPct)}</div><div class="tile-l">Barrel %</div></div>
        <div class="tile"><div class="tile-v">${F.pct(st.pullPct)}</div><div class="tile-l">Pull %</div></div>
        <div class="tile"><div class="tile-v">${F.pct(st.centPct)}</div><div class="tile-l">Straight %</div></div>
        <div class="tile"><div class="tile-v">${F.pct(st.oppoPct)}</div><div class="tile-l">Oppo %</div></div>
      </div>
      ${f.bat === '' ? table('t-spray-b', [nameCol, { k: 'n', label: 'BIP', fmt: F.int }, C.avgEV, C.hhPct, C.pullPct, C.oppoPct, C.gbPct], list, { sort: 'n' }) : `<a class="btn" href="#player-${esc(S.players[+f.bat].k)}">Open ${esc(niceName(pname(+f.bat)))}'s page</a>`}`;
  };
  form.onchange = run; form.onsubmit = e => { e.preventDefault(); run(); };
  run();
}

/* ---------- Coach notes saved in Supabase (scouting gameplans + weekly development focus) ----------
   site/supabase.json holds the project URL and its public (anon / publishable) key. Anyone can read notes; only
   signed-in coaches on the coaches list can add them (enforced by Supabase, see supabase-setup.sql). Without the
   file, the site falls back to publishing through GitHub. Notes are never edited in place: each save is a new row
   and the newest one shows, so history is kept. */
const SB = { cfg: undefined };
async function sbCfg() {
  if (SB.cfg !== undefined) return SB.cfg;
  try { const c = await getJSON('supabase.json'); SB.cfg = c && /^https:\/\//.test(c.url || '') && c.anonKey ? { url: c.url.replace(/\/+$/, ''), key: c.anonKey, vapid: c.vapidPublicKey || null } : null; } catch { SB.cfg = null; }
  return SB.cfg;
}
const sbSession = () => ls.get('sb:session', null);
const sbSignOut = () => ls.set('sb:session', null);
async function sbRaw(path, opts = {}, token = null) {
  const c = SB.cfg; if (!c) throw new Error('Supabase is not set up');
  const headers = { apikey: c.key, 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(c.url + path, { ...opts, headers, cache: 'no-store' });
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { /* not JSON */ }
  if (!r.ok) {
    const m = d?.msg || d?.message || d?.error_description || d?.error || `error ${r.status}`;
    throw new Error(/invalid login credentials/i.test(m) ? 'Wrong email or password.' : /coach list/i.test(m) ? "This account isn't on the coach list." : m);
  }
  return d;
}
function sbStore(d, name) { ls.set('sb:session', { at: d.access_token, rt: d.refresh_token, exp: Date.now() + (d.expires_in || 3600) * 1000, uid: d.user?.id, email: d.user?.email, name }); }
async function sbToken() {
  const s = sbSession(); if (!s) throw new Error('Sign in first.');
  if (Date.now() < s.exp - 60000) return s.at;
  try { sbStore(await sbRaw('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: s.rt }) }), s.name); }
  catch { sbSignOut(); throw new Error('Your sign-in expired. Sign in again.'); }
  return sbSession().at;
}
async function sbSignIn(email, password) {
  const d = await sbRaw('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) });
  sbStore(d, null);
  const rows = await sbRaw(`/rest/v1/coaches?select=name&user_id=eq.${encodeURIComponent(d.user.id)}`, {}, d.access_token);
  if (!rows?.length) { sbSignOut(); throw new Error("This account isn't on the coach list. Add it in Supabase (see the setup steps)."); }
  sbStore(d, rows[0].name);
  return rows[0].name;
}
async function sbAddNote(kind, subject, body, week = null) {
  const rows = await sbRaw('/rest/v1/notes', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify([{ kind, subject, body, week }]) }, await sbToken());
  return rows[0];
}
const sbNotes = q => sbRaw('/rest/v1/notes?' + q);
// PDFs coaches attach to a development focus: Supabase Storage bucket "feedback" (see supabase-pdfs.sql)
const PDF_MAX = 10 * 1024 * 1024;
const sbFileUrl = path => `${SB.cfg.url}/storage/v1/object/public/feedback/${path.split('/').map(encodeURIComponent).join('/')}`;
async function sbUpload(path, file) {
  const token = await sbToken();
  const r = await fetch(`${SB.cfg.url}/storage/v1/object/feedback/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST', body: file, headers: { apikey: SB.cfg.key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/pdf', 'x-upsert': 'false', 'cache-control': '3600' } });
  if (!r.ok) { let m = `upload failed (${r.status})`; try { const d = await r.json(); m = d.message || d.error || m; } catch { /* not JSON */ } throw new Error(/bucket not found/i.test(m) ? 'PDF storage isn\'t set up yet (run supabase-pdfs.sql in Supabase).' : m); }
  return path;
}
function fileLinks(files) {
  if (!files?.length || !SB.cfg) return '';
  return `<div class="fo-files">${files.map(f => `<a class="fo-file" href="${esc(sbFileUrl(f.path))}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>${esc(f.name)}</a>`).join('')}</div>`;
}
// who may write: with Supabase, anyone signed in as a coach (or who picked a coach profile and will sign in); otherwise a coach profile
const canWrite = () => !!(coachOf(ls.get('me', null)) || (SB.cfg && sbSession()));
// sign-in box shown in place of the Save button until a coach signs in
function signInBox(pre) {
  return `<div class="sb-login" id="${pre}-login"><div class="muted small" style="flex-basis:100%">Sign in with your coach account to save. You stay signed in on this device.</div>
    <input type="email" id="${pre}-email" placeholder="Email" autocomplete="username"><input type="password" id="${pre}-pw" placeholder="Password" autocomplete="current-password">
    <button type="button" class="btn vbtn-hi" id="${pre}-signin">Sign in</button><span class="small sb-err" id="${pre}-err"></span></div>`;
}
function bindSignIn(pre) {
  const b = $(`#${pre}-signin`); if (!b) return;
  const go = async () => {
    const e = $(`#${pre}-err`); e.textContent = ''; b.disabled = true;
    try { await sbSignIn($(`#${pre}-email`).value.trim(), $(`#${pre}-pw`).value); route(); }
    catch (err) { e.textContent = err.message; b.disabled = false; }
  };
  b.onclick = go; $(`#${pre}-pw`).onkeydown = ev => { if (ev.key === 'Enter') go(); };
}
const whoLine = () => { const s = sbSession(); return SB.cfg && s ? `<span class="muted small">Signed in as <b>${esc(s.name || s.email)}</b> · <button type="button" class="linkbtn sb-out">Sign out</button></span>` : ''; };
document.addEventListener('click', e => { if (e.target.closest('.sb-out')) { sbSignOut(); route(); } });
// Save button area for an editor: Supabase save (sign in first if needed) or the GitHub publish fallback
function saveArea(pre, label) {
  if (SB.cfg && !sbSession()) return signInBox(pre);
  return `<div class="gp-actions"><button type="button" class="btn vbtn-hi" id="${pre}-pub">${esc(SB.cfg ? label.replace('Publish', 'Save') : label)}</button><button type="button" class="btn" id="${pre}-cancel">Cancel</button>
    ${whoLine()}<span class="muted small" id="${pre}-msg" style="flex-basis:100%">${SB.cfg ? 'Saves straight to the site: players see it right away.' : 'Publish opens GitHub with it filled in: tap <b>Commit changes</b> and it shows here in a few minutes.'} Start a line with "- " for a bullet.</span></div>`;
}

/* ---------- Scouting: opposing pitchers for our hitters (TruMedia season line + TrackMan pitch data) ---------- */
// A pitcher is identified by school + name, so TrackMan ("Cal", "Smith, John") and TruMedia
// ("California", "John Smith") land on the same page, and a gameplan follows him across seasons.
const fullName = n => normName(niceName(n));
function schoolKey(name) {
  if (!S.aliasMap) { S.aliasMap = new Map(); for (const [canon, al] of Object.entries(S.meta.team_aliases || {})) { S.aliasMap.set(normName(canon), normName(canon)); for (const a of al) S.aliasMap.set(normName(a), normName(canon)); } }
  const n = normName(name); return S.aliasMap.get(n) || n;
}
const GH_REPO = (() => { const h = location.hostname.match(/^([^.]+)\.github\.io$/i), seg = location.pathname.split('/').filter(Boolean)[0]; return h && seg ? `${h[1]}/${seg}` : 'birdballanalytics/BirdballSavant'; })();
const scoutHref = id => '#scout-p-' + encodeURIComponent(id);
async function loadGameplans() {
  if (S.plans) return S.plans;
  let base = {}; try { base = await getJSON('data/' + (S.meta.gameplans?.file || 'gameplans.json')); } catch { /* none yet */ }
  if (SB.cfg) try {
    for (const r of await sbNotes('kind=eq.gameplan&select=subject,body,by_name,created_at&order=created_at.desc&limit=3000')) {
      const at = r.created_at, cur = base[r.subject];
      if (!cur || (cur.at || '') < at) base[r.subject] = { ...(r.body || {}), by: r.by_name || '', at, sb: true };
    }
  } catch (err) { console.warn('gameplans from Supabase:', err.message); }
  S.plans = base;
  return S.plans;
}
async function scoutIndex() {
  if (S.scout) return S.scout;
  const years = (S.meta.ncaa?.years || []).map(y => y.year).sort((a, b) => b - a);
  const year = years[0] ?? null, nc = year != null ? await loadNcaa(year) : null;
  const bcKey = schoolKey('Boston College'), teams = new Map();
  const team = (name, conf) => {
    const k = schoolKey(name); if (!k || k === bcKey) return null;
    if (!teams.has(k)) teams.set(k, { k, name, conf: conf || '', p: new Map() });
    const t = teams.get(k); if (conf && !t.conf) t.conf = conf; return t;
  };
  const pit = (t, name) => { const id = t.k + '~' + fullName(name); if (!t.p.has(id)) t.p.set(id, { id, name: niceName(name), team: t, tm: null, idx: [], hand: '' }); return t.p.get(id); };
  for (const o of nc?.pitching?.list || []) {
    if (!o.team || !o.name) continue;
    const t = team(o.team, o.conf); if (!t) continue; t.name = o.team;   // TruMedia's spelling of the school
    const p = pit(t, o.name); p.tm = o; p.hand = p.hand || (o.hand || '').toUpperCase().slice(0, 1);
  }
  S.players.forEach((pl, i) => {
    if (pl.bc || !(pl.pit || []).length) return;
    const t = team(teamName(pl.t)); if (!t) return;
    const p = pit(t, pl.n); p.idx.push(i); if (pl.th) p.hand = pl.th;
  });
  const byId = new Map(); for (const t of teams.values()) for (const p of t.p.values()) byId.set(p.id, p);
  S.scout = { year, nc, teams, byId, sample: !!nc?.sample };
  return S.scout;
}
const sampleTag = sx => sx.sample ? '<div class="sample-tag">Sample TruMedia numbers (preview only)</div>' : '';

async function pageScout() {
  setNav('scout');
  const sx = await scoutIndex(), plans = await loadGameplans();
  const ui = S.ui.scout || (S.ui.scout = { conf: '', q: '' });
  const confs = [...new Set([...sx.teams.values()].map(t => t.conf).filter(Boolean))].sort();
  if (!ui.conf) ui.conf = confs.includes('ACC') ? 'ACC' : 'all';
  const planCount = t => [...t.p.keys()].filter(id => plans[id]).length;
  const tmCount = t => [...t.p.values()].filter(p => p.idx.length).length;
  const rows = [...sx.teams.values()].filter(t => (ui.conf === 'all' || t.conf === ui.conf || (ui.conf === 'tm' && tmCount(t)) || (ui.conf === 'plans' && planCount(t)))
    && (!ui.q || normName(t.name).includes(normName(ui.q))))
    .map(t => ({ t, name: t.name, conf: t.conf, n: [...t.p.values()].filter(p => p.tm).length, tm: tmCount(t), plans: planCount(t) }));
  const recent = Object.entries(plans).sort((a, b) => (b[1].at || '').localeCompare(a[1].at || '')).slice(0, 8);
  app.innerHTML = `<div class="phead"><div><span class="eyebrow">Opposing pitchers</span><h1>Scouting</h1></div>
    <div class="controls"><select id="sc-conf" aria-label="Teams">${[['tm', 'Teams with TrackMan'], ['plans', 'Teams with gameplans'], ...confs.map(c => [c, c]), ['all', 'All D1']].map(([v, l]) => `<option value="${esc(v)}" ${ui.conf === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <input type="search" id="sc-q" placeholder="Find a team" value="${esc(ui.q)}" style="width:170px"></div></div>
    ${sampleTag(sx)}
    <p class="muted" style="margin-top:0">Pick a team, then a pitcher: season line from TruMedia${sx.year ? ` (${sx.year})` : ''}, pitch plot, pitch metrics and heat maps from our TrackMan games against him, and the staff's gameplan vs RHH and LHH.</p>
    ${recent.length ? `<section class="panel" style="margin-bottom:18px"><div class="panel-h"><h2>Latest gameplans</h2></div><div class="chips">${recent.map(([id, g]) => `<a class="chip" href="${scoutHref(id)}">${esc(g.name || id)} <span class="muted">${esc(g.team || '')}</span></a>`).join('')}</div></section>` : ''}
    ${rows.length ? table('t-scout', [{ k: 'name', label: 'Team', l: true, html: o => `<a href="#scout-t-${encodeURIComponent(o.t.k)}">${esc(o.name)}</a>` }, { k: 'conf', label: 'Conf', l: true },
      { k: 'n', label: 'Pitchers (TruMedia)', fmt: F.int }, { k: 'tm', label: 'With TrackMan', fmt: F.int, tip: 'Pitchers we have pitch-by-pitch TrackMan data on' }, { k: 'plans', label: 'Gameplans', fmt: v => v ? F.int(v) : '' }], rows, { sort: 'name', asc: true, limit: 400 })
      : `<p class="empty">No teams match.${sx.nc ? '' : ' TruMedia data hasn\'t been pulled yet, so only teams we have TrackMan on are listed.'}</p>`}`;
  $('#sc-conf').onchange = e => { ui.conf = e.target.value; route(); };
  $('#sc-q').onchange = e => { ui.q = e.target.value.trim(); route(); };
}

async function pageScoutTeam(k) {
  setNav('scout');
  const sx = await scoutIndex(), plans = await loadGameplans(), t = sx.teams.get(k);
  if (!t) { app.innerHTML = '<p class="empty">Team not found. <a href="#scout">Back to scouting</a></p>'; return; }
  const v = (p, c) => p.tm?.[c] ?? null;
  const rows = [...t.p.values()].map(p => ({ p, name: p.name, hand: p.hand, G: v(p, 'G'), GS: v(p, 'GS'), IP: v(p, 'IP'), ERA: v(p, 'ERA'), WHIP: v(p, 'WHIP'), K: v(p, 'K%|PIT'), BB: v(p, 'BB%|PIT'), FB: v(p, 'FBVel'),
    tm: p.idx.flatMap(i => S.players[i].pit || []).length, plan: plans[p.id] ? 1 : 0 }));
  const nf = c => x => ncaaFmt(c, x);
  app.innerHTML = `<div class="phead"><div><span class="eyebrow">Scouting${t.conf ? ' · ' + esc(t.conf) : ''}</span><h1>${esc(t.name)} pitchers</h1></div><div class="controls"><a class="btn" href="#scout">All teams</a></div></div>
    ${sampleTag(sx)}
    ${table('t-scout-team', [{ k: 'name', label: 'Pitcher', l: true, html: o => `<a href="${scoutHref(o.p.id)}">${esc(o.name)}</a>` }, { k: 'hand', label: 'T', l: true },
      { k: 'G', label: 'G', fmt: F.int }, { k: 'GS', label: 'GS', fmt: F.int }, { k: 'IP', label: 'IP', fmt: nf('IP') }, { k: 'ERA', label: 'ERA', fmt: nf('ERA'), asc: true }, { k: 'WHIP', label: 'WHIP', fmt: nf('WHIP'), asc: true },
      { k: 'K', label: 'K%', fmt: nf('K%') }, { k: 'BB', label: 'BB%', fmt: nf('BB%'), asc: true }, { k: 'FB', label: 'FB velo', fmt: nf('FBVel') },
      { k: 'tm', label: 'TrackMan', html: o => o.tm ? '<span class="sflag good">Pitch data</span>' : '<span class="muted">—</span>', tip: 'We have pitch-by-pitch TrackMan on him (pitch plot and heat maps)' },
      { k: 'plan', label: 'Gameplan', html: o => o.plan ? '✓' : '' }], rows, { sort: rows.some(o => o.IP != null) ? 'IP' : 'tm' })}`;
}

const SC_COUNTS = [['all', 'All counts'], ['first', 'First pitch'], ['ahead', 'Hitter ahead'], ['even', 'Even'], ['behind', 'Pitcher ahead'], ['2k', '2 strikes']];
const scCount = (r, c) => c === 'all' || (c === 'first' && r.b === 0 && r.s === 0) || (c === 'ahead' && r.b > r.s) || (c === 'even' && r.b === r.s && !(r.b === 0 && r.s === 0)) || (c === 'behind' && r.s > r.b) || (c === '2k' && r.s === 2);
function scMixTable(rows, types) {
  const line = c => { const a = rows.filter(r => scCount(r, c)); return `<tr><th class="l">${SC_COUNTS.find(x => x[0] === c)[1]}</th><td>${a.length}</td>${types.map(k => { const n = a.filter(r => r.pt === k).length; return `<td>${a.length ? Math.round(100 * n / a.length) + '%' : '—'}</td>`; }).join('')}</tr>`; };
  return `<table class="sc-mix"><thead><tr><th class="l">Count</th><th>#</th>${types.map(k => `<th>${ptDot(k)}${k}</th>`).join('')}</tr></thead><tbody>${SC_COUNTS.map(([c]) => line(c)).join('')}</tbody></table>`;
}
function planText(s) {   // escape; "- " lines become bullets
  const lines = String(s || '').split(/\r?\n/); let out = '', inList = false;
  for (const l of lines) {
    const m = l.match(/^\s*[-•*]\s+(.*)$/);
    if (m) { if (!inList) { out += '<ul>'; inList = true; } out += `<li>${esc(m[1])}</li>`; continue; }
    if (inList) { out += '</ul>'; inList = false; }
    out += l.trim() ? `<p>${esc(l)}</p>` : '';
  }
  return out + (inList ? '</ul>' : '');
}

async function pageScoutPitcher(id) {
  setNav('scout');
  const sx = await scoutIndex(), plans = await loadGameplans(), p = sx.byId.get(id);
  if (!p) { app.innerHTML = '<p class="empty">Pitcher not found. <a href="#scout">Back to scouting</a></p>'; return; }
  const ui = S.ui['sc:' + id] || (S.ui['sc:' + id] = { season: 'all', pt: 'all', count: 'all', edit: false });
  const seasIds = [...new Set(p.idx.flatMap(i => S.players[i].pit || []))].sort((a, b) => S.meta.seasons.findIndex(s => s.id === a) - S.meta.seasons.findIndex(s => s.id === b));
  for (const s of seasIds) await loadSeason(s);
  const allRows = seasIds.flatMap(s => p.idx.flatMap(i => S.seasons[s].byP.get(i) || []));
  const rows = ui.season === 'all' ? allRows : allRows.filter(r => r.sid === ui.season), tr = rows.filter(r => !r.nt);
  const th = p.hand === 'L' ? 'LHP' : p.hand === 'R' ? 'RHP' : 'P', o = p.tm, nf = (c, v) => ncaaFmt(c, v);
  const plan = plans[id] || null, coach = canWrite();
  const dkey = 'gpdraft:' + id, draft = ls.get(dkey, null);
  // stat line: TruMedia season if we have it, else TrackMan vs BC
  const tmLine = o ? [['G', 'G'], ['GS', 'GS'], ['IP', 'IP'], ['ERA', 'ERA'], ['FIP', 'FIP'], ['WHIP', 'WHIP'], ['K%', 'K%|PIT'], ['BB%', 'BB%|PIT'], ['AVG', 'BA|PIT'], ['Whiff%', 'Whiff%|PIT'], ['Chase%', 'Chase%|PIT'], ['GB%', 'GB%|PIT']]
    .filter(([, c]) => c in o).map(([l, c]) => [l, nf(c, o[c])]) : null;
  const st = stats(rows), ip = st.outs / 3;
  const bcLine = rows.length ? [['G', st.G], ['IP', F.ip(st.outs)], ['RA9', ip ? (9 * st.runs / ip).toFixed(2) : '—'], ['PA', st.PA], ['H', st.H], ['HR', st.HR], ['K%', F.pct(st.kPct)], ['BB%', F.pct(st.bbPct)], ['AVG', F.avg(st.avg)], ['OPS', F.avg(st.ops)], ['Whiff%', F.pct(st.whiff)], ['Chase%', F.pct(st.chase)]] : null;
  const lineHtml = (items) => `<div class="sc-line">${items.map(([l, v]) => `<div><b>${v}</b><span>${l}</span></div>`).join('')}</div>`;
  const ars = arsenal(tr).filter(a => a.pt !== 'UN' && a.n >= 3), types = ars.map(a => a.pt);
  if (ui.pt !== 'all' && !types.includes(ui.pt)) ui.pt = 'all';
  const n1 = v => (v == null ? '—' : v.toFixed(1)), pc = v => (v == null ? '—' : Math.round(v * 100) + '%');
  const split = (lab, s2) => `<tr><th class="l">${lab}</th><td>${s2.PA}</td><td>${F.avg(s2.avg)}</td><td>${F.avg(s2.obp)}</td><td>${F.avg(s2.slg)}</td><td>${s2.HR}</td><td>${F.pct(s2.kPct)}</td><td>${F.pct(s2.bbPct)}</td><td>${F.pct(s2.whiff)}</td><td>${F.pct(s2.chase)}</td></tr>`;
  const hmRows = side => tr.filter(r => r.bs === side && (ui.pt === 'all' || r.pt === ui.pt) && scCount(r, ui.count));
  const seasonOpts = [['all', seasIds.length > 1 ? 'All seasons' : (seasIds[0] ? seasonLabel(seasIds[0]) : 'All')], ...(seasIds.length > 1 ? seasIds.map(s => [s, seasonLabel(s)]) : [])];
  const planCol = (side, txt) => `<div class="gp-col ${side}"><h3>vs ${side.toUpperCase()}</h3>${txt ? planText(txt) : '<p class="muted">No plan written yet.</p>'}</div>`;
  const editor = () => `<div class="gp-edit">
      <label><b class="r">vs RHH</b><textarea id="gp-rhh" rows="8" placeholder="- Sits FB away, elevates with 2K&#10;- Spin is a chase pitch: lay off below the knees">${esc(draft?.rhh ?? plan?.rhh ?? '')}</textarea></label>
      <label><b class="l">vs LHH</b><textarea id="gp-lhh" rows="8" placeholder="- Changeup is his out pitch&#10;- Hunt FB middle-in early">${esc(draft?.lhh ?? plan?.lhh ?? '')}</textarea></label>
      ${saveArea('gp', 'Publish')}${SB.cfg && !sbSession() ? '<div class="gp-actions"><button type="button" class="btn" id="gp-cancel">Cancel</button></div>' : ''}</div>`;
  app.innerHTML = `<div class="phead"><div><span class="eyebrow"><a href="#scout-t-${encodeURIComponent(p.team.k)}">${esc(p.team.name)}</a>${p.team.conf ? ' · ' + esc(p.team.conf) : ''}</span><h1>${esc(p.name)} <span class="sc-hand">${th}</span></h1></div>
    <div class="controls">${tr.length ? segmented('sc-season', seasonOpts, ui.season, v => { ui.season = v; route(); }) : ''}<a class="btn" href="#scout-t-${encodeURIComponent(p.team.k)}">${esc(p.team.name)} staff</a></div></div>
    ${sampleTag(sx)}
    <section class="panel sc-sec"><div class="panel-h"><h2>Stat line</h2><span class="note">${tmLine ? `TruMedia ${sx.year} season` : 'No TruMedia line for him'}</span></div>
      ${tmLine ? lineHtml(tmLine) : ''}
      ${bcLine ? `${tmLine ? '<div class="panel-h" style="margin:14px 0 8px"><h3 style="margin:0">Against BC</h3><span class="note">TrackMan · RA9 = runs per 9 (earned runs aren\'t marked)</span></div>' : ''}${lineHtml(bcLine)}` : ''}
      ${!tmLine && !bcLine ? '<p class="empty">No numbers for him yet.</p>' : ''}</section>
    ${tr.length ? `
    <div class="grid2 sc-sec">
      <section class="panel"><div class="panel-h"><h2>Pitch plot</h2><span class="note">${tr.length} TrackMan pitches · pitcher's view</span></div>
        <div class="sc-mv">${movementChart(tr, new Set(types), { plain: true })}</div>
        <div class="chips">${ars.map(a => `<span class="chip">${ptDot(a.pt)}${PT[a.pt].n} · ${a.n}</span>`).join('')}</div></section>
      <section class="panel"><div class="panel-h"><h2>Splits</h2><span class="note">Against BC</span></div>
        <div class="tbl-wrap"><table><thead><tr><th class="l">vs</th><th>PA</th><th>AVG</th><th>OBP</th><th>SLG</th><th>HR</th><th>K%</th><th>BB%</th><th>Whiff%</th><th>Chase%</th></tr></thead>
        <tbody>${split('All', st)}${split('RHH', stats(rows.filter(r => r.bs === 'R')))}${split('LHH', stats(rows.filter(r => r.bs === 'L')))}</tbody></table></div>
        <h3 style="margin:16px 0 6px">Pitch mix by count</h3>
        <div class="sc-mixes"><div><div class="sc-side r">vs RHH</div>${scMixTable(tr.filter(r => r.bs === 'R'), types)}</div><div><div class="sc-side l">vs LHH</div>${scMixTable(tr.filter(r => r.bs === 'L'), types)}</div></div></section>
    </div>
    <section class="panel sc-sec"><div class="panel-h"><h2>Pitch metrics</h2></div>
      <div class="tbl-wrap"><table><thead><tr><th class="l">Pitch</th><th>#</th><th>vs RHH</th><th>vs LHH</th><th>Velo</th><th>Max</th><th>Spin</th><th>IVB</th><th>HB</th><th>VAA</th><th>Ext</th><th>RelH</th><th>Zone%</th><th>Whiff%</th><th>Chase%</th><th>AVG</th></tr></thead>
      <tbody>${ars.map(a => `<tr><th class="l">${ptDot(a.pt)}${PT[a.pt].n}</th><td>${a.n}</td><td>${pc(a.useR)}</td><td>${pc(a.useL)}</td><td>${n1(a.v)}</td><td>${n1(a.vmax)}</td><td>${a.spin == null ? '—' : Math.round(a.spin)}</td><td>${n1(a.ivb)}</td><td>${n1(a.hb)}</td><td>${n1(a.vaa)}</td><td>${n1(a.ext)}</td><td>${n1(a.rh)}</td><td>${pc(a.zone)}</td><td>${pc(a.whiff)}</td><td>${pc(a.chase)}</td><td>${F.avg(a.ba)}</td></tr>`).join('')}</tbody></table></div></section>
    <section class="panel sc-sec"><div class="panel-h"><h2>Heat maps</h2><span class="note">Where he throws it · catcher's view</span></div>
      <div class="controls" style="margin-bottom:10px">${segmented('sc-pt', [['all', 'All pitches'], ...types.map(k => [k, PT[k].n])], ui.pt, v => { ui.pt = v; route(); })}
        <select id="sc-count" aria-label="Count">${SC_COUNTS.map(([v, l]) => `<option value="${v}" ${ui.count === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="sc-heat">${['R', 'L'].map(sd => { const a = hmRows(sd); return `<div><div class="sc-side ${sd === 'R' ? 'r' : 'l'}">vs ${sd}HH <span class="muted">${a.length} pitches</span></div>${heatMap(a, true)}</div>`; }).join('')}</div></section>`
    : `<section class="panel sc-sec"><div class="panel-h"><h2>Pitch data</h2></div><p class="muted" style="margin:0">No TrackMan pitches on him yet, so there's no pitch plot, pitch metrics or heat maps. They fill in once we face him, or once his team's TrackMan files are added to the data folder.${o && o.FBVel != null ? ` From TruMedia: fastball ${nf('FBVel', o.FBVel)} mph (max ${nf('MaxFBVel', o.MaxFBVel)})${o.FBSpin != null ? `, ${nf('FBSpin', o.FBSpin)} rpm` : ''}${o.Extension != null ? `, ${nf('Extension', o.Extension)} ft extension` : ''}.` : ''}</p></section>`}
    <section class="panel sc-sec gp"><div class="panel-h"><h2>Gameplan</h2><span class="note">${plan ? `${plan.by ? 'By ' + esc(plan.by) + ' · ' : ''}${plan.at ? esc(new Date(plan.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })) : ''}` : ''}
      ${coach && !ui.edit ? `<button type="button" class="btn" id="gp-open">${plan ? 'Edit gameplan' : 'Write gameplan'}</button>` : ''}</span></div>
      ${ui.edit && coach ? editor() : `<div class="gp-cols">${planCol('rhh', plan?.rhh)}${planCol('lhh', plan?.lhh)}</div>${!coach ? '<p class="muted small" style="margin:10px 0 0">Coaches: pick your name under Profile to write gameplans.</p>' : ''}`}</section>`;
  bindSignIn('gp');
  const sc = $('#sc-count'); if (sc) sc.onchange = () => { ui.count = sc.value; route(); };
  const op = $('#gp-open'); if (op) op.onclick = () => { ui.edit = true; route(); };
  if (ui.edit && coach) {
    const ta = () => ({ rhh: $('#gp-rhh').value, lhh: $('#gp-lhh').value });
    ['#gp-rhh', '#gp-lhh'].forEach(s => $(s).addEventListener('input', () => ls.set(dkey, ta())));
    $('#gp-cancel').onclick = () => { ui.edit = false; route(); };
    const pub = $('#gp-pub'); if (pub) pub.onclick = async () => {
      if (SB.cfg) {
        const t = ta(), body = { name: p.name, team: p.team.name, rhh: t.rhh.trim(), lhh: t.lhh.trim() };
        pub.disabled = true; $('#gp-msg').textContent = 'Saving…';
        try { const r = await sbAddNote('gameplan', id, body); S.plans[id] = { ...body, by: r.by_name || '', at: r.created_at, sb: true }; ls.set(dkey, null); ui.edit = false; route(); }
        catch (err) { pub.disabled = false; $('#gp-msg').innerHTML = `<span class="sb-err">Not saved: ${esc(err.message)}</span> Your text is kept on this device.`; if (!sbSession()) route(); }
        return;
      }
      const t = ta(), now = new Date(), stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
      const rec = { id, name: p.name, team: p.team.name, rhh: t.rhh.trim(), lhh: t.lhh.trim(), by: coachOf(ls.get('me', null))?.name || '', at: now.toISOString() };
      const fn = `${id.replace(/[^a-z0-9]+/g, '-')}--${stamp}.json`;
      const url = `https://github.com/${GH_REPO}/new/main/data/gameplans?filename=${encodeURIComponent(fn)}&value=${encodeURIComponent(JSON.stringify(rec, null, 2) + '\n')}`;
      window.open(url, '_blank', 'noopener');
      $('#gp-msg').innerHTML = '<b>GitHub opened in a new tab.</b> Tap <b>Commit changes</b> there; the plan shows here for everyone once the site rebuilds (a few minutes). Your text stays saved on this device until then.';
    };
  }
}

async function pageGames() {
  setNav('games');
  const se = await loadSeason(S.season);
  const list = se.games.map((g, gi) => ({ ...g, gi })).reverse();
  app.innerHTML = `<div class="phead"><div><span class="eyebrow">${esc(seasonLabel(S.season))}</span><h1>Games</h1></div>
    <div class="controls">${seasonSelect('gm-season', v => { setSeason(v); route(); })}</div></div>
    <div class="games-list">${list.map(g => gameRow(se, g)).join('') || '<p class="empty">No games in this season.</p>'}</div>`;
}

function gameEveryQueue(g, rows) {
  // every pitch BC hitters saw in the game, in order
  return groupPAs(rows).flatMap(pa => {
    const f = pa.rows[0], role = 'hit';
    if (!isBC(S.players[f.h]?.t)) return [];
    const t = `${f.top ? 'Top' : 'Bot'} ${f.inn} · ${niceName(pname(f.h))} vs ${niceName(pname(f.p))}`;
    const per = pa.rows.map((r, k) => ({ r, k, c: pitchClips(r, role) })).filter(o => o.c.length);
    if (!per.length) { const whole = paClips(pa.rows, role); return whole.length ? [{ t: `${t} · whole at-bat`, clips: whole }] : []; }
    return per.map(({ r, k, c }) => ({ t: `${t} · pitch ${k + 1}: ${r.b}-${r.s} ${PT[r.pt]?.n || ''} ${r.v != null ? F.f1(r.v) + ' mph' : ''} · ${pitchDesc(r)}`, clips: c }));
  });
}
async function pageGame(sid, gi) {
  setNav('games');
  const se = await loadSeason(sid); const g = se.games[gi];
  if (!g) { app.innerHTML = '<p class="err">That game was not found.</p>'; return; }
  const rows = se.rows.filter(r => r.g === gi);
  const lines = (key, filt) => {
    const m = new Map(); rows.filter(filt).forEach(r => { if (!m.has(r[key])) m.set(r[key], []); m.get(r[key]).push(r); });
    return [...m].map(([i, a]) => ({ i, name: pname(i), ...stats(a), ...pitchShape(a) }));
  };
  const intra = !g.opp;
  // every pitch BC hitters saw, in order
  const everyQ = gameEveryQueue(g, rows);
  const everyV = everyQ.length ? vbtn(everyQ, `Watch every pitch (${everyQ.length})`, 'btn vbtn-hi') : '';
  const gameV = everyV + ((g.vid || []).length ? vbtn([{ t: `${fmtDate(g.d, true)} ${g.opp ? `BC ${g.home ? 'vs' : '@'} ${teamName(g.opp)}` : 'Intrasquad'} · full game`, clips: g.vid }], 'Full game video', 'btn vbtn-hi') : '');
  const bcBat = lines('h', r => isBC(S.players[r.h].t));
  bcBat.forEach(o => { o.dec = decisionStats(se, rows.filter(r => r.h === o.i)); o.decPct = o.dec.pct; o.decN = o.dec.good; });
  const tDec = decisionStats(se, rows.filter(r => isBC(S.players[r.h].t)));
  const teamDecLine = tDec.n ? `<span class="note">BC good decisions: ${tDec.good} of ${tDec.n} (${F.pct(tDec.pct)}%)</span>` : '';
  const bb = rows.filter(r => r.c === 'X' && r.ev != null && isBC(S.players[r.h].t)).sort((a, b) => b.ev - a.ev).slice(0, 15)
    .map(r => ({ i: r.h, name: pname(r.h), ev: r.ev, la: r.la, dist: r.dist, r: r.r, inn: r.inn, pit: r.p, team: S.players[r.h].t }));
  const decCols = rows.some(rvUsable) ? [
    { k: 'decN', label: 'Good Dec.', html: r => esc(decTxt(r.dec)), tip: 'Good swing/take decisions out of every pitch he saw' },
    { k: 'decPct', label: 'Good Dec. %', fmt: F.pct, tip: 'Share of pitches where he made the right swing/take decision for the pitch location and count' }] : [];
  const batCols = [nameCol, C.PA, C.AB, C.H, C['2B'], C.HR, C.BB, C.K, C.bbe, C.avgEV, C.maxEV, { k: 'hh', label: 'Hard Hit', get: r => r.hhPct != null ? Math.round(r.hhPct * r.bbe) : null, fmt: F.int }, C.xwoba, ...decCols];
  const anyV = rows.some(r => r.vid != null);
  const pbpCol = role => ({ k: 'pbp', label: '', l: true, get: () => 0, html: r => `<a class="loglink" href="#pg-${sid}-${gi}-${role}-${esc(S.players[r.i].k)}">Pitch by pitch ›</a>` });
  const vcol = role => ({ k: 'vid', label: 'Video', l: true, get: r => rows.filter(x => (role === 'hit' ? x.h : x.p) === r.i && x.vid != null).length,
    html: r => rows.some(x => (role === 'hit' ? x.h : x.p) === r.i && x.vid != null) ? `<a class="vbtn vbtn-sm" href="#pg-${sid}-${gi}-${role}-${esc(S.players[r.i].k)}" aria-label="Watch ${esc(niceName(pname(r.i)))}">▶ Watch</a>` : '' });
  if (g.nt) {
    app.innerHTML = `
  <div class="phead"><div><span class="eyebrow">${esc(fmtDate(g.d, true))} · ${g.bb ? 'Results + batted balls' : 'Results only'}</span>
    <h1>BC ${g.home ? 'vs' : '@'} ${esc(teamName(g.opp))}</h1></div><div class="controls">${gameV}<a class="btn" href="#games">All games</a></div></div>
  <p class="muted small" style="margin:0">${g.bb ? 'Plate-appearance results plus TrackMan batted-ball data. Exit velocity, launch angle, xwOBA and the spray chart use these balls in play; pitch-level stats like swing and chase rates are not available for this game.' : 'No TrackMan file for this game. Plate-appearance results count toward AVG, OBP, SLG, wOBA, K% and BB%, and are left out of tracked stats like exit velocity and xwOBA.'}</p>
  <section><div class="panel-h"><h2>BC hitters</h2></div>${table('t-gbat', [nameCol, C.PA, C.AB, C.H, C['2B'], C['3B'], C.HR, C.BB, C.K, C.HBP, C.avg, C.obp, C.slg, ...(g.bb ? [C.bbe, C.avgEV, C.maxEV, C.xwoba] : [])], bcBat, { sort: 'PA', total: { ...stats(rows), _label: 'BC total' } })}</section>
  ${g.bb ? `<section class="grid-pp"><div class="panel"><div class="panel-h"><h2>Spray chart</h2></div><div class="chart-box">${sprayChart(rows, { showBatter: true })}</div></div>
    <div><div class="panel-h"><h2>Hardest-hit balls</h2></div>${table('t-gbb', [nameCol, { k: 'ev', label: 'EV', fmt: F.f1 }, { k: 'la', label: 'LA', fmt: F.f1 }, { k: 'dist', label: 'Dist', fmt: F.int }, { k: 'r', label: 'Result', l: true, html: r => resBadge(r.r) }],
      rows.filter(r => r.c === 'X' && r.ev != null).sort((a, b) => b.ev - a.ev).slice(0, 15).map(r => ({ i: r.h, name: pname(r.h), ev: r.ev, la: r.la, dist: r.dist, r: r.r })), { sort: 'ev' })}</div></section>` : ''}`;
    return;
  }
  app.innerHTML = `
  <div class="phead"><div><span class="eyebrow">${esc(fmtDate(g.d, true))} · ${esc(g.st)}</span>
    <h1>${intra ? 'Intrasquad' : `BC ${g.home ? 'vs' : '@'} ${esc(teamName(g.opp))}`}</h1></div>
    <div class="controls">${gameV}<a class="btn" href="#games">All games</a></div></div>
  <section><div class="panel-h"><h2>BC hitters</h2>${teamDecLine || (anyV ? '<span class="note">▶ opens that player\'s at-bats with video</span>' : '')}</div>${table('t-gbat', [...batCols, ...(anyV ? [vcol('hit')] : []), pbpCol('hit')], bcBat, { sort: 'PA' })}</section>
  <section><div class="panel-h"><h2>Hardest-hit balls</h2><span class="note">BC hitters</span></div>
    ${table('t-gbb', [nameCol, { k: 'inn', label: 'Inn', fmt: F.int }, { k: 'ev', label: 'EV', fmt: F.f1 }, { k: 'la', label: 'LA', fmt: F.f1 }, { k: 'dist', label: 'Dist', fmt: F.int }, { k: 'r', label: 'Result', l: true, html: r => resBadge(r.r) }, { k: 'pit', label: 'Pitcher', l: true, html: r => esc(niceName(pname(r.pit))), get: r => pname(r.pit) }], bb, { sort: 'ev' })}</section>`;
}

/* ---------- TruMedia / NCAA ---------- */
const LOWER_BETTER = new Set(['K%', 'Chase%', 'Whiff%', 'InZoneWhiff%', 'ERA', 'FIP', 'WHIP', 'BB/9', 'BB%|PIT', 'BA|PIT', 'OBP|PIT', 'SLG|PIT', 'wOBA|PIT', 'xwOBA|PIT', 'xBA|PIT', 'ExitVel|PIT', 'HardHit%|PIT', 'Barrel%|PIT']);
const AVG_STATS = new Set(['AVG', 'OBP', 'SLG', 'OPS', 'ISO', 'BABIP', 'wOBA', 'xwOBA', 'xBA', 'xSLG']);
function ncaaFmt(col, v) {
  if (v == null || !isFinite(v)) return '—';
  const base = col.replace('|PIT', '');
  if (base.startsWith('Hit+')) return String(Math.round(v));
  if (col.includes('%')) return (v * 100).toFixed(1);
  if (AVG_STATS.has(base) || base === 'BA') return F.avg(v);
  if (['ERA', 'FIP', 'WHIP', 'K/9', 'BB/9'].includes(base)) return v.toFixed(2);
  if (base === 'IP') return v.toFixed(1);
  if (/Spin/.test(base)) return F.int(v);
  if (/Vel|Ang|Extension|BatSpeed/.test(base)) return v.toFixed(1);
  return Number.isInteger(v) ? F.int(v) : v.toFixed(1);
}
async function loadNcaa(year) {
  S.ncaa = S.ncaa || {};
  if (S.ncaa[year]) return S.ncaa[year];
  const m = (S.meta.ncaa?.years || []).find(y => y.year === year);
  if (!m) return null;
  const j = await getJSON('data/' + m.file);
  for (const side of ['hitting', 'pitching']) {
    const d = j[side]; if (!d) continue;
    const pctCols = d.stats.filter(c => c.includes('%'));
    const max = {}; for (const c of pctCols) max[c] = 0;
    d.list = d.rows.map(r => {
      const o = {}; d.fields.forEach((f, i) => o[f] = r[i]);
      d.stats.forEach((c, i) => { o[c] = r[d.fields.length + i]; });
      for (const c of pctCols) if (o[c] != null) max[c] = Math.max(max[c], Math.abs(o[c]));
      return o;
    });
    // TruMedia may send percentages as 25.3 or 0.253; store fractions
    for (const c of pctCols) if (max[c] > 1.5) d.list.forEach(o => { if (o[c] != null) o[c] = o[c] / 100; });
    const q = j.qualify || {};
    d.qual = o => side === 'hitting' ? (o.PA ?? 0) >= (q.hitting_PA ?? 100) : (o.IP ?? 0) >= (q.pitching_IP ?? 25);
  }
  S.ncaa[year] = j;
  return j;
}
function ncaaYearFor(seasonId) {
  const ys = (S.meta.ncaa?.years || []).map(y => y.year).sort((a, b) => a - b);
  if (!ys.length) return null;
  const want = parseInt(seasonId, 10);
  return ys.includes(want) ? want : (ys.filter(y => y <= want).pop() ?? ys[ys.length - 1]);
}
async function p4Alt(seasonId, side) {
  const year = ncaaYearFor(seasonId); if (year == null) return null;
  const j = await loadNcaa(year); const d = j?.[side]; if (!d) return null;
  const map = j.percentile_map?.[side] || {};
  const p4 = d.list.filter(o => o.p4), pool = p4.filter(o => d.qual(o));
  if (!pool.length) {   // nothing to rank against yet: fall back to BC and say why
    const q = j.qualify || {};
    S.p4Why = !p4.length ? `no Power 4 ${side === 'hitting' ? 'hitters' : 'pitchers'} identified in the ${year} TruMedia data yet (see Data status)`
      : `none of the ${p4.length} Power 4 ${side === 'hitting' ? 'hitters' : 'pitchers'} in the ${year} TruMedia data reach ${side === 'hitting' ? (q.hitting_PA ?? 100) + ' PA' : (q.pitching_IP ?? 25) + ' IP'}${d.stats.includes(side === 'hitting' ? 'PA' : 'IP') ? '' : ` (TruMedia sent no ${side === 'hitting' ? 'PA' : 'IP'} column)`}`;
    return null;
  }
  S.p4Why = '';
  return { year, n: pool.length, values: k => { const c = map[k]; return c && d.stats.includes(c) ? pool.map(o => o[c]).filter(v => v != null) : null; } };
}

async function pageNcaa() {
  setNav('ncaa');
  const years = (S.meta.ncaa?.years || []).map(y => y.year).sort((a, b) => b - a);
  if (!years.length) { app.innerHTML = '<p class="empty">TruMedia data has not been pulled yet. See the Data status page.</p>'; return; }
  const ui = S.ui.ncaa || (S.ui.ncaa = { year: years[0], side: 'hitting', scope: 'p4', team: '', q: '', min: null });
  ui.side = 'hitting';
  if (!years.includes(ui.year)) ui.year = years[0];
  const j = await loadNcaa(ui.year), d = j[ui.side];
  const opt = (arr, v) => arr.map(([k, l]) => `<option value="${esc(k)}" ${String(v) === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const p4confs = [...new Set((d?.list || []).filter(o => o.p4).map(o => o.conf).filter(Boolean))].sort();
  const minKey = ui.side === 'hitting' ? 'PA' : 'IP';
  const minDef = ui.side === 'hitting' ? (j.qualify?.hitting_PA ?? 100) : (j.qualify?.pitching_IP ?? 25);
  const min = ui.min ?? minDef;
  const inScope = o => ui.scope === 'all' ? true : ui.scope === 'p4' ? o.p4 : (o.conf === ui.scope);
  const teams = [...new Set((d?.list || []).filter(inScope).map(o => o.team))].sort();
  const q = ui.q.trim().toLowerCase();
  const rows = (d?.list || []).filter(o => inScope(o) && (!ui.team || o.team === ui.team) && (!q || o.name.toLowerCase().includes(q)) && (o[minKey] ?? 0) >= min);
  const statCols = (d?.stats || []).map(c => ({ k: c, label: c.replace('|PIT', ''), fmt: v => ncaaFmt(c, v), asc: LOWER_BETTER.has(c) }));
  const tid = `t-ncaa-${ui.side}`;
  if (!S.sort[tid]) S.sort[tid] = { k: ui.side === 'hitting' ? (d?.stats.includes('OPS') ? 'OPS' : 'PA') : (d?.stats.includes('IP') ? 'IP' : d?.stats[0]), asc: false };
  app.innerHTML = `
  <div class="phead"><div><span class="eyebrow">TruMedia · NCAA Division I · ${ui.year}</span><h1>NCAA Research</h1></div>
    <div class="controls"><label for="nc-year">Season</label><select id="nc-year">${opt(years.map(y => [y, y]), ui.year)}</select></div></div>
  <div class="controls"><label for="nc-scope">Scope</label><select id="nc-scope">${opt([['p4', 'Power 4'], ['all', 'All D1'], ...p4confs.map(c => [c, c])], ui.scope)}</select>
    <label for="nc-team">Team</label><select id="nc-team"><option value="">All teams</option>${opt(teams.map(t => [t, t]), ui.team)}</select>
    <label for="nc-q">Player</label><input id="nc-q" type="search" placeholder="Search name" value="${esc(ui.q)}" style="width:150px">
    <label for="nc-min">Min ${minKey}</label><input id="nc-min" type="number" min="0" value="${min}"></div>
  <span class="muted small">${F.int(rows.length)} players${rows.length > 500 ? ' · showing the top 500 for the current sort' : ''} · pulled ${esc(new Date(j.pulled).toLocaleDateString())}</span>
  ${table(tid, [{ k: 'name', label: 'Player', l: true, get: r => r.name, html: r => `<a href="#ncaa-p-${ui.year}-${ui.side}-${encodeURIComponent(r.id || r.name).replace(/%/g, '~')}">${esc(r.name)}</a>` },
    { k: 'team', label: 'Team', l: true, asc: true }, { k: 'pos', label: 'Pos', l: true, asc: true }, ...statCols], rows, { limit: 500 })}`;
  $('#nc-year').onchange = e => { ui.year = +e.target.value; route(); };
  $('#nc-scope').onchange = e => { ui.scope = e.target.value; ui.team = ''; route(); };
  $('#nc-team').onchange = e => { ui.team = e.target.value; route(); };
  $('#nc-min').onchange = e => { ui.min = Math.max(0, +e.target.value || 0); route(); };
  let t; $('#nc-q').oninput = e => { clearTimeout(t); t = setTimeout(() => { ui.q = e.target.value; route().then(() => { const el = $('#nc-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }); }, 250); };
}

async function pageNcaaPlayer(year, side, rawId) {
  setNav('ncaa');
  const id = decodeURIComponent(rawId.replace(/~/g, '%'));
  const j = await loadNcaa(year); const d = j?.[side];
  const o = d?.list.find(x => (x.id || x.name) === id);
  if (!o) { app.innerHTML = '<p class="err">Player not found in the TruMedia data.</p>'; return; }
  const map = j.percentile_map?.[side] || {};
  const pool = d.list.filter(x => x.p4 && d.qual(x));
  const defs = (side === 'hitting' ? HIT_PCT : PIT_PCT).filter(df => map[df[1]] && d.stats.includes(map[df[1]]))
    .map(([lab, k, dir, fmt]) => [lab, map[k], dir, v => ncaaFmt(map[k], v)]);
  const me = { ...o, q: d.qual(o) };
  const other = side === 'hitting' ? 'pitching' : 'hitting';
  const twoWay = null;
  app.innerHTML = `
  <div class="player-head"><div>
    <span class="eyebrow">${esc(o.team)}${o.conf ? ' · ' + esc(o.conf) : ''} · ${year} · TruMedia</span>
    <h1>${esc(o.name)}</h1>
    <div class="bio">${o.pos ? `<span><b>${esc(o.pos)}</b></span>` : ''}${o.hand ? `<span>${side === 'hitting' ? 'Bats' : 'Throws'} <b>${esc(o.hand)}</b></span>` : ''}<span>${o.p4 ? 'Power 4' : 'Division I'}</span></div>
  </div><div class="controls">${twoWay ? `<a class="btn" href="#ncaa-p-${year}-${other}-${encodeURIComponent(id).replace(/%/g, '~')}">${other === 'pitching' ? 'Pitching' : 'Hitting'} card</a>` : ''}<a class="btn" href="#ncaa">Back to research</a></div></div>
  <section class="grid-pp">
    <div class="panel"><div class="panel-h"><h2>Percentile rankings</h2><span class="note">vs ${pool.length} qualified Power 4 ${side === 'hitting' ? 'hitters' : 'pitchers'}, ${year}${me.q ? '' : ' · below the qualifying minimum, shown faded'}</span></div>
      ${defs.length ? pctBars(defs.map(df => [df[0], df[1], df[2], df[3]]), me, pool) : '<p class="empty">No percentile stats available for this player.</p>'}</div>
    <div class="panel"><div class="panel-h"><h2>${year} season</h2></div>
      <dl class="gloss" style="grid-template-columns:minmax(90px,140px) minmax(0,1fr)">${d.stats.map(c => `<dt>${esc(c.replace('|PIT', ''))}</dt><dd style="color:var(--ink)">${ncaaFmt(c, o[c])}</dd>`).join('')}</dl></div>
  </section>`;
}

/* ---------- player page ---------- */
/* ---------- Weekly development focus (coaches publish from the player page through GitHub) ---------- */
async function loadFocus(key) {
  if (!S.focusJ) { try { S.focusJ = await getJSON('data/' + (S.meta.focus?.file || 'focus.json')); } catch { S.focusJ = {}; } }
  S.focusC = S.focusC || {};
  if (S.focusC[key]) return S.focusC[key];
  let list = [...(S.focusJ[key] || [])];
  if (SB.cfg) try {
    const rows = await sbNotes(`kind=eq.focus&subject=eq.${encodeURIComponent(key)}&select=body,week,by_name,created_at&order=created_at.desc&limit=40`);
    list = list.concat(rows.map(r => ({ focus: r.body?.focus || '', files: r.body?.files || [], week: r.week || '', by: r.by_name || '', at: r.created_at })));
  } catch (err) { console.warn('focus from Supabase:', err.message); }
  list.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  return (S.focusC[key] = list);
}
const weekOf = d => { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };   // that week's Monday
const fmtWeek = d => 'Week of ' + (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T12:00:00') : new Date(d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
function focusPanel(key, p, list, ui) {
  const coach = canWrite(), cur = list[0] || null, dkey = 'focusdraft:' + key, draft = ls.get(dkey, null);
  const thisWeek = cur && weekOf(cur.at).getTime() === weekOf(new Date()).getTime();
  const by = r => [r.by, r.at && new Date(r.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })].filter(Boolean).map(esc).join(' · ');
  const past = list.slice(1, 13);
  return `<section class="panel focus"><div class="panel-h"><h2>Development focus</h2><span class="note">${cur ? `${esc(fmtWeek(cur.week || weekOf(cur.at)))}${thisWeek ? '' : ' <span class="sflag">not updated this week</span>'}` : ''}
      ${coach && !ui.focusEdit ? `<button type="button" class="btn" id="fo-open">${cur ? 'Update focus' : 'Write focus'}</button>` : ''}</span></div>
    ${ui.focusEdit && coach ? `<div class="fo-edit"><textarea id="fo-txt" rows="6" placeholder="- Stay through the middle on FBs away&#10;- Two-strike approach: shorten up, choke 1 inch">${esc(draft ?? cur?.focus ?? '')}</textarea>
      ${SB.cfg && sbSession() ? `<div class="fo-attach"><label class="btn"><input type="file" id="fo-pdf" accept="application/pdf,.pdf" multiple hidden>Attach PDF</label><span class="muted small" id="fo-picked">Optional: weekly feedback or a plan as a PDF (up to 10 MB each).</span></div>` : ''}
      ${saveArea('fo', 'Publish for ' + fmtWeek(weekOf(new Date())))}${SB.cfg && !sbSession() ? '<div class="gp-actions"><button type="button" class="btn" id="fo-cancel">Cancel</button></div>' : ''}</div>`
    : cur ? `<div class="fo-cur">${planText(cur.focus)}${fileLinks(cur.files)}<div class="muted small">${by(cur)}</div></div>` : `<p class="muted" style="margin:0">No development focus written yet.${coach ? '' : ' Coaches: pick your name under Profile to write one.'}</p>`}
    ${past.length && !ui.focusEdit ? `<details class="fo-past"><summary>Past weeks (${past.length})</summary>${past.map(r => `<div class="fo-wk"><div class="fo-wk-h">${esc(fmtWeek(r.week || weekOf(r.at)))} <span class="muted small">${by(r)}</span></div>${planText(r.focus)}${fileLinks(r.files)}</div>`).join('')}</details>` : ''}</section>`;
}
function bindFocus(key, p, ui) {
  if (!canWrite()) return;
  bindSignIn('fo');
  const op = $('#fo-open'); if (op) op.onclick = () => { ui.focusEdit = true; route(); };
  if (!ui.focusEdit) return;
  const dkey = 'focusdraft:' + key, ta = $('#fo-txt');
  ta.addEventListener('input', () => ls.set(dkey, ta.value)); ta.focus();
  $('#fo-cancel').onclick = () => { ui.focusEdit = false; route(); };
  const pick = $('#fo-pdf');
  if (pick) pick.onchange = () => {
    const msg = $('#fo-msg'); if (msg && msg.querySelector('.sb-err')) msg.textContent = 'Saves straight to the site: players see it right away.';
    const fs = [...pick.files], big = fs.filter(f => f.size > PDF_MAX), bad = fs.filter(f => !/\.pdf$/i.test(f.name) && f.type !== 'application/pdf');
    $('#fo-picked').innerHTML = bad.length ? `<span class="sb-err">Only PDF files: ${esc(bad.map(f => f.name).join(', '))}</span>`
      : big.length ? `<span class="sb-err">Over 10 MB: ${esc(big.map(f => f.name).join(', '))}</span>`
      : fs.length ? `Attached: <b>${esc(fs.map(f => f.name).join(', '))}</b>` : 'Optional: weekly feedback or a plan as a PDF (up to 10 MB each).';
  };
  const pub = $('#fo-pub'); if (pub) pub.onclick = async () => {
    if (SB.cfg) {
      const week = weekOf(new Date()), wk = `${week.getFullYear()}-${String(week.getMonth() + 1).padStart(2, '0')}-${String(week.getDate()).padStart(2, '0')}`;
      const fs = pick ? [...pick.files] : [], text = ta.value.trim();
      if (fs.some(f => f.size > PDF_MAX || (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf'))) { $('#fo-msg').innerHTML = '<span class="sb-err">Remove the files that aren\'t PDFs or are over 10 MB.</span>'; return; }
      if (!text && !fs.length) { $('#fo-msg').innerHTML = '<span class="sb-err">Write something or attach a PDF first.</span>'; return; }
      pub.disabled = true;
      try {
        const files = [];
        for (const [n, f] of fs.entries()) {
          $('#fo-msg').textContent = `Uploading ${f.name} (${n + 1} of ${fs.length})…`;
          const safe = f.name.replace(/\.pdf$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60) || 'feedback';
          const path = `${key}/${wk}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}-${safe}.pdf`;
          await sbUpload(path, f); files.push({ name: f.name, path, size: f.size });
        }
        $('#fo-msg').textContent = 'Saving…';
        const r = await sbAddNote('focus', key, { focus: text, name: niceName(p.n), ...(files.length ? { files } : {}) }, wk);
        (S.focusC[key] = S.focusC[key] || []).unshift({ focus: text, files, week: wk, by: r.by_name || '', at: r.created_at }); ls.set(dkey, null); ui.focusEdit = false; route(); }
      catch (err) { pub.disabled = false; $('#fo-msg').innerHTML = `<span class="sb-err">Not saved: ${esc(err.message)}</span> Your text is kept on this device.`; if (!sbSession()) route(); }
      return;
    }
    const coach = coachOf(ls.get('me', null)) || { name: '' };
    const now = new Date(), stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
    const rec = { key, name: niceName(p.n), week: weekOf(now).toISOString().slice(0, 10), focus: ta.value.trim(), by: coach.name, at: now.toISOString() };
    const fn = `${key.replace(/[^a-z0-9-]+/gi, '-')}--${stamp}.json`;
    window.open(`https://github.com/${GH_REPO}/new/main/data/focus?filename=${encodeURIComponent(fn)}&value=${encodeURIComponent(JSON.stringify(rec, null, 2) + '\n')}`, '_blank', 'noopener');
    $('#fo-msg').innerHTML = '<b>GitHub opened in a new tab.</b> Tap <b>Commit changes</b> there; it shows here for everyone once the site rebuilds (a few minutes). Your text stays saved on this device until then.';
  };
}

/* ---------- Player page: last game summary + Goals (6 offensive pillars + personal goals) ---------- */
// newest game this player played in the given role (hit / pit), across every season
async function lastGameFor(i, role) {
  const p = S.players[i], order = id => S.meta.seasons.findIndex(s => s.id === id);
  const sids = (role === 'hit' ? p.hit : p.pit).filter(id => order(id) >= 0).sort((a, b) => order(b) - order(a));
  for (const sid of sids) {
    const se = await loadSeason(sid); let best = null;
    for (const r of (role === 'hit' ? se.byH.get(i) : se.byP.get(i)) || []) {
      const g = se.games[r.g]; if (!g || g.nt) continue;
      if (!best || g.d > best.g.d || (g.d === best.g.d && r.g > best.gi)) best = { g, gi: r.g };
    }
    if (best) return { se, sid, ...best, rows: se.rows.filter(r => r.g === best.gi && (role === 'hit' ? r.h === i : r.p === i)) };
  }
  return null;
}
function lastGamePanel(lg, i, role) {
  if (!lg || !lg.rows.length) return '';
  const { se, sid, g, gi, rows } = lg, key = S.players[i].k, st = stats(rows), pas = groupPAs(rows);
  const opp = g.opp ? `${g.home ? 'vs' : '@'} ${teamName(g.opp)}` : 'Intrasquad';
  const q = pas.flatMap(pa => paQueue(pa.rows, `${niceName(pname(pa.rows[0].h))} vs ${niceName(pname(pa.rows[0].p))}, ${pa.rows[0].top ? 'Top' : 'Bot'} ${pa.rows[0].inn}`, role));
  let tiles, chips = '';
  if (role === 'hit') {
    tiles = [[`${st.H}-${st.AB}`, 'H-AB'], [F.int(st['2B'] + st['3B'] + st.HR), 'XBH'], [F.int(st.BB + st.HBP), 'BB + HBP'], [F.int(st.K), 'SO'], [F.f1(st.maxEV), 'Max EV'], [F.avg(st.xwoba), 'xwOBA']];
    chips = `<div class="lg-pas">${pas.map(pa => {
      const last = pa.rows[pa.rows.length - 1], res = last.r || '', hit = ['1B', '2B', '3B', 'HR'].includes(res), good = hit || res === 'BB' || res === 'HBP';
      const ev = last.c === 'X' && last.ev != null ? ` · ${last.ev.toFixed(1)}` : '';
      return `<span class="lg-pa${good ? ' good' : res === 'K' ? ' bad' : ''}"><b>${esc(RES_NAME[res] || res || 'No result')}</b>${ev}<span class="muted"> · ${pa.rows.length} pitch${pa.rows.length === 1 ? '' : 'es'}</span></span>`;
    }).join('')}</div>`;
  }
  return `<section class="panel lg"><div class="panel-h"><h2>Last game</h2><span class="note">${esc(fmtDate(g.d, true))} · ${esc(opp)}</span>
      <span class="controls" style="margin:0">${q.length ? vbtn(q, `Watch video (${q.length})`, 'btn vbtn-hi') : ''}<a class="btn" href="#pg-${sid}-${gi}-${role}-${esc(key)}">Full breakdown ›</a></span></div>
    <div class="strip lg-strip">${tiles.map(([v, l]) => `<div class="tile"><div class="tile-v">${v}</div><div class="tile-l">${l}</div></div>`).join('')}</div>${chips}</section>`;
}

// The six pillars of BC offense (targets set by the staff)
const PILLARS = [
  { k: '3lt2', label: '3<2%', goal: 0.70, strict: true, fmt: v => Math.round(v * 100) + '%', goalTxt: '> 70%', tip: 'From the offensive execution chart: executed ÷ opportunities' },
  { k: 'ratio', label: 'Ratio', goal: 0, strict: true, fmt: v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v), goalTxt: 'Positive', tip: 'Ratio = walks plus hit-by-pitches minus strikeouts (BB + HBP − K)' },
  { k: 'hhPct', label: 'Hard Hit%', goal: 0.45, fmt: v => Math.round(v * 100) + '%', goalTxt: '45%+', tip: 'Batted balls at 95+ mph' },
  { k: 'woba', label: 'wOBA', goal: 0.415, fmt: F.avg, goalTxt: '.415+', tip: 'Weighted on-base average' },
  { k: '32', label: '3-2 Win%', goal: 0.60, fmt: v => Math.round(v * 100) + '%', goalTxt: '60%+', tip: 'Execution chart: 3-2 counts won' },
  { k: 'k2win', label: '2K Win%', goal: 0.65, fmt: v => Math.round(v * 100) + '%', goalTxt: '65%+', tip: 'Plate appearances that reached two strikes and did not end in a strikeout' },
];
function pillarValues(i, se, me) {
  const ex = S.meta.execution?.[se.id], row = ex?.rows.find(r => r.k === S.players[i].k);
  const exv = k => { const a = row?.vals?.[k]; return a && a[1] ? { v: a[0] / a[1], n: `${F.int(a[0])}/${F.int(a[1])}` } : { v: null, n: ex ? 'no chances yet' : 'no execution chart this season' }; };
  return {
    '3lt2': exv('3lt2'), '32': exv('32'),
    ratio: me.PA ? { v: me.BB + me.HBP - me.K, n: `${me.BB + me.HBP} BB+HBP · ${me.K} K` } : { v: null, n: 'no PA' },
    hhPct: me.bbe ? { v: me.hhPct, n: `${me.hh}/${me.bbe} batted balls` } : { v: null, n: 'no batted balls' },
    woba: me.PA ? { v: me.woba, n: `${me.PA} PA` } : { v: null, n: 'no PA' },
    k2win: me.k2PA ? { v: me.k2win, n: `${me.k2W}/${me.k2PA} two-strike PA` } : { v: null, n: 'no two-strike PA' },
  };
}
// stats a personal goal can be tied to (dir: 1 = higher is better, -1 = lower is better)
const GOAL_STATS = [
  ['avg', 'AVG', 1, 'avg'], ['obp', 'OBP', 1, 'avg'], ['slg', 'SLG', 1, 'avg'], ['ops', 'OPS', 1, 'avg'], ['woba', 'wOBA', 1, 'avg'], ['xwoba', 'xwOBA', 1, 'avg'],
  ['kPct', 'K%', -1, 'pct'], ['bbPct', 'BB%', 1, 'pct'], ['chase', 'Chase%', -1, 'pct'], ['whiff', 'Whiff%', -1, 'pct'], ['zcontact', 'Z-Contact%', 1, 'pct'], ['contact', 'Contact%', 1, 'pct'],
  ['hhPct', 'Hard Hit%', 1, 'pct'], ['brlPct', 'Barrel%', 1, 'pct'], ['ssPct', 'Sweet Spot%', 1, 'pct'], ['ldPct', 'Line Drive%', 1, 'pct'], ['gbPct', 'Ground Ball%', -1, 'pct'], ['pullAir', 'Pulled Air%', 1, 'pct'],
  ['k2win', '2K Win%', 1, 'pct'], ['fpSwing', 'First-pitch Swing%', 1, 'pct'], ['avgEV', 'Avg EV', 1, 'mph'], ['maxEV', 'Max EV', 1, 'mph'], ['ev90', 'EV90', 1, 'mph'],
];
const GS = Object.fromEntries(GOAL_STATS.map(([k, l, dir, u]) => [k, { k, l, dir, u }]));
const gFmt = (u, v) => v == null ? '—' : u === 'pct' ? Math.round(v * 100) + '%' : u === 'mph' ? v.toFixed(1) : F.avg(v);
const gIn = (u, v) => v == null || v === '' ? '' : u === 'pct' ? String(+(v * 100).toFixed(1)) : u === 'mph' ? String(v) : String(v).replace(/^0\./, '.');
const gParse = (u, s) => { const n = parseFloat(String(s).trim()); if (!isFinite(n)) return null; return u === 'pct' ? n / 100 : n; };
async function loadGoals(key) {
  S.goalsC = S.goalsC || {};
  if (key in S.goalsC) return S.goalsC[key];
  let g = null;
  if (SB.cfg) try {
    const rows = await sbNotes(`kind=eq.goals&subject=eq.${encodeURIComponent(key)}&select=body,by_name,created_at&order=created_at.desc&limit=1`);
    if (rows[0]) g = { goals: rows[0].body?.goals || [], by: rows[0].by_name || '', at: rows[0].created_at };
  } catch (err) { console.warn('goals from Supabase:', err.message); }
  return (S.goalsC[key] = g);
}
function goalCard(label, valTxt, goalTxt, met, prog, note, tip) {
  const st = met == null ? 'na' : met ? 'met' : 'miss';
  return `<div class="gl-card ${st}"${tip ? ` data-tip="${esc(tip)}"` : ''}><div class="gl-top"><span class="gl-l">${esc(label)}</span><span class="gl-st">${met == null ? '—' : met ? '✓ Met' : 'Not yet'}</span></div>
    <div class="gl-v">${valTxt}</div><div class="gl-bar"><i style="width:${Math.round(100 * Math.max(0, Math.min(1, prog ?? 0)))}%"></i></div>
    <div class="gl-foot"><span>Goal <b>${esc(goalTxt)}</b></span><span class="muted">${esc(note || '')}</span></div></div>`;
}
function goalsPanel(i, se, me, mine, ui) {
  const key = S.players[i].k, pv = pillarValues(i, se, me);
  let met = 0, counted = 0;
  const pillars = PILLARS.map(d => {
    const { v, n } = pv[d.k];
    const ok = v == null ? null : d.strict ? v > d.goal : v >= d.goal;
    if (ok != null) { counted++; if (ok) met++; }
    const prog = v == null ? 0 : d.k === 'ratio' ? (v > 0 ? 1 : Math.max(0, 1 + v / 10)) : v / d.goal;
    return goalCard(d.label, v == null ? '<span class="muted">—</span>' : d.fmt(v), d.goalTxt, ok, prog, n, d.tip);
  }).join('');
  const goals = (mine?.goals || []).filter(g => g.text || g.stat);
  const personal = goals.map(g => {
    const s = GS[g.stat];
    if (!s || g.target == null) return `<div class="gl-card text"><div class="gl-top"><span class="gl-l">Personal goal</span></div><div class="gl-txt">${esc(g.text)}</div></div>`;
    const v = me[s.k], dir = g.op === 'le' ? -1 : g.op === 'ge' ? 1 : s.dir;
    const ok = v == null ? null : dir > 0 ? v >= g.target : v <= g.target;
    const prog = v == null ? 0 : dir > 0 ? v / g.target : (v <= g.target ? 1 : g.target / v);
    return goalCard(g.text || s.l, v == null ? '<span class="muted">—</span>' : gFmt(s.u, v), `${s.l} ${dir > 0 ? '≥' : '≤'} ${gFmt(s.u, g.target)}`, ok, prog, '', '');
  }).join('');
  const coach = canWrite();
  const edit = ui.goalsEdit && coach;
  const editor = () => {
    const rows = [0, 1, 2].map(n => { const g = goals[n] || {}, s = GS[g.stat]; return `<div class="gl-erow" data-n="${n}">
        <input type="text" class="gl-text" maxlength="120" placeholder="Goal ${n + 1} in his words, e.g. Cut chase rate" value="${esc(g.text || '')}">
        <select class="gl-stat" aria-label="Track with"><option value="">Not tracked by a stat</option>${GOAL_STATS.map(([k, l]) => `<option value="${k}" ${g.stat === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
        <select class="gl-op" aria-label="Direction"><option value="ge" ${(g.op || (s && s.dir > 0 ? 'ge' : 'le')) === 'ge' ? 'selected' : ''}>at least</option><option value="le" ${(g.op || (s && s.dir < 0 ? 'le' : 'ge')) === 'le' ? 'selected' : ''}>at most</option></select>
        <input type="text" class="gl-target" inputmode="decimal" placeholder="Target" value="${esc(s ? gIn(s.u, g.target) : '')}"><span class="gl-unit muted small">${s ? (s.u === 'pct' ? '%' : s.u === 'mph' ? 'mph' : '') : ''}</span></div>`; }).join('');
    return `<div class="gl-edit"><p class="muted small" style="margin:0 0 8px">Up to 3 goals of his choosing. Tie a goal to a stat to track it automatically, or leave it as a written goal. Percentages as whole numbers (25 = 25%), averages like .300, exit velo in mph.</p>${rows}
      ${SB.cfg ? saveArea('gl', 'Save goals') : '<p class="muted small">Personal goals need the Supabase connection.</p>'}${SB.cfg && !sbSession() ? '<div class="gp-actions"><button type="button" class="btn" id="gl-cancel">Cancel</button></div>' : ''}</div>`;
  };
  return `<section class="panel goals"><div class="panel-h"><h2>Goals</h2><span class="note">${esc(se.label)}${counted ? ` · <b>${met} of ${counted}</b> pillars met` : ''}</span></div>
    <h3 class="gl-h">Pillars of BC offense</h3><div class="gl-grid gl-pillars">${pillars}</div>
    <h3 class="gl-h">Personal goals${mine?.by ? ` <span class="muted small">set with ${esc(mine.by)}${mine.at ? ' · ' + esc(new Date(mine.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) : ''}</span>` : ''}
      ${coach && !edit ? `<button type="button" class="btn" id="gl-open" style="margin-left:auto">${goals.length ? 'Edit goals' : 'Add goals'}</button>` : ''}</h3>
    ${edit ? editor() : goals.length ? `<div class="gl-grid">${personal}</div>` : `<p class="muted" style="margin:0">No personal goals set yet.${coach ? '' : ' Coaches: pick your name under Profile to add them.'}</p>`}</section>`;
}
function bindGoals(i, ui) {
  const key = S.players[i].k;
  const op = $('#gl-open'); if (op) op.onclick = () => { ui.goalsEdit = true; route(); };
  if (!ui.goalsEdit) return;
  bindSignIn('gl');
  const cancel = $('#gl-cancel'); if (cancel) cancel.onclick = () => { ui.goalsEdit = false; route(); };
  $$('.gl-erow .gl-stat').forEach(sel => sel.onchange = () => {
    const row = sel.closest('.gl-erow'), s = GS[sel.value];
    row.querySelector('.gl-unit').textContent = s ? (s.u === 'pct' ? '%' : s.u === 'mph' ? 'mph' : '') : '';
    if (s) row.querySelector('.gl-op').value = s.dir > 0 ? 'ge' : 'le';
  });
  const pub = $('#gl-pub'); if (!pub) return;
  pub.onclick = async () => {
    const msg = $('#gl-msg'), goals = [];
    for (const row of $$('.gl-erow')) {
      const text = row.querySelector('.gl-text').value.trim(), stat = row.querySelector('.gl-stat').value, s = GS[stat];
      const tRaw = row.querySelector('.gl-target').value;
      if (!text && !stat) continue;
      const target = s ? gParse(s.u, tRaw) : null;
      if (s && target == null) { msg.innerHTML = `<span class="sb-err">Give a target for "${esc(text || s.l)}", or set it to "Not tracked by a stat".</span>`; return; }
      goals.push({ text: text || (s ? s.l : ''), ...(s ? { stat, op: row.querySelector('.gl-op').value, target } : {}) });
    }
    pub.disabled = true; msg.textContent = 'Saving…';
    try { const r = await sbAddNote('goals', key, { goals, name: niceName(S.players[i].n) }); S.goalsC[key] = { goals, by: r.by_name || '', at: r.created_at }; ui.goalsEdit = false; route(); }
    catch (err) { pub.disabled = false; msg.innerHTML = `<span class="sb-err">Not saved: ${esc(err.message)}</span>${/check constraint|violates/i.test(err.message) ? ' Run supabase-goals.sql in Supabase first.' : ''}`; if (!sbSession()) route(); }
  };
}

/* ---------- Defense tab: the staff's defensive chart (RPs, Es, MPs, B2Bs) ---------- */
const DEF_KEYS = [['rp', 'RPs'], ['e', 'Es'], ['mp', 'MPs'], ['b2b', 'B2Bs'], ['total', 'Total']];
const defSeasons = () => [...new Set([...Object.keys(S.meta.defense || {}), ...Object.keys(S.meta.defense_adv || {}), ...Object.keys(S.meta.catching || {})])].sort((a, b) => S.meta.seasons.findIndex(s => s.id === a) - S.meta.seasons.findIndex(s => s.id === b));
const defFmt = v => v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + (Math.abs(v) % 1 ? Math.abs(v).toFixed(2).replace(/0$/, '') : Math.abs(v));
const defNum = v => !v ? '' : (Math.abs(v) % 1 ? v.toFixed(2).replace(/0$/, '') : String(v));
const defCls = v => v > 0 ? 'df-pos' : v < 0 ? 'df-neg' : 'df-zero';
function defTable(gr, id) {
  const rows = [...gr.rows].sort((a, b) => b.total - a.total || b.rp - a.rp || a.label.localeCompare(b.label));
  const nm = r => { const i = r.k != null ? S.pidx.get(r.k) : null; return i != null ? `<a href="#player-${esc(r.k)}">${S.players[i].num != null ? `<span class="muted">#${esc(S.players[i].num)}</span> ` : ''}${esc(niceName(S.players[i].n))}</a>` : esc(r.label); };
  return `<section class="panel df-grp" id="${id}"><div class="panel-h"><h2>${esc(gr.name)}</h2><span class="note">Total <b class="${defCls(gr.total.total)}">${defFmt(gr.total.total)}</b></span></div>
    <div class="tbl-wrap"><table class="df-t"><thead><tr><th class="l">Player</th>${DEF_KEYS.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr><td class="l">${nm(r)}</td>${DEF_KEYS.map(([k]) => k === 'total' ? `<td class="df-tot ${defCls(r.total)}">${defFmt(r.total)}</td>` : `<td>${defNum(r[k])}</td>`).join('')}</tr>`).join('')}
      <tr class="tot"><td class="l"><b>Total</b></td>${DEF_KEYS.map(([k]) => k === 'total' ? `<td class="df-tot ${defCls(gr.total.total)}">${defFmt(gr.total.total)}</td>` : `<td><b>${defNum(gr.total[k]) || '0'}</b></td>`).join('')}</tr></tbody></table></div></section>`;
}
// ---- Advanced defense (TrackMan): Outs Above Expected, by area of the field and by fielder ----
const oaeFmt = v => v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
const oaeClear = o => o.n >= 15 && Math.abs(o.oae) >= o.moe;
const oaeCell = (o) => `<td class="df-tot ${oaeClear(o) ? defCls(o.oae) : 'df-zero'}" title="${oaeClear(o) ? 'Outside the margin of error' : o.n < 15 ? 'Too few chances to tell (under 15)' : 'Inside the margin of error: could be chance'}">${oaeFmt(o.oae)}</td><td class="muted">±${o.moe.toFixed(1)}</td>`;
function fieldSvg(rows) {
  // TrackMan field coordinates: x = feet toward center field, z = feet toward the 1B side. Home plate at the bottom.
  const W = 420, H = 330, s = 0.8, cx = W / 2, cy = H - 14, P = (x, z) => [cx + z * s, cy - x * s];
  const arc = r => { const a = P(r * Math.cos(Math.PI / 4), -r * Math.sin(Math.PI / 4)), b = P(r * Math.cos(Math.PI / 4), r * Math.sin(Math.PI / 4)); return `M${a[0]},${a[1]} A${r * s},${r * s} 0 0 1 ${b[0]},${b[1]}`; };
  const foul = [P(0, 0), P(330 * Math.cos(Math.PI / 4), -330 * Math.sin(Math.PI / 4)), P(0, 0), P(330 * Math.cos(Math.PI / 4), 330 * Math.sin(Math.PI / 4))];
  const bases = [[0, 0], [63.6, 63.6], [127.3, 0], [63.6, -63.6]].map(([x, z]) => P(x, z));
  const names = [...new Set(rows.map(r => r.k || r.name))], col = n => `hsl(${(names.indexOf(n) * 137) % 360} 70% 62%)`;
  const seen = {};
  const dots = rows.map(r => { const [x, y] = P(r.x, r.z), alt = (seen[r.pos] = (seen[r.pos] || 0) + 1) % 2 === 0, id = r.k || r.name, nm = r.k != null && S.pidx.get(r.k) != null ? niceName(S.players[S.pidx.get(r.k)].n).split(' ').slice(-1)[0] : r.name.split(',')[0];
    return `<g><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="${col(id)}" stroke="#000" stroke-width=".6"><title>${esc(r.name)} at ${r.pos}: ${r.depth} ft from home, ${r.n} pitches</title></circle><text x="${(alt ? x - 7 : x + 7).toFixed(1)}" y="${(y + (alt ? 12 : 0) + 3.5).toFixed(1)}" text-anchor="${alt ? 'end' : 'start'}" class="df-lbl">${esc(nm)}</text></g>`; }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="df-field" role="img" aria-label="Average fielder positions">
    <path d="${arc(330)}" class="df-wall"/><path d="${arc(155)}" class="df-arc"/>
    <path d="M${foul[0]} L${foul[1]} M${foul[2]} L${foul[3]}" class="df-line"/>
    <path d="M${bases.map(b => b.join(',')).join(' L')} Z" class="df-dia"/>${dots}</svg>`;
}
const POS_ORDER = ['1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'];
/* ---------- Defense tab sub-pages: Infield defense / Outfield defense (advanced, TrackMan) ---------- */
const IF_POS = ['1B', '2B', '3B', 'SS'], OF_POS = ['LF', 'CF', 'RF'];
const defPn = o => { const i = o.k != null ? S.pidx.get(o.k) : null; return i != null ? `<a href="#player-${esc(o.k)}">${esc(niceName(S.players[i].n))}</a>` : esc(niceName(o.name)); };
// team Outs Above Expected for one side of the field (every TrackMan game), by area
function oaeAreas(a, isIF) {
  const areas = (a.areas || []).filter(o => isIF ? /^Grounders|^Shallow/.test(o.area) : /^Air to/.test(o.area)).sort((x, y) => y.oae - x.oae);
  if (!areas.length) return '';
  const n = areas.reduce((s, o) => s + o.n, 0), outs = areas.reduce((s, o) => s + o.outs, 0), xo = areas.reduce((s, o) => s + o.xouts, 0);
  const t = { n, outs, xouts: xo, oae: outs - xo, moe: Math.sqrt(areas.reduce((s, o) => s + o.moe * o.moe, 0)) };
  return `<section class="panel df-adv"><div class="panel-h"><h2>Outs Above Expected</h2><span class="note">${isIF ? 'Ground balls and shallow pop-ups / liners' : 'Balls in the air to the outfield'} · every TrackMan game</span></div>
    <div class="df-sum" style="grid-template-columns:repeat(3,1fr)">
      <div class="df-tile main"><b class="${oaeClear(t) ? defCls(t.oae) : 'df-zero'}">${oaeFmt(t.oae)}</b><span>OAE · margin ±${t.moe.toFixed(1)}</span></div>
      <div class="df-tile"><b>${Math.round(100 * outs / n)}%</b><span>Outs made</span></div>
      <div class="df-tile"><b>${Math.round(100 * xo / n)}%</b><span>Expected · ${n} balls</span></div></div>
    <div class="tbl-wrap"><table class="df-t"><thead><tr><th class="l">Area of the field</th><th>Balls</th><th>Outs</th><th>Expected</th><th>OAE</th><th>Margin</th></tr></thead>
      <tbody>${areas.map(o => `<tr><td class="l">${esc(o.area)}</td><td>${o.n}</td><td>${o.outs}</td><td>${o.xouts.toFixed(1)}</td>${oaeCell(o)}</tr>`).join('')}</tbody></table></div>
    <p class="muted small" style="margin:8px 0 0">Outs made vs. how often the same balls (exit velo, launch angle, direction, distance, hang time) are outs. Home runs and bunts left out. Grey = inside the margin of error or under 15 balls.</p></section>`;
}
function wherePlayed(a, pos, isIF) {
  const rows = (a.positioning || []).filter(o => pos.includes(o.pos));
  if (!rows.length) return '';
  const shiftN = Object.values(a.shifts || {}).reduce((s, v) => s + v, 0), shifted = shiftN - (a.shifts?.NoShift || 0);
  return `<section class="panel df-adv"><div class="panel-h"><h2>Where they played</h2><span class="note">Average spot at the pitch${isIF && shiftN ? ` · infield shift on ${Math.round(100 * shifted / shiftN)}% of pitches (${shifted} of ${shiftN})` : ''}</span></div>
    <div class="df-pos-wrap">${fieldSvg(rows)}<div class="tbl-wrap"><table class="df-t"><thead><tr><th class="l">Player</th><th class="l">Pos</th><th>Pitches</th><th>Depth (ft)</th></tr></thead>
    <tbody>${[...rows].sort((x, y) => POS_ORDER.indexOf(x.pos) - POS_ORDER.indexOf(y.pos) || y.n - x.n).map(o => `<tr><td class="l">${defPn(o)}</td><td class="l">${o.pos}</td><td>${o.n}</td><td>${o.depth}</td></tr>`).join('')}</tbody></table></div></div></section>`;
}
const noPositioning = '<section class="panel df-adv"><p class="muted" style="margin:0">Add TrackMan player-positioning exports (files with "playerpositioning" in the name) to the data folder to see this by player.</p></section>';
function defInfield(sid) {
  const a = S.meta.defense_adv?.[sid]; if (!a) return '<p class="empty">No TrackMan defense for this season yet.</p>';
  const f = a.fielding, cov = a.coverage || {};
  let fl = '';
  if (f) {
    const t = f.team, m = f.model;
    fl = `<section class="panel df-adv"><div class="panel-h"><h2>Defensive Runs Saved</h2><span class="note">Plus/Minus method (range) · ${t.games} game${t.games === 1 ? '' : 's'} with player-positioning files${cov.games_all ? ` (of ${cov.games_all})` : ''}</span></div>
      <div class="df-sum" style="grid-template-columns:repeat(3,1fr)">
        <div class="df-tile main"><b class="${fClear(t.ifN, t.pm, t.pmMoe) ? defCls(t.drs) : 'df-zero'}">${sgnF(t.drs)}</b><span>Infield DRS (runs) · ${t.ifN} ground balls</span></div>
        <div class="df-tile"><b class="${fClear(t.ifN, t.pm, t.pmMoe) ? defCls(t.pm) : 'df-zero'}">${sgnF(t.pm)}</b><span>Plus/Minus (outs) · ±${t.pmMoe.toFixed(1)}</span></div>
        <div class="df-tile"><b class="${t.posRuns > 0 ? 'df-pos' : t.posRuns < 0 ? 'df-neg' : 'df-zero'}">${sgnF(t.posRuns)}</b><span>Positioning runs (alignment vs standard)</span></div></div>
      ${f.inf.length ? `<div class="tbl-wrap"><table class="df-t">${ifHead(true)}<tbody>${f.inf.map(o => ifRow(o, defPn(o))).join('')}</tbody></table></div>` : '<p class="muted">No infield chances yet.</p>'}
      <p class="muted small" style="margin:8px 0 0">Out probability for each ground ball comes from exit velo, launch angle, how far the ball's path was from the infielder's starting spot, how deep he was and the throw to first (model AUC ${m.gb.aucPos ?? m.gb.auc}). +/− = outs − expected; DRS = +/− × ${m.rvGb.toFixed(2)} runs. Positioning = expected outs from the actual alignment vs a standard one. Errors count as plays not made; double plays and bunts are not included. Grey = inside the margin of error or under 15 chances.</p></section>`;
  }
  return (f ? fl : noPositioning) + oaeAreas(a, true) + wherePlayed(a, IF_POS, true);
}
function defOutfield(sid) {
  const a = S.meta.defense_adv?.[sid]; if (!a) return '<p class="empty">No TrackMan defense for this season yet.</p>';
  const f = a.fielding, cov = a.coverage || {};
  let fl = '';
  if (f) {
    const t = f.team, m = f.model;
    fl = `<section class="panel df-adv"><div class="panel-h"><h2>Outs Above Average</h2><span class="note">MLB Statcast method · ${t.games} game${t.games === 1 ? '' : 's'} with player-positioning files${cov.games_all ? ` (of ${cov.games_all})` : ''}</span></div>
      <div class="df-sum" style="grid-template-columns:repeat(3,1fr)">
        <div class="df-tile main"><b class="${fClear(t.ofN, t.oaa, t.oaaMoe) ? defCls(t.oaa) : 'df-zero'}">${sgnF(t.oaa)}</b><span>Outfield OAA · ±${t.oaaMoe.toFixed(1)}</span></div>
        <div class="df-tile"><b class="${fClear(t.ofN, t.oaa, t.oaaMoe) ? defCls(t.oaa) : 'df-zero'}">${sgnF(t.oaa * m.rvAir)}</b><span>Runs prevented</span></div>
        <div class="df-tile"><b>${t.ofN}</b><span>Chances</span></div></div>
      ${f.of.length ? `<div class="tbl-wrap"><table class="df-t">${ofHead(true)}<tbody>${f.of.map(o => ofRow(o, defPn(o))).join('')}</tbody></table></div>` : '<p class="muted">No outfield chances yet.</p>'}
      <h3 style="margin:16px 0 6px">Catch probability <span class="muted small">team catches / chances by MLB star rating</span></h3>
      <div class="df-stars">${f.stars.map(s => `<div><b>${'★'.repeat(s.stars)}</b><span>${s.caught}/${s.n}</span><small>${['', '91–95%', '76–90%', '51–75%', '26–50%', '0–25%'][s.stars]} catch prob.</small></div>`).join('')}</div>
      <p class="muted small" style="margin:8px 0 0">Catch probability comes from how far he was from where the ball came down, how long it hung in the air and whether he had to go back or come in (model AUC ${m.air.aucPos ?? m.air.auc}). OAA = catches − catch probability; runs = OAA × ${m.rvAir.toFixed(2)}. Grey = inside the margin of error or under 15 chances.</p></section>`;
  }
  return (f ? fl : noPositioning) + oaeAreas(a, false) + wherePlayed(a, OF_POS, false);
}

/* ---------- Fielder OAA (outfield, MLB catch probability) and DRS (infield, Plus/Minus) — scripts/fielding.py ---------- */
const fClear = (n, v, moe) => n >= 15 && Math.abs(v) >= moe;
const fCell = (n, v, moe, d = 1) => `<td class="df-tot ${fClear(n, v, moe) ? defCls(v) : 'df-zero'}" title="${fClear(n, v, moe) ? 'Outside the margin of error' : n < 15 ? 'Too few chances to tell (under 15)' : 'Inside the margin of error: could be chance'}">${sgnF(v, d)}</td><td class="muted">±${moe.toFixed(1)}</td>`;
const fRuns = (v, clear) => `<td class="${clear ? defCls(v) : 'df-zero'}">${sgnF(v)}</td>`;
const ofHead = name => `<thead><tr>${name ? '<th class="l">Player</th>' : '<th class="l">Season</th>'}<th class="l">Pos</th><th title="Balls in the air he was closest to">Chances</th><th>Catches</th><th title="Catches an average fielder makes on the same chances">Expected</th><th title="Outs Above Average">OAA</th><th>Margin</th><th title="Runs prevented: OAA × run value of a catch vs a hit">Runs</th><th title="OAA on balls he had to go back on">Going back</th><th title="OAA on balls he had to come in on">Coming in</th></tr></thead>`;
const ofRow = (o, first) => `<tr><td class="l">${first}</td><td class="l">${o.pos}</td><td>${o.n}</td><td>${o.catches}</td><td>${o.xcatches.toFixed(1)}</td>${fCell(o.n, o.oaa, o.moe)}${fRuns(o.runs, fClear(o.n, o.oaa, o.moe))}<td>${sgnF(o.back)}</td><td>${sgnF(o.in)}</td></tr>`;
const ifHead = name => `<thead><tr>${name ? '<th class="l">Player</th>' : '<th class="l">Season</th>'}<th class="l">Pos</th><th title="Ground balls whose path was closest to him">Chances</th><th>Outs</th><th title="Outs an average infielder makes from the same spot on the same balls">Expected</th><th title="Plus/Minus: outs above expected">+/−</th><th>Margin</th><th title="Range runs saved: +/− × run value of an out vs a hit on a ground ball">DRS</th><th title="Runs from where he was positioned vs a standard spot (a coaching number)">Positioning</th></tr></thead>`;
const ifRow = (o, first) => `<tr><td class="l">${first}</td><td class="l">${o.pos}</td><td>${o.n}</td><td>${o.outs}</td><td>${o.xouts.toFixed(1)}</td>${fCell(o.n, o.pm, o.moe)}${fRuns(o.drs, fClear(o.n, o.pm, o.moe))}<td>${sgnF(o.posRuns)}</td></tr>`;
function fieldingPlayer(p) {
  const rows = Object.entries(S.meta.defense_adv || {}).flatMap(([sid, a]) => ['of', 'inf'].flatMap(t => (a.fielding?.[t] || []).filter(o => o.k === p.k).map(o => ({ ...o, t, sid, season: seasonLabel(sid) }))));
  if (!rows.length) return '';
  const of = rows.filter(o => o.t === 'of'), inf = rows.filter(o => o.t === 'inf');
  const pct = v => Math.round(v * 100) + '%';
  const plays = of.flatMap(o => o.plays.map(x => ({ ...x, pos: o.pos }))).concat(inf.flatMap(o => o.plays.map(x => ({ ...x, pos: o.pos, gb: true })))).sort((a, b) => a.p - b.p);
  return `${of.length ? `<h3 style="margin:14px 0 6px">Outs Above Average <span class="muted small">outfield · MLB method</span></h3><div class="tbl-wrap"><table class="df-t">${ofHead(false)}<tbody>${of.map(o => ofRow(o, esc(o.season))).join('')}</tbody></table></div>` : ''}
    ${inf.length ? `<h3 style="margin:14px 0 6px">Defensive Runs Saved <span class="muted small">infield · Plus/Minus method</span></h3><div class="tbl-wrap"><table class="df-t">${ifHead(false)}<tbody>${inf.map(o => ifRow(o, esc(o.season))).join('')}</tbody></table></div>` : ''}
    <details class="fo-past" style="margin-top:10px"><summary>His chances, hardest first (${plays.length})</summary><div class="tbl-wrap"><table class="df-t"><thead><tr><th class="l">Date</th><th class="l">Pos</th><th class="l">Result</th><th title="Chance an average fielder makes the play">Out prob.</th><th class="l">Play</th></tr></thead>
      <tbody>${plays.map(x => `<tr><td class="l">${esc(fmtDate(x.d))}</td><td class="l">${x.pos}</td><td class="l">${resBadge(x.res)}</td><td>${pct(x.p)}</td><td class="l muted">${x.gb ? `${x.ev} mph grounder, ${x.ft} ft from his spot to the ball's path` : `${x.ft} ft to the ball, ${x.t}s hang time, ${x.dir === 'back' ? 'going back' : x.dir === 'in' ? 'coming in' : 'to the side'}`}</td></tr>`).join('')}</tbody></table></div></details>`;
}

/* ---------- Catching (scripts/catching.py): framing + throwing ---------- */
const saeClear = o => o.n >= 100 && o.sae != null && Math.abs(o.sae) >= o.moe;
const sgnF = (v, d = 1) => v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d);
const catName = o => { const i = o.k != null ? S.pidx.get(o.k) : null; return i != null ? `<a href="#player-${esc(o.k)}">${esc(niceName(S.players[i].n))}</a>` : esc(niceName(o.name)); };
function framingSvg(pts) {   // catcher's view: green = strike he got that is usually a ball, red = usually a strike, called a ball
  const k = 80, W = 300, H = 330, X = v => 150 - v * k, Y = v => 318 - (v - 0.2) * k, sh = 0.24;
  let g = `<rect x="${X(ZW + sh)}" y="${Y(ZT + sh)}" width="${(2 * (ZW + sh)) * k}" height="${(ZT - ZB + 2 * sh) * k}" fill="none" stroke="var(--line-strong)" stroke-dasharray="4 4"/>
    <rect x="${X(ZW - sh)}" y="${Y(ZT - sh)}" width="${(2 * (ZW - sh)) * k}" height="${(ZT - ZB - 2 * sh) * k}" fill="none" stroke="var(--line-strong)" stroke-dasharray="4 4"/>
    <rect class="zone" x="${X(ZW)}" y="${Y(ZT)}" width="${2 * ZW * k}" height="${(ZT - ZB) * k}"/>`;
  const pl = 150 - 0.71 * k, pw = 1.42 * k, py = Y(0.35);
  g += `<path class="plate" d="M${pl},${py} h${pw} v6 l-${pw / 2},6 l-${pw / 2},-6 Z"/>`;
  for (const [x, z, y] of pts) {
    if (x < -1.85 || x > 1.85 || z < 0.3 || z > 4.2) continue;
    g += y ? `<circle cx="${X(x).toFixed(1)}" cy="${Y(z).toFixed(1)}" r="5" fill="#2f9f66" fill-opacity=".8" stroke="var(--surface)" stroke-width="1"/>`
      : `<circle cx="${X(x).toFixed(1)}" cy="${Y(z).toFixed(1)}" r="5" fill="#d0583a" fill-opacity=".8" stroke="var(--surface)" stroke-width="1"/>`;
  }
  return svg(W, H, g, 'Framing: strikes gained and lost, catcher\'s view');
}
const framingLegend = o => `<div class="legend"><span><i style="background:#2f9f66"></i>Strikes gained (${o.stolen ?? 0}): called strikes that are usually balls</span><span><i style="background:#d0583a"></i>Strikes lost (${o.lost ?? 0}): called balls that are usually strikes</span><span class="muted">Dashed lines = shadow zone · catcher's view</span></div>`;
function catchTable(rows, cs, withName) {
  const sae = o => o.sae == null ? '<td>—</td>' : `<td class="${saeClear(o) ? defCls(o.sae) : 'df-zero'}"><b>${sgnF(o.sae)}</b></td>`;
  return `<div class="tbl-wrap"><table class="df-t"><thead><tr>${withName ? '<th class="l">Catcher</th>' : '<th class="l">Season</th>'}
      <th title="Taken pitches called a ball or a strike">Called</th><th>Strikes</th><th title="Called strikes an average catcher gets on the same pitches">Expected</th><th title="Strikes Above Expected">SAE</th><th>Margin</th><th title="Runs saved by framing">Framing runs</th>
      <th title="Called-strike rate on taken pitches in the shadow zone. ${cs ? `Everyone that season: ${F.pct(cs.lgShadow)}%` : ''}">Shadow strike %</th>
      <th title="Throws to second base">Throws to 2B</th><th title="Average / best: catch to the fielder's glove at second">Pop time</th><th title="Catch to release">Exchange</th><th title="Average throw velocity to second">Velo to 2B</th><th title="Average of his 3 hardest throws">Arm</th></tr></thead>
    <tbody>${rows.map(o => `<tr><td class="l">${withName ? catName(o) : esc(o.season)}</td><td>${o.n || '—'}</td><td>${o.strikes ?? '—'}</td><td>${o.xstrikes != null ? o.xstrikes.toFixed(1) : '—'}</td>${sae(o)}<td>${o.moe != null ? '±' + o.moe.toFixed(1) : '—'}</td>
      <td class="${saeClear(o) ? defCls(o.runs) : ''}">${sgnF(o.runs)}</td><td>${o.shadow != null ? F.pct(o.shadow) + '%' : '—'}</td>
      <td>${o.t2 ?? '—'}</td><td>${o.pop != null ? `${o.pop.toFixed(2)} <span class="muted small">/ ${o.popBest.toFixed(2)}</span>` : '—'}</td><td>${o.exch != null ? o.exch.toFixed(2) : '—'}</td><td>${o.velo2 != null ? o.velo2.toFixed(1) : '—'}</td><td>${o.arm != null ? o.arm.toFixed(1) : '—'}</td></tr>`).join('')}</tbody></table></div>`;
}
function catchingSection(sid) {
  const cs = S.meta.catching?.[sid]; if (!cs || !cs.catchers.length) return '';
  const ui = S.ui.def || (S.ui.def = {}), framed = cs.catchers.filter(o => (o.pts || []).length);
  const cur = framed.find(o => o.name === ui.cat) || framed[0];
  return `<section class="panel df-adv"><div class="panel-h"><h2>Framing &amp; throwing</h2><span class="note">BC catchers · ${esc(seasonLabel(sid))} · ${F.int(cs.called)} called pitches graded</span></div>
      ${catchTable(cs.catchers, cs, true)}
      <p class="muted small" style="margin:8px 0 0">Framing compares each called pitch with how often that pitch (location, batter side, pitcher hand, count) is called a strike, with the model set to each season's zone. SAE = strikes above expected; framing runs = those strikes × what a strike is worth in that count (about ${cs.runsPerStrike != null ? cs.runsPerStrike.toFixed(2) : '0.2'} runs on average). Grey = inside the margin of error or under 100 called pitches. Pop time, exchange and velo are throws to second base; throws after strikeouts (around the horn) are left out.</p></section>
    ${cur ? `<section class="panel df-adv"><div class="panel-h"><h2>Strikes gained &amp; lost</h2>${framed.length > 1 ? segmented('df-cat', framed.map(o => [o.name, niceName(o.name)]), cur.name, v => { ui.cat = v; route(); }) : `<span class="note">${esc(niceName(cur.name))}</span>`}</div>
      <div class="chart-box" style="max-width:340px">${framingSvg(cur.pts)}</div>${framingLegend(cur)}</section>` : ''}`;
}
// player page: catching lines for a catcher
function catcherPanel(p) {
  const rows = Object.entries(S.meta.catching || {}).flatMap(([sid, cs]) => cs.catchers.filter(o => o.k === p.k).map(o => ({ ...o, sid, season: seasonLabel(sid) })))
    .sort((a, b) => S.meta.seasons.findIndex(s => s.id === a.sid) - S.meta.seasons.findIndex(s => s.id === b.sid));
  if (!rows.length) return '';
  const last = [...rows].reverse().find(o => (o.pts || []).length);
  return `<section class="panel df-me"><div class="panel-h"><h2>Catching</h2><span class="note"><a href="#def-catch">Catching tab ›</a></span></div>
    ${catchTable(rows, null, false)}
    ${last ? `<h3 style="margin:14px 0 6px">Strikes gained &amp; lost <span class="muted small">${esc(last.season)}</span></h3><div class="chart-box" style="max-width:340px">${framingSvg(last.pts)}</div>${framingLegend(last)}` : ''}
    <p class="muted small" style="margin:8px 0 0">See the Glossary for SAE, framing runs, shadow strike %, pop time, exchange and arm.</p></section>`;
}

const DEF_VIEW = { defense: 'Defensive chart', 'def-catch': 'Catching', 'def-if': 'Infield defense', 'def-of': 'Outfield defense' };
async function pageDefense(view = 'defense') {
  setNav('defense');
  const ss = defSeasons(), ui = S.ui.def || (S.ui.def = {});
  if (!ss.length) { app.innerHTML = `<div class="phead"><div><span class="eyebrow">Boston College</span><h1>Defense</h1></div></div><p class="empty">No defensive chart uploaded yet. Put the staff's defensive chart (CSV or Excel) in the data folder and it shows here.</p>`; return; }
  const sid = ss.includes(ui.season) ? ui.season : ss.includes(S.season) ? S.season : ss[ss.length - 1], dc = S.meta.defense?.[sid];
  const seasonCtl = ss.length > 1 ? segmented('df-season', ss.map(s => [s, seasonLabel(s)]), sid, v => { ui.season = v; route(); }) : `<span class="muted">${esc(seasonLabel(sid))}</span>`;
  if (view !== 'defense') {
    const head = `<div class="phead"><div><span class="eyebrow">Boston College · Defense · TrackMan</span><h1>${DEF_VIEW[view]}</h1></div><div class="controls">${seasonCtl}</div></div>`;
    const body = view === 'def-catch' ? (catchingSection(sid) || '<p class="empty">No catcher data for this season yet.</p>') : view === 'def-if' ? defInfield(sid) : defOutfield(sid);
    app.innerHTML = head + body; return;
  }
  if (!dc) { app.innerHTML = `<div class="phead"><div><span class="eyebrow">Boston College</span><h1>Defense</h1></div><div class="controls">${seasonCtl}</div></div>
    <p class="muted">No defensive chart for ${esc(seasonLabel(sid))}. The Catching, Infield defense and Outfield defense tabs have TrackMan numbers.</p>`; return; }
  const gsum = k => dc.groups.filter(g => (k === 'pap') === /pap|pitch/i.test(g.name)).reduce((a, g) => a + (g.total.total || 0), 0);
  const pos = dc.summary.pos ?? gsum('pos'), pap = dc.summary.pap ?? gsum('pap'), team = dc.summary.team ?? pos + pap;
  // one line per player across groups (a player can be in the infield and outfield charts)
  const by = new Map();
  for (const g of dc.groups) for (const r of g.rows) {
    const id = r.k || r.label, o = by.get(id) || { k: r.k, label: r.label, rp: 0, e: 0, mp: 0, b2b: 0, total: 0, groups: [] };
    for (const [k] of DEF_KEYS) o[k] += r[k] || 0; o.groups.push(g.name.replace(/ tracker/i, '')); by.set(id, o);
  }
  const all = [...by.values()].filter(o => o.rp || o.e || o.mp || o.b2b);
  const top = [...all].sort((a, b) => b.total - a.total).slice(0, 5), bottom = [...all].sort((a, b) => a.total - b.total).filter(o => o.total < 0).slice(0, 5);
  const pname2 = o => { const i = o.k != null ? S.pidx.get(o.k) : null; return i != null ? `<a href="#player-${esc(o.k)}">${esc(niceName(S.players[i].n))}</a>` : esc(o.label); };
  const list = (arr, title) => `<div class="df-list"><h3>${title}</h3>${arr.length ? arr.map(o => `<div class="df-li"><span>${pname2(o)} <span class="muted small">${esc(o.groups.join(', '))}</span></span><b class="${defCls(o.total)}">${defFmt(o.total)}</b></div>`).join('') : '<p class="muted small">None</p>'}</div>`;
  app.innerHTML = `<div class="phead"><div><span class="eyebrow">Boston College · defensive chart</span><h1>Defense</h1></div>
      <div class="controls">${seasonCtl}</div></div>
    <div class="df-sum">${[[team, 'Team defense'], [pos, 'Position players'], [pap, 'Pitchers (PAP)']].map(([v, l], n) => `<div class="df-tile${n ? '' : ' main'}"><b class="${defCls(v)}">${defFmt(v)}</b><span>${l}</span></div>`).join('')}</div>
    <p class="muted small" style="margin:-4px 0 14px">Total = RPs − Es − MPs − B2Bs. From the staff's defensive chart (${esc(dc.file || '')}).</p>
    <div class="df-lists">${list(top, 'Top of the chart')}${list(bottom, 'Bottom of the chart')}</div>
    <div class="df-grid">${dc.groups.map((g, n) => defTable(g, 'df-g' + n)).join('')}</div>`;
}
// player page: his lines on the defensive chart (any season that has one), then catching for catchers
const defensePanel = p => chartDefensePanel(p) + catcherPanel(p);
function chartDefensePanel(p) {
  const lines = [];
  for (const sid of defSeasons()) { const dc = S.meta.defense?.[sid]; if (!dc) continue; for (const g of dc.groups) for (const r of g.rows) if (r.k === p.k && (r.rp || r.e || r.mp || r.b2b)) lines.push({ season: dc.label, group: g.name, ...r }); }
  const fl = defSeasons().flatMap(sid => (S.meta.defense_adv?.[sid]?.fielders || []).filter(f => f.k === p.k).map(f => ({ season: seasonLabel(sid), ...f })));
  if (!lines.length && !fl.length && !Object.values(S.meta.defense_adv || {}).some(a => ['of', 'inf'].some(t => (a.fielding?.[t] || []).some(o => o.k === p.k)))) return '';
  const fp = fieldingPlayer(p);
  const adv = fp ? fp : fl.length ? `<h3 style="margin:14px 0 6px">Outs Above Expected <span class="muted small">games with player-positioning files</span></h3><div class="tbl-wrap"><table class="df-t"><thead><tr><th class="l">Season</th><th class="l">Pos</th><th>Chances</th><th>Outs</th><th>Expected</th><th>OAE</th><th>Margin</th><th>Avg ft to ball</th></tr></thead>
    <tbody>${fl.map(o => `<tr><td class="l">${esc(o.season)}</td><td class="l">${o.pos}</td><td>${o.n}</td><td>${o.outs}</td><td>${o.xouts.toFixed(1)}</td>${oaeCell(o)}<td>${o.dist}</td></tr>`).join('')}</tbody></table></div>` : '';
  if (!lines.length) return `<section class="panel df-me"><div class="panel-h"><h2>Defense</h2><span class="note"><a href="#defense">Defense tab ›</a></span></div>${adv}</section>`;
  return `<section class="panel df-me"><div class="panel-h"><h2>Defensive chart</h2><span class="note"><a href="#defense">Full chart ›</a></span></div>
    <div class="tbl-wrap"><table class="df-t"><thead><tr><th class="l">Season</th><th class="l">Chart</th>${DEF_KEYS.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead>
    <tbody>${lines.map(r => `<tr><td class="l">${esc(r.season)}</td><td class="l">${esc(r.group)}</td>${DEF_KEYS.map(([k]) => k === 'total' ? `<td class="df-tot ${defCls(r.total)}">${defFmt(r.total)}</td>` : `<td>${defNum(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${adv}</section>`;
}

async function pagePlayer(key) {
  setNav('');
  const i = S.pidx.get(key);
  if (i == null) { app.innerHTML = '<p class="err">Player not found. They may not have any tracked pitches yet.</p>'; return; }
  const p = S.players[i];
  const hitS = p.hit.filter(s => S.meta.seasons.some(x => x.id === s));
  const order = id => S.meta.seasons.findIndex(s => s.id === id);
  hitS.sort((a, b) => order(a) - order(b));
  await Promise.all(hitS.map(loadSeason));
  const ui = S.ui['p:' + key] || (S.ui['p:' + key] = {});
  ui.role = 'hit';
  const role = 'hit', seasons = hitS;
  const ext = extSeasons(p), opts = [...seasons.map(s => [s, seasonLabel(s)]), ...ext.map(s => [extId(s), extLabel(s)])];
  if (!ui.season || !opts.some(o => o[0] === ui.season)) ui.season = seasons.includes(S.season) ? S.season : (seasons[seasons.length - 1] || (ext.length ? extId(ext[ext.length - 1]) : undefined));
  const head = `<div class="player-head"><div>
      <span class="eyebrow">${p.bc ? 'Boston College' : esc(teamName(p.t))}</span>
      <h1>${p.num != null ? `<span class="jersey">#${esc(p.num)}</span>` : ''}${esc(niceName(p.n))}</h1>
      <div class="bio">${p.pos ? `<span><b>${esc(p.pos)}</b></span>` : ''}${p.cls ? `<span><b>${esc(p.cls)}</b></span>` : ''}${p.ht ? `<span><b>${esc(p.ht)}, ${esc(p.wt)} lb</b></span>` : ''}${p.home ? `<span>${esc(p.home)}</span>` : ''}${p.b ? `<span>Bats <b>${esc(p.b)}</b></span>` : ''}${p.th ? `<span>Throws <b>${esc(p.th)}</b></span>` : ''}
        ${opts.length ? `<span>Seasons <b>${opts.map(o => o[1]).join(', ')}</b></span>` : '<span>No at-bats tracked yet</span>'}</div>
    </div>
    <div class="controls">${opts.length ? `<label for="pl-season">Season</label><select id="pl-season" aria-label="Season">${opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>` : ''}</div></div>`;
  setTimeout(() => { const el = $('#pl-season'); if (el) { el.value = ui.season; el.onchange = () => { ui.season = el.value; route(); }; } });
  const fo = p.bc ? focusPanel(key, p, await loadFocus(key), ui) : '';
  const curExt = ext.find(s => extId(s) === ui.season);
  if (curExt) { app.innerHTML = head + fo + await extBody(p, curExt) + defensePanel(p); bindFocus(key, p, ui); return; }
  if (!seasons.length) { app.innerHTML = head + fo + '<p class="empty">No tracked data yet.</p>' + defensePanel(p); bindFocus(key, p, ui); return; }
  const hasNcaa = (S.meta.ncaa?.years || []).length > 0;
  if (hasNcaa && !S.pctPool) S.pctPool = ls.get('pctPool', 'p4');
  const alt = hasNcaa && S.pctPool === 'p4' ? await p4Alt(ui.season, role === 'hit' ? 'hitting' : 'pitching') : null;
  const pv = S.meta.video?.players?.[key] || [];
  const pvHtml = pv.length ? `<section class="panel"><div class="panel-h"><h2>Video</h2><span class="note">Bullpens, BP and other clips</span></div>${clipList(pv, c => c.t || 'Clip')}</section>` : '';
  const lg = p.bc ? lastGamePanel(await lastGameFor(i, role), i, role) : '';
  let gl = '';
  if (p.bc && role === 'hit') { const se = S.seasons[ui.season]; gl = goalsPanel(i, se, stats(se.byH.get(i) || []), await loadGoals(key), ui); }
  const swp = p.bc ? swingPanel(p, await loadSwingTrack()) : '';
  app.innerHTML = head + fo + lg + gl + hitterBody(i, p, hitS, ui, alt, hasNcaa) + swp + (p.bc ? defensePanel(p) : '') + pvHtml;
  const sel = $('#pl-season'); if (sel) sel.value = ui.season;
  bindPlayer(i, p, role, ui);
  bindFocus(key, p, ui);
  bindGoals(i, ui);
}

/* ---------- Outside game logs (scripts/gamelogs.py): e.g. a transfer's TruMedia stats from his previous school.
   Shown as their own season on his page ("Spring 2026 · Georgetown"), laid out like a BC season. ---------- */
const extSeasons = p => (p.bc ? S.meta.ext?.[p.k] || [] : []);
const extId = s => `ext:${s.sid}:${s.abbr || s.team}`;
const extLabel = s => `${s.label} · ${(s.team || '').replace(/ University$/, '').replace(/^University of /, '')}`;
function extRow(s) {   // season line in the same field names the BC tables use
  const g = s.games, t = s.tot, w = (f, by) => { let n = 0, d = 0; for (const x of g) if (x[f] != null && x[by]) { n += x[f] * x[by]; d += x[by]; } return d ? n / d : null; };
  const swings = g.reduce((a, x) => a + (x.swing || 0) * (x.P || 0), 0);
  const tracked = g.filter(x => x.batSpeed != null);
  return { name: extLabel(s), G: t.G, PA: t.PA, AB: t.AB, H: t.H, avg: t.avg, obp: t.obp, slg: t.slg, ops: t.ops, woba: t.woba,
    iso: t.slg != null && t.avg != null ? t.slg - t.avg : null, babip: w('babip', 'AB'),
    pitches: t.P, swing: t.swing, chase: w('chase', 'P'), whiff: t.miss, contact: t.miss != null ? 1 - t.miss : null, zswing: w('izSwing', 'P'), zcontact: w('izContact', 'P'), fpSwing: w('fpSwing', 'PA'),
    maxEV: t.maxEV, brl: t.barrels, xba: w('xavg', 'AB'), xslg: w('xslg', 'AB'),
    swingsTracked: tracked.reduce((a, x) => a + (x.swings || 0), 0) || null, batSpd: t.batSpeed, attackAngle: t.attack,
    evGames: t.evGames, swingsAll: swings, q: true };
}
async function extBody(p, s) {
  const me = extRow(s), sid = s.sid, inBC = S.meta.seasons.some(x => x.id === sid);
  // percentiles: his numbers there vs BC's qualified hitters the same season (or the latest BC season)
  const cmp = inBC ? sid : S.meta.seasons[S.meta.seasons.length - 1]?.id;
  let bars = '<p class="muted">No BC season to compare against.</p>', note = '';
  if (cmp) {
    const se = await loadSeason(cmp), pool = seasonHitters(se).rows.filter(o => o.q);
    const defs = [['wOBA', 'woba', 1, F.avg], ['AVG', 'avg', 1, F.avg], ['OBP', 'obp', 1, F.avg], ['SLG', 'slg', 1, F.avg], ['xBA', 'xba', 1, F.avg], ['xSLG', 'xslg', 1, F.avg],
      ['Max Exit Velo', 'maxEV', 1, F.f1], ['Bat Speed', 'batSpd', 1, F.f1], ['Chase %', 'chase', -1, F.pct], ['Whiff %', 'whiff', -1, F.pct]]
      .filter(d => me[d[1]] != null && pool.some(o => o[d[1]] != null));
    bars = pctBars(defs, me, pool, null);
    note = `${esc(extLabel(s))} numbers vs ${pool.length} qualified BC hitters, ${esc(seasonLabel(cmp))}`;
  }
  const sCol = { k: 'name', label: 'Season', l: true };
  const tiles = [[F.avg(me.avg), 'AVG'], [F.avg(me.obp), 'OBP'], [F.avg(me.slg), 'SLG'], [F.avg(me.ops), 'OPS'], [F.avg(me.woba), 'wOBA'], [`${me.H}-${me.AB}`, 'H-AB'],
    [F.f1(me.maxEV), 'Max EV'], [me.brl ?? '—', 'Barrels'], [F.f1(me.batSpd), 'Bat speed']];
  const glog = s.games.map(x => ({ ...x, swingP: x.swing, whiffP: x.miss, avgEV: x.ev, avgLA: x.la, brl: x.barrels || 0, batSpd: x.batSpeed }));
  return `
  <section class="grid-pp">
    <div class="panel"><div class="panel-h"><h2>Percentile rankings</h2></div>
      <p class="muted small" style="margin:-4px 0 10px">${note}</p>${bars}</div>
    <div class="panel"><div class="panel-h"><h2>Season at a glance</h2><span class="note">${esc(s.team)} · TruMedia</span></div>
      <div class="ext-tiles">${tiles.map(([v, l]) => `<div class="tile"><div class="tile-v">${v}</div><div class="tile-l">${l}</div></div>`).join('')}</div>
      <p class="muted small" style="margin:10px 0 0">Before BC: these games are not part of BC's leaderboards or team stats. Exit velo and bat speed only exist for games with tracking (${me.evGames} of ${me.G}).</p></div>
  </section>
  <section><div class="panel-h"><h2>Standard</h2><span class="note">Rebuilt from TruMedia's game-by-game lines</span></div>${table('t-ex-std', [sCol, C.G, C.PA, C.AB, C.H, C.avg, C.obp, C.slg, C.ops, C.iso, C.babip, C.woba], [me], { nosort: true })}</section>
  <section><div class="panel-h"><h2>Batted ball &amp; expected stats</h2><span class="note">Tracked games only</span></div>${table('t-ex-sc', [sCol, C.xba, C.xslg, C.maxEV, C.brl], [me], { nosort: true })}</section>
  ${me.batSpd != null ? `<section><div class="panel-h"><h2>Bat tracking</h2><span class="note">Only games with bat tracking turned on</span></div>${table('t-ex-bat', [sCol, C.swingsTracked, C.batSpd, C.attackAngle], [me], { nosort: true })}</section>` : ''}
  <section><div class="panel-h"><h2>Plate discipline</h2></div>${table('t-ex-pd', [sCol, C.pitches, C.swing, C.zswing, C.chase, C.whiff, C.zcontact, C.contact, C.fpSwing], [me], { nosort: true })}</section>
  <section><div class="panel-h"><h2>Game log</h2><span class="note">${esc(extLabel(s))}</span></div>
    ${table('t-ex-log', [{ k: 'd', label: 'Date', l: true, html: r => `${esc(fmtDate(r.d))}${r.dh ? ` <span class="muted small">G${esc(r.dh)}</span>` : ''}`, get: r => r.d + (r.dh || '') },
      { k: 'opp', label: 'Opp', l: true, html: r => `${r.home ? 'vs' : '@'} ${esc(r.opp)}` }, { k: 'res', label: 'Result', l: true },
      C.PA, C.AB, C.H, C.woba, { k: 'swingP', label: 'Swing%', fmt: F.pct }, C.chase, { k: 'whiffP', label: 'Whiff%', fmt: F.pct }, C.avgEV, C.maxEV, C.avgLA, C.brl, C.batSpd], glog, { sort: 'd', asc: false })}</section>`;
}

/* ---------- Swing movement: AI skeleton tracking on AWRE Open side video (scripts/swing_track.py) ---------- */
async function loadSwingTrack() {
  if (S.swingT !== undefined) return S.swingT;
  try { const r = await fetch('data/swingtrack.json', { cache: 'no-cache' }); S.swingT = r.ok ? await r.json() : null; } catch { S.swingT = null; }
  return S.swingT;
}
const SWING_ROWS = [
  ['Head', [['headFwdStride', 'Forward by foot down', 'in'], ['headFwdContact', 'Forward by contact', 'in'], ['headUpContact', 'Up (+) / down (−) by contact', 'in'], ['headSwing', 'Movement during the swing', 'in']]],
  ['Belt buckle', [['hipFwdStride', 'Forward by foot down', 'in'], ['hipFwdContact', 'Forward by contact', 'in'], ['hipUpContact', 'Up (+) / down (−) by contact', 'in']]],
  ['Stride', [['stride', 'Stride length', 'in'], ['stridePct', 'Stride, % of height', '%'], ['legLift', 'Leg lift', 'in'], ['strideMs', 'Stride time (lift to foot down)', 'ms'], ['footDownToContactMs', 'Foot down to contact', 'ms']]],
  ['Hands', [['handLoad', 'Load (hands back)', 'in'], ['handPath', 'Hand path, foot down to contact', 'in'], ['handSpeedMph', 'Peak hand speed', 'mph']]],
  ['Barrel', [['barrelTiltFootDown', 'Bat tilt at foot down (+ = toward catcher)', '°'], ['barrelPath', 'Barrel path, foot down to contact', 'in'], ['barrelSpeedMph', 'Barrel-end speed near contact (2-D)', 'mph'], ['swingTimeMs', 'Swing time (barrel starts forward to contact)', 'ms']]],
];
function swingPathSvg(sw) {   // the swing's tracked paths, inches from the stance; each body part drawn at its usual height
  const P = sw.paths; if (!P) return '';
  const lanes = [['barrel', 46, '#f08a24', 'Barrel end'], ['head', 64, '#e5484d', 'Head'], ['hand', 46, '#f2f2f2', 'Lead hand'], ['hip', 36, '#e0b84c', 'Belt buckle'], ['foot', 3, '#5aa6e6', 'Front foot']];
  const all = lanes.flatMap(([k, base]) => (P[k] || []).map(p => [p[0], base + p[1]]));
  if (!all.length) return '';
  const xmin = Math.min(-8, ...all.map(p => p[0])) - 3, xmax = Math.max(36, ...all.map(p => p[0])) + 14;
  const ymin = Math.min(-2, ...all.map(p => p[1])) - 2, ymax = Math.max(70, ...all.map(p => p[1])) + 4;
  const W = 360, k = Math.min(W / (xmax - xmin), 300 / (ymax - ymin)), H = Math.round((ymax - ymin) * k) + 16;
  const X = x => (x - xmin) * k, Y = y => H - 14 - (y - ymin) * k;
  let g = '';
  for (let x = Math.ceil(xmin / 6) * 6; x <= xmax; x += 6) g += `<line x1="${X(x)}" y1="0" x2="${X(x)}" y2="${H - 12}" stroke="var(--line)" stroke-width="${x === 0 ? 1.5 : 0.6}"/>${x % 12 === 0 ? `<text x="${X(x) + 2}" y="${H - 2}" font-size="9" fill="var(--muted)">${x}"</text>` : ''}`;
  for (const [key, base, col, lab] of lanes) {
    const pp = P[key] || []; if (!pp.length) continue;
    const pts = pp.map(([x, y]) => `${X(x).toFixed(1)},${Y(base + y).toFixed(1)}`).join(' ');
    const last = pp[pp.length - 1];
    g += `<polyline points="${pts}" fill="none" stroke="${col}" stroke-width="${key === 'barrel' ? 2 : 2.5}" stroke-linejoin="round"${key === 'barrel' ? ' stroke-dasharray="5 3"' : ''}/><circle cx="${X(pp[0][0])}" cy="${Y(base + pp[0][1])}" r="3.5" fill="${col}"/>
      <text x="${Math.min(W - 4, X(last[0]) + 5)}" y="${Y(base + last[1]) + 4}" font-size="10" fill="${col}"${X(last[0]) + 60 > W ? ' text-anchor="end"' : ''}>${lab}</text>`;
  }
  return svg(W, H, g, 'Swing paths, inches from the stance; pitcher to the right');
}
function swingPanel(p, T) {
  const me = T?.players?.[p.k];
  if (!me) return '';
  const fmtv = (v, u) => v == null ? '—' : u === 'ms' ? `${Math.round(v)} ms` : u === '%' ? `${v.toFixed(1)}%` : u === 'mph' ? `${v.toFixed(1)}` : u === '°' ? `${Math.round(v)}°` : `${v.toFixed(1)}"`;
  const rows = SWING_ROWS.map(([grp, items]) => `<tr class="sw-grp"><td class="l" colspan="3">${grp}</td></tr>` + items.map(([k, lab, u]) =>
    `<tr><td class="l">${lab}</td><td><b>${fmtv(me.med[k], u)}</b></td><td class="muted">${fmtv(T.team[k], u)}</td></tr>`).join('')).join('');
  const sw = me.swings || [], cur = sw[0];
  const list = sw.slice(0, 12).map((s, n) => `<tr><td class="l">${esc(fmtDate(s.d))}</td><td class="l">${resBadge(s.res)}</td><td>${s.ev != null ? s.ev.toFixed(1) : '—'}</td><td>${fmtv(s.stride, 'in')}</td><td>${fmtv(s.headSwing, 'in')}</td><td>${fmtv(s.hipFwdContact, 'in')}</td><td>${fmtv(s.handSpeedMph, 'mph')}</td><td>${fmtv(s.barrelSpeedMph, 'mph')}</td><td>${s.u ? `<a href="${esc(s.u)}" target="_blank" rel="noopener">Video</a>` : ''}</td></tr>`).join('');
  return `<section class="panel sw-panel"><div class="panel-h"><h2>Swing movement</h2><span class="note">AI skeleton tracking on Open side video · ${me.n} swing${me.n === 1 ? '' : 's'}</span></div>
    <div class="sw-grid"><div class="tbl-wrap"><table class="df-t"><thead><tr><th class="l">Median per swing</th><th>${esc(niceName(p.n).split(' ').slice(-1)[0])}</th><th>Team</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div><h3 style="margin:0 0 6px">Latest swing <span class="muted small">${cur ? esc(fmtDate(cur.d)) : ''}</span></h3><div class="chart-box">${cur ? swingPathSvg(cur) : ''}</div>
        <p class="muted small" style="margin:4px 0 0">Paths from the stance (dot) to just past contact · inches · pitcher to the right</p></div></div>
    <details class="fo-past" style="margin-top:10px"><summary>Recent tracked swings (${sw.length})</summary><div class="tbl-wrap"><table class="df-t"><thead><tr><th class="l">Date</th><th class="l">Result</th><th>EV</th><th>Stride</th><th>Head during swing</th><th>Belt fwd</th><th>Hand mph</th><th>Barrel mph</th><th></th></tr></thead><tbody>${list}</tbody></table></div></details>
    <p class="muted small" style="margin:8px 0 0">Measured from the video, so these are 2-D: forward/back and up/down as the camera sees them. Inches come from his roster height. Contact = the frame of peak hand speed. Swings the tracker wasn't sure about are left out. See the Glossary.</p></section>`;
}

function poolSwitch(hasNcaa) {
  if (!hasNcaa) return '';
  return segmented('pool-sw', [['bc', 'vs BC'], ['p4', 'vs Power 4']], S.pctPool, v => { S.pctPool = v; ls.set('pctPool', v); route(); });
}
function poolNote(alt, T, pool, unit, meRow) {
  return alt ? `vs ${alt.n} qualified Power 4 ${unit === 'PA' ? 'hitters' : 'pitchers'} (TruMedia ${alt.year})` : `vs ${pool.length} qualified BC ${unit === 'PA' ? 'hitters' : 'pitchers'} (${T.q}+ ${unit})${meRow.q ? '' : ' · below qualifying ' + unit + ', shown faded'}${S.pctPool === 'p4' && S.p4Why ? ` · Power 4 unavailable: ${esc(S.p4Why)}` : ''}`;
}
/* ---------- Pitch grades (Stuff+ / Location+ / Pitching+), from scripts/pitchgrades.py ----------
   Each pitch carries the model's value as an integer (value x meta.grades[k].mult). Any set of pitches is graded on a 100 scale:
   100 = average pitch in our data, 10 points = 1 SD of pitcher-pitch type averages. */
const GRADE_DEFS = [['sp', 'stuffP', 'Stuff+'], ['lp', 'locP', 'Location+'], ['pp', 'pitchP', 'Pitching+']];
function gradePlus(rows, k, min = 10) {
  const G = S.meta.grades?.[k]; if (!G || !G.sd) return null;
  let s = 0, n = 0; for (const r of rows) if (r[k] != null) { s += r[k]; n++; }
  return n >= min ? 100 + 10 * (s / n / (G.mult || 1e4) - G.mu) / G.sd : null;
}
const gradesOf = rows => Object.fromEntries(GRADE_DEFS.map(([k, o]) => [o, gradePlus(rows, k)]));
function plusBadge(v) {
  if (v == null || !isFinite(v)) return '<span class="muted">—</span>';
  const p = Math.max(0, Math.min(100, 50 + (v - 100) * 2.5));
  return `<span class="plus" style="background:${pctColor(p)}">${Math.round(v)}</span>`;
}
const GRADE_TIPS = {
  stuffP: 'Stuff+: how good the pitch is from its flight alone (velo, movement, spin, extension, release, and its gap from his fastball), judged on how often pitches like it get swung through and the runs they save when hitters swing. 100 = average pitch in our data; 10 points = 1 SD.',
  locP: 'Location+: how good his spots are for the count: expected runs saved from where the pitch crossed the plate, the count, and batter hand. 100 = average.',
  pitchP: 'Pitching+: stuff and location together: expected runs saved per pitch. 100 = average.',
};
const GRADE_COLS = GRADE_DEFS.map(([, o, l]) => ({ k: o, label: l, html: r => plusBadge(r[o]), get: r => r[o], tip: GRADE_TIPS[o] }));
// runs saved by the pitcher (from the count / base-out run value of every pitch)
function pitcherRV(rows) {
  let s = 0, n = 0; for (const r of rows) if (r.rv != null && r.c !== 'IB' && r.c !== 'U' && !r.nt) { s -= r.rv; n++; }
  return { rvRuns: n ? s : null, rv100P: n >= 15 ? 100 * s / n : null };   // per-100 needs a sample
}
const RV_COLS = [
  { k: 'rvRuns', label: 'RV', fmt: v => fmtRV(v, 1), tip: 'Run value: runs this pitch saved across every time he threw it (count and base-out run value; + = good for the pitcher)' },
  { k: 'rv100P', label: 'RV/100', fmt: v => fmtRV(v, 2), tip: 'Runs saved per 100 of this pitch, so pitches thrown more or less often can be compared' },
];
function gradeLine(rows) {
  const g = gradesOf(rows); if (g.pitchP == null) return '';
  return `<div class="grade-line">${GRADE_DEFS.map(([, o, l]) => `<span data-tip="${esc(GRADE_TIPS[o])}"><b>${l}</b> ${plusBadge(g[o])}</span>`).join('')}<span class="muted small">100 = average pitch in our data · see Glossary</span></div>`;
}

/* ---------- Times through the order, pitch count, by inning ---------- */
function paGroups(rows) {
  const by = new Map();
  for (const r of rows) { const k = `${r.sid}:${r.g}:${r.inn}:${r.top}:${r.pa}`; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  return [...by.values()].sort((a, b) => a[0].sid.localeCompare(b[0].sid) || a[0].g - b[0].g || a[0].inn - b[0].inn || a[0].pa - b[0].pa);
}
function ttoTags(rows) {   // nth time this pitcher faced that batter in that game (3 = 3rd or later)
  const seen = new Map(), out = new Map();
  for (const pa of paGroups(rows)) { const f = pa[0], k = `${f.sid}:${f.g}:${f.h}`, n = (seen.get(k) || 0) + 1; seen.set(k, n); pa.forEach(r => out.set(r, Math.min(n, 3))); }
  return out;
}
function pitchCounts(rows) {   // pitch number in that outing
  const n = new Map(), out = new Map();
  for (const r of rows) { const k = r.sid + ':' + r.g; const c = (n.get(k) || 0) + 1; n.set(k, c); out.set(r, c); }
  return out;
}
const isStrike = r => r.c === 'C' || r.c === 'S' || r.c === 'F' || r.c === 'X';
function splitRow(name, a) {
  const st = stats(a), ps = pitchShape(a), tr = a.filter(r => !r.nt);
  return { name, ...st, fbVelo: ps.fbVelo, fbSpin: ps.fbSpin, strike: tr.length ? tr.filter(isStrike).length / tr.length : null, n: a.length };
}
const SPLIT_COLS = () => [{ k: 'name', label: '', l: true }, { k: 'PA', label: 'BF', fmt: F.int }, C.pitches, C.avg, C.woba, C.xwoba, C.kPct, C.bbPct,
  { k: 'strike', label: 'Strike%', fmt: F.pct }, C.whiff, C.csw, C.fbVelo];
function ttoTable(rows, id) {
  const t = ttoTags(rows), parts = [[1, '1st time'], [2, '2nd time'], [3, '3rd+ time']].map(([n, l]) => splitRow(l, rows.filter(r => t.get(r) === n))).filter(o => o.n);
  if (parts.length < 2) return '<p class="muted small" style="margin:0">Shows once he has faced hitters a second time in an outing.</p>';
  return table(id, SPLIT_COLS(), parts, { nosort: true });
}
function pitchCountTable(rows, id) {
  const pc = pitchCounts(rows), bands = [[1, 25, '1–25'], [26, 50, '26–50'], [51, 75, '51–75'], [76, 999, '76+']];
  const parts = bands.map(([a, b, l]) => splitRow(`Pitches ${l}`, rows.filter(r => { const c = pc.get(r); return c >= a && c <= b; }))).filter(o => o.n >= 5);
  return parts.length ? table(id, SPLIT_COLS(), parts, { nosort: true }) : '';
}
// Postgame: how his stuff held up inning by inning (release drift vs his season, in inches)
function byInningTable(rows, seasonRows, id) {
  const prim = (() => { const ff = rows.filter(r => r.pt === 'FF').length, si = rows.filter(r => r.pt === 'SI').length; return ff >= si ? 'FF' : 'SI'; })();
  const sfb = seasonRows.filter(r => r.pt === prim && r.rh != null && r.rsd != null);
  const mrh = mean(sfb.map(r => r.rh)), mrs = mean(sfb.map(r => r.rsd));
  const inns = [...new Set(rows.map(r => r.inn))].sort((a, b) => a - b);
  const out = inns.map(inn => {
    const a = rows.filter(r => r.inn === inn), fb = a.filter(r => r.pt === prim), st = stats(a);
    const fv = fb.map(r => r.v).filter(x => x != null), sp = fb.map(r => r.spin).filter(x => x != null);
    const rh = fb.map(r => r.rh).filter(x => x != null), rs = fb.map(r => r.rsd).filter(x => x != null);
    return { inn, n: a.length, PA: st.PA, H: st.H, BBH: st.BB + st.HBP, K: st.K, strike: a.length ? a.filter(isStrike).length / a.length : null, whiff: st.whiff, csw: st.csw,
      fv: mean(fv), fmax: fv.length ? Math.max(...fv) : null, spin: mean(sp),
      drh: rh.length && mrh != null ? (mean(rh) - mrh) * 12 : null, drs: rs.length && mrs != null ? (mean(rs) - mrs) * 12 * (a[0].th === 'L' ? -1 : 1) : null };
  });
  const inch = v => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}"`);
  return table(id, [{ k: 'inn', label: 'Inning', l: true }, { k: 'n', label: 'Pitches', fmt: F.int }, { k: 'PA', label: 'BF', fmt: F.int }, C.H, { k: 'BBH', label: 'BB+HBP', fmt: F.int }, C.K,
    { k: 'strike', label: 'Strike%', fmt: F.pct }, C.whiff, C.csw, { k: 'fv', label: `${prim} velo`, fmt: F.f1 }, { k: 'fmax', label: 'Max', fmt: F.f1 }, { k: 'spin', label: `${prim} spin`, fmt: F.int },
    { k: 'drh', label: 'Rel Ht Δ', html: r => inch(r.drh), tip: `${prim} release height this inning compared with his season average, in inches` },
    { k: 'drs', label: 'Rel Side Δ', html: r => inch(r.drs), tip: `${prim} release side compared with his season average, in inches (+ = toward his arm side)` }], out, { nosort: true });
}

/* ---------- Location heat map (density) + attack zones by pitch type ---------- */
function heatMap(rows, catcher = false) {
  const W = 300, H = 330, sgn = catcher ? -1 : 1, X = v => 150 + sgn * v * 60, Y = v => 310 - v * 60;
  const pts = rows.filter(r => r.px != null && r.pz != null);
  let g = '';
  if (pts.length >= 5) {
    const nx = 26, nz = 28, x0 = -2.3, x1 = 2.3, z0 = 0.2, z1 = 4.9, dx = (x1 - x0) / nx, dz = (z1 - z0) / nz, bw = 0.32;
    const grid = []; let mx = 0;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const cx = x0 + (i + .5) * dx, cz = z0 + (j + .5) * dz; let s = 0;
      for (const r of pts) { const a = (r.px - cx) / bw, b = (r.pz - cz) / bw; const q = a * a + b * b; if (q < 9) s += Math.exp(-q / 2); }
      grid.push([cx, cz, s]); if (s > mx) mx = s;
    }
    for (const [cx, cz, s] of grid) {
      const t = s / mx; if (t < 0.06) continue;
      g += `<rect x="${(Math.min(X(cx - dx / 2), X(cx + dx / 2))).toFixed(1)}" y="${Y(cz + dz / 2).toFixed(1)}" width="${(dx * 60 + .6).toFixed(1)}" height="${(dz * 60 + .6).toFixed(1)}" fill="${pctColor(Math.round(50 + t * 50))}" fill-opacity="${(0.15 + 0.8 * t).toFixed(2)}"/>`;
    }
  }
  g += `<rect class="zone" x="${Math.min(X(-ZW), X(ZW))}" y="${Y(ZT)}" width="${Math.abs(X(ZW) - X(-ZW))}" height="${Y(ZB) - Y(ZT)}" style="fill:none"/>`;
  for (let i = 1; i < 3; i++) g += `<line class="grid" x1="${X(-ZW + i * 2 * ZW / 3)}" x2="${X(-ZW + i * 2 * ZW / 3)}" y1="${Y(ZT)}" y2="${Y(ZB)}"/><line class="grid" y1="${Y(ZB + i * (ZT - ZB) / 3)}" y2="${Y(ZB + i * (ZT - ZB) / 3)}" x1="${X(-ZW)}" x2="${X(ZW)}"/>`;
  const pl = 150 - 0.71 * 60, pw = 1.42 * 60, py = Y(0.25);
  g += catcher ? `<path class="plate" d="M${pl},${py} h${pw} v6 l-${pw / 2},6 l-${pw / 2},-6 Z"/>` : `<path class="plate" d="M${pl},${py + 12} h${pw} v-6 l-${pw / 2},-6 l-${pw / 2},6 Z"/>`;
  if (pts.length < 5) g += `<text x="150" y="160" text-anchor="middle">Not enough pitches</text>`;
  return svg(W, H, g, 'Pitch location heat map');
}
function attackByType(rows) {
  const types = PT_ORDER.filter(k => rows.some(r => r.pt === k && r.az != null));
  const row = (name, a) => { const z = a.filter(r => r.az != null), n = z.length, f = k => (n ? z.filter(r => r.az === k).length / n : null);
    return { name, n, heart: f(0), shadow: f(1), chase: f(2), waste: f(3), zone: stats(a).zone }; };
  const out = types.map(k => ({ ...row(PT[k].n, rows.filter(r => r.pt === k)), pt: k }));
  out.push({ ...row('All pitches', rows), _total: true });
  return out;
}
function attackTable(rows, id) {
  const azc = (k, l) => ({ k, label: l, fmt: F.pct, tip: { heart: 'Middle of the zone', shadow: 'Edges, about a ball width in and out of the zone (Edge%)', chase: 'Just off the plate', waste: 'Well off the plate' }[k] });
  const data = attackByType(rows), tot = data.pop();
  return table(id, [{ k: 'name', label: 'Pitch', l: true, html: r => (r.pt ? ptDot(r.pt) : '') + esc(r.name) }, { k: 'n', label: '#', fmt: F.int },
    azc('heart', 'Heart%'), { ...azc('shadow', 'Edge%'), label: 'Edge%' }, azc('chase', 'Chase zone%'), azc('waste', 'Waste%'), C.zone], data, { sort: 'n', total: { ...tot, _label: 'All pitches' } });
}

/* ---------- Fastball approach angle (VAA) vs height ---------- */
function vaaFit(se) {   // league line for four-seamers: VAA = a + b * plate height
  if (se.cache.vaaFit !== undefined) return se.cache.vaaFit;
  const all = se.rows.filter(r => r.pt === 'FF' && r.vaa != null && r.pz != null && r.pz > 0.5 && r.pz < 5 && !r.nt);
  if (all.length < 200) return (se.cache.vaaFit = null);
  const mx = mean(all.map(r => r.pz)), my = mean(all.map(r => r.vaa));
  let sxy = 0, sxx = 0; for (const r of all) { sxy += (r.pz - mx) * (r.vaa - my); sxx += (r.pz - mx) ** 2; }
  const b = sxy / sxx; return (se.cache.vaaFit = { a: my - b * mx, b, n: all.length });
}
function vaaX(se, rows) {   // average VAA above expected for his four-seamers (+ = flatter than expected = more "rise")
  const f = vaaFit(se); if (!f) return null;
  const ff = rows.filter(r => r.pt === 'FF' && r.vaa != null && r.pz != null && !r.nt);
  return ff.length >= 15 ? mean(ff.map(r => r.vaa - (f.a + f.b * r.pz))) : null;
}
function vaaChart(se, rows) {
  const f = vaaFit(se), ff = rows.filter(r => r.pt === 'FF' && r.vaa != null && r.pz != null && !r.nt);
  if (!f || ff.length < 15) return '<p class="muted small" style="margin:0">Shows once he has 15+ tracked four-seam fastballs.</p>';
  const W = 360, H = 260, m = 40, z0 = 1, z1 = 4.5, v0 = -9, v1 = -2.5;
  const X = z => m + (z - z0) / (z1 - z0) * (W - m - 12), Y = v => 14 + (v1 - v) / (v1 - v0) * (H - 54);
  let g = '';
  for (let v = -9; v <= -3; v++) g += `<line class="grid" x1="${m}" x2="${W - 12}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${m - 5}" y="${Y(v) + 4}" text-anchor="end">${v}°</text>`;
  for (let z = 1.5; z <= 4.5; z += 0.5) g += `<line class="grid" x1="${X(z)}" x2="${X(z)}" y1="14" y2="${H - 40}"/>${Number.isInteger(z) ? `<text x="${X(z)}" y="${H - 26}" text-anchor="middle">${z} ft</text>` : ''}`;
  g += `<rect x="${X(ZB)}" y="14" width="${X(ZT) - X(ZB)}" height="${H - 54}" fill="var(--surface-2)" fill-opacity=".35"/>`;
  g += `<text x="${W / 2}" y="${H - 8}" text-anchor="middle">Plate height (shaded = strike zone)</text><text x="12" y="${H / 2 - 20}" text-anchor="middle" transform="rotate(-90 12 ${H / 2 - 20})">Approach angle</text>`;
  g += `<line x1="${X(z0)}" y1="${Y(f.a + f.b * z0)}" x2="${X(z1)}" y2="${Y(f.a + f.b * z1)}" stroke="var(--muted)" stroke-width="2" stroke-dasharray="5 4"/>`;
  const cl = (v, a, b) => Math.max(a, Math.min(b, v));
  g += ff.map(r => `<circle cx="${X(cl(r.pz, z0, z1)).toFixed(1)}" cy="${Y(cl(r.vaa, v0, v1)).toFixed(1)}" r="2.6" fill="${PT.FF.c}" fill-opacity=".55"><title>${F.f1(r.v)} mph at ${r.pz.toFixed(2)} ft · VAA ${r.vaa.toFixed(1)}°</title></circle>`).join('');
  return svg(W, H, g, 'Four-seam approach angle by plate height');
}

/* ---------- Release consistency ---------- */
function releaseTable(rows, id) {
  const types = PT_ORDER.filter(k => rows.filter(r => r.pt === k && r.rh != null && r.rsd != null).length >= 5);
  const fbk = rows.filter(r => r.pt === 'FF').length >= rows.filter(r => r.pt === 'SI').length ? 'FF' : 'SI';
  const at = k => rows.filter(r => r.pt === k && r.rh != null && r.rsd != null);
  const fb = at(fbk), fh = mean(fb.map(r => r.rh)), fs = mean(fb.map(r => r.rsd));
  const sd = a => { const m0 = mean(a); return a.length > 1 ? Math.sqrt(a.reduce((s, x) => s + (x - m0) ** 2, 0) / (a.length - 1)) : null; };
  const out = types.map(k => { const a = at(k), h = a.map(r => r.rh), s = a.map(r => r.rsd);
    const spread = Math.sqrt((sd(h) || 0) ** 2 + (sd(s) || 0) ** 2) * 12;
    const gap = fb.length && k !== fbk ? Math.hypot(mean(h) - fh, mean(s) - fs) * 12 : null;
    return { pt: k, n: a.length, rh: mean(h), rs: mean(s) * (a[0].th === 'L' ? -1 : 1), ext: mean(a.map(r => r.ext).filter(x => x != null)), spread, gap }; });
  return table(id, [{ k: 'pt', label: 'Pitch', l: true, html: r => `${ptDot(r.pt)}${PT[r.pt].n}`, get: r => PT_ORDER.indexOf(r.pt), asc: true }, { k: 'n', label: '#', fmt: F.int },
    { k: 'rh', label: 'Rel Ht', fmt: v => (v == null ? '—' : v.toFixed(2) + ' ft') }, { k: 'rs', label: 'Rel Side', fmt: v => (v == null ? '—' : v.toFixed(2) + ' ft'), tip: 'Toward his arm side' },
    { k: 'ext', label: 'Ext', fmt: F.f1 }, { k: 'spread', label: 'Spread', fmt: v => (v == null ? '—' : v.toFixed(1) + '"'), tip: 'How much his release point moves around for this pitch (1 SD, height and side combined, in inches). Smaller = more repeatable.' },
    { k: 'gap', label: `Gap vs ${fbk}`, fmt: v => (v == null ? '—' : v.toFixed(1) + '"'), tip: `Distance between this pitch's average release point and his ${PT[fbk].n}'s, in inches. A big gap can tip the pitch.` }], out, { sort: 'n' });
}

/* ---------- Hitters: rolling trends, damage by pitch type, count approach, velo bands ---------- */
function gamesOf(rows) {
  const by = new Map(); for (const r of rows) { const k = r.sid + ':' + r.g; if (!by.has(k)) by.set(k, { d: r.d, g: r.g, sid: r.sid, rows: [] }); by.get(k).rows.push(r); }
  return [...by.values()].sort((a, b) => a.d.localeCompare(b.d) || a.g - b.g);
}
function miniLine(series, { title, fmt, avg, lo, hi, note, better = 1 }) {
  const W = 320, H = 150, m = 46;
  const all = series.flatMap(s => s.pts.map(p => p[1])).concat(avg != null ? [avg] : []).filter(v => v != null);
  if (!all.length) return '';
  let a = lo ?? Math.min(...all), b = hi ?? Math.max(...all); if (b - a < 1e-9) { a -= 0.05; b += 0.05; } const pad = (b - a) * 0.12; a -= pad; b += pad;
  const n = Math.max(...series.map(s => s.pts.length)), X = i => m + (n <= 1 ? 0.5 : i / (n - 1)) * (W - m - 10), Y = v => 10 + (b - v) / (b - a) * (H - 34);
  let g = '';
  for (const t of [a + pad, (a + b) / 2, b - pad]) g += `<line class="grid" x1="${m}" x2="${W - 10}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${m - 4}" y="${Y(t) + 4}" text-anchor="end">${fmt(t)}</text>`;
  if (avg != null) g += `<line x1="${m}" x2="${W - 10}" y1="${Y(avg)}" y2="${Y(avg)}" stroke="var(--muted)" stroke-dasharray="4 3"/><text x="${W - 12}" y="${Y(avg) - 4}" text-anchor="end" style="font-size:10px">season ${fmt(avg)}</text>`;
  for (const s of series) {
    const p = s.pts.map(([i, v]) => (v == null ? null : [X(i), Y(v)])).filter(Boolean); if (!p.length) continue;
    g += `<path d="M${p.map(q => q.map(x => x.toFixed(1)).join(',')).join(' L')}" fill="none" stroke="${s.c}" stroke-width="2.2" ${s.dash ? 'stroke-dasharray="4 3"' : ''}/>`;
    const last = s.pts[s.pts.length - 1]; if (last && last[1] != null && !s.dash) g += `<circle cx="${X(last[0]).toFixed(1)}" cy="${Y(last[1]).toFixed(1)}" r="3.5" fill="${s.c}"/>`;
  }
  const lastV = series[0].pts.length ? series[0].pts[series[0].pts.length - 1][1] : null;
  const dir = lastV != null && avg != null ? ((lastV - avg) * better > 0 ? 'up' : (lastV - avg) * better < 0 ? 'down' : '') : '';
  return `<div class="mini"><div class="mini-h"><b>${esc(title)}</b><span class="dlt ${dir}">${lastV != null ? fmt(lastV) : '—'}</span></div>${svg(W, H, g, title)}${note ? `<div class="muted small">${note}</div>` : ''}</div>`;
}
function rollingTrends(rows, se) {
  const gl = gamesOf(rows.filter(r => !r.nt));
  if (gl.length < 4) return '';
  const Wn = 15, pts = gl.map((_, i) => stats(gl.slice(Math.max(0, i - Wn + 1), i + 1).flatMap(x => x.rows)));
  const season = stats(rows.filter(r => !r.nt));
  const s = (k, c = 'var(--maroon-ink, #c8102e)') => ({ c, pts: pts.map((o, i) => [i, o[k]]) });
  const pf = v => F.pct(v) + '%';
  const luck = season.xwoba != null && season.woba != null ? season.woba - season.xwoba : null;
  return `<section class="panel"><div class="panel-h"><h2>Trends</h2><span class="note">Rolling ${Math.min(Wn, gl.length)}-game window · ${gl.length} games · dashed line = his ${esc(se.label)} average</span></div>
    <div class="mini-grid">
      ${miniLine([s('xwoba', 'var(--gold)'), { ...s('woba', 'var(--muted)'), dash: true }], { title: 'xwOBA (solid) vs wOBA (dashed)', fmt: F.avg, avg: season.xwoba, note: luck == null ? '' : `Season wOBA ${F.avg(season.woba)} vs xwOBA ${F.avg(season.xwoba)}: ${Math.abs(luck) < 0.015 ? 'results match his contact' : luck < 0 ? `<b>unlucky</b> by ${F.avg(-luck)} (results trail his contact)` : `<b>lucky</b> by ${F.avg(luck)} (results ahead of his contact)`}` })}
      ${miniLine([s('chase', 'var(--az-chase)')], { title: 'Chase %', fmt: pf, avg: season.chase, better: -1 })}
      ${miniLine([s('whiff', 'var(--az-shadow)')], { title: 'Whiff %', fmt: pf, avg: season.whiff, better: -1 })}
      ${miniLine([s('hhPct', 'var(--az-heart)')], { title: 'Hard-hit %', fmt: pf, avg: season.hhPct })}
    </div></section>`;
}
function damageByType(rows, metric) {
  const groups = [['Fastballs', 'FB'], ['Breaking', 'BR'], ['Offspeed', 'OS']];
  return groups.map(([g]) => { const a = rows.filter(r => GROUP[r.pt] === g && !r.nt);
    return `<div class="dmg-cell"><div class="mini-h"><b>${g}</b><span class="muted small">${F.int(a.length)} pitches · xwOBA ${F.avg(stats(a).xwoba)}</span></div><div class="chart-box">${zoneChart(a, metric, 'hit')}</div></div>`; }).join('');
}
function countGrid(rows, teamRows) {
  const tr = rows.filter(r => !r.nt), tt = teamRows.filter(r => !r.nt);
  const at = (a, b, s) => a.filter(r => r.b === b && r.s === s);
  let cells = '';
  for (let s = 0; s <= 2; s++) for (let b = 0; b <= 3; b++) {
    const a = at(tr, b, s), t = at(tt, b, s), st = stats(a), ts = stats(t);
    const d = st.swing != null && ts.swing != null ? st.swing - ts.swing : null;
    const bg = d == null || a.length < 4 ? 'var(--surface-2)' : pctColor(Math.max(0, Math.min(100, 50 + d * 220)));
    const tip = `<b>${b}-${s} count</b><br>${a.length} pitches · swing ${F.pct(st.swing)}% (team ${F.pct(ts.swing)}%)<br>chase ${F.pct(st.chase)}% · whiff ${F.pct(st.whiff)}%${st.PA ? `<br>PA ending here: ${st.PA} · xwOBA ${F.avg(st.xwoba)}` : ''}`;
    cells += `<div class="cg-cell" style="background:${bg}" data-tip="${esc(tip)}"><span class="cg-c">${b}-${s}</span><b>${a.length >= 4 ? F.pct(st.swing) + '%' : '—'}</b><span class="cg-n">${a.length} p</span></div>`;
  }
  const f = (a, test) => a.filter(test), sw = a => stats(a).swing, ch = a => stats(a).chase;
  const keys = [
    ['1st-pitch swing', r => r.b === 0 && r.s === 0, sw], ['Hitter\'s counts swing', r => (r.b === 2 && r.s === 0) || (r.b === 3 && r.s <= 1) || (r.b === 2 && r.s === 1), sw],
    ['3-1 swing', r => r.b === 3 && r.s === 1, sw], ['2-strike chase', r => r.s === 2, ch], ['Behind (more strikes) chase', r => r.s > r.b, ch],
  ];
  const tiles = keys.map(([l, test, fn]) => { const v = fn(f(tr, test)), t = fn(f(tt, test));
    return `<div class="tile"><div class="tile-v">${v == null ? '—' : F.pct(v) + '%'}</div><div class="tile-l">${l}<br><span class="muted">team ${t == null ? '—' : F.pct(t) + '%'}</span></div></div>`; }).join('');
  return `<div class="strip cg-strip">${tiles}</div>
    <div class="cg-wrap"><div class="cg-axis"><span>0 K</span><span>1 K</span><span>2 K</span></div><div><div class="cg-top"><span>0 balls</span><span>1</span><span>2</span><span>3</span></div><div class="cg-grid">${cells}</div></div></div>
    <p class="muted small" style="margin:6px 0 0">Swing % in each count. Red = swings more than the BC team in that count, blue = less. Hover for chase, whiff and results.</p>`;
}
function veloBands(rows) {
  const tr = rows.filter(r => !r.nt && r.v != null);
  const bands = [['95+ mph', 95, 200], ['90–94.9', 90, 95], ['85–89.9', 85, 90], ['80–84.9', 80, 85], ['Under 80', 0, 80]];
  return bands.map(([name, a, b]) => ({ name, ...stats(tr.filter(r => r.v >= a && r.v < b)) })).filter(o => o.pitches);
}

/* ---------- Spray by pitch type + pull profile ---------- */
function pullLine(st) {
  return `<p class="muted small" style="margin:6px 0 0">Pull ${F.pct(st.pullPct)}% · Straight ${F.pct(st.centPct)}% · Oppo ${F.pct(st.oppoPct)}% · <b data-tip="${esc('Pulled balls hit in the air (launch angle 10°+): line drives and fly balls to the pull side. The strongest batted-ball predictor of power.')}">Pulled air ${F.pct(st.pullAir)}%</b> · Pulled FB ${F.pct(st.pullFB)}%</p>`;
}

function hitterBody(i, p, seasons, ui, alt, hasNcaa) {
  const se = S.seasons[ui.season], rows = se.byH.get(i) || [], me = stats(rows);
  const T = seasonHitters(se), meRow = T.rows.find(o => o.i === i) || { ...me, q: false };
  const pool = T.rows.filter(o => o.q);
  const perSeason = seasons.map(s => { const st = stats(S.seasons[s].byH.get(i) || []); return { ...st, hitPlus: hpVal(S.seasons[s], i), name: seasonLabel(s), sid: s }; });
  const all = stats(seasons.flatMap(s => S.seasons[s].byH.get(i) || [])); all._label = 'All seasons';
  const hp = se.hitPlus?.get(i);
  const sCol = { k: 'name', label: 'Season', l: true, get: r => order(r.sid), html: r => esc(r.name) };
  function order(id) { return S.meta.seasons.findIndex(s => s.id === id); }
  ui.zm = ui.zm || 'xwoba';
  const splits = [
    ['vs RHP', rows.filter(r => r.th === 'R')], ['vs LHP', rows.filter(r => r.th === 'L')],
    ['vs Fastballs', rows.filter(r => GROUP[r.pt] === 'Fastballs')], ['vs Breaking', rows.filter(r => GROUP[r.pt] === 'Breaking')], ['vs Offspeed', rows.filter(r => GROUP[r.pt] === 'Offspeed')],
  ].filter(x => x[1]).map(([n, a]) => ({ name: n, ...stats(a) }));
  const glog = gameLog(rows, se, 'h');
  return `
  <section class="grid-pp">
    <div class="panel"><div class="panel-h"><h2>Percentile rankings</h2>${poolSwitch(hasNcaa)}</div>
      <p class="muted small" style="margin:-4px 0 10px">${esc(se.label)} · ${poolNote(alt, T, pool, 'PA', meRow)}</p>
      ${pctBars(HIT_PCT.filter(d => (d[1] !== 'batSpd' || pool.some(o => o.batSpd != null)) && (d[1] !== 'hitPlus' || hp)), meRow, pool, alt)}
      ${hp ? `<p class="muted small" style="margin:8px 0 0"><b>Hit+ ${Math.round(hp.hit)}</b>${Object.keys(hp.groups).filter(g => g !== 'ALL').length ? ' · ' + Object.entries(hp.groups).map(([g, v]) => `${{ FB: 'Fastballs', BR: 'Breaking', OS: 'Offspeed' }[g] || g} ${Math.round(v)}`).join(' · ') : ''} · ${hp.src === 'TruMedia' ? 'from TruMedia' : 'from TrackMan'}, scaled to D1 ${hp.year} (100 = average)</p>` : ''}</div>
    <div class="panel"><div class="panel-h"><h2>Spray chart</h2>${segmented('spray-grp', [['all', 'All'], ['Fastballs', 'FB'], ['Breaking', 'BR'], ['Offspeed', 'OS']], ui.sprayG || 'all', v => {
        ui.sprayG = v; const a = sprayRows(rows, v); $('#spraybox').innerHTML = sprayChart(a); $('#spray-pull').innerHTML = pullLine(stats(a));
        $$('#spray-grp button').forEach(b => { b.classList.toggle('on', b.dataset.v === v); b.setAttribute('aria-pressed', b.dataset.v === v); }); })}</div>
      <div class="chart-box" id="spraybox">${sprayChart(sprayRows(rows, ui.sprayG))}</div><div id="spray-pull">${pullLine(stats(sprayRows(rows, ui.sprayG)))}</div></div>
  </section>
  ${rollingTrends(rows, se)}
  ${swingTakeChart(rows, se.rows.filter(r => !r.nt), 'hit')}
  ${decisionPanel(rows, se, i)}
  <section><div class="panel-h"><h2>Standard</h2>${all.ntPA ? `<span class="note">Includes ${all.ntPA} PA from results-only games; batted-ball and discipline stats use TrackMan games only</span>` : ''}</div>${table('t-ph-std', [sCol, ...HIT_VIEWS.standard[1]], perSeason, { sort: 'name', asc: true, total: seasons.length > 1 ? all : null })}</section>
  <section><div class="panel-h"><h2>Batted ball &amp; expected stats</h2></div>${table('t-ph-sc', [sCol, ...HIT_VIEWS.statcast[1]], perSeason, { sort: 'name', asc: true, total: seasons.length > 1 ? all : null })}</section>
  ${all.swingsTracked ? `<section><div class="panel-h"><h2>Bat tracking</h2><span class="note">Only games with bat tracking turned on</span></div>${table('t-ph-bat', [sCol, ...HIT_VIEWS.bat[1]], perSeason, { sort: 'name', asc: true, total: seasons.length > 1 ? all : null })}</section>` : ''}
  ${playerBatCharts(i, se)}
  <section><div class="panel-h"><h2>Plate discipline</h2></div>${table('t-ph-pd', [sCol, ...HIT_VIEWS.discipline[1]], perSeason, { sort: 'name', asc: true, total: seasons.length > 1 ? all : null })}</section>
  <section class="grid2">
    <div class="panel"><div class="panel-h"><h2>Zone profile</h2>
      <select id="zm" aria-label="Zone metric">${[['dmg', 'Damage (xwOBA on contact)'], ['xwoba', 'xwOBA'], ['ba', 'Batting avg'], ['ev', 'Avg exit velo'], ['swing', 'Swing %'], ['whiff', 'Whiff %'], ['pitches', 'Pitches seen']].map(([v, l]) => `<option value="${v}" ${ui.zm === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="chart-box" style="max-width:340px" id="zbox">${zoneChart(rows, ui.zm, 'hit')}</div><p class="muted small" style="text-align:center;margin:4px 0 0">Catcher's view · red = better for the hitter</p></div>
    <div class="panel"><div class="panel-h"><h2>Exit velo &amp; launch angle</h2><span class="note">Shaded box = 95+ mph at 8°–32°</span></div>${evlaChart(rows)}
      <div class="legend">${['1B', '2B', '3B', 'HR', 'OUT'].map(k => `<span><i style="background:${RES_COLOR[k]}"></i>${k === 'OUT' ? 'Out / other' : RES_NAME[k]}</span>`).join('')}</div></div>
  </section>
  <section class="panel"><div class="panel-h"><h2>Damage by pitch type</h2>
      <select id="dmg-m" aria-label="Metric">${[['xwoba', 'xwOBA'], ['dmg', 'Damage (xwOBA on contact)'], ['whiff', 'Whiff %'], ['swing', 'Swing %'], ['pitches', 'Pitches seen']].map(([v, l]) => `<option value="${v}" ${(ui.dmgM || 'xwoba') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="dmg-grid" id="dmgbox">${damageByType(rows, ui.dmgM || 'xwoba')}</div>
    <p class="muted small" style="margin:4px 0 0">Catcher's view · red = better for the hitter · a zone needs 2+ results to show xwOBA</p></section>
  <section class="grid2">
    <div class="panel"><div class="panel-h"><h2>Count approach</h2><span class="note">${esc(se.label)}</span></div>${countGrid(rows, se.rows.filter(r => isBC(S.players[r.h]?.t)))}</div>
    <div class="panel"><div class="panel-h"><h2>By pitch velocity</h2><span class="note">Every pitch type</span></div>
      ${table('t-ph-velo', [{ k: 'name', label: 'Velo', l: true }, C.pitches, C.swing, C.whiff, C.chase, C.PA, C.avg, C.slg, C.xwoba, C.hhPct], veloBands(rows), { nosort: true })}
      <p class="muted small" style="margin:6px 0 0">Results count the plate appearances that ended on a pitch in that range.</p></div>
  </section>
  ${playerExecution(i, se, me)}
  <section><div class="panel-h"><h2>Splits</h2><span class="note">${esc(se.label)}</span></div>
    ${table('t-ph-split', [{ k: 'name', label: 'Split', l: true }, C.PA, C.avg, C.obp, C.slg, C.woba, C.xwoba, C.kPct, C.bbPct, C.whiff, C.chase, C.avgEV, C.hhPct], splits, { nosort: true })}</section>
  <section><div class="panel-h"><h2>Game log</h2><span class="note">${esc(se.label)} · click a date for the pitch-by-pitch breakdown</span></div>
    ${table('t-ph-log', [{ k: 'd', label: 'Date', l: true, html: r => logLink(se, r, 'hit', i) }, { k: 'opp', label: 'Opp', l: true }, C.PA, C.AB, C.H, C['2B'], C.HR, C.BB, C.K, C.bbe, C.avgEV, C.maxEV, C.xwoba], glog, { sort: 'd', asc: false })}</section>`;
}

function playerExecution(i, se, me) {
  const ex = S.meta.execution?.[se.id];
  const row = ex?.rows.find(r => r.k === S.players[i].k);
  if (!row && !me.k2PA) return '';
  const goal = ex?.goal || {}, team = ex?.team || {};
  const tk = stats(se.rows.filter(r => isBC(S.players[r.h]?.t)));
  const lines = [{ name: '2K Win', mine: [me.k2W, me.k2PA], goal: null, team: [tk.k2W, tk.k2PA] }];
  for (const c of ex?.cats || []) if (row?.vals[c.key]?.[1]) lines.push({ name: c.label, mine: row.vals[c.key], goal: goal[c.key], team: team[c.key] });
  return `<section><div class="panel-h"><h2>Execution</h2><span class="note">${esc(se.label)}${ex?.updated ? ` · chart updated ${esc(fmtDate(ex.updated))}` : ''}</span></div>
    <div class="tbl-wrap"><table><thead><tr><th class="l nosort">Category</th><th class="nosort">${esc(niceName(S.players[i].n))}</th><th class="nosort">Team</th><th class="nosort">Goal</th></tr></thead><tbody>
    ${lines.map(l => `<tr><td class="l">${esc(l.name)}</td><td>${execCell(l.mine, l.goal)}</td><td>${l.team ? execCell(l.team, l.goal) : '<span class="muted">—</span>'}</td><td>${l.goal != null ? Math.round(l.goal * 100) + '%' : '<span class="muted">—</span>'}</td></tr>`).join('')}
    </tbody></table></div></section>`;
}

function heatRows(rows, ui, allTypes = false) {
  return rows.filter(r => (allTypes || !ui.hmPt || r.pt === ui.hmPt) && (!ui.hmSide || ui.hmSide === 'all' || r.bs === ui.hmSide));
}
function redrawHeat(rows, ui) {
  const hb = $('#hmbox'); if (hb) hb.innerHTML = heatMap(heatRows(rows, ui));
  const az = $('#hm-az'); if (az) az.innerHTML = attackTable(heatRows(rows, ui, true), 't-pp-az');
  const nt = $('#hm-note'); if (nt) nt.textContent = ui.hmSide && ui.hmSide !== 'all' ? `vs ${ui.hmSide}HH` : 'All batters';
  $$('#hm-side button').forEach(b => { b.classList.toggle('on', b.dataset.v === (ui.hmSide || 'all')); b.setAttribute('aria-pressed', b.dataset.v === (ui.hmSide || 'all')); });
}
function redrawPitcherCharts(rows, ui) {
  const mv = $('#mvbox'), lb = $('#locbox'), rb = $('#relbox');
  if (mv) mv.innerHTML = movementChart(rows, ui.active);
  if (lb) lb.innerHTML = locationChart(ui.side === 'all' ? rows : rows.filter(r => r.bs === ui.side), ui.active);
  if (rb) rb.innerHTML = releaseChart(rows, ui.active);
  $$('#pt-chips .chip').forEach(b => { const on = ui.active.has(b.dataset.k); b.classList.toggle('off', !on); b.setAttribute('aria-pressed', on); });
}
function sprayRows(rows, g) { return !g || g === 'all' ? rows : rows.filter(r => GROUP[r.pt] === g); }
function bindPlayer(i, p, role, ui) {
  const se0 = S.seasons[ui.season];
  const dm = $('#dmg-m'); if (dm) dm.onchange = () => { ui.dmgM = dm.value; $('#dmgbox').innerHTML = damageByType(se0.byH.get(i) || [], ui.dmgM); };
  const hp = $('#hm-pt'); if (hp) hp.onchange = () => { ui.hmPt = hp.value; redrawHeat(se0.byP.get(i) || [], ui); };
  const zm = $('#zm');
  if (zm) zm.onchange = () => { ui.zm = zm.value; const se = S.seasons[ui.season]; $('#zbox').innerHTML = zoneChart(se.byH.get(i) || [], ui.zm, 'hit'); };
}
/* ---------- video (AWRE / TruMedia links) ---------- */
// Clips are links only; the video itself streams from AWRE / TruMedia.
const clipsOf = r => (r.vid != null ? S.seasons[r.sid]?.clips[r.vid] : null) || [];
// Camera angles shown for a pitch, in this order:
//   CF · High Home · the open side for the player being viewed
//   hitters:  LHH Open (lefty) / RHH Open (righty), from the batter's side on that pitch
//   pitchers: LHP Open (lefty) / RHP Open (righty)
// Every other angle (broadcast, "All", the other side) is left out; missing angles are skipped.
function pickAngles(clips, r, role) {
  const name = c => String(c.l || '').toLowerCase();
  const isCF = c => /center|\bcf\b/.test(name(c));
  const isHome = c => /home ?plate|high home|\bhome\b|\bhh\b/.test(name(c)) && !/handed/.test(name(c));
  const hand = role === 'pit' ? (r.th === 'L' ? 'L' : r.th === 'R' ? 'R' : null) : (r.bs === 'L' ? 'L' : r.bs === 'R' ? 'R' : null);
  const who = role === 'pit' ? 'pitcher' : 'hitter', ab = role === 'pit' ? 'p' : 'h';
  const isOpen = c => hand && (new RegExp(`${hand === 'L' ? 'left' : 'right'}[ -]?handed ${who}`).test(name(c)) || new RegExp(`\\b${hand.toLowerCase()}h${ab}\\b`).test(name(c)));
  const out = [];
  const add = (test, label, key) => { const c = clips.find(test); if (c) out.push({ ...c, l: label, k: key }); };
  add(isCF, 'CF', 'cf');
  add(isHome, 'High Home', 'home');
  add(isOpen, `${hand}${role === 'pit' ? 'HP' : 'HH'} Open`, 'open');
  return out;
}
const pitchClips = (r, role = 'hit') => pickAngles(clipsOf(r).filter(c => !c.a), r, role);
const paClips = (rs, role = 'hit') => rs.flatMap(r => pickAngles(clipsOf(r).filter(c => c.a), r, role));
function vbtn(items, label, cls = 'vbtn') {
  if (!items.length) return '';
  S.vreg = S.vreg || [];
  S.vreg.push(items);
  return `<button type="button" class="${cls}" data-v="${S.vreg.length - 1}" aria-label="${esc(label || 'Play video')}">${label ? `<span aria-hidden="true">▶</span> ${esc(label)}` : '▶'}</button>`;
}
// one queue item per pitch (all camera angles), at-bat clips first
function paQueue(rs, title, role = 'hit') {
  const out = [], whole = paClips(rs, role);
  if (whole.length) out.push({ t: `${title} · whole at-bat`, clips: whole });
  rs.forEach((r, k) => { const c = pitchClips(r, role); if (c.length) out.push({ t: `${title} · pitch ${k + 1}: ${r.b}-${r.s} ${PT[r.pt]?.n || ''} ${r.v != null ? F.f1(r.v) + ' mph' : ''} · ${pitchDesc(r)}`, clips: c }); });
  return out;
}
function embedOf(u) {
  let m;
  if (/\.(mp4|webm|mov|m4v|m3u8)(\?|#|$)/i.test(u)) return { kind: 'video', src: u };
  if ((m = u.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{6,})/))) return { kind: 'frame', src: `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1&rel=0&playsinline=1` };
  if ((m = u.match(/vimeo\.com\/(?:video\/)?(\d+)/))) return { kind: 'frame', src: `https://player.vimeo.com/video/${m[1]}?autoplay=1` };
  if ((m = u.match(/drive\.google\.com\/file\/d\/([\w-]+)/))) return { kind: 'frame', src: `https://drive.google.com/file/d/${m[1]}/preview` };
  return { kind: 'page', src: u };   // AWRE / TruMedia player page
}
// AWRE clips are HLS streams (.m3u8): Safari/iPhone play them natively; other browsers use hls.js,
// loaded the first time a clip is opened.
const isHls = u => /\.m3u8(\?|#|$)/i.test(u || '');
let hlsLib = null;
function loadHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (!hlsLib) hlsLib = new Promise((ok, bad) => {
    const sc = document.createElement('script');
    sc.src = 'vendor/hls.min.js';   // hls.js 1.5.13 (Apache-2.0), bundled with the site
    sc.onload = () => ok(window.Hls); sc.onerror = () => { hlsLib = null; bad(new Error('could not load the video player')); };
    document.head.appendChild(sc);
  });
  return hlsLib;
}
function playHls(v, src, speed, dlg) {
  const fail = msg => { const st = $('.vm-stage', dlg); if (st) st.insertAdjacentHTML('beforeend', `<div class="vm-msg">${esc(msg)} Use <b>Open ↗</b> to watch it on AWRE.</div>`); };
  if (v.canPlayType('application/vnd.apple.mpegurl')) { v.src = src; v.playbackRate = speed; return; }
  loadHls().then(Hls => {
    if (!Hls || !Hls.isSupported()) return fail('This browser can\'t play this clip here.');
    const h = new Hls(); S.hls = h;
    h.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      console.warn('HLS error', d.type, d.details);
      setTimeout(() => { h.destroy(); if (S.hls === h) S.hls = null; }, 0);   // not inside hls.js's own event
      const code = d.response && d.response.code;
      const why = code === 0 || code === undefined && /Load(Error|TimeOut)/.test(d.details || '') ? 'AWRE\'s server blocked this browser (no CORS permission).'
        : code === 403 || code === 401 ? 'AWRE refused the link (HTTP ' + code + ' — it may have expired).'
        : code === 404 ? 'AWRE no longer has this clip (HTTP 404).' : '';
      fail('This clip couldn\'t be loaded here. ' + why + ' [' + (d.details || d.type) + (code !== undefined ? ' · ' + code : '') + ']');
    });
    h.loadSource(src); h.attachMedia(v);
    h.on(Hls.Events.MANIFEST_PARSED, () => { v.playbackRate = speed; v.play().catch(() => {}); });
  }).catch(err => fail(err.message + '.'));
}
function openVideo(queue, start = 0) {
  if (!queue.length) return;
  let dlg = $('#vmodal');
  if (!dlg) {
    dlg = document.createElement('dialog'); dlg.id = 'vmodal'; dlg.className = 'vmodal'; dlg.tabIndex = -1;
    document.body.appendChild(dlg);
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => { if (S.hls) { S.hls.destroy(); S.hls = null; } dlg.innerHTML = ''; });
  }
  let at = start;
  const speedKey = 'vspeed', angleKey = 'vangle';
  const halves = [];   // [label, first index] for "Top 1", "Bot 1", ... when the queue spans innings
  queue.forEach((q, k) => { const m = /^(Top|Bot) \d+/.exec(q.t || ''); if (m && (!halves.length || halves[halves.length - 1][0] !== m[0])) halves.push([m[0], k]); });
  const jump = halves.length > 1;
  const draw = () => {
    const item = queue[at], clips = item.clips;
    const want = ls.get(angleKey, null);
    const ci = Math.max(0, clips.findIndex(c => (c.k || c.l) === want));
    const c = clips[ci], e = embedOf(c.u);
    const speed = +ls.get(speedKey, 1) || 1;
    dlg.innerHTML = `<div class="vm-in">
      <div class="vm-top"><div class="vm-title">${esc(item.t || 'Video')}</div>
        ${jump ? `<select class="vm-jump" aria-label="Jump to inning">${halves.map(([l, k], n) => `<option value="${k}" ${k <= at && (halves[n + 1]?.[1] ?? Infinity) > at ? 'selected' : ''}>${l}</option>`).join('')}</select>` : ''}
        <span class="vm-count muted small">${queue.length > 1 ? `${at + 1} of ${queue.length}` : ''}</span>
        <button type="button" class="vm-x" aria-label="Close">✕</button></div>
      <div class="vm-stage">${e.kind === 'video'
        ? (isHls(e.src) ? `<video controls autoplay playsinline preload="auto"></video>` : `<video src="${esc(e.src)}" controls autoplay playsinline preload="auto"></video>`)
        : `<iframe src="${esc(e.src)}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`}</div>
      <div class="vm-bar">
        <div class="vm-angles">${clips.length > 1 ? clips.map((x, k) => `<button type="button" class="chip ${k === ci ? 'on' : ''}" data-angle="${esc(x.k || x.l)}">${esc(x.l)}</button>`).join('') : `<span class="muted small">${esc(c.l)}</span>`}</div>
        ${e.kind === 'video' ? `<div class="vm-speed">${[0.25, 0.5, 1].map(v => `<button type="button" class="chip ${v === speed ? 'on' : ''}" data-speed="${v}">${v === 1 ? '1×' : v + '×'}</button>`).join('')}</div>` : ''}
        <div class="vm-nav">${queue.length > 1 ? `<button type="button" class="btn" data-step="-1" ${at ? '' : 'disabled'}>‹ Prev</button><button type="button" class="btn" data-step="1" ${at < queue.length - 1 ? '' : 'disabled'}>Next ›</button>` : ''}
          <a class="btn" href="${esc(c.u)}" target="_blank" rel="noopener">Open ↗</a></div>
      </div>
      <p class="vm-src muted small">${esc(c.s || '')}${e.kind === 'page' ? ' · if the clip doesn\'t show here, use Open ↗ (you may need to be signed in to ' + esc(c.s === 'TruMedia' ? 'TruMedia' : 'AWRE') + ')' : ''}</p>
    </div>`;
    const v = $('video', dlg);
    if (S.hls) { S.hls.destroy(); S.hls = null; }
    if (v && isHls(e.src)) playHls(v, e.src, speed, dlg);
    if (v) {
      v.playbackRate = speed;
      v.addEventListener('ended', () => { if (at < queue.length - 1) { at++; draw(); } });
    }
    $('.vm-x', dlg).onclick = () => dlg.close();
    $$('[data-angle]', dlg).forEach(b => b.onclick = () => { ls.set(angleKey, b.dataset.angle); draw(); });
    $$('[data-speed]', dlg).forEach(b => b.onclick = () => { ls.set(speedKey, b.dataset.speed); draw(); });
    $$('[data-step]', dlg).forEach(b => b.onclick = () => { at = Math.max(0, Math.min(queue.length - 1, at + +b.dataset.step)); draw(); });
    const jm = $('.vm-jump', dlg); if (jm) jm.onchange = () => { at = +jm.value; draw(); };
    if (dlg.open && !dlg.contains(document.activeElement)) dlg.focus({ preventScroll: true });   // keep arrow keys working
  };
  dlg.onkeydown = e => {
    if (e.target.tagName === 'VIDEO' || e.target.tagName === 'SELECT') return;
    if (e.key === 'ArrowRight' && at < queue.length - 1) { at++; draw(); }
    if (e.key === 'ArrowLeft' && at > 0) { at--; draw(); }
  };
  draw();
  if (!dlg.open) { dlg.showModal(); dlg.focus({ preventScroll: true }); }   // not the inning menu, so arrow keys step pitches
}
function initVideo() {
  document.addEventListener('click', e => {
    const b = e.target.closest?.('[data-v]');
    if (!b) return;
    e.preventDefault();
    openVideo(S.vreg?.[+b.dataset.v] || [], +(b.dataset.start || 0));
  });
}
function clipList(clips, titleOf) {
  return `<ul class="clip-list">${clips.map(c => `<li><span class="clip-d">${esc(c.d ? fmtDate(c.d, true) : '')}</span><span class="clip-t">${esc(titleOf(c))}</span>${vbtn([{ t: `${titleOf(c)}${c.d ? ' · ' + fmtDate(c.d, true) : ''}`, clips: [c] }], c.l)}</li>`).join('')}</ul>`;
}
async function pageVideo() {
  setNav('video');
  const V = S.meta.video || {}, other = V.other || [];
  await Promise.all(S.meta.seasons.map(s => loadSeason(s.id)));
  const games = [];
  for (const s of [...S.meta.seasons].reverse()) {
    const se = S.seasons[s.id];
    se.games.forEach((g, gi) => {
      const n = se.rows.filter(r => r.g === gi && r.vid != null).length;
      if (n || g.vid) games.push({ se, g, gi, n });
    });
  }
  games.sort((a, b) => b.g.d.localeCompare(a.g.d));
  const plist = Object.entries(V.players || {}).map(([k, c]) => ({ i: S.pidx.get(k), c })).filter(o => o.i != null)
    .sort((a, b) => S.players[a.i].n.localeCompare(S.players[b.i].n));
  app.innerHTML = `<div class="phead"><div><span class="eyebrow">AWRE · TruMedia</span><h1>Video</h1></div></div>
    <section class="panel"><div class="panel-h"><h2>Games with video</h2><span class="note">Open a game, or a player's game page, to watch pitch by pitch</span></div>
      ${games.length ? `<ul class="clip-list">${games.map(o => `<li><span class="clip-d">${esc(fmtDate(o.g.d, true))}</span><span class="clip-t"><a href="#game-${o.se.id}-${o.gi}">${o.g.opp ? `BC ${o.g.home ? 'vs' : '@'} ${esc(teamName(o.g.opp))}` : 'Intrasquad'}</a>${o.n ? ` <span class="muted small">${F.int(o.n)} pitch${o.n === 1 ? '' : 'es'} with video</span>` : ''}</span>${(o.g.vid || []).map(c => vbtn([{ t: `${fmtDate(o.g.d, true)} full game`, clips: o.g.vid }], c.l)).slice(0, 1).join('')}</li>`).join('')}</ul>` : '<p class="empty">No game video matched yet.</p>'}</section>
    ${plist.length ? `<section class="panel"><div class="panel-h"><h2>Player video</h2><span class="note">Bullpens, BP and other clips tagged to a player</span></div>
      ${plist.map(o => `<h3 class="clip-h">${plink(o.i)}</h3>${clipList(o.c, c => c.t || 'Clip')}`).join('')}</section>` : ''}
    ${other.length ? `<section class="panel"><div class="panel-h"><h2>Practice and other video</h2></div>${clipList(other, c => c.t || 'Clip')}</section>` : ''}`;
}

/* ---------- Swing / Take run value (Savant-style) ---------- */
const AZ = [
  { k: 0, name: 'Heart', fill: 'var(--az-heart)', soft: 'var(--az-heart-soft)' },
  { k: 1, name: 'Shadow', fill: 'var(--az-shadow)', soft: 'var(--az-shadow-soft)' },
  { k: 2, name: 'Chase', fill: 'var(--az-chase)', soft: 'var(--az-chase-soft)' },
  { k: 3, name: 'Waste', fill: 'var(--az-waste)', soft: 'var(--az-waste-soft)' },
];
// role 'hit': runs for the hitter; role 'pit': runs saved by the pitcher (sign flipped)
function attackSummary(rows, role) {
  const sg = role === 'pit' ? -1 : 1;
  const z = AZ.map(a => ({ ...a, n: 0, sw: 0, tk: 0, rvSw: 0, rvTk: 0 }));
  let n = 0;
  for (const r of rows) {
    if (r.nt || r.az == null || r.c === 'IB' || r.c === 'U') continue;
    const o = z[r.az]; o.n++; n++;
    if (r.sw) { o.sw++; o.rvSw += sg * (r.rv || 0); } else { o.tk++; o.rvTk += sg * (r.rv || 0); }
  }
  return { z, n, rvSw: sum(z.map(o => o.rvSw)), rvTk: sum(z.map(o => o.rvTk)) };
}
function swingTakeChart(rows, leagueRows, role, title, minN = 20, decSe = null) {
  const me = attackSummary(rows, role), lg = attackSummary(leagueRows, role);
  if (me.n < minN) return '';
  const tot = me.rvSw + me.rvTk;
  const runsTxt = v => `${fmtRV(v)} Run${Math.abs(+v.toFixed(1)) === 1 ? '' : 's'}`;
  // --- zone diagram (catcher's view for hitters, pitcher's view for pitchers; symmetric either way)
  const W1 = 270, H1 = 330, cx = 135;
  const box = (hw, hh, fill, cls = '') => `<rect class="${cls}" x="${cx - hw}" y="${165 - hh}" width="${2 * hw}" height="${2 * hh}" fill="${fill}"/>`;
  const zr = me.z.map(o => o.rvSw + o.rvTk);
  let g1 = box(128, 152, 'var(--az-waste-soft)') + box(106, 124, 'var(--az-chase-soft)') + box(72, 88, 'var(--az-shadow-soft)') + box(30, 38, 'var(--az-heart-soft)');
  g1 += `<rect x="${cx - 50}" y="${165 - 60}" width="100" height="120" fill="none" stroke="var(--ink)" stroke-width="3" stroke-dasharray="1 6" stroke-linecap="round"/>`;
  const lab = (y, t, big) => `<text x="${cx}" y="${y}" text-anchor="middle" class="az-lab${big ? ' big' : ''}">${t}</text>`;
  const zd = decSe ? AZ.map(a => decisionStats(decSe, rows.filter(r => r.az === a.k))) : null;
  const zt = k => (zd ? (zd[k].n ? `${zd[k].good}/${zd[k].n} good` : '—') : runsTxt(zr[k]));
  g1 += lab(34, zt(3)) + lab(64, zt(2)) + lab(98, zt(1)) + lab(171, zt(0), 1);
  g1 += `<text x="${cx}" y="${H1 - 8}" text-anchor="middle" class="az-sub">Strike zone (dotted)</text>`;
  // --- three blocks: frequency · swing/take · run value (side by side on desktop, stacked on phones)
  const rowH = 66, top = 44, Hb = top + rowH * 4 + 44;
  const stripe = (o, y, w) => `<rect x="0" y="${y - 2}" width="5" height="${rowH - 14}" rx="2" fill="${o.fill}"/>`;
  let gA = `<text x="150" y="20" text-anchor="middle" class="az-h">Pitch frequency</text>`;
  let gB = `<text x="132" y="20" text-anchor="end" class="az-h">Swing</text><text x="148" y="20" class="az-h">Take</text><line x1="140" x2="140" y1="28" y2="${Hb - 30}" class="az-axis"/>`;
  let gC = `<text x="135" y="20" text-anchor="middle" class="az-h">Run value</text><line x1="135" x2="135" y1="28" y2="${Hb - 30}" class="az-axis"/>`;
  const maxRV = Math.max(1, ...me.z.flatMap(o => [Math.abs(o.rvSw), Math.abs(o.rvTk)])), rvK = 82 / maxRV, half = 92, cB = 140, cC = 135;
  me.z.forEach((o, k) => {
    const L = lg.z[k], y = top + k * rowH, mid = y + rowH / 2 - 8, pct = me.n ? o.n / me.n : 0, lpct = lg.n ? L.n / lg.n : 0;
    const swp = o.n ? o.sw / o.n : 0, lsw = L.n ? L.sw / L.n : 0;
    // A: zone name, count, circle (area ~ share), share (league)
    gA += `<rect x="0" y="${y - 2}" width="86" height="${rowH - 14}" rx="3" fill="${o.soft}"/><text x="43" y="${mid + 5}" text-anchor="middle" class="az-name">${o.name}</text>
      <text x="128" y="${mid + 5}" text-anchor="end" class="az-num">${F.int(o.n)}</text>
      <circle cx="165" cy="${mid}" r="${(5 + 22 * Math.sqrt(pct)).toFixed(1)}" fill="${o.fill}" stroke="var(--ink)" stroke-opacity=".25"/>
      <text x="200" y="${mid + 5}" class="az-num">${Math.round(pct * 100)}% <tspan class="az-muted">(${Math.round(lpct * 100)}%)</tspan></text>`;
    // B: swing / take split, player (solid) and league (dashed)
    const by = y + 10;
    gB += stripe(o, y) + `<text x="${cB - 4}" y="${by - 3}" text-anchor="end" class="az-tiny">${F.int(o.sw)}</text><text x="${cB + 4}" y="${by - 3}" class="az-tiny">${F.int(o.tk)}</text>
      <rect x="${cB - half * swp}" y="${by}" width="${half * swp}" height="14" fill="${o.fill}"/><rect x="${cB}" y="${by}" width="${half * (1 - swp)}" height="14" fill="${o.soft}"/>
      <text x="${cB - half * swp - 4}" y="${by + 11}" text-anchor="end" class="az-num">${Math.round(swp * 100)}%</text><text x="${cB + half * (1 - swp) + 4}" y="${by + 11}" class="az-num">${Math.round((1 - swp) * 100)}%</text>
      <line x1="${cB - half * lsw}" x2="${cB}" y1="${by + 25}" y2="${by + 25}" class="az-lg-sw"/><line x1="${cB}" x2="${cB + half * (1 - lsw)}" y1="${by + 25}" y2="${by + 25}" class="az-lg-tk"/>
      <text x="${cB - half * lsw - 4}" y="${by + 29}" text-anchor="end" class="az-tiny az-muted">${Math.round(lsw * 100)}%</text><text x="${cB + half * (1 - lsw) + 4}" y="${by + 29}" class="az-tiny az-muted">${Math.round((1 - lsw) * 100)}%</text>`;
    // C: swing runs (top bar) and take runs (bottom bar)
    const bar = (v, yy, cls, label) => {
      const w = v * rvK, x0 = w >= 0 ? cC : cC + w;
      return `<rect x="${x0.toFixed(1)}" y="${yy}" width="${Math.abs(w).toFixed(1)}" height="13" class="${cls}"/>
        <text x="${w >= 0 ? cC - 5 : cC + 5}" y="${yy + 11}" text-anchor="${w >= 0 ? 'end' : 'start'}" class="az-num">${label}${fmtRV(v)}</text>`;
    };
    gC += stripe(o, y) + bar(o.rvSw, y + 6, 'az-rv-sw', k === 0 ? 'Swing ' : '') + bar(o.rvTk, y + 27, 'az-rv-tk', k === 0 ? 'Take ' : '');
  });
  const yb = top + rowH * 4 + 8;
  gA += `<text x="150" y="${yb + 10}" text-anchor="middle" class="az-tiny az-muted">${F.int(me.n)} pitches (league in parentheses)</text>`;
  gB += `<text x="${cB - 4}" y="${yb + 10}" text-anchor="end" class="az-tiny">${F.int(sum(me.z.map(o => o.sw)))}</text><text x="${cB + 4}" y="${yb + 10}" class="az-tiny">${F.int(sum(me.z.map(o => o.tk)))}</text>
    <line x1="${cB - 70}" x2="${cB - 40}" y1="${yb + 26}" y2="${yb + 26}" class="az-lg-sw"/><text x="${cB - 34}" y="${yb + 30}" class="az-tiny az-muted">League avg</text>`;
  gC += `<text x="${cC}" y="${yb + 12}" text-anchor="middle" class="az-tot az-sw-t">${fmtRV(me.rvSw)} Swing runs</text>
    <text x="${cC}" y="${yb + 30}" text-anchor="middle" class="az-tot az-tk-t">${fmtRV(me.rvTk)} Take runs</text>`;
  return `<section class="panel az-panel"><div class="panel-h"><h2>${esc(title || 'Swing / Take')}</h2>
      ${decSe ? '' : `<span class="note">${role === 'pit' ? 'Runs saved by the pitcher' : 'Runs added by the hitter'} · <b class="az-big ${tot >= 0 ? 'pos' : 'neg'}">${fmtRV(tot)} run value</b></span>`}</div>
    <div class="az-grid"><div class="az-zone">${svg(W1, H1, g1, decSe ? 'Good decisions by attack zone' : 'Run value by attack zone')}</div>
      <div class="az-rows">${svg(290, Hb, gA, 'Pitch frequency by attack zone')}${svg(280, Hb, gB, 'Swing and take rates by attack zone')}${decSe ? '' : svg(270, Hb, gC, 'Swing and take run value by attack zone')}</div></div>
    <p class="muted small" style="margin:6px 0 0">Attack zones follow Baseball Savant: heart = middle of the zone, shadow = the edges (about a ball's width in and out), chase = just off the plate, waste = well off it. League = every ${role === 'pit' ? 'pitcher' : 'hitter'} in this season's data. ${decSe ? 'Good decisions: swinging or taking, whichever is the better choice for that zone and count.' : 'Run values come from the count and base-out run value matrix.'}</p>
  </section>`;
}
function decisionPanel(rows, se, i) {
  const st = stats(rows);
  if (!st.rvPitches) return '';
  const grade = rvGrade(se, rows, false);
  const me = attackSummary(rows, 'hit'), lg = attackSummary(se.rows.filter(r => !r.nt), 'hit');
  const zrows = me.z.map((o, k) => ({ name: o.name, k, n: o.n, pct: me.n ? o.n / me.n : null, lpct: lg.n ? lg.z[k].n / lg.n : null,
    swPct: o.n ? o.sw / o.n : null, lsw: lg.z[k].n ? lg.z[k].sw / lg.z[k].n : null, rvSw: o.rvSw, rvTk: o.rvTk, rv: o.rvSw + o.rvTk }));
  const tile = (v, l, tip) => `<div class="tile"${tip ? ` data-tip="${esc(tip)}"` : ''}><div class="tile-v">${v}</div><div class="tile-l">${l}</div></div>`;
  return `<section class="panel"><div class="panel-h"><h2>Swing / Take run value</h2><span class="note">${F.int(st.rvPitches)} pitches · ${esc(se.label)}</span></div>
    <div class="strip pg-strip" style="margin-bottom:12px">
      ${tile(grade == null ? '—' : Math.round(grade), 'Swing/Take grade (20–80)', 'Run value per 100 pitches on the 20–80 scale: 50 = average hitter in this season\'s data, every 10 = one standard deviation (needs 40+ pitches)')}
      ${tile(fmtRV(st.rv), 'Run value', 'Swing runs + take runs')}
      ${tile(fmtRV(st.rvSwing), 'Swing runs', 'Run value of every pitch he swung at')}
      ${tile(fmtRV(st.rvTake), 'Take runs', 'Run value of every pitch he took')}
      ${tile(fmtRV(st.rv100, 2), 'Per 100 pitches')}
    </div>
    ${table('t-dec-' + i, [{ k: 'name', label: 'Region', l: true, get: r => r.k, html: r => `<span class="az-chip" style="background:${AZ[r.k].soft}">${r.name}</span>` },
      { k: 'n', label: 'Pitches', fmt: F.int }, { k: 'pct', label: 'Freq%', fmt: F.pct }, { k: 'lpct', label: 'Lg Freq%', fmt: F.pct },
      { k: 'swPct', label: 'Swing%', fmt: F.pct }, { k: 'lsw', label: 'Lg Swing%', fmt: F.pct },
      { k: 'rvSw', label: 'Swing runs', fmt: v => fmtRV(v) }, { k: 'rvTk', label: 'Take runs', fmt: v => fmtRV(v) }, { k: 'rv', label: 'Run value', fmt: v => fmtRV(v) }], zrows, { nosort: true })}
    <p class="muted small" style="margin:6px 0 0">Baseball Savant's Swing/Take method: every pitch gets a run value from what happened (ball, strike, foul, out, hit, home run): the change in run expectancy from the count and base-out state before the pitch to the state after it, plus any runs that scored. Those values are added up for the pitches he swung at and the pitches he took in each region. League = every hitter in this season's data.</p>
  </section>`;
}

/* ---------- player game breakdown (pitch by pitch) ---------- */
function logLink(se, r, role, i) {
  const gm = se.games[r.g];
  if (gm.nt) return `<a href="#game-${se.id}-${r.g}" title="Results-only game">${esc(fmtDate(r.d))}</a>`;
  const hasV = (role === 'hit' ? se.byH.get(i) : se.byP.get(i) || []).some(x => x.g === r.g && x.vid != null);
  return `<a href="#pg-${se.id}-${r.g}-${role}-${esc(S.players[i].k)}" class="loglink">${esc(fmtDate(r.d))}${hasV ? ' <span class="vtag" title="Video available">▶</span>' : ''} <span aria-hidden="true">›</span></a>`;
}
function groupPAs(rows) {
  const out = []; let cur = null, key = null;
  for (const r of rows) {
    const k = `${r.inn}|${r.top}|${r.pa}|${r.h}|${r.p}`;
    if (k !== key || !cur) { cur = { rows: [] }; out.push(cur); key = k; }
    cur.rows.push(r);
    if (r.r) { key = null; }   // PA ended on this pitch
  }
  return out;
}
function pitchDesc(r) { return r.r ? RES_NAME[r.r] || r.r : CALL_NAME[r.c] || '—'; }
function seqChart(pitches, catcher = false) {
  const W = 230, H = 250, sgn = catcher ? -1 : 1, X = v => 115 + sgn * v * 52, Y = v => 222 - (v - 0.2) * 52;
  let g = `<rect class="zone" x="${Math.min(X(-ZW), X(ZW))}" y="${Y(ZT)}" width="${Math.abs(X(ZW) - X(-ZW))}" height="${Y(ZB) - Y(ZT)}"/>`;
  for (let k = 1; k < 3; k++) {
    g += `<line class="grid" x1="${X(-ZW + k * 2 * ZW / 3)}" x2="${X(-ZW + k * 2 * ZW / 3)}" y1="${Y(ZT)}" y2="${Y(ZB)}"/>`;
    g += `<line class="grid" y1="${Y(ZB + k * (ZT - ZB) / 3)}" y2="${Y(ZB + k * (ZT - ZB) / 3)}" x1="${X(-ZW)}" x2="${X(ZW)}"/>`;
  }
  const pl = 115 - 0.71 * 52, pw = 1.42 * 52;
  g += catcher
    ? `<path class="plate" d="M${pl},${H - 18} h${pw} v5 l-${pw / 2},5 l-${pw / 2},-5 Z"/>`
    : `<path class="plate" d="M${pl},${H - 8} h${pw} v-5 l-${pw / 2},-5 l-${pw / 2},5 Z"/>`;
  pitches.forEach((r, n) => {
    if (r.px == null || r.pz == null) return;
    const x = X(Math.max(-2, Math.min(2, r.px))), y = Y(Math.max(0.1, Math.min(4.6, r.pz)));
    const cls = r.c === 'X' ? 'sq inplay' : r.wh ? 'sq whiff' : 'sq';
    g += `<g class="${cls}" data-tip="${esc(`<b>Pitch ${n + 1}</b> · ${r.b}-${r.s}<br>${esc(PT[r.pt].n)} ${F.f1(r.v)} mph<br>${esc(pitchDesc(r))}`)}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="${PT[r.pt].c}"/><text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle">${n + 1}</text></g>`;
  });
  return svg(W, H, g, catcher ? 'Pitch sequence, catcher\'s view' : 'Pitch sequence, pitcher\'s view');
}
function paCard(se, pa, role, n) {
  const rs = pa.rows, last = rs[rs.length - 1], first = rs[0];
  const opp = role === 'hit' ? first.p : first.h;
  const oppHand = role === 'hit' ? (first.th ? `${first.th}HP` : '') : (first.bs ? `${first.bs}HH` : '');
  const outs = first.o != null ? `${first.o} out${first.o === 1 ? '' : 's'}` : '';
  const bb = rs.find(r => r.c === 'X' && r.ev != null);
  const res = last.r ? resBadge(last.r) : '<span class="muted small">No result recorded</span>';
  const vtitle = `${niceName(pname(first.h))} vs ${niceName(pname(first.p))}, ${first.top ? 'Top' : 'Bot'} ${first.inn}`;
  const vq = paQueue(rs, vtitle, role), hasV = rs.some(r => pitchClips(r, role).length);
  const showDec = false;   // per-pitch decisions are left off the pitch-by-pitch tables
  const pd = showDec && role === 'hit' ? decisionStats(se, rs) : null;
  const paDec = pd && pd.n ? `<span class="pa-dec small"><b class="${pd.good === pd.n ? 'dec-good' : ''}">${pd.good}/${pd.n}</b> good decisions</span>` : '';
  const rows = rs.map((r, k) => `<tr class="${r.r ? 'pa-end' : ''}">
      <td>${k + 1}</td><td>${r.b}-${r.s}</td>
      <td class="l">${ptDot(r.pt)}${esc(PT[r.pt].n)}</td>
      <td>${F.f1(r.v)}</td><td>${F.int(r.spin)}</td><td>${F.f1(r.ivb)}</td><td>${F.f1(r.hb)}</td>
      <td class="l">${r.iz == null ? '—' : r.iz ? 'Zone' : '<span class="muted">Out</span>'}</td>
      <td class="l">${r.r ? resBadge(r.r) : esc(CALL_NAME[r.c] || '—')}</td>${showDec ? decCell(se, r, role) : ''}
      <td>${r.c === 'X' ? F.f1(r.ev) : ''}</td><td>${r.c === 'X' ? F.f1(r.la) : ''}</td><td>${r.c === 'X' ? F.int(r.dist) : ''}</td>
      <td>${r.bat != null && r.sw ? F.f1(r.bat) : ''}</td>${hasV ? `<td>${pitchClips(r, role).length ? vbtn([{ t: `${vtitle} · pitch ${k + 1}: ${r.b}-${r.s} ${PT[r.pt]?.n || ''} · ${pitchDesc(r)}`, clips: pitchClips(r, role) }], '', 'vbtn vbtn-sm') : ''}</td>` : ''}</tr>`).join('');
  return `<article class="pa-card">
    <header class="pa-head">
      <span class="pa-n">${n}</span>
      <span class="pa-inn">${first.top ? 'Top' : 'Bot'} ${F.int(first.inn)}${outs ? ' · ' + outs : ''}</span>
      <span class="pa-vs">${role === 'hit' ? 'vs' : 'to'} ${plink(opp)} <span class="muted small">${esc(oppHand)}</span></span>
      <span class="pa-res">${res}${bb ? ` <span class="muted small">${F.f1(bb.ev)} mph · ${F.f1(bb.la)}°${bb.dist != null ? ' · ' + F.int(bb.dist) + ' ft' : ''}${bb.xw != null ? ' · xwOBA ' + F.avg(bb.xw) : ''}</span>` : ''}</span>
      ${paDec}<span class="pa-pc muted small">${rs.length} pitch${rs.length === 1 ? '' : 'es'}</span>
      ${vq.length ? `<span class="pa-v">${vbtn(vq, 'Watch at-bat')}</span>` : ''}
    </header>
    <div class="pa-body">
      <div class="pa-zone">${seqChart(rs, role === 'hit')}</div>
      <div class="tbl-wrap pa-tbl"><table><thead><tr><th class="nosort">#</th><th class="nosort">Count</th><th class="l nosort">Pitch</th><th class="nosort">Velo</th><th class="nosort">Spin</th><th class="nosort">IVB</th><th class="nosort">HB</th><th class="l nosort">Loc</th><th class="l nosort">Result</th>${showDec ? `<th class="l nosort" title="${role === 'pit' ? 'Where the pitch was (attack zone) and whether the hitter swung' : 'Where the pitch was, swing or take, and whether it was the right decision'}">${role === 'pit' ? 'Zone · Swing/Take' : 'Decision'}</th>` : ''}<th class="nosort">EV</th><th class="nosort">LA</th><th class="nosort">Dist</th><th class="nosort">Bat Spd</th>${hasV ? '<th class="nosort">Video</th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>
    </div>
  </article>`;
}
// Postgame: this game's movement on top of the pitcher's season averages
function pgMovement(rows, seasonRows, seasonName) {
  const tracked = rows.filter(r => r.hb != null && r.ivb != null);
  if (tracked.length < 3) return '';
  const types = PT_ORDER.filter(k => tracked.some(r => r.pt === k));
  const cmp = types.map(k => {
    const g = rows.filter(r => r.pt === k), s = seasonRows.filter(r => r.pt === k);
    const m = (a, f) => { const v = a.map(f).filter(x => x != null && isFinite(x)); return v.length ? mean(v) : null; };
    const d = (a, b) => (a != null && b != null ? a - b : null);
    const o = { pt: k, n: g.length, sn: s.length, v: m(g, r => r.v), ivb: m(g, r => r.ivb), hb: m(g, r => r.hb), spin: m(g, r => r.spin) };
    if (s.length >= 3) Object.assign(o, { dv: d(o.v, m(s, r => r.v)), divb: d(o.ivb, m(s, r => r.ivb)), dhb: d(o.hb, m(s, r => r.hb)), dspin: d(o.spin, m(s, r => r.spin)) });
    return o;
  });
  const dcell = (v, unit, nd = 1) => (v == null ? '<span class="muted">—</span>' : `<span class="dlt">${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(nd)}</span>`);
  return `<section class="grid2">
    <div class="panel"><div class="panel-h"><h2>Pitch movement</h2><span class="note">This game vs his season · pitcher's view</span></div>
      <div class="chart-box" style="max-width:380px">${movementChart(rows, new Set(types), { season: seasonRows })}</div>
      <div class="legend">${types.map(k => `<span><i style="background:${PT[k].c}"></i>${PT[k].n}</span>`).join('')}<span><b>●</b> this game · <b>○</b> season average</span></div></div>
    <div class="panel"><div class="panel-h"><h2>Compared with his season</h2><span class="note">${esc(seasonName)} averages</span></div>
      ${table('t-pg-mv', [{ k: 'pt', label: 'Pitch', l: true, html: r => `${ptDot(r.pt)}${PT[r.pt].n}`, get: r => PT_ORDER.indexOf(r.pt), asc: true }, { k: 'n', label: '#', fmt: F.int },
        { k: 'v', label: 'Velo', fmt: F.f1 }, { k: 'dv', label: 'Δ', html: r => dcell(r.dv) }, { k: 'ivb', label: 'IVB', fmt: F.f1 }, { k: 'divb', label: 'Δ', html: r => dcell(r.divb) },
        { k: 'hb', label: 'HB', fmt: F.f1 }, { k: 'dhb', label: 'Δ', html: r => dcell(r.dhb) }, { k: 'spin', label: 'Spin', fmt: F.int }, { k: 'dspin', label: 'Δ', html: r => dcell(r.dspin, 'rpm', 0) }], cmp, { nosort: true })}
      <p class="muted small" style="margin:6px 0 0">Δ = this game minus his season average for that pitch (season includes this game). HB is from the pitcher's view, as on the chart.</p></div>
  </section>`;
}
function veloByPitch(rows) {
  const pts = rows.map((r, n) => ({ n: n + 1, r })).filter(o => o.r.v != null);
  if (pts.length < 2) return '';
  const W = 560, H = 230, m = { l: 52, r: 12, t: 14, b: 34 };
  const xs = scale(1, pts[pts.length - 1].n, m.l, W - m.r, 8), vv = pts.map(o => o.r.v);
  const ys = scale(Math.floor(Math.min(...vv)) - 1, Math.ceil(Math.max(...vv)) + 1, H - m.b, m.t, 5);
  let g = scatterFrame(W, H, m, xs, ys, 'Pitch # in game', 'Velo (mph)', v => v, v => (Number.isInteger(v) ? v : v.toFixed(1)));
  const by = {}; pts.forEach(o => (by[o.r.pt] = by[o.r.pt] || []).push(o));
  for (const k of Object.keys(by)) {
    const a = by[k];
    if (a.length > 1) g += `<path d="M${a.map(o => `${xs.f(o.n).toFixed(1)},${ys.f(o.r.v).toFixed(1)}`).join(' L')}" fill="none" stroke="${PT[k].c}" stroke-width="1.5" stroke-opacity=".5"/>`;
    g += a.map(o => `<circle cx="${xs.f(o.n).toFixed(1)}" cy="${ys.f(o.r.v).toFixed(1)}" r="4" fill="${PT[k].c}" stroke="var(--surface)" stroke-width="1.5" data-tip="${esc(`Pitch ${o.n} · ${esc(PT[k].n)} ${F.f1(o.r.v)} mph<br>${esc(pitchDesc(o.r))}`)}"/>`).join('');
  }
  return `<div class="panel"><div class="panel-h"><h2>Velocity by pitch</h2></div>${svg(W, H, g, 'Velocity by pitch number')}
    <div class="legend">${Object.keys(by).map(k => `<span><i style="background:${PT[k].c}"></i>${PT[k].n}</span>`).join('')}</div></div>`;
}
async function pagePlayerGame(sid, gi, role, key) {
  setNav('');
  const se = await loadSeason(sid), g = se.games[gi], i = S.pidx.get(key);
  if (!g || i == null) { app.innerHTML = '<p class="err">That game or player was not found.</p>'; return; }
  const p = S.players[i];
  const rows = se.rows.filter(r => r.g === gi && (role === 'hit' ? r.h === i : r.p === i));
  const opp = g.opp ? `${g.home ? 'vs' : '@'} ${teamName(g.opp)}` : 'Intrasquad';
  // prev / next games for this player in the season
  const mine = [...new Set((role === 'hit' ? se.byH.get(i) : se.byP.get(i) || []).filter(r => !se.games[r.g].nt).map(r => r.g))].sort((a, b) => a - b);
  const pos = mine.indexOf(gi), prev = mine[pos - 1], next = mine[pos + 1];
  const allQ = groupPAs(rows).flatMap(pa => paQueue(pa.rows, `${niceName(pname(pa.rows[0].h))} vs ${niceName(pname(pa.rows[0].p))}, ${pa.rows[0].top ? 'Top' : 'Bot'} ${pa.rows[0].inn}`, role));
  const allV = allQ.length ? vbtn(allQ, `Watch all (${allQ.length})`, 'btn vbtn-hi') : '';
  const nav = `<div class="controls">
    ${prev != null ? `<a class="btn" href="#pg-${sid}-${prev}-${role}-${esc(key)}">‹ ${esc(fmtDate(se.games[prev].d))}</a>` : ''}
    ${next != null ? `<a class="btn" href="#pg-${sid}-${next}-${role}-${esc(key)}">${esc(fmtDate(se.games[next].d))} ›</a>` : ''}
    <a class="btn" href="#game-${sid}-${gi}">Full game</a>${allV}</div>`;
  const head = `<div class="phead"><div><span class="eyebrow">${esc(fmtDate(g.d, true))} · ${esc(opp)} · ${role === 'hit' ? 'Hitting' : 'Pitching'}</span>
    <h1><a href="#player-${esc(key)}" class="plain">${p.num != null ? `<span class="jersey">#${esc(p.num)}</span>` : ''}${esc(niceName(p.n))}</a></h1></div>${nav}</div>`;
  if (!rows.length) { app.innerHTML = head + '<p class="empty">No tracked pitches for this player in this game.</p>'; return; }
  const st = stats(rows), pas = groupPAs(rows);
  let tiles, extra, decStrip = '';
  if (role === 'hit') {
    tiles = [[`${st.H}-${st.AB}`, 'H-AB'], [F.int(st.PA), 'PA'], [F.int(st.BB + st.HBP), 'BB + HBP'], [F.int(st.K), 'SO'], [F.int(st.pitches), 'Pitches seen'],
      [F.int(Math.round((st.swing || 0) * st.pitches)), 'Swings'], [F.int(Math.round((st.whiff || 0) * (st.swing || 0) * st.pitches)), 'Whiffs'], [F.pct(st.chase), 'Chase %'],
      [F.f1(st.maxEV), 'Max EV'], [F.avg(st.xwoba), 'xwOBA']];
    const ds = decisionStats(se, rows);
    if (ds.n) {
      decStrip = `<section class="panel dec-panel"><div class="panel-h"><h2>Swing / Take decisions this game</h2></div>
        <div class="strip">${[[F.pct(ds.pct) + "%", "Good decisions"], [`${ds.good}/${ds.n}`, 'Good / pitches'], [F.int(ds.badSw), 'Bad swings'], [F.int(ds.badTk), 'Bad takes']]
          .map(([v, l]) => `<div class="tile"><div class="tile-v">${v}</div><div class="tile-l">${l}</div></div>`).join('')}</div></section>
        ${swingTakeChart(rows, se.rows.filter(r => !r.nt), 'hit', 'Swing / Take by region', 1)}`;
    }
    extra = `<section class="grid2">
      <div class="panel"><div class="panel-h"><h2>Pitches seen</h2><span class="note">Catcher's view</span></div><div class="chart-box" style="max-width:340px">${locationChart(rows, new Set(PT_ORDER), true)}</div>
        <div class="legend">${[...new Set(rows.map(r => r.pt))].map(k => `<span><i style="background:${PT[k].c}"></i>${PT[k].n}</span>`).join('')}</div></div>
      <div class="panel"><div class="panel-h"><h2>Balls in play</h2></div><div class="chart-box">${sprayChart(rows)}</div></div></section>`;
  }
  app.innerHTML = head + `
    <div class="strip pg-strip">${tiles.map(([v, l]) => `<div class="tile"><div class="tile-v">${v}</div><div class="tile-l">${l}</div></div>`).join('')}</div>
    ${decStrip}${extra}
    <section><div class="panel-h"><h2>${role === 'hit' ? 'Every at-bat' : 'Every batter faced'}</h2><span class="note">Numbers on the zone match the pitch order · ${role === 'hit' ? 'catcher' : 'pitcher'}'s view · hover a pitch for details</span></div>
      <div class="pa-list">${pas.map((pa, n) => paCard(se, pa, role, n + 1)).join('')}</div></section>`;
}

function gameLog(rows, se, side) {
  const m = new Map(); rows.forEach(r => { if (!m.has(r.g)) m.set(r.g, []); m.get(r.g).push(r); });
  return [...m].map(([g, a]) => {
    const gm = se.games[g];
    return { g, d: gm.d, opp: gm.opp ? `${gm.home ? 'vs' : '@'} ${teamName(gm.opp)}` : 'Intrasquad', ...stats(a), ...(side === 'p' ? pitchShape(a) : {}) };
  });
}

/* ---------- pitch search ---------- */
async function pageSearch() {
  setNav('search');
  const se = await loadSeason(S.season);
  const f = S.ui.search || (S.ui.search = { pit: '', bat: '', pt: '', call: '', res: '', bs: '', th: '', count: '', minEV: '', team: 'bch' });
  if (f.team === 'bcp') f.team = 'bch';
  const opt = (arr, v) => arr.map(([k, l]) => `<option value="${esc(k)}" ${String(v) === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const pitchers = [...new Set(se.rows.filter(r => isBC(S.players[r.h]?.t)).map(r => r.p))].sort((a, b) => pname(a).localeCompare(pname(b)));
  const batters = [...se.byH.keys()].filter(i => S.players[i].bc).sort((a, b) => pname(a).localeCompare(pname(b)));
  app.innerHTML = `
  <div class="phead"><div><span class="eyebrow">${esc(seasonLabel(S.season))}</span><h1>Pitch Search</h1></div>
    <div class="controls">${seasonSelect('sr-season', v => { setSeason(v); route(); })}</div></div>
  <form class="panel filters" id="sr-form">
    <label>Pitcher<select name="pit"><option value="">Any</option>${opt(pitchers.map(i => [i, niceName(pname(i))]), f.pit)}</select></label>
    <label>Batter<select name="bat"><option value="">Any</option>${opt(batters.map(i => [i, niceName(pname(i))]), f.bat)}</select></label>
    <label>Pitch type<select name="pt"><option value="">Any</option>${opt(PT_ORDER.map(k => [k, PT[k].n]), f.pt)}</select></label>
    <label>Pitch result<select name="call"><option value="">Any</option>${opt([['S', 'Swinging strike'], ['C', 'Called strike'], ['B', 'Ball'], ['F', 'Foul'], ['X', 'In play'], ['sw', 'Any swing']], f.call)}</select></label>
    <label>PA result<select name="res"><option value="">Any</option>${opt([['hit', 'Any hit'], ['1B', 'Single'], ['2B', 'Double'], ['3B', 'Triple'], ['HR', 'Home run'], ['K', 'Strikeout'], ['BB', 'Walk'], ['OUT', 'Out in play'], ['end', 'Any PA-ending pitch']], f.res)}</select></label>
    <label>Batter side<select name="bs"><option value="">Any</option>${opt([['R', 'RHH'], ['L', 'LHH']], f.bs)}</select></label>
    <label>Pitcher hand<select name="th"><option value="">Any</option>${opt([['R', 'RHP'], ['L', 'LHP']], f.th)}</select></label>
    <label>Count<select name="count"><option value="">Any</option>${opt([['0-0', '0-0'], ['ahead', 'Pitcher ahead'], ['behind', 'Batter ahead'], ['2s', 'Two strikes'], ['3-2', 'Full count']], f.count)}</select></label>
    <label>Min exit velo<input name="minEV" type="number" min="0" max="130" value="${esc(f.minEV)}"></label>
  </form>
  <div id="sr-out"></div>`;
  const form = $('#sr-form');
  const run = () => {
    const fd = new FormData(form); for (const [k, v] of fd) f[k] = v;
    const res = se.rows.filter(r => {
      if (r.nt) return false;
      if (!isBC(S.players[r.h].t)) return false;
      if (f.pit !== '' && r.p !== +f.pit) return false;
      if (f.bat !== '' && r.h !== +f.bat) return false;
      if (f.pt && r.pt !== f.pt) return false;
      if (f.call === 'sw' ? !r.sw : f.call && r.c !== f.call) return false;
      if (f.res === 'hit' ? !['1B', '2B', '3B', 'HR'].includes(r.r) : f.res === 'end' ? !r.r : f.res && r.r !== f.res) return false;
      if (f.bs && r.bs !== f.bs) return false;
      if (f.th && r.th !== f.th) return false;
      if (f.count === '0-0' && !(r.b === 0 && r.s === 0)) return false;
      if (f.count === 'ahead' && !(r.s > r.b)) return false;
      if (f.count === 'behind' && !(r.b > r.s)) return false;
      if (f.count === '2s' && r.s !== 2) return false;
      if (f.count === '3-2' && !(r.b === 3 && r.s === 2)) return false;
      if (f.minEV !== '' && !(r.ev != null && r.ev >= +f.minEV)) return false;
      return true;
    });
    const st = stats(res);
    const show = res.slice(-400).reverse().map(r => ({ ...r, i: r.p }));
    $('#sr-out').innerHTML = `
      <div class="strip" style="margin-bottom:16px">
        <div class="tile"><div class="tile-v">${F.int(res.length)}</div><div class="tile-l">Pitches</div></div>
        <div class="tile"><div class="tile-v">${F.int(st.PA)}</div><div class="tile-l">PA ended</div></div>
        <div class="tile"><div class="tile-v">${F.avg(st.avg)}</div><div class="tile-l">AVG</div></div>
        <div class="tile"><div class="tile-v">${F.avg(st.xwoba)}</div><div class="tile-l">xwOBA</div></div>
        <div class="tile"><div class="tile-v">${F.pct(st.whiff)}</div><div class="tile-l">Whiff %</div></div>
        <div class="tile"><div class="tile-v">${F.f1(st.avgEV)}</div><div class="tile-l">Avg EV</div></div>
        <div class="tile"><div class="tile-v">${F.f1(mean(res.map(r => r.v).filter(x => x != null)))}</div><div class="tile-l">Avg Velo</div></div>
      </div>
      <div class="panel-h"><h2>Pitches</h2><span class="note">${res.length > 400 ? 'Showing the latest 400 · ' : ''}<button type="button" class="btn" id="sr-csv">Download CSV (${F.int(res.length)})</button></span></div>
      ${table('t-search', [
        { k: 'd', label: 'Date', l: true, html: r => `<a href="#game-${se.id}-${r.g}">${esc(fmtDate(r.d))}</a>` },
        { k: 'p', label: 'Pitcher', l: true, html: r => esc(niceName(pname(r.p))), get: r => pname(r.p) }, { k: 'h', label: 'Batter', l: true, html: r => plink(r.h), get: r => pname(r.h) },
        { k: 'inn', label: 'Inn', fmt: F.int }, { k: 'cnt', label: 'Count', get: r => `${r.b}-${r.s}` },
        { k: 'pt', label: 'Pitch', l: true, html: r => `${ptDot(r.pt)}${PT[r.pt].n}` }, { k: 'v', label: 'Velo', fmt: F.f1 }, { k: 'spin', label: 'Spin', fmt: F.int },
        { k: 'ivb', label: 'IVB', fmt: F.f1 }, { k: 'hb', label: 'HB', fmt: F.f1 }, { k: 'c', label: 'Pitch result', l: true, fmt: v => esc(CALL_NAME[v] || v) },
        { k: 'r', label: 'PA result', l: true, html: r => resBadge(r.r) }, { k: 'ev', label: 'EV', fmt: F.f1 }, { k: 'la', label: 'LA', fmt: F.f1 }, { k: 'dist', label: 'Dist', fmt: F.int }, { k: 'xw', label: 'xwOBA', fmt: F.avg }],
        show, { nosort: true })}`;
    $('#sr-csv').onclick = () => downloadCSV(res, se);
  };
  form.onchange = run; form.onsubmit = e => { e.preventDefault(); run(); };
  run();
}
function downloadCSV(rows, se) {
  const head = ['Date', 'Opponent', 'Pitcher', 'Batter', 'PitcherThrows', 'BatterSide', 'Inning', 'Balls', 'Strikes', 'PitchType', 'Velo', 'Spin', 'IVB', 'HB', 'RelHeight', 'RelSide', 'Extension', 'PlateX', 'PlateZ', 'PitchResult', 'PAResult', 'HitType', 'ExitVelo', 'LaunchAngle', 'Direction', 'Distance', 'xBA', 'xwOBA'];
  const q = v => v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v;
  const lines = rows.map(r => [r.d, teamName(se.games[r.g].opp) || 'Intrasquad', pname(r.p), pname(r.h), r.th, r.bs, r.inn, r.b, r.s, PT[r.pt].n, r.v, r.spin, r.ivb, r.hb, r.rh, r.rsd, r.ext, r.px, r.pz, CALL_NAME[r.c], RES_NAME[r.r] || '', HT_NAME[r.ht] || '', r.ev, r.la, r.dir, r.dist, r.xba, r.xw].map(q).join(','));
  const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `birdballsavant-${se.id}-search.csv`; document.body.appendChild(a); a.click(); a.remove();
}

/* ---------- glossary & data ---------- */
function pageGlossary() {
  setNav('glossary');
  const G = [
    ['Basics', [
      ['Seasons', 'Games from January–July are grouped as Spring; August–December as Fall. Fall data includes intrasquad scrimmages.'],
      ['Qualified', `Rate stats, leaderboards and percentiles count a hitter as qualified at ${MIN_PA}+ plate appearances. Some boards set their own minimum, shown on the board (for example 15+ PA for wOBA on Home, 10+ batted balls for Barrel %).`],
      ['Results-only games', 'Games uploaded as plate-appearance results instead of a full TrackMan file (for example away games). They count toward PA, AB, hits, AVG, OBP, SLG, wOBA, K%, BB%, Ratio and 2K Win. If the file also has TrackMan batted-ball columns (ExitSpeed, Angle, Direction, Distance), those balls in play also count toward exit velocity, hard-hit and barrel rates, expected stats and spray charts. Pitch-level stats (swing, chase, whiff, bat tracking) only come from full TrackMan files.'],
      ['Data corrections', 'A few TrackMan tagging mistakes confirmed by the staff are fixed during every build. They are listed on the Data status page and in scripts/corrections.json.'],
    ]],
    ['6 pillars of BC offense', [
      ['6 pillars', 'The staff\'s six offensive goals: 3<2% above 70%, a positive Ratio, Hard Hit% of 45%+, wOBA of .415+, 3-2 Win% of 60%+ and 2K Win% of 65%+. They appear on Home, on each player\'s Goals panel and on the coach dashboard.'],
      ['3<2%', 'From the staff\'s offensive execution chart: times executed ÷ opportunities.'],
      ['Ratio', 'Walks plus hit-by-pitches minus strikeouts (BB + HBP − K). Higher is better: 4 BB/HBP and 1 K = +3. The goal is any positive number.'],
      ['3-2 Win%', 'From the execution chart: full-count plate appearances won ÷ full-count plate appearances.'],
      ['2K Win%', 'Plate appearances that reached two strikes and did not end in a strikeout (a hit, walk, HBP or ball in play all count as wins) ÷ two-strike plate appearances. Uses TrackMan and results-only games.'],
      ['6 Pillars leaders (Home)', 'Ranks BC hitters on each pillar. Players with the same value share a rank; at 100%, more chances ranks higher (3/3 ahead of 2/2). Each board shows the top 5 plus anyone tied for 5th. A player is listed once he has at least one success (an executed chance, a hard-hit ball, a two-strike win, a walk or HBP). The Team number is the whole roster\'s total.'],
      ['Personal goals', 'Two or three goals each player picks with the staff, shown under the pillars on his page. A goal tied to a stat tracks itself; a written goal is shown as text.'],
    ]],
    ['Standard stats', [
      ['G', 'Games with at least one tracked plate appearance.'],
      ['PA', 'Plate appearances: every completed trip to the plate.'],
      ['AB', 'At-bats: plate appearances minus walks, hit-by-pitches and sacrifices.'],
      ['H / 2B / 3B / HR', 'Hits, doubles, triples and home runs.'],
      ['XBH', 'Extra-base hits: doubles + triples + home runs.'],
      ['H-AB', 'Hits and at-bats in a game, for example 2-4.'],
      ['BB / HBP / SO', 'Walks, hit-by-pitches and strikeouts.'],
      ['AVG', 'Batting average: hits ÷ at-bats.'],
      ['OBP', 'On-base percentage: (H + BB + HBP) ÷ (AB + BB + HBP + SF).'],
      ['SLG', 'Slugging percentage: total bases ÷ at-bats.'],
      ['OPS', 'On-base plus slugging: OBP + SLG.'],
      ['ISO', 'Isolated power: SLG − AVG, so only extra bases count.'],
      ['BABIP', 'Batting average on balls in play: (H − HR) ÷ (AB − SO − HR + SF). It can be lower than AVG when a hitter has home runs, because home runs count as hits for AVG but are left out of BABIP.'],
      ['wOBA', 'Weighted on-base average: every way of reaching base weighted by how many runs it is worth (MLB linear weights BB .69, HBP .72, 1B .89, 2B 1.27, 3B 1.62, HR 2.10), divided by AB + BB + SF + HBP. Same scale as OBP; about .320 is average.'],
      ['K% / BB%', 'Strikeouts and walks per plate appearance.'],
    ]],
    ['Expected stats & Hit+', [
      ['xBA / xSLG / xwOBA', 'Expected batting average, slugging and wOBA. Each tracked batted ball gets the average result of balls hit at a similar exit velocity and launch angle, learned from every tracked ball in this site\'s data (BC and opponents). Walks, HBP and strikeouts count at their actual value. They show the quality of contact without the luck of where the ball landed.'],
      ['wOBA − xwOBA', 'Actual wOBA minus expected. Well above 0 = results have outrun his contact (lucky); well below 0 = unlucky, better results should come.'],
      ['Hit+', 'Baseball America\'s hitting-quality metric. Five inputs (contact %, 90th-percentile exit velocity, chase %, barrel % and xwOBA on contact) are measured separately against fastballs, breaking balls and offspeed pitches. Each is regressed toward average by sample size, put on a 100 / 10-SD scale and weighted by how strongly it tracks wOBA, and the three pitch types count equally. 100 = D1 average and 110 = one standard deviation better (scale set by every D1 hitter in the TruMedia pull). Fall seasons are scored from TrackMan, lined up with TruMedia using BC hitters who appear in both. Baseball America does not publish its exact weights, so this follows their method rather than copying their numbers.'],
    ]],
    ['Batted ball', [
      ['BBE', 'Batted-ball events: balls in play with a tracked exit velocity. Bunts are left out of every batted-ball quality stat.'],
      ['Exit velocity (EV)', 'How hard the ball left the bat, in mph. Avg EV is the average of all batted balls; Max EV is the hardest one.'],
      ['EV90', 'The 90th-percentile exit velocity: a steadier measure of top-end power than Max EV.'],
      ['LA (launch angle)', 'The vertical angle the ball leaves the bat, in degrees. Below 10° is usually a ground ball; 10°–25° a line drive; 25°–50° a fly ball; above 50° a popup.'],
      ['Hard Hit%', 'Share of batted balls hit 95 mph or harder.'],
      ['Sweet Spot%', 'Share of batted balls with a launch angle between 8° and 32°.'],
      ['Barrel / Barrel%', 'A barrel is a ball hit 95+ mph at a launch angle of 10° to 30°, the same definition TruMedia uses. Barrels is the count; Barrel% is barrels ÷ batted balls.'],
      ['Max Dist', 'Longest tracked batted-ball distance, in feet.'],
      ['GB% / LD% / FB% / PU%', 'Share of batted balls that are ground balls, line drives, fly balls and popups, from TrackMan\'s hit-type tag.'],
      ['Pull% / Straight% / Oppo%', 'Direction of batted balls. Pull = more than 15° toward his pull side (left field for a righty, right field for a lefty); Oppo = more than 15° the other way; Straight = in between.'],
      ['Pulled Air%', 'Share of batted balls that are pulled and in the air (launch angle 10°+). Pulling the ball in the air is the strongest batted-ball predictor of home-run power.'],
      ['Pulled FB%', 'Share of batted balls that are pulled fly balls (25°–50°).'],
      ['Spray chart', 'Where each batted ball landed (or was fielded), colored by result or exit velocity.'],
      ['Exit velo & launch angle chart', 'Every batted ball by exit velocity and launch angle. The shaded box is 95+ mph at 8°–32°, the hard-hit sweet spot.'],
      ['Hardest-hit balls', 'The batted balls with the highest exit velocity, with launch angle, distance and result.'],
    ]],
    ['Plate discipline', [
      ['Pitches', 'Pitches seen.'],
      ['Zone', `The strike zone used for zone stats is ±${ZW} ft from the center of the plate (plate plus a ball's width) and ${ZB}–${ZT} ft high.`],
      ['Swing%', 'Swings ÷ pitches seen.'],
      ['Z-Swing%', 'Swings at pitches in the zone ÷ pitches in the zone.'],
      ['Chase%', 'Swings at pitches outside the zone ÷ pitches outside the zone. Lower is better.'],
      ['Whiff%', 'Swinging strikes ÷ swings. Lower is better.'],
      ['Contact%', 'Swings that made contact (foul or in play) ÷ swings.'],
      ['Z-Contact%', 'Contact on swings at pitches in the zone ÷ swings at pitches in the zone.'],
      ['1st-Pitch Swing%', 'Share of plate appearances where he swung at the first pitch.'],
      ['Count approach', 'Swing % in each of the 12 counts, colored against the BC team in the same count (red = swings more, blue = less), with first-pitch swing %, swing % in hitter\'s counts, 3-1 swing % and chase % with two strikes and when behind.'],
      ['By pitch velocity', 'Results against pitches in each velocity range (95+, 90–95, 85–90, 80–85, under 80 mph): swing, whiff and chase rates, plus the plate appearances that ended on a pitch in that range.'],
      ['Splits', 'His stats vs right-handed and left-handed pitchers, and vs fastballs (four-seam, sinker, cutter), breaking balls (slider, sweeper, curveball, knuckleball) and offspeed (changeup, splitter).'],
    ]],
    ['Swing decisions & run value', [
      ['Attack zones', 'Baseball Savant\'s split of the strike zone: Heart (green) is the middle of the zone, Shadow (yellow) the edges, about a ball\'s width in and out, Chase (red) just off the plate and Waste (grey) well off it.'],
      ['Run Value', 'How many runs each pitch added or took away for the hitter, from the count and base-out run value matrix (RE288): the change in run expectancy from before the pitch to after it, plus any runs that scored. TrackMan does not record baserunners, so the base state is rebuilt from play results. The Data status page lists the adjustments made to the matrix. + = good for the hitter.'],
      ['Swing RV / Take RV', 'Swing runs and take runs: the run value of every pitch he swung at and every pitch he took, in each attack zone. Swing RV + Take RV = Run Value.'],
      ['RV/100', 'Run value per 100 pitches seen, so hitters who saw more or fewer pitches are on the same footing.'],
      ['Swing/Take grade', 'RV/100 on the 20–80 scouting scale: 50 = average, 60 = one standard deviation better. On player pages he is compared with every hitter in that season\'s data with 40+ pitches; on game pages with every hitter-game with 8+ pitches.'],
      ['Good decision / Good Dec. %', 'Every pitch a hitter sees is graded as a good or bad swing/take decision. It judges the decision, not the result. For the pitch\'s attack zone and count, swinging and taking are each worth a certain number of runs on average; his damage map then adjusts it (where he does more damage than the league, swinging is worth more; where he does less, taking is). He made a good decision if he picked the option worth more for him. Good Dec. % = good decisions ÷ pitches. Bad swings and bad takes are the two kinds of mistakes.'],
      ['Damage (xwOBA on contact)', 'Expected wOBA on the balls he put in play, by zone or pitch type: how much damage he does when he makes contact there.'],
      ['Zone profile', 'A heat map of the strike zone, catcher\'s view, showing damage, xwOBA, batting average, exit velo, swing %, whiff % or pitches seen in each part of the zone.'],
      ['Damage by pitch type', 'The same zone maps split by pitch type, so you can see where he hurts fastballs vs breaking balls vs offspeed.'],
    ]],
    ['Bat tracking', [
      ['Bat tracking', 'TrackMan bat sensor data, recorded only in games where bat tracking was on, and only for swings between 50 and 95 mph (readings outside that range are checked swings, bunts or errors and are removed).'],
      ['Swings', 'Swings with a usable bat-tracking reading.'],
      ['Bat Speed', 'Average speed of the sweet spot of the bat on tracked swings, in mph.'],
      ['Top-10% Bat Spd / Max Bat Spd', 'Average of his fastest 10% of tracked swings, and his single fastest swing.'],
      ['Fast-Swing%', 'Share of tracked swings at 75+ mph.'],
      ['Attack Angle', 'The bat\'s vertical angle at contact, in degrees (+ = swinging up).'],
      ['Ideal AA%', 'Share of swings with an attack angle between 5° and 20°.'],
      ['Attack Dir.', 'The bat\'s horizontal angle at contact, toward the pull or opposite field.'],
      ['Squared-Up%', 'Share of contact where the exit velocity reached 80%+ of the most the swing could produce (1.23 × bat speed + 0.23 × pitch speed, the MLB Statcast formula).'],
      ['Blast%', 'Share of contact where squared-up % × 100 + bat speed is at least 164: fast and squared up at the same time. Swing length is not recorded by TrackMan, so it is not shown.'],
    ]],
    ['Execution chart', [
      ['Execution', 'Categories on the Execution view of the Hitting leaderboard come straight from the coaching staff\'s execution chart, matched to players by jersey number, shown as executed ÷ opportunities. Green = at or above the staff goal; red = below it.'],
      ['H&R', 'Hit-and-run.'],
      ['SB2 / SB3', 'Stolen-base attempts of second and third.'],
      ['SAC', 'Sacrifice bunt.'],
      ['BFH', 'Bunt for a hit.'],
      ['SQZ', 'Squeeze bunt.'],
      ['HBP', 'Hit-by-pitch.'],
    ]],
    ['Fielding', [
      ['Defensive chart', 'The staff\'s own defensive chart: RPs, Es, MPs and B2Bs for each player; Total = RPs − Es − MPs − B2Bs.'],
      ['OAE (Outs Above Expected)', 'Team and area-of-the-field number on the Defense tab: outs made minus how often the same balls in play (exit velo, launch angle, direction, distance, hang time) become outs. Works for every TrackMan game; home runs and bunts left out.'],
      ['Player positioning', 'TrackMan\'s player-positioning export: where every fielder stood when each pitch was thrown. Needed for OAA and DRS by player; drop each game\'s file in the data folder.'],
      ['Catch probability', 'For every ball in the air: the chance an average outfielder catches it, from how far he had to go from his starting spot to where it came down, how long it hung in the air, and whether he had to go back or come in, the same ingredients as MLB Statcast\'s catch probability.'],
      ['OAA (Outs Above Average)', 'Outfield, MLB Statcast method: catches minus catch probability, added up over every ball he was closest to. +1 = one more catch than an average outfielder. Runs = OAA × the run value of a catch vs a hit. Going back / Coming in split OAA by the direction he had to move.'],
      ['Catch-probability stars', 'MLB\'s difficulty groups: 5 stars = 0–25% catch probability, 4 stars 26–50%, 3 stars 51–75%, 2 stars 76–90%, 1 star 91–95%.'],
      ['+/− (Plus/Minus)', 'Infield, Sports Info Solutions method (the range part of DRS): for every ground ball, the chance an average infielder makes the out from where he was standing, from exit velo, launch angle, how far the ball\'s path was from him, how deep he was and the throw to first. +/− = outs made minus that chance, added up. Errors count as plays not made.'],
      ['DRS (Defensive Runs Saved)', 'Plus/Minus turned into runs: +/− × the run value of an out vs a hit on a ground ball. Double plays, bunts and good-play / misplay tags in full DRS aren\'t included (TrackMan doesn\'t record them).'],
      ['Positioning runs', 'Runs from where the infielders were positioned compared with a standard spot for each position on the same balls: a coaching / alignment number, kept separate from the player\'s own range as DRS does.'],
    ]],
    ['Swing movement', [
      ['Swing movement', 'AI skeleton tracking on the AWRE Open side video of every BC swing (swing and miss, foul or ball in play). The hitter is found first (the tallest standing person; the catcher beside him shows which way the pitcher is) and the video is cropped and enlarged around him. A body-tracking model (Google MediaPipe Pose) then finds the hitter\'s head, shoulders, hips, knees, ankles, heels, toes and wrists in every frame. Measurements are 2-D, as the camera sees them: forward/back toward the pitcher and up/down. Inches come from his roster height (thigh + shin + torso in the stance are about 78% of standing height).'],
      ['Stance / foot down / contact', 'Stance = just before the leg lift starts. Foot down = heel plant: the front heel back down after the stride (toe-tap hitters touch the toe down earlier). Contact = the frame where his hands are moving fastest, which is within a frame of contact (AWRE clips on the site are 30 frames per second).'],
      ['Head movement', 'Forward = toward the pitcher, from the stance. Movement during the swing = how far the head moves between foot down and contact: smaller = quieter head.'],
      ['Belt buckle', 'The point halfway between the hips. Forward drift by foot down and by contact, and how much it rises or drops.'],
      ['Stride', 'How far the front ankle moves from the stance to foot down (inches and % of his height), how high the front heel lifts, the time from leg lift to foot down, and foot down to contact.'],
      ['Hands', 'Load = how far the lead hand moves back (away from the pitcher) before foot down. Hand path = distance the lead hand travels from foot down to contact. Peak hand speed in mph (2-D, so a little under true speed).'],
      ['Barrel', 'The end of the barrel, found in every frame: an AI model (YOLO11, trained to outline people and baseball bats) finds the bat; the knob is in his hands, so the barrel end is the far end of the bat. In the blurred frames at contact the bat shows up as a straight streak and the streak\'s far end is used. Bat tilt at foot down: 0° = straight up, + = barrel tipped back toward the catcher, − = toward the pitcher. Barrel path = how far the barrel end travels from foot down to contact. Barrel-end speed = how fast the end of the barrel is moving around contact, as the camera sees it (2-D, and the end of the bat moves faster than the sweet spot, so this is not the same number as a bat sensor\'s bat speed). Swing time = from when the barrel starts forward to contact. AWRE clips on the site are 30 frames per second, so the times are to the nearest 33 ms.'],
    ]],
    ['Catching', [
      ['Framing', 'How many extra strikes a catcher gets. Every taken pitch called a ball or a strike gets the chance it is called a strike, from where it crossed the plate, batter side, pitcher hand and the count, learned from every called pitch in this site\'s data and set to each season\'s strike zone (fall intrasquads have their own umpires, so fall catchers are compared with the other catchers that fall).'],
      ['Called', 'Taken pitches he caught that were called a ball or a strike (balls in the dirt and intentional balls left out).'],
      ['Expected strikes', 'Called strikes an average catcher would get on the same pitches.'],
      ['SAE (Strikes Above Expected)', 'Called strikes minus expected strikes. + = he got more strikes than an average catcher. The margin (95%) shows how much chance alone can move it; grey numbers are inside it or under 100 called pitches.'],
      ['Framing runs', 'Runs saved by framing: each extra strike is worth what turning a ball into a strike is worth in that count (more with two strikes or three balls), from this site\'s run values.'],
      ['Shadow strike %', 'Called-strike rate on taken pitches in the shadow zone, the edges of the zone about a ball\'s width in and out, where framing makes the difference.'],
      ['Strikes gained / lost', 'The zone chart on the Defense tab and catchers\' pages: green = called strikes that are usually balls, red = called balls that are usually strikes. Catcher\'s view.'],
      ['Pop time', 'TrackMan throw tracking on throws to second base: time from the pitch hitting his glove to the ball reaching the fielder\'s glove at second. Average and best are shown; lower is better.'],
      ['Exchange', 'Time from the catch to the release of his throw to second.'],
      ['Velo to 2B / Arm', 'Velo to 2B = average throw velocity to second (mph). Arm = average of his three hardest throws. Throws after strikeouts (around the horn) are left out.'],
    ]],
    ['Player pages & dashboards', [
      ['Percentile rankings', 'Each bar ranks a hitter against qualified Boston College hitters in the same season (red = better, blue = worse). Non-qualified hitters are shown faded against the same pool. With TruMedia data loaded, the bars can rank against every qualified hitter in the ACC, SEC, Big Ten and Big 12 instead (fall data is compared with the most recent spring); stats TruMedia doesn\'t provide are ranked against BC and marked BC.'],
      ['Trends', 'Rolling numbers over his last 15 games (or all games so far): xwOBA with wOBA dashed behind it, chase %, whiff % and hard-hit %. The dashed flat line is his season average.'],
      ['Game log', 'His line in every game of the season. Open a game for the pitch-by-pitch breakdown and video.'],
      ['Last game', 'His most recent tracked game: H-AB, extra-base hits, walks, strikeouts, max exit velo and xwOBA, each at-bat\'s result and a button to watch his at-bats.'],
      ['Heating up / Cooling off', 'On the coach dashboard: hitters whose xwOBA (or wOBA) over the last 5 games is well above or below their season number (8+ PA recently, 15+ on the season).'],
      ['Standouts / Check in', 'On the coach dashboard\'s last game: Standouts had 2+ hits or 2+ hard-hit balls; Check in had 2+ strikeouts or fewer than 60% good decisions on 8+ pitches.'],
    ]],
  ];
  const n = G.reduce((a, s) => a + s[1].length, 0);
  app.innerHTML = `<div class="phead"><div><span class="eyebrow">Reference</span><h1>Glossary</h1></div>
      <div class="controls"><input type="search" id="gl-q" placeholder="Find a stat (e.g. chase, barrel)" autocomplete="off" style="width:240px"></div></div>
    <p class="muted small" style="margin:0 0 12px">${n} terms · jump to: ${G.map(([s], k) => `<a href="#glossary" data-gl="${k}">${esc(s)}</a>`).join(' · ')}</p>
    ${G.map(([s, items], k) => `<section class="panel prose gl-sec" style="max-width:none" id="gl-${k}"><h2 style="margin-bottom:8px">${esc(s)}</h2>
      <dl class="gloss">${items.map(([t, d]) => `<dt>${esc(t)}</dt><dd>${esc(d)}</dd>`).join('')}</dl></section>`).join('')}
    <p class="empty" id="gl-none" hidden>No term matches that search.</p>`;
  $$('[data-gl]').forEach(a => a.onclick = e => { e.preventDefault(); $('#gl-' + a.dataset.gl).scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('#gl-q').oninput = e => {
    const q = e.target.value.trim().toLowerCase(); let any = false;
    $$('.gl-sec').forEach(sec => {
      let vis = 0; const dts = $$('dt', sec);
      dts.forEach(dt => { const dd = dt.nextElementSibling, hit = !q || (dt.textContent + ' ' + dd.textContent).toLowerCase().includes(q); dt.hidden = dd.hidden = !hit; if (hit) vis++; });
      sec.hidden = !vis; if (vis) any = true;
    });
    $('#gl-none').hidden = any;
  };
}
function runValueStatus(R) {
  if (!R || R.error) return R?.error ? `<section class="panel"><div class="panel-h"><h2>Run values</h2></div><p style="margin:0">${esc(R.error)}</p></section>` : '';
  const f = R.matrix_repair || {}, re = R.re24 || {};
  const reRows = ['Empty', '1B', '2B', '3B', '1B,2B', '1B,3B', '2B,3B', 'Loaded'].map(b => ({ b, o0: re[`${b} | 0 out`], o1: re[`${b} | 1 out`], o2: re[`${b} | 2 out`] }));
  return `<section class="panel"><div class="panel-h"><h2>Run values</h2><span class="note">From scripts/re288.csv and ${F.int(R.pa_used)} plate appearances</span></div>
    <p class="small" style="margin:0 0 8px">${F.int(R.pitches_valued)} pitches valued · run level ${R.run_level_vs_mlb}× MLB.
      Count matrix: <b>${F.int(f.cells_changed || 0)} of 288 cells adjusted</b> so that a ball never lowers the count's value, a strike never raises it, ball four is never negative and strike three is never positive (largest change ${f.max_change ?? 0} runs; cells that already followed those rules were left alone).</p>
    ${(f.biggest || []).length ? `<details><summary class="small">Largest adjustments</summary><ul class="small" style="margin:6px 0">${f.biggest.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
    <details><summary class="small">Run expectancy by base-out state (RE24) used for walks, strikeouts and balls in play</summary>
      ${table('t-re24', [{ k: 'b', label: 'Bases', l: true }, { k: 'o0', label: '0 out', fmt: F.f2 }, { k: 'o1', label: '1 out', fmt: F.f2 }, { k: 'o2', label: '2 out', fmt: F.f2 }], reRows, { nosort: true })}</details>
  </section>`;
}
function videoStatus(V) {
  const r = V?.report; if (!r) return '';
  if (!r.enabled) return `<section class="panel"><div class="panel-h"><h2>Video</h2></div><p style="margin:0">Turned off in scripts/video.json.</p></section>`;
  const t = r.trumedia;
  return `<section class="panel"><div class="panel-h"><h2>Video</h2><span class="note">AWRE clip lists in data/video/ and TruMedia GameVideo</span></div>
    <p style="margin:0 0 8px"><b>${F.int(r.pitches)}</b> pitches · <b>${F.int(r.pas)}</b> at-bats · <b>${F.int(r.games)}</b> full games · <b>${F.int(r.players)}</b> player clips · <b>${F.int(r.other)}</b> other clips</p>
    ${t ? `<p class="small" style="margin:4px 0"><b>TruMedia</b> (${esc(new Date(t.ran).toLocaleString())}): ${esc(t.status)}${t.request ? ` · request: ${esc(t.request)}` : ''}${(t.attempts || []).length ? `<br><span class="muted">Tried: ${esc(t.attempts.join(' | '))}</span>` : ''}${(t.columns || []).length ? ` · columns returned: ${esc(t.columns.join(', '))}` : ''}${Object.keys(t.errors || {}).length ? `<br><span class="err" style="padding:0">${esc(Object.entries(t.errors).slice(0, 3).map(([g, e]) => g + ': ' + e).join(' | '))}</span>` : ''}</p>
      ${t.sample ? `<details><summary class="small">What TruMedia sent for ${esc(t.sample.gid)}</summary><pre class="small" style="white-space:pre-wrap;word-break:break-all">${esc(JSON.stringify(t.sample, null, 1))}</pre></details>` : ''}` : '<p class="small muted" style="margin:4px 0">TruMedia video has not run yet.</p>'}
    ${r.awre ? `<p class="small" style="margin:4px 0"><b>AWRE</b> (${esc(new Date(r.awre.ran).toLocaleString())}): ${esc(r.awre.status)} · ${F.int(r.awre.games || 0)} games/sessions on AWRE, ${F.int(r.awre.pitches_with_video || 0)} pitches with video${(r.awre.errors || []).length ? `<br><span class="err" style="padding:0">${esc(r.awre.errors.join(' | '))}</span>` : ''}</p>` : '<p class="small muted" style="margin:4px 0">AWRE video has not run yet.</p>'}
    ${(r.sources || []).map(s => `<p class="small" style="margin:4px 0"><b>${esc(s.file)}</b>: ${s.status ? esc(s.status) : `${F.int(s.rows)} clip rows → ${['pitch', 'pa', 'game', 'player', 'other', 'none'].filter(k => s[k]).map(k => `${F.int(s[k])} ${{ pitch: 'pitches', pa: 'at-bats', game: 'games', player: 'player clips', other: 'other', none: 'not matched' }[k]}`).join(', ')}`}</p>`).join('')}
    ${(r.unmatched || []).length ? `<details><summary class="small">Clips that didn't match (${r.unmatched.length}${r.unmatched.length >= 60 ? '+' : ''})</summary>
      ${table('t-vun', [{ k: 'src', label: 'File', l: true }, { k: 'why', label: 'Why', l: true, html: x => `<span style="white-space:normal">${esc(x.why)}</span>` }, { k: 'row', label: 'Row', l: true, html: x => `<span style="white-space:normal">${esc(Object.entries(x.row).map(([k, v]) => k + ': ' + v).join(' · '))}</span>` }], r.unmatched, { nosort: true })}</details>` : ''}
  </section>`;
}
function pageData() {
  setNav('');
  const m = S.meta;
  app.innerHTML = `<div class="phead"><div><span class="eyebrow">Data status</span><h1>What's loaded</h1></div></div>
  <section class="panel"><div class="panel-h"><h2>Seasons</h2><span class="note">Last rebuilt ${esc(new Date(m.built).toLocaleString())}</span></div>
    ${table('t-seasons', [{ k: 'label', label: 'Season', l: true }, { k: 'games', label: 'Games', fmt: F.int }, { k: 'pitches', label: 'Pitches', fmt: F.int }, { k: 'start', label: 'First game', l: true, fmt: v => esc(fmtDate(v, true)) }, { k: 'end', label: 'Last game', l: true, fmt: v => esc(fmtDate(v, true)) }], m.seasons, { nosort: true })}</section>
  <section class="panel"><div class="panel-h"><h2>Files in the data folder</h2><span class="note">Duplicate pitches across files are counted once</span></div>
    ${table('t-files', [{ k: 'file', label: 'File', l: true }, { k: 'kind', label: 'Type', l: true }, { k: 'rows', label: 'Rows read', fmt: F.int }, { k: 'status', label: 'Status', l: true },
      { k: 'notes', label: 'Notes', l: true, html: r => {
        if (r.kind !== 'Results' || r.status !== 'ok') return '';
        const bits = [`${esc(fmtDate(r.date, true))} vs ${esc(teamName(r.opp))}, ${r.pa} PA`];
        const nm = (r.names || []).filter(x => x.as).map(x => `${esc(x.raw)} → ${esc(x.as)}`);
        const nw = (r.names || []).filter(x => !x.as).map(x => esc(x.raw));
        if (nm.length) bits.push('Matched: ' + nm.join(', '));
        if (nw.length) bits.push('New names: ' + nw.join(', '));
        if (r.unread && r.unread.length) bits.push('Could not read: ' + r.unread.map(esc).join(', '));
        return `<span style="white-space:normal">${bits.join(' · ')}</span>`;
      } }], m.files, { nosort: true })}</section>
  ${m.ncaa?.report ? `<section class="panel"><div class="panel-h"><h2>TruMedia</h2><span class="note">Last run ${esc(new Date(m.ncaa.report.ran).toLocaleString())}</span></div>
    <p style="margin:0 0 10px"><b>${esc(m.ncaa.report.status)}</b></p>
    ${Object.entries(m.ncaa.report.years || {}).map(([y, r]) => `<p class="small" style="margin:4px 0"><b>${esc(y)}</b>${r.state ? ` <span class="muted">(${esc(r.state)}${r.state !== 'complete' && (r.steps_done || []).length ? ': ' + esc(r.steps_done.join(', ')) + ' done' : ''})</span>` : ''}: ${r.error ? `<span class="err" style="padding:0">${esc(r.error)}</span>` : ['hitting', 'pitching'].map(sd => r[sd] && !r[sd].rows && (r[sd].attempts || []).length ? `${sd}: nothing pulled · ${esc(r[sd].attempts.join(' | '))}` : r[sd] ? `${sd} ${F.int(r[sd].rows)} players (${F.int(r[sd].power4_rows || 0)} Power 4)${r[sd].query ? ' via ' + esc(r[sd].query) : ''}${r[sd].team_source ? ` · teams from ${esc(r[sd].team_source)}${r[sd].players_with_team != null ? ` (${F.int(r[sd].players_with_team)} placed)` : ''}` : ''}${(r[sd].columns_rejected || []).length ? ` · columns TruMedia didn't recognise: ${esc(r[sd].columns_rejected.join(', '))}` : ''}${r[sd].power4_teams_missing && Object.keys(r[sd].power4_teams_missing).length ? ` · Power 4 teams not matched: ${esc(Object.values(r[sd].power4_teams_missing).flat().join(', '))}` : ''}` : '').filter(Boolean).join('<br>')}${r.hitplus ? `<br>Hit+: ${r.hitplus.error ? `<span class="err" style="padding:0">${esc(r.hitplus.error)}</span>` : `${F.int(r.hitplus.players || 0)} hitters · ${esc(r.hitplus.source || ((r.hitplus.groups || []).join(', ') === 'ALL' ? 'all pitches' : 'by pitch type: ' + (r.hitplus.groups || []).join(', ')))} · inputs: ${esc(Object.entries(r.hitplus.inputs || {}).map(([k, v]) => k + ' = ' + v).join(', '))}`}` : ''}</p>`).join('')}
  </section>` : ''}
  ${videoStatus(m.video)}
  ${runValueStatus(m.runvalue)}
  ${(m.corrections || []).length ? `<section class="panel"><div class="panel-h"><h2>TrackMan corrections</h2><span class="note">From scripts/corrections.json</span></div>
    ${table('t-corr', [{ k: 'batter', label: 'Batter', l: true }, { k: 'date', label: 'Date', l: true, fmt: v => esc(fmtDate(v, true)) }, { k: 'pitchno', label: 'Pitch #', fmt: F.int }, { k: 'note', label: 'Fix', l: true, html: r => `<span style="white-space:normal">${esc(r.note || '')}</span>` }, { k: 'applied', label: 'Status', l: true, fmt: v => v ? 'Applied' : 'Pitch not found' }], m.corrections, { nosort: true })}</section>` : ''}
  <section class="panel prose" style="max-width:none"><h2 style="margin-bottom:8px">Adding new games</h2>
    <p>Upload TrackMan CSV or Excel exports into the <b>data</b> folder of the GitHub repository (Add file → Upload files). The site rebuilds itself in a couple of minutes. You can upload single games or combined season files; any pitch that appears in more than one file is only counted once.</p>
    <p>For the execution chart, download the sheet as CSV each week and upload it to the <b>data</b> folder. The newest "Updated through" date for each season is used, so you can replace last week's file or add a new one.</p>
    <p>For a game without TrackMan, upload a results file with <b>Batter</b>, <b>Balls</b>, <b>Strikes</b> and <b>Result</b> columns, and put the date and opponent in the file name, for example <b>2026-09-26 URI Results.xlsx</b>. Check the Notes column above to confirm each batter matched the right player.</p></section>`;
}

/* ---------- player search box ---------- */
function initTooltips() {
  const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; document.body.appendChild(tip);
  const show = (el, x, y) => {
    tip.innerHTML = el.getAttribute('data-tip'); tip.hidden = false;
    const r = tip.getBoundingClientRect(), vw = document.documentElement.clientWidth;
    let left = x + 14, top = y + 14;
    if (left + r.width > vw - 8) left = x - r.width - 14;
    if (top + r.height > window.innerHeight - 8) top = y - r.height - 14;
    tip.style.left = Math.max(8, left) + 'px'; tip.style.top = Math.max(8, top) + 'px';
  };
  document.addEventListener('pointermove', e => { const el = e.target.closest?.('[data-tip]'); if (el) show(el, e.clientX, e.clientY); else tip.hidden = true; });
  document.addEventListener('pointerdown', e => { const el = e.target.closest?.('[data-tip]'); if (el) show(el, e.clientX, e.clientY); else tip.hidden = true; });
  window.addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });
}
function initTheme() {
  const btn = $('#theme-btn'); if (!btn) return;
  const label = () => { btn.textContent = document.documentElement.dataset.theme === 'light' ? 'Dark mode' : 'Light mode'; };
  label();
  btn.onclick = () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('bbs:theme', next); } catch { /* storage unavailable */ }
    label();
    route();   // redraw charts so their colors follow the new theme
  };
}
function initSearch() {
  const inp = $('#psearch-input'), list = $('#psearch-list');
  let act = -1, items = [];
  const show = () => {
    const q = inp.value.trim().toLowerCase();
    if (!q) { list.hidden = true; return; }
    const m = S.players.map((p, i) => ({ p, i, nm: niceName(p.n).toLowerCase() }))
      .filter(o => isHitter(o.p) && (o.nm.includes(q) || o.p.n.toLowerCase().includes(q)))
      .sort((a, b) => (b.p.bc - a.p.bc) || (a.nm.indexOf(q) - b.nm.indexOf(q)) || a.nm.localeCompare(b.nm)).slice(0, 12);
    items = m; act = m.length ? 0 : -1;
    list.innerHTML = m.map((o, k) => `<a href="#player-${esc(o.p.k)}" class="${k === act ? 'act' : ''}"><span>${esc(niceName(o.p.n))}</span><span class="tag">${esc(o.p.pos || 'BC')}</span></a>`).join('') || '<div class="empty" style="padding:10px 12px">No player found</div>';
    list.hidden = false;
  };
  inp.oninput = show;
  inp.onfocus = show;
  inp.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!items.length) return; act = (act + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; $$('a', list).forEach((a, k) => a.classList.toggle('act', k === act)); }
    if (e.key === 'Enter' && act >= 0) { location.hash = 'player-' + items[act].p.k; inp.value = ''; list.hidden = true; inp.blur(); }
    if (e.key === 'Escape') { list.hidden = true; }
  };
  document.addEventListener('click', e => { if (!e.target.closest('.psearch')) list.hidden = true; else if (e.target.closest('a')) { list.hidden = true; inp.value = ''; } });
}

/* ---------- router ---------- */
async function route() {
  const h = decodeURIComponent(location.hash.replace(/^#/, ''));
  S.vreg = [];
  S.section = 'hitting';
  { const sec = sectionFor(h || 'home'); if (sec && (SEC_OF[h] || h.startsWith('pg-') || h.startsWith('ncaa-p-') || h.startsWith('scout-'))) S.section = sec; }
  drawSubnav(h);
  try {
    if (!S.meta.seasons.length) { app.innerHTML = '<p class="empty">No data has been uploaded yet. Add TrackMan files to the data folder of the repository.</p>'; return; }
    if (!h || h === 'home') await pageHome();
    else if (h === 'hitting') await pageLeaders(h);
    else if (h === 'spray') await pageSpray();
    else if (h === 'games') await pageGames();
    else if (h.startsWith('game-')) { const m = h.match(/^game-(.+)-(\d+)$/); if (m) await pageGame(m[1], +m[2]); }
    else if (h.startsWith('player-')) await pagePlayer(h.slice(7));
    else if (h === 'defense' || h.startsWith('def-')) await pageDefense(SEC_OF[h] === 'defense' ? h : 'defense');
    else if (h.startsWith('pg-')) { const m = h.match(/^pg-(\d{4}-(?:spring|fall))-(\d+)-(hit|pit)-(.+)$/); if (m && m[3] === 'hit') await pagePlayerGame(m[1], +m[2], 'hit', m[4]); else if (m) await pagePlayer(m[4]); else await pageHome(); }
    else if (h === 'search') await pageSearch();
    else if (h === 'scout') await pageScout();
    else if (h.startsWith('scout-t-')) await pageScoutTeam(decodeURIComponent(h.slice(8)));
    else if (h.startsWith('scout-p-')) await pageScoutPitcher(decodeURIComponent(h.slice(8)));
    else if (h === 'ncaa') await pageNcaa();
    else if (h.startsWith('ncaa-p-')) { const m = h.match(/^ncaa-p-(\d{4})-(hitting|pitching)-(.+)$/); if (m && m[2] === 'hitting') await pageNcaaPlayer(+m[1], m[2], m[3]); else await pageNcaa(); }
    else if (h === 'glossary') pageGlossary();
    else if (h === 'video') await pageVideo();
    else if (h === 'profile') await pageProfile();
    else if (h === 'data') pageData();
    else await pageHome();
    showNewBanner(h); markNew();
  } catch (err) {
    console.error(err);
    app.innerHTML = `<p class="err">Something went wrong loading this page: ${esc(err.message)}</p>`;
  }
}
let lastHash = null;
window.addEventListener('hashchange', () => { const changedPage = location.hash !== lastHash; lastHash = location.hash; route().then(() => { if (changedPage) window.scrollTo(0, 0); }); });
(async () => {
  try { await loadMeta(); } catch (err) {
    app.innerHTML = `<p class="err">Could not load the data files. If you're opening this from your computer, run <code>python scripts/build.py</code> and serve the <code>site</code> folder (for example <code>python -m http.server -d site</code>). (${esc(err.message)})</p>`;
    return;
  }
  initSearch();
  initTooltips();
  initTheme();
  initVideo();
  lastHash = location.hash;
  await Promise.race([checkNew(), new Promise(r => setTimeout(r, 2500))]);   // new coach posts for "me" (badge + banner)
  route();
})();
