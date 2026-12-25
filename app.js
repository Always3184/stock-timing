/* 주식 매매 타이밍 — 앱 로직
 * 미니앱: data.js(window.__STOCK_SNAPSHOT__)가 이미 있으면 바로 사용.
 * GitHub Pages: 없으면 stock-data/snapshot.json을 fetch하고, 암호화폐 공포탐욕은
 *               api.alternative.me 실시간 갱신을 시도한다(실패 시 스냅샷 값 유지).
 */
(() => {
  'use strict';

  const FAV_PREFIX = 'stock_timing.fav.';
  const SS_LAST = 'stock_timing.last_symbol';
  const SS_TAB = 'stock_timing.tab';
  const PAD = { l: 6, r: 74, t: 10, b: 20 };
  const RSI_PAD = { l: 6, r: 74, t: 8, b: 14 };
  const ZOOM_SIZES = [30, 40, 60, 90, 120, 180, 260];
  const TAB_IDS = ['summary', 'chart', 'macro', 'score'];
  const FNG_ORDER = ['KOSPI', 'KOSDAQ', 'CRYPTO', 'NASDAQ', 'DOW'];

  let SNAP = null;
  let liveCryptoAt = null;
  let dragState = null;

  const state = {
    symbol: null,
    tab: 'summary',
    fngTab: 'KOSPI',
    chart: {
      size: 120,
      end: null,
      hover: null,
      overlays: { ma: true, bb: true, sig: true, lvl: true },
    },
  };

  const $ = (id) => document.getElementById(id);

  // ---------------------------------------------------------------------
  // 포맷 도우미
  // ---------------------------------------------------------------------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtPrice(v, cur) {
    if (v == null || !isFinite(v)) return '—';
    if (cur === 'KRW') return '₩' + Math.round(v).toLocaleString('ko-KR');
    return '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtAxis(v, cur) {
    if (v == null || !isFinite(v)) return '—';
    if (cur === 'KRW') return Math.round(v).toLocaleString('ko-KR');
    return Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtSignedAbs(v, cur) {
    const sign = v > 0 ? '+' : (v < 0 ? '−' : '');
    const abs = Math.abs(v);
    if (cur === 'KRW') return sign + Math.round(abs).toLocaleString('ko-KR');
    return sign + abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtPct(v, digits) {
    if (v == null || !isFinite(v)) return '—';
    const d = digits == null ? 1 : digits;
    return (v > 0 ? '+' : '') + Number(v).toFixed(d) + '%';
  }
  function fmtCondVal(v) {
    if (v == null || !isFinite(v)) return '—';
    return (Math.round(v * 10) / 10).toLocaleString('en-US', { maximumFractionDigits: 1 });
  }
  function arrowOf(v) {
    return v > 0 ? '▲' : (v < 0 ? '▼' : '•');
  }
  function chgClass(v) {
    return v > 0 ? 'up' : (v < 0 ? 'down' : '');
  }
  function stateCls(st) {
    return st === '매수' ? 'buy' : (st === '회피' ? 'sell' : 'warn');
  }
  function ratingCls(score) {
    if (score <= 44) return 'down';
    if (score <= 55) return '';
    return 'warn';
  }
  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  function ratingFor(score) {
    if (score <= 24) return '극단공포';
    if (score <= 44) return '공포';
    if (score <= 55) return '중립';
    if (score <= 75) return '탐욕';
    return '극단탐욕';
  }
  function ratingVar(score) {
    if (score <= 24) return '--fall';
    if (score <= 44) return '--ma20';
    if (score <= 55) return '--quiet';
    if (score <= 75) return '--warn';
    return '--sell';
  }

  // ---------------------------------------------------------------------
  // 현재 종목 · 관심종목(localStorage 개별 키)
  // ---------------------------------------------------------------------
  function curStock() {
    return SNAP && SNAP.stocks ? SNAP.stocks[state.symbol] : null;
  }
  function isFav(sym) {
    try { return localStorage.getItem(FAV_PREFIX + sym) === '1'; } catch (e) { return false; }
  }
  function setFav(sym, on) {
    try {
      if (on) localStorage.setItem(FAV_PREFIX + sym, '1');
      else localStorage.removeItem(FAV_PREFIX + sym);
    } catch (e) { /* 저장 불가 환경 무시 */ }
  }
  function orderedWatchlist() {
    const wl = SNAP.watchlist.slice();
    // 로드 시에는 localStorage를 덮어쓰지 않고 읽기만 한다. 관심종목을 앞에 둔다.
    return wl.filter((w) => isFav(w.symbol)).concat(wl.filter((w) => !isFav(w.symbol)));
  }

  function renderChips() {
    const box = $('stockChips');
    const items = orderedWatchlist();
    box.innerHTML = items.map((w) => {
      const fav = isFav(w.symbol);
      const active = w.symbol === state.symbol;
      return '<button type="button" class="chip' + (fav ? ' fav' : '') + '" data-sym="' + esc(w.symbol) + '" aria-pressed="' + active + '">' +
        (fav ? '<svg class="glyph" aria-hidden="true"><use href="#glyph-star"></use></svg>' : '') +
        '<span>' + esc(w.name) + '</span></button>';
    }).join('');
    box.querySelectorAll('button[data-sym]').forEach((b) => {
      b.addEventListener('click', () => selectSymbol(b.dataset.sym));
    });
  }

  function selectSymbol(sym) {
    if (!SNAP.stocks[sym]) return;
    state.symbol = sym;
    try { sessionStorage.setItem(SS_LAST, sym); } catch (e) { /* ignore */ }
    state.chart.end = null;
    state.chart.hover = null;
    renderChips();
    hideSuggest();
    const inp = $('stockSearch');
    if (inp) { inp.value = ''; $('clearSearch').hidden = true; inp.blur(); }
    switchTab(state.tab);
  }

  // ---------------------------------------------------------------------
  // 종목 검색 자동완성
  // ---------------------------------------------------------------------
  function searchMatches(q) {
    const s = q.trim().toLowerCase();
    const wl = SNAP.watchlist;
    if (!s) return wl;
    return wl.filter((w) => {
      const base = w.symbol.toLowerCase().replace(/\.(ks|kq)$/, '');
      return w.name.toLowerCase().includes(s) || w.symbol.toLowerCase().includes(s) || base.includes(s);
    });
  }
  function renderSuggest(showAll) {
    const box = $('suggest');
    const inp = $('stockSearch');
    const q = inp.value.trim();
    if (!q && !showAll) { hideSuggest(); return; }
    const list = searchMatches(q);
    if (!list.length) {
      box.innerHTML = '<p class="empty">검색 결과가 없습니다</p>';
    } else {
      box.innerHTML = list.map((w) => {
        const fav = isFav(w.symbol);
        return '<button type="button" role="option" data-sym="' + esc(w.symbol) + '" aria-selected="' + (w.symbol === state.symbol) + '">' +
          (fav ? '<svg class="glyph" aria-hidden="true"><use href="#glyph-star"></use></svg>' : '') +
          '<span>' + esc(w.name) + '</span>' +
          '<span class="s-mkt">' + (w.market === 'KR' ? '국장' : '미장') + '</span>' +
          '<span class="s-sym">' + esc(w.symbol) + '</span></button>';
      }).join('');
    }
    box.hidden = false;
    inp.setAttribute('aria-expanded', 'true');
    box.querySelectorAll('button[data-sym]').forEach((b) => {
      b.addEventListener('click', () => selectSymbol(b.dataset.sym));
    });
  }
  function hideSuggest() {
    const box = $('suggest');
    if (!box) return;
    box.hidden = true;
    const inp = $('stockSearch');
    if (inp) inp.setAttribute('aria-expanded', 'false');
  }
  function bindSearch() {
    const inp = $('stockSearch');
    const clear = $('clearSearch');
    inp.addEventListener('input', () => {
      clear.hidden = !inp.value;
      renderSuggest(true);
    });
    inp.addEventListener('focus', () => renderSuggest(!!inp.value));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const list = searchMatches(inp.value);
        if (list.length) selectSymbol(list[0].symbol);
      } else if (e.key === 'Escape') {
        hideSuggest();
      }
    });
    clear.addEventListener('click', () => {
      inp.value = '';
      clear.hidden = true;
      inp.focus();
      renderSuggest(false);
    });
    document.addEventListener('pointerdown', (e) => {
      const wrap = document.querySelector('.search-wrap');
      if (wrap && !wrap.contains(e.target)) hideSuggest();
    });
  }

  // ---------------------------------------------------------------------
  // 탭
  // ---------------------------------------------------------------------
  function switchTab(tab) {
    if (!TAB_IDS.includes(tab)) tab = 'summary';
    state.tab = tab;
    try { sessionStorage.setItem(SS_TAB, tab); } catch (e) { /* ignore */ }
    document.querySelectorAll('#tabs [data-tab]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
    });
    TAB_IDS.forEach((t) => { $('panel-' + t).hidden = t !== tab; });
    if (tab === 'summary') renderSummary();
    else if (tab === 'chart') renderChartTab();
    else if (tab === 'macro') renderMacro();
    else if (tab === 'score') renderScore();
  }

  // ---------------------------------------------------------------------
  // 1) 요약 탭
  // ---------------------------------------------------------------------
  function condTile(x, kind) {
    return '<div class="tile cond ' + (x.ok ? 'ok-' + kind : '') + '">' +
      '<div class="cond-top"><span class="cond-lbl">' + esc(x.label) + '</span>' +
      (x.ok ? '<svg class="glyph" aria-hidden="true"><use href="#glyph-check"></use></svg>' : '') +
      '</div>' +
      '<p class="cond-val ' + (x.ok ? kind + '-c' : '') + '">' + fmtCondVal(x.val) + '</p></div>';
  }

  function signalRows(signals, cur, limit) {
    const list = (signals || []).slice(0, limit || 8);
    return list.map((x) => {
      return '<div class="sig-row">' +
        '<span class="sig-date">' + esc(x.t) + '</span>' +
        '<span class="pill pill-sm ' + (x.type === 'BUY' ? 'buy' : 'sell') + '">' + esc(x.tag) + '</span>' +
        '<span class="sig-price">' + fmtPrice(x.price, cur) + '</span>' +
        '<span class="sig-str">' + esc(x.strength || '') + '</span></div>';
    }).join('');
  }

  function renderSummary() {
    const el = $('panel-summary');
    const s = curStock();
    if (!s) return;
    const v = s.verdict, q = s.quote, lv = s.levels, cur = s.currency, c = s.conditions;
    const d = SNAP.macro.defense;
    const escSt = d.escape_stage, recSt = d.recovery_stage;
    const fav = isFav(s.symbol);
    const chgCls = chgClass(q.chg);
    const recLabel = recSt >= 3 ? '완료' : (recSt >= 2 ? '진행' : '미회복');

    const ohlc = [
      ['시가', fmtPrice(q.open, cur)],
      ['고가', fmtPrice(q.high, cur)],
      ['저가', fmtPrice(q.low, cur)],
      ['거래량', Number(q.volume || 0).toLocaleString('ko-KR')],
    ].map(([l, val]) => '<div class="kpi"><p class="k-lbl">' + l + '</p><p class="k-val">' + val + '</p></div>').join('');

    const wk = lv.wk_ma20
      ? '<div class="callout ' + (lv.wk_below ? 'sell-tone' : 'buy-tone') + '">' +
          '<strong>주봉 20주선 ' + (lv.wk_below ? '하회 · 추세매수 금지' : '상회 · 중기 추세 양호') + '</strong>' +
          '<span>20주선 ' + fmtPrice(lv.wk_ma20, cur) + ' · 기울기 ' + (lv.wk_slope > 0 ? '+' : '') + (lv.wk_slope == null ? '—' : lv.wk_slope) + '%</span>' +
        '</div>'
      : '';

    const sigHtml = (s.recent_signals && s.recent_signals.length)
      ? '<div class="sig-list">' + signalRows(s.recent_signals, cur, 8) + '</div>'
      : '<p class="card-meta">최근 260봉 내 매수(4/4)·매도(3/4 이상) 신호가 없었습니다.</p>';

    el.innerHTML =
      '<div class="card verdict-card">' +
        '<div class="verdict-top">' +
          '<div class="verdict-left">' +
            '<p class="eyebrow">3초 판단 · ' + esc(s.name) + '</p>' +
            '<p class="v-action ' + esc(v.tone) + '">' + esc(v.action) + '</p>' +
            '<p class="card-meta">' + esc(v.sub) + '</p>' +
          '</div>' +
          '<div class="score-box">' +
            '<p class="score-big">' + v.score + '<span>/100</span></p>' +
            '<p class="card-meta">' + esc(v.score_sub) + '</p>' +
          '</div>' +
        '</div>' +
        '<div class="pill-row">' +
          '<span class="pill ' + (escSt >= 2 ? 'sell' : (escSt === 1 ? 'warn' : 'buy')) + '">탈출 ' + escSt + '/4 ' + (escSt >= 2 ? '경고' : '안정') + '</span>' +
          '<span class="pill ' + (recSt >= 2 ? 'buy' : '') + '">회복 ' + recSt + '/3 ' + recLabel + '</span>' +
          '<span class="pill">' + (s.market === 'KR' ? '국장' : '미장') + ' · 일봉</span>' +
        '</div>' +
        '<div class="grid-4">' +
          '<div class="kpi"><p class="k-lbl">1차 진입가</p><p class="k-val buy-c">' + fmtPrice(lv.buy1, cur) + '</p><p class="k-sub">' + fmtPct(lv.buy1_pct) + '</p></div>' +
          '<div class="kpi"><p class="k-lbl">손절가</p><p class="k-val sell-c">' + fmtPrice(lv.stop, cur) + '</p><p class="k-sub">' + fmtPct(lv.stop_pct) + '</p></div>' +
          '<div class="kpi"><p class="k-lbl">1차 목표가</p><p class="k-val warn-c">' + fmtPrice(lv.tp1, cur) + '</p><p class="k-sub">손익비 1:' + lv.rr_entry + '</p></div>' +
          '<div class="kpi"><p class="k-lbl">권장 비중</p><p class="k-val">' + esc(v.weight) + '</p><p class="k-sub">ATR ' + v.atr_pct + '%</p></div>' +
        '</div>' +
        '<div class="callout"><strong>' + esc(v.banner_title) + '</strong><span>' + esc(v.banner_body) + '</span></div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="quote-hd">' +
          '<div class="quote-name"><span class="q-name">' + esc(s.name) + '</span><span class="q-sym">' + esc(s.symbol) + '</span></div>' +
          '<button type="button" class="fav-btn' + (fav ? ' on' : '') + '" id="favBtn" aria-pressed="' + fav + '">' +
            '<svg class="glyph" aria-hidden="true"><use href="#glyph-star"></use></svg><span>' + (fav ? '관심종목' : '관심 추가') + '</span>' +
          '</button>' +
        '</div>' +
        '<p class="card-meta">' + esc(s.exchange || (s.market === 'KR' ? 'KRX' : 'US')) + ' · 기준 ' + esc(q.as_of) + '</p>' +
        '<div class="price-row">' +
          '<span class="q-price ' + chgCls + '">' + fmtPrice(q.price, cur) + '</span>' +
          '<span class="q-chg ' + chgCls + '">' + arrowOf(q.chg) + ' ' + fmtSignedAbs(q.chg, cur) + ' (' + fmtPct(q.chg_pct, 2) + ')</span>' +
          '<span class="card-meta">전일 ' + fmtPrice(q.prev, cur) + '</span>' +
        '</div>' +
        '<div class="grid-4 ohlc">' + ohlc + '</div>' +
      '</div>' +

      '<div class="desk-2">' +
      '<div class="card">' +
        '<div class="card-hd"><h2 class="card-title">가격 안전장치 4</h2>' +
          '<span class="card-meta">손익비 1:' + lv.rr_entry + ' · 현재 진입 시 1:' + lv.rr_now + '</span></div>' +
        '<div class="grid-2">' +
          '<div class="tile kpi"><p class="k-lbl">상단 돌파 · 홀딩</p><p class="k-val">' + fmtPrice(lv.tp2, cur) + '</p><p class="k-sub">현재 대비 ' + fmtPct(lv.tp2_now_pct) + '</p></div>' +
          '<div class="tile kpi"><p class="k-lbl">1차 분할 익절</p><p class="k-val warn-c">' + fmtPrice(lv.tp1, cur) + '</p><p class="k-sub">1차 매수 대비 ' + fmtPct(lv.tp1_pct) + '</p></div>' +
          '<div class="tile kpi"><p class="k-lbl">깨지면 안 되는 지지</p><p class="k-val buy-c">' + fmtPrice(lv.buy1, cur) + '</p><p class="k-sub">2차 바닥 ' + fmtPrice(lv.buy2, cur) + '</p></div>' +
          '<div class="tile kpi"><p class="k-lbl">최종 손절</p><p class="k-val sell-c">' + fmtPrice(lv.stop, cur) + '</p><p class="k-sub">현재 대비 ' + fmtPct(lv.stop_pct) + '</p></div>' +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="card-hd"><h2 class="card-title">매수 · 매도 기준</h2><span class="card-meta">' + esc(c.mode) + '</span></div>' +
        '<p class="cond-hd">매수 4조건 <strong class="buy-c">' + v.buy_cnt + '/4</strong>' +
          (v.buy_cnt === 4 ? ' <span class="pill pill-sm buy">매수 신호</span>' : '') + '</p>' +
        '<div class="grid-2">' + c.buy.map((x) => condTile(x, 'buy')).join('') + '</div>' +
        '<p class="cond-hd gap-top">매도 4조건 <strong class="' + (v.sell_cnt >= 3 ? 'sell-c' : '') + '">' + v.sell_cnt + '/4</strong>' +
          (v.sell_cnt >= 3 ? ' <span class="pill pill-sm sell">매도 신호</span>' : '') + '</p>' +
        '<div class="grid-2">' + c.sell.map((x) => condTile(x, 'sell')).join('') + '</div>' +
        '<p class="card-meta note">' + esc(c.note) + '</p>' +
        wk +
      '</div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="card-hd"><h2 class="card-title">최근 타점 신호</h2><span class="card-meta">최근 260봉</span></div>' +
        sigHtml +
      '</div>';

    const favBtn = $('favBtn');
    if (favBtn) {
      favBtn.addEventListener('click', () => {
        const next = !isFav(s.symbol);
        setFav(s.symbol, next);
        renderChips();
        renderSummary();
      });
    }
  }

  // ---------------------------------------------------------------------
  // 2) 차트 탭
  // ---------------------------------------------------------------------
  function chartView() {
    const s = curStock();
    const bars = s.chart.bars;
    const n = bars.length;
    const size = Math.max(1, Math.min(state.chart.size || 120, n));
    let end = state.chart.end == null ? n - 1 : state.chart.end;
    end = Math.max(size - 1, Math.min(n - 1, end));
    const start = Math.max(0, end - size + 1);
    return { bars, n, size, start, end };
  }

  function updateRangeButtons() {
    const { n, size } = chartView();
    document.querySelectorAll('#rangeSeg [data-size]').forEach((b) => {
      const v = Math.min(Number(b.dataset.size), n);
      b.setAttribute('aria-pressed', String(v === size && (Number(b.dataset.size) === size || Number(b.dataset.size) > n && size === n)));
    });
    document.querySelectorAll('#overlayChips [data-ov]').forEach((b) => {
      b.setAttribute('aria-pressed', String(!!state.chart.overlays[b.dataset.ov]));
    });
  }

  function panTo(newEnd) {
    const { n, size } = chartView();
    const minEnd = size - 1;
    state.chart.end = Math.max(minEnd, Math.min(n - 1, Math.round(newEnd)));
    drawCharts();
  }

  function setChartSize(size) {
    const { n } = chartView();
    state.chart.size = Math.max(1, Math.min(size, n));
    drawCharts();
  }

  function prepCanvas(cv, height) {
    const rect = cv.getBoundingClientRect();
    const w = Math.max(220, Math.round(rect.width || (cv.parentElement ? cv.parentElement.clientWidth : 320)));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    cv.style.height = height + 'px';
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(height * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, height);
    return { ctx, w, h: height };
  }

  function drawCharts() {
    const s = curStock();
    if (!s) return;
    const { bars, n, size, start, end } = chartView();
    const view = bars.slice(start, end + 1);
    const cur = s.currency;
    const lv = s.levels;
    const ov = state.chart.overlays;
    const C = {
      text: cssVar('--text'), quiet: cssVar('--quiet'), fill: cssVar('--fill'), card: cssVar('--card'),
      rise: cssVar('--rise'), fall: cssVar('--fall'), buy: cssVar('--buy'), sell: cssVar('--sell'),
      warn: cssVar('--warn'), ma5: cssVar('--ma5'), ma20: cssVar('--ma20'), ma60: cssVar('--ma60'),
      ma100: cssVar('--ma100'), bb: cssVar('--bb'),
    };

    // ---- 가격 캔버스 ----
    const pc = $('priceCanvas');
    const PH = window.innerWidth < 420 ? 320 : 380;
    const { ctx, w, h } = prepCanvas(pc, PH);
    const plotW = w - PAD.l - PAD.r;
    const plotH = h - PAD.t - PAD.b;
    const step = plotW / view.length;
    const xOf = (i) => PAD.l + (i - start + 0.5) * step;

    let lo = Infinity, hi = -Infinity;
    view.forEach((b) => { if (b.l < lo) lo = b.l; if (b.h > hi) hi = b.h; });
    const extend = (v) => { if (v != null && isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } };
    if (ov.bb) view.forEach((b) => { extend(b.bbu); extend(b.bbl); });
    if (ov.ma) view.forEach((b) => { extend(b.ma5); extend(b.ma20); extend(b.ma60); extend(b.ma100); });
    if (ov.lvl) [lv.tp2, lv.tp1, lv.buy1, lv.buy2, lv.stop].forEach(extend);
    if (!isFinite(lo) || !isFinite(hi) || hi <= lo) { lo = (lo || 0) * 0.98; hi = (hi || 1) * 1.02; }
    const span0 = hi - lo;
    lo -= span0 * 0.05; hi += span0 * 0.05;
    const yOf = (v) => PAD.t + (hi - v) / (hi - lo) * plotH;

    // 기준선 라벨 배치를 먼저 계산(서로 겹치지 않게 + 격자 가격 라벨과도 겹치지 않게)
    let lvlPlaced = [];
    if (ov.lvl) {
      const lines = [
        { v: lv.stop, label: '손절', color: C.sell, dash: [5, 4] },
        { v: lv.buy2, label: '2차', color: C.buy, dash: [2, 4] },
        { v: lv.buy1, label: '지지', color: C.buy, dash: [5, 4] },
        { v: lv.tp1, label: '익절', color: C.warn, dash: [5, 4] },
        { v: lv.tp2, label: '돌파', color: C.warn, dash: [2, 4] },
      ];
      lines.forEach((ln) => {
        if (ln.v == null) return;
        const y = yOf(ln.v);
        if (y < PAD.t - 1 || y > PAD.t + plotH + 1) return;
        lvlPlaced.push({ ln, y, ly: y });
      });
      lvlPlaced.sort((a, b) => a.y - b.y);
      const minY = PAD.t + 7, maxY = PAD.t + plotH - 7, gap = 14;
      let ly = minY;
      lvlPlaced.forEach((it) => { it.ly = Math.max(it.y, ly); ly = it.ly + gap; });
      if (lvlPlaced.length && lvlPlaced[lvlPlaced.length - 1].ly > maxY) {
        const shift = lvlPlaced[lvlPlaced.length - 1].ly - maxY;
        lvlPlaced.forEach((it) => { it.ly -= shift; });
        let top = minY;
        lvlPlaced.forEach((it) => { it.ly = Math.max(it.ly, top); top = it.ly + gap; });
      }
    }

    // 가로 격자 + 가격 라벨 (기준선 라벨과 겹치는 눈금은 생략)
    ctx.font = '10.5px Pretendard, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (let g = 0; g <= 4; g++) {
      const v = lo + (hi - lo) * (g / 4);
      const y = yOf(v);
      ctx.strokeStyle = C.quiet; ctx.globalAlpha = 0.16; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(w - PAD.r, y); ctx.stroke();
      if (!lvlPlaced.some((it) => Math.abs(it.ly - y) < 9)) {
        ctx.globalAlpha = 0.9; ctx.fillStyle = C.quiet;
        ctx.fillText(fmtAxis(v, cur), w - PAD.r + 5, y);
      }
    }
    ctx.globalAlpha = 1;

    // 볼린저 밴드
    if (ov.bb) {
      let started = false;
      ctx.beginPath();
      view.forEach((b, i) => {
        if (b.bbu == null) return;
        const x = xOf(start + i), y = yOf(b.bbu);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      });
      for (let i = view.length - 1; i >= 0; i--) {
        const b = view[i];
        if (b.bbl == null) continue;
        ctx.lineTo(xOf(start + i), yOf(b.bbl));
      }
      ctx.closePath();
      ctx.fillStyle = C.bb; ctx.globalAlpha = 0.09; ctx.fill();
      ctx.globalAlpha = 0.45; ctx.strokeStyle = C.bb; ctx.lineWidth = 1; ctx.setLineDash([2, 3]);
      const plotSeries = (key, color, width, alpha, dash) => {
        ctx.beginPath(); let on = false;
        view.forEach((b, i) => {
          const v = b[key];
          if (v == null) { on = false; return; }
          const x = xOf(start + i), y = yOf(v);
          if (!on) { ctx.moveTo(x, y); on = true; } else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.globalAlpha = alpha;
        ctx.setLineDash(dash || []);
        ctx.stroke();
        ctx.setLineDash([]); ctx.globalAlpha = 1;
      };
      plotSeries('bbu', C.bb, 1, 0.5, [2, 3]);
      plotSeries('bbl', C.bb, 1, 0.5, [2, 3]);
    }

    // 캔들
    const cw = Math.max(1.5, Math.min(11, step * 0.62));
    view.forEach((b, i) => {
      const x = xOf(start + i);
      const up = b.c >= b.o;
      const col = up ? C.rise : C.fall;
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, Math.min(1.4, cw * 0.22));
      ctx.beginPath(); ctx.moveTo(x, yOf(b.h)); ctx.lineTo(x, yOf(b.l)); ctx.stroke();
      const yo = yOf(b.o), yc = yOf(b.c);
      ctx.fillStyle = col;
      ctx.fillRect(x - cw / 2, Math.min(yo, yc), cw, Math.max(1, Math.abs(yc - yo)));
    });

    // 이동평균선
    const plotSeries = (key, color, width, alpha, dash) => {
      ctx.beginPath(); let on = false;
      view.forEach((b, i) => {
        const v = b[key];
        if (v == null) { on = false; return; }
        const x = xOf(start + i), y = yOf(v);
        if (!on) { ctx.moveTo(x, y); on = true; } else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.globalAlpha = alpha == null ? 1 : alpha;
      ctx.setLineDash(dash || []);
      ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    };
    if (ov.ma) {
      plotSeries('ma5', C.ma5, 1.3);
      plotSeries('ma20', C.ma20, 1.5);
      plotSeries('ma60', C.ma60, 1.5);
      plotSeries('ma100', C.ma100, 1.6);
    }

    // 기준선 (지지/익절/손절)
    if (ov.lvl) {
      lvlPlaced.forEach((it) => {
        const ln = it.ln;
        ctx.strokeStyle = ln.color; ctx.globalAlpha = 0.6; ctx.lineWidth = 1;
        ctx.setLineDash(ln.dash);
        ctx.beginPath(); ctx.moveTo(PAD.l, it.y); ctx.lineTo(w - PAD.r, it.y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.55;
        ctx.beginPath(); ctx.moveTo(w - PAD.r, it.y); ctx.lineTo(w - PAD.r + 3, it.ly); ctx.stroke();
        ctx.globalAlpha = 1; ctx.fillStyle = ln.color;
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(ln.label + ' ' + fmtAxis(ln.v, cur), w - PAD.r + 4, it.ly);
      });
    }

    // 매수/매도 타점 신호
    if (ov.sig && s.chart.signals) {
      s.chart.signals.forEach((sg) => {
        if (sg.idx < start || sg.idx > end) return;
        const b = bars[sg.idx];
        const x = xOf(sg.idx);
        const isBuy = sg.type === 'BUY';
        const y = isBuy ? Math.min(yOf(b.l) + 9, PAD.t + plotH - 4) : Math.max(yOf(b.h) - 9, PAD.t + 4);
        ctx.beginPath();
        if (isBuy) { ctx.moveTo(x, y - 5); ctx.lineTo(x - 4.5, y + 3.5); ctx.lineTo(x + 4.5, y + 3.5); }
        else { ctx.moveTo(x, y + 5); ctx.lineTo(x - 4.5, y - 3.5); ctx.lineTo(x + 4.5, y - 3.5); }
        ctx.closePath();
        ctx.fillStyle = isBuy ? C.buy : C.sell;
        ctx.fill();
      });
    }

    // 현재가 점선
    const last = view[view.length - 1];
    ctx.strokeStyle = C.quiet; ctx.globalAlpha = 0.35; ctx.setLineDash([2, 3]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(PAD.l, yOf(last.c)); ctx.lineTo(w - PAD.r, yOf(last.c)); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;

    // 날짜 라벨
    ctx.fillStyle = C.quiet; ctx.globalAlpha = 0.95; ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left'; ctx.fillText(view[0].t, PAD.l, h - 4);
    ctx.textAlign = 'center'; ctx.fillText(view[Math.floor(view.length / 2)].t, PAD.l + plotW / 2, h - 4);
    ctx.textAlign = 'right'; ctx.fillText(view[view.length - 1].t, w - PAD.r, h - 4);
    ctx.globalAlpha = 1;

    // 크로스헤어
    if (state.chart.hover != null && state.chart.hover >= start && state.chart.hover <= end) {
      const hx = xOf(state.chart.hover);
      ctx.strokeStyle = C.text; ctx.globalAlpha = 0.5; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(hx, PAD.t); ctx.lineTo(hx, PAD.t + plotH); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      const hb = bars[state.chart.hover];
      ctx.beginPath(); ctx.arc(hx, yOf(hb.c), 3.5, 0, Math.PI * 2);
      ctx.fillStyle = C.card; ctx.fill();
      ctx.strokeStyle = C.text; ctx.lineWidth = 1.5; ctx.stroke();
    }

    // ---- RSI 캔버스 ----
    const rc = $('rsiCanvas');
    const RH = 88;
    const r = prepCanvas(rc, RH);
    const rctx = r.ctx, rw = r.w, rh = r.h;
    const rPlotW = rw - RSI_PAD.l - RSI_PAD.r;
    const rPlotH = rh - RSI_PAD.t - RSI_PAD.b;
    const rStep = rPlotW / view.length;
    const rxOf = (i) => RSI_PAD.l + (i - start + 0.5) * rStep;
    const ryOf = (v) => RSI_PAD.t + (100 - v) / 100 * rPlotH;

    // 30~70 영역
    rctx.fillStyle = C.fill; rctx.globalAlpha = 0.85;
    rctx.fillRect(RSI_PAD.l, ryOf(70), rPlotW, ryOf(30) - ryOf(70));
    rctx.globalAlpha = 1;

    rctx.font = '10.5px Pretendard, system-ui, sans-serif';
    [30, 50, 70].forEach((g) => {
      const y = ryOf(g);
      rctx.strokeStyle = C.quiet; rctx.globalAlpha = g === 50 ? 0.18 : 0.4; rctx.lineWidth = 1;
      rctx.setLineDash(g === 50 ? [] : [4, 3]);
      rctx.beginPath(); rctx.moveTo(RSI_PAD.l, y); rctx.lineTo(rw - RSI_PAD.r, y); rctx.stroke();
      rctx.setLineDash([]); rctx.globalAlpha = 0.9; rctx.fillStyle = C.quiet;
      rctx.textAlign = 'left'; rctx.textBaseline = 'middle';
      rctx.fillText(String(g), rw - RSI_PAD.r + 5, y);
    });
    rctx.globalAlpha = 0.9; rctx.fillStyle = C.quiet; rctx.textAlign = 'left'; rctx.textBaseline = 'top';
    rctx.fillText('RSI(14)', RSI_PAD.l + 2, 1);

    rctx.beginPath(); let rOn = false;
    view.forEach((b, i) => {
      if (b.rsi == null) { rOn = false; return; }
      const x = rxOf(start + i), y = ryOf(b.rsi);
      if (!rOn) { rctx.moveTo(x, y); rOn = true; } else rctx.lineTo(x, y);
    });
    rctx.strokeStyle = C.ma100; rctx.lineWidth = 1.6; rctx.globalAlpha = 1; rctx.stroke();
    const lastRsiBar = [...view].reverse().find((b) => b.rsi != null);
    if (lastRsiBar) {
      const li = bars.indexOf(lastRsiBar);
      rctx.beginPath(); rctx.arc(rxOf(li), ryOf(lastRsiBar.rsi), 3, 0, Math.PI * 2);
      rctx.fillStyle = C.ma100; rctx.fill();
    }
    if (state.chart.hover != null && state.chart.hover >= start && state.chart.hover <= end) {
      const hx = rxOf(state.chart.hover);
      rctx.strokeStyle = C.text; rctx.globalAlpha = 0.5; rctx.lineWidth = 1; rctx.setLineDash([3, 3]);
      rctx.beginPath(); rctx.moveTo(hx, RSI_PAD.t); rctx.lineTo(hx, RSI_PAD.t + rPlotH); rctx.stroke();
      rctx.setLineDash([]); rctx.globalAlpha = 1;
    }

    // 메타 · 버튼 상태 · 안내 문구
    $('chartMeta').textContent = view[0].t + ' ~ ' + view[view.length - 1].t + ' · ' + view.length + '봉';
    updateRangeButtons();
    const { n: totalN, size: curSize, end: curEnd } = chartView();
    const minEnd = curSize - 1;
    $('panLeft').disabled = curEnd <= minEnd;
    $('panRight').disabled = curEnd >= totalN - 1;
    updateChartInfo();
  }

  function updateChartInfo() {
    const s = curStock();
    if (!s) return;
    const { bars, start, end } = chartView();
    const idx = (state.chart.hover != null && state.chart.hover >= start && state.chart.hover <= end) ? state.chart.hover : end;
    const b = bars[idx];
    if (!b) { $('chartInfo').textContent = ''; return; }
    const cur = s.currency;
    let txt = b.t + ' · 시 ' + fmtPrice(b.o, cur) + ' 고 ' + fmtPrice(b.h, cur) + ' 저 ' + fmtPrice(b.l, cur) + ' 종 ' + fmtPrice(b.c, cur) + ' · RSI ' + (b.rsi == null ? '—' : b.rsi);
    const sigs = (s.chart.signals || []).filter((x) => x.idx === idx);
    if (sigs.length) txt += ' · 신호 ' + sigs.map((x) => x.tag + '(' + x.strength + ')').join(', ');
    $('chartInfo').textContent = txt;
  }

  function renderChartTab() {
    const s = curStock();
    if (!s) return;
    updateRangeButtons();
    const box = $('chartSignals');
    const cur = s.currency;
    if (s.recent_signals && s.recent_signals.length) {
      box.innerHTML = '<div class="sig-list">' + signalRows(s.recent_signals, cur, 12) + '</div>';
    } else {
      box.innerHTML = '<p class="card-meta">최근 260봉 내 매수(4/4)·매도(3/4 이상) 신호가 없었습니다.</p>';
    }
    $('chartSigMeta').textContent = '최근 ' + s.chart.bars.length + '봉';
    drawCharts();
  }

  function bindChart() {
    $('rangeSeg').querySelectorAll('button[data-size]').forEach((b) => {
      b.addEventListener('click', () => setChartSize(Number(b.dataset.size)));
    });
    $('overlayChips').querySelectorAll('button[data-ov]').forEach((b) => {
      b.addEventListener('click', () => {
        const k = b.dataset.ov;
        state.chart.overlays[k] = !state.chart.overlays[k];
        drawCharts();
      });
    });
    $('panLeft').addEventListener('click', () => {
      const v = chartView();
      panTo((state.chart.end == null ? v.n - 1 : state.chart.end) - Math.max(1, Math.round(v.size / 2)));
    });
    $('panRight').addEventListener('click', () => {
      const v = chartView();
      panTo((state.chart.end == null ? v.n - 1 : state.chart.end) + Math.max(1, Math.round(v.size / 2)));
    });
    $('zoomIn').addEventListener('click', () => {
      const v = chartView();
      const smaller = ZOOM_SIZES.filter((z) => z < v.size).pop();
      setChartSize(smaller || ZOOM_SIZES[0]);
    });
    $('zoomOut').addEventListener('click', () => {
      const v = chartView();
      const larger = ZOOM_SIZES.find((z) => z > v.size);
      setChartSize(larger || ZOOM_SIZES[ZOOM_SIZES.length - 1]);
    });

    const cv = $('priceCanvas');
    const xToIndex = (clientX) => {
      const rect = cv.getBoundingClientRect();
      const v = chartView();
      const step = (rect.width - PAD.l - PAD.r) / Math.max(1, v.end - v.start + 1);
      const i = v.start + Math.floor((clientX - rect.left - PAD.l) / step);
      return Math.max(v.start, Math.min(v.end, i));
    };
    cv.addEventListener('pointerdown', (e) => {
      const rect = cv.getBoundingClientRect();
      const v = chartView();
      dragState = {
        pointerId: e.pointerId,
        x: e.clientX,
        end: v.end,
        stepPx: Math.max(2, (rect.width - PAD.l - PAD.r) / Math.max(1, v.end - v.start + 1)),
        moved: false,
      };
      try { cv.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    cv.addEventListener('pointermove', (e) => {
      if (dragState && e.pointerId === dragState.pointerId) {
        const dx = e.clientX - dragState.x;
        if (Math.abs(dx) > 6) {
          dragState.moved = true;
          panTo(dragState.end - Math.round(dx / dragState.stepPx));
        }
      } else if (e.pointerType === 'mouse') {
        const idx = xToIndex(e.clientX);
        if (idx !== state.chart.hover) { state.chart.hover = idx; drawCharts(); }
      }
    });
    cv.addEventListener('pointerup', (e) => {
      if (dragState && !dragState.moved) {
        state.chart.hover = xToIndex(e.clientX);
        drawCharts();
      }
      dragState = null;
    });
    cv.addEventListener('pointercancel', () => { dragState = null; });
    cv.addEventListener('pointerleave', () => {
      if (!dragState && state.chart.hover != null) { state.chart.hover = null; drawCharts(); }
    });
    window.addEventListener('resize', () => {
      if (state.tab === 'chart') drawCharts();
    });
  }

  // ---------------------------------------------------------------------
  // 3) 매크로 탭
  // ---------------------------------------------------------------------
  function renderMacro() {
    const el = $('panel-macro');
    const m = SNAP.macro;
    const d = m.defense;
    const mainIdx = m.indices.filter((x) => x.main);
    let fngKey = state.fngTab;
    if (!m.fng[fngKey]) fngKey = FNG_ORDER.find((k) => m.fng[k]) || Object.keys(m.fng)[0];
    state.fngTab = fngKey;
    const fng = m.fng[fngKey];
    const escSt = d.escape_stage, recSt = d.recovery_stage;

    const idxHtml = mainIdx.map((ix) => {
      const cls = chgClass(ix.chg);
      return '<div class="card idx-card">' +
        '<p class="idx-name">' + esc(ix.name) + ' <span class="pill pill-sm">' + (ix.market === 'KR' ? '국장' : '미장') + '</span></p>' +
        '<p class="idx-price">' + Number(ix.price).toLocaleString('en-US', { maximumFractionDigits: 2 }) + '</p>' +
        '<p class="idx-chg ' + cls + '">' + arrowOf(ix.chg) + ' ' + Number(ix.chg).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' (' + fmtPct(ix.chg_pct, 2) + ')</p>' +
      '</div>';
    }).join('');

    const meter = (count, total, cls) => Array.from({ length: total }, (_, i) => '<span class="' + (i < count ? 'on ' + cls : '') + '"></span>').join('');

    const axesHtml = (fng.axes || []).map((ax) => {
      // 축 점수는 0(공포)~100(탐욕) → 낮을수록 파랑(공포), 중간은 회색, 높을수록 주황·빨강(탐욕)
      const fill = ax.score >= 75 ? 'sell' : (ax.score >= 55 ? 'warn' : (ax.score >= 30 ? 'neutral' : 'down'));
      return '<div class="bar-row">' +
        '<div class="bar-hd"><span>' + esc(ax.name) + '</span><strong>' + ax.score + '</strong></div>' +
        '<div class="bar-track"><div class="bar-fill ' + fill + '" style="width:' + Math.max(0, Math.min(100, ax.score)) + '%"></div></div>' +
      '</div>';
    }).join('');

    const fngTabs = FNG_ORDER.filter((k) => m.fng[k]).map((k) => {
      const label = m.fng[k].label || k;
      return '<button type="button" data-fk="' + k + '" aria-pressed="' + (k === fngKey) + '">' + esc(label) + '</button>';
    }).join('');

    el.innerHTML =
      '<div class="grid-2">' + idxHtml + '</div>' +

      '<div class="card">' +
        '<div class="card-hd"><h2 class="card-title">시장 환경 · 거시 방어 프레임</h2><span class="card-meta">' + esc(m.updated_at) + '</span></div>' +
        '<div class="pill-row" style="margin-top:0">' +
          '<span class="pill ' + (escSt >= 2 ? 'sell' : (escSt === 1 ? 'warn' : 'buy')) + '">' + esc(d.badge) + '</span>' +
          '<span class="pill">' + esc(d.env_label) + ' · 지수환경 ' + d.env_score + '</span>' +
        '</div>' +
        '<div class="grid-2" style="margin-top:12px">' +
          '<div class="tile kpi"><p class="k-lbl">VIX · ' + esc(d.vix.tag) + '</p>' +
            '<p class="k-val">' + d.vix.val + ' <span class="k-sub" style="font-weight:700">' + fmtPct(d.vix.chg, 1) + '</span></p>' +
            '<p class="k-sub">' + esc(d.vix.desc) + '</p></div>' +
          '<div class="tile kpi"><p class="k-lbl">달러인덱스(DXY) · ' + esc(d.dxy.tag) + '</p>' +
            '<p class="k-val">' + d.dxy.val + ' <span class="k-sub" style="font-weight:700">' + fmtPct(d.dxy.chg, 1) + '</span></p>' +
            '<p class="k-sub">' + esc(d.dxy.desc) + '</p></div>' +
          '<div class="tile kpi"><p class="k-lbl">미 10년물 · ' + esc(d.tnx.tag) + '</p>' +
            '<p class="k-val">' + d.tnx.val + '%</p>' +
            '<p class="k-sub">' + esc(d.tnx.desc) + '</p></div>' +
          '<div class="tile kpi"><p class="k-lbl">비트코인 · ' + esc(d.btc.tag) + '</p>' +
            '<p class="k-val">$' + Number(d.btc.val).toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' <span class="k-sub" style="font-weight:700">' + fmtPct(d.btc.chg, 1) + '</span></p>' +
            '<p class="k-sub">' + esc(d.btc.desc) + '</p></div>' +
        '</div>' +

        '<div class="stage-block">' +
          '<div class="bar-hd"><span>탈출 단계</span><strong class="' + (escSt >= 2 ? 'sell-c' : 'warn-c') + '">' + (escSt >= 1 ? '경고' : '안정') + ' ' + escSt + '/4</strong></div>' +
          '<div class="meter" style="margin-top:6px">' + meter(escSt, 4, 'sell') + '</div>' +
          '<p class="stage-desc">' + esc(d.escape_desc) + (d.escape_reasons && d.escape_reasons.length ? ' · ' + esc(d.escape_reasons.join(', ')) : '') + '</p>' +
        '</div>' +
        '<div class="stage-block">' +
          '<div class="bar-hd"><span>회복 단계</span><strong class="' + (recSt >= 2 ? 'buy-c' : '') + '">' + (recSt >= 3 ? '완료' : (recSt >= 2 ? '진행' : '미회복')) + ' ' + recSt + '/3</strong></div>' +
          '<div class="meter" style="margin-top:6px">' + meter(recSt, 3, 'buy') + '</div>' +
          '<p class="stage-desc">' + esc(d.recovery_desc) + (d.recovery_reasons && d.recovery_reasons.length ? ' · ' + esc(d.recovery_reasons.join(', ')) : '') +
            ' · QQQ ' + d.qqq.price + ' (' + esc(d.qqq.status) + ')</p>' +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="card-hd"><h2 class="card-title">공포탐욕 지수</h2><span class="card-meta">' + esc(fng.as_of || '') + '</span></div>' +
        '<div class="seg scroll" id="fngTabs" role="group" aria-label="공포탐욕 지수 선택">' + fngTabs + '</div>' +
        '<div class="fng-head">' +
          '<canvas id="fngGauge" class="fng-gauge" aria-label="공포탐욕 게이지"></canvas>' +
          '<div>' +
            '<p class="fng-score">' + fng.score + '<span>/ 100</span></p>' +
            '<p class="fng-rating ' + (fng.score <= 44 ? 'down' : (fng.score >= 76 ? 'sell-c' : (fng.score >= 56 ? 'warn-c' : ''))) + '">' + esc(fng.rating) + ' · ' + esc(fng.label) + '</p>' +
            '<p class="card-meta" style="margin-top:2px">0 공포 ↔ 100 탐욕</p>' +
          '</div>' +
        '</div>' +
        '<div class="fng-mini-grid">' +
          '<div class="fng-mini"><p class="l">전일</p><p class="v">' + fng.prev + '</p></div>' +
          '<div class="fng-mini"><p class="l">1주</p><p class="v">' + fng.week + '</p></div>' +
          '<div class="fng-mini"><p class="l">1개월</p><p class="v">' + fng.month + '</p></div>' +
          '<div class="fng-mini"><p class="l">1년</p><p class="v">' + (fng.year == null ? '—' : fng.year) + '</p></div>' +
        '</div>' +
        '<div class="axes-box">' + axesHtml + '</div>' +
        '<div class="fng-hist-box">' +
          '<canvas id="fngHist" aria-label="최근 30일 공포탐욕 추이"></canvas>' +
          '<div class="fng-hist-foot"><span>최근 30일</span><span>최저 ' + fng.min + ' · 평균 ' + fng.avg + ' · 최고 ' + fng.max + '</span></div>' +
        '</div>' +
        '<p class="card-meta note">' + esc(fng.note || '') + '</p>' +
      '</div>';

    el.querySelectorAll('#fngTabs [data-fk]').forEach((b) => {
      b.addEventListener('click', () => {
        state.fngTab = b.dataset.fk;
        renderMacro();
      });
    });

    const gcv = $('fngGauge');
    if (gcv) drawGauge(gcv, fng.score);
    const hcv = $('fngHist');
    if (hcv) drawFngHist(hcv, fng.history || [], fng.score);
  }

  function drawGauge(cv, score) {
    const { ctx, w, h } = prepCanvas(cv, 84);
    const cx = w / 2, cy = h - 8;
    const r = Math.max(24, Math.min(w / 2 - 12, h - 20));
    const segs = [
      [0, 25, cssVar('--fall')],
      [25, 45, cssVar('--ma20')],
      [45, 55, cssVar('--quiet')],
      [55, 75, cssVar('--warn')],
      [75, 100, cssVar('--sell')],
    ];
    ctx.lineWidth = 10;
    ctx.lineCap = 'butt';
    segs.forEach(([a0, a1, col]) => {
      ctx.globalAlpha = 0.22;
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.arc(cx, cy, r, Math.PI + (a0 / 100) * Math.PI, Math.PI + (a1 / 100) * Math.PI);
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
    const col = cssVar(ratingVar(score));
    const endAngle = Math.PI + (Math.max(1, Math.min(100, score)) / 100) * Math.PI;
    ctx.lineCap = 'round';
    ctx.strokeStyle = col;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI + 0.02, endAngle - 0.02);
    ctx.stroke();
    // 바늘 끝 점
    const kx = cx + r * Math.cos(endAngle), ky = cy + r * Math.sin(endAngle);
    ctx.beginPath(); ctx.arc(kx, ky, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = cssVar('--card'); ctx.fill();
    ctx.lineWidth = 2.5; ctx.strokeStyle = col; ctx.stroke();
    // 좌우 끝 라벨
    ctx.font = '10px Pretendard, system-ui, sans-serif';
    ctx.fillStyle = cssVar('--quiet'); ctx.globalAlpha = 0.9;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText('공포', 2, cy + 4);
    ctx.textAlign = 'right'; ctx.fillText('탐욕', w - 2, cy + 4);
    ctx.globalAlpha = 1;
  }

  function drawFngHist(cv, hist, currentScore) {
    const { ctx, w, h } = prepCanvas(cv, 112);
    if (!hist.length) return;
    const padL = 24, padR = 8, padT = 10, padB = 18;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const yOf = (v) => padT + (100 - v) / 100 * plotH;
    const xOf = (i) => padL + (hist.length <= 1 ? plotW / 2 : (i / (hist.length - 1)) * plotW);
    const quiet = cssVar('--quiet');
    const col = cssVar(ratingVar(currentScore != null ? currentScore : hist[hist.length - 1].s));

    ctx.font = '10px Pretendard, system-ui, sans-serif';
    [25, 50, 75].forEach((g) => {
      ctx.strokeStyle = quiet; ctx.globalAlpha = 0.2; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(padL, yOf(g)); ctx.lineTo(w - padR, yOf(g)); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 0.85; ctx.fillStyle = quiet;
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(String(g), padL - 5, yOf(g));
    });
    ctx.globalAlpha = 1;

    // 영역 채움
    ctx.beginPath();
    hist.forEach((p, i) => { const x = xOf(i), y = yOf(p.s); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    ctx.lineTo(xOf(hist.length - 1), padT + plotH);
    ctx.lineTo(xOf(0), padT + plotH);
    ctx.closePath();
    ctx.fillStyle = col; ctx.globalAlpha = 0.12; ctx.fill();
    ctx.globalAlpha = 1;

    // 선
    ctx.beginPath();
    hist.forEach((p, i) => { const x = xOf(i), y = yOf(p.s); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();

    // 마지막 점
    const lastI = hist.length - 1;
    ctx.beginPath(); ctx.arc(xOf(lastI), yOf(hist[lastI].s), 3.5, 0, Math.PI * 2);
    ctx.fillStyle = col; ctx.fill();

    // 날짜 라벨
    ctx.fillStyle = quiet; ctx.globalAlpha = 0.9; ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left'; ctx.fillText(hist[0].t, padL, h - 4);
    ctx.textAlign = 'center'; ctx.fillText(hist[Math.floor(hist.length / 2)].t, padL + plotW / 2, h - 4);
    ctx.textAlign = 'right'; ctx.fillText(hist[lastI].t, w - padR, h - 4);
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------------
  // 4) 스코어카드 탭
  // ---------------------------------------------------------------------
  function renderScore() {
    const el = $('panel-score');
    const s = curStock();
    if (!s) return;
    const sc = s.scorecard;
    const cur = s.currency;
    const domCls = sc.dominant.startsWith('매수') ? 'buy' : (sc.dominant.startsWith('회피') ? 'sell' : 'warn');

    const lensesHtml = sc.lenses.map((l) => {
      const cls = stateCls(l.state);
      return '<div class="bar-row lens-row">' +
        '<div class="bar-hd"><span>' + esc(l.name) + '</span>' +
          '<span class="lens-val"><strong>' + l.score + '</strong><span class="pill pill-sm ' + cls + '">' + esc(l.state) + '</span></span></div>' +
        '<div class="bar-track"><div class="bar-fill ' + cls + '" style="width:' + Math.max(0, Math.min(100, l.score)) + '%"></div></div>' +
      '</div>';
    }).join('');

    const checksHtml = sc.checks.map((ck) => {
      return '<div class="check-item ' + (ck.ok ? 'ok' : 'no') + '">' +
        '<svg class="glyph" aria-hidden="true"><use href="#' + (ck.ok ? 'glyph-check-circle' : 'glyph-alert-circle') + '"></use></svg>' +
        '<div><p class="c-title">' + esc(ck.title) + '</p><p class="c-desc">' + esc(ck.desc) + '</p></div></div>';
    }).join('');

    const profOrder = ['trend', 'reverse', 'defense'];
    const profHtml = profOrder.map((k) => {
      const p = sc.profiles[k];
      if (!p) return '';
      const cls = p.fit >= 60 ? 'buy' : (p.fit >= 40 ? 'warn' : 'sell');
      const rows = [['상황', p.cond], ['진입', p.entry], ['손절', p.stop], ['목표', p.target]]
        .map(([t, d]) => '<div><dt>' + t + '</dt><dd>' + esc(d) + '</dd></div>').join('');
      return '<div class="card prof-card">' +
        '<div class="card-hd"><h3 class="prof-title">' + esc(p.name) + '</h3><span class="pill ' + cls + '">적합도 ' + p.fit + '</span></div>' +
        '<div class="bar-track"><div class="bar-fill ' + cls + '" style="width:' + Math.max(0, Math.min(100, p.fit)) + '%"></div></div>' +
        '<dl class="prof-dl">' + rows + '</dl>' +
      '</div>';
    }).join('');

    el.innerHTML =
      '<div class="card">' +
        '<div class="card-hd"><h2 class="card-title">다중 관점 스코어카드</h2><span class="card-meta">4개 관점 합의 · ' + esc(s.quote.as_of) + '</span></div>' +
        '<div class="agree-row">' +
          '<div class="ring ' + domCls + '" style="--pct:' + sc.agree_pct + '%" role="img" aria-label="4개 관점 합의율 ' + sc.agree_pct + '%">' +
            '<div class="ring-in">' + sc.agree_pct + '%</div>' +
          '</div>' +
          '<div><p class="agree-title">' + esc(sc.dominant) + '</p><p class="agree-sub">' + esc(sc.summary) + '</p></div>' +
        '</div>' +
        '<div class="lens-list">' + lensesHtml + '</div>' +
        '<div class="check-list">' + checksHtml + '</div>' +
      '</div>' +
      '<div class="card">' +
        '<div class="card-hd"><h2 class="card-title">투자 성향 3종 적합도</h2><span class="card-meta">현재 시세 기준</span></div>' +
        '<p class="card-meta">각 성향에 맞는 상황·진입·손절·목표입니다. 적합도가 높을수록 지금 이 매매법에 유리한 장세입니다.</p>' +
        '<div class="profiles" style="margin-top:12px">' + profHtml + '</div>' +
      '</div>';
  }

  // ---------------------------------------------------------------------
  // 부가: 상단/푸터/페이지 실시간 갱신
  // ---------------------------------------------------------------------
  function renderChrome() {
    $('topMeta').textContent = '국장·미장 ' + SNAP.watchlist.length + '종 · 기준 ' + SNAP.meta.generated_at;
    $('footStamp').textContent = '데이터 기준 ' + SNAP.meta.generated_at + ' · 출처 ' + SNAP.meta.source;
    $('foot').hidden = false;
    const live = $('liveNote');
    if (liveCryptoAt) {
      live.hidden = false;
      live.textContent = '암호화폐 공포탐욕 실시간 갱신 · ' + liveCryptoAt + ' KST (api.alternative.me)';
    }
    const btn = $('refreshBtn');
    if (isPagesMode()) btn.hidden = false;
  }

  function isPagesMode() {
    return !window.__STOCK_SNAPSHOT__ || window.__STOCK_MODE__ === 'pages';
  }

  function kstParts(tsSec) {
    const d = new Date((tsSec + 9 * 3600) * 1000);
    const iso = d.toISOString();
    return { md: iso.slice(5, 10), isoDate: iso.slice(0, 10) };
  }

  async function tryLiveCryptoRefresh() {
    // 실시간 갱신 API 주소는 Pages 페이지에서만 주입된다(미니앱은 오프라인 스냅샷만 사용)
    const apiUrl = window.__STOCK_CRYPTO_API__;
    if (!apiUrl || !isPagesMode()) return;
    try {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 6000);
      const res = await fetch(apiUrl, { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(to);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      const rows = (j.data || []).map((r) => {
        const ts = Number(r.timestamp);
        const p = kstParts(ts);
        return { ts, md: p.md, isoDate: p.isoDate, s: Number(r.value) };
      }).sort((a, b) => a.ts - b.ts);
      if (rows.length < 2) return;
      const hist = rows.slice(-30);
      const latest = hist[hist.length - 1];
      const scores = hist.map((x) => x.s);
      const prev = SNAP.macro.fng.CRYPTO || {};
      SNAP.macro.fng.CRYPTO = {
        key: 'CRYPTO',
        label: prev.label || '암호화폐',
        score: latest.s,
        rating: ratingFor(latest.s),
        prev: hist[hist.length - 2].s,
        week: hist[Math.max(0, hist.length - 8)].s,
        month: hist[0].s,
        year: prev.year != null ? prev.year : hist[0].s,
        axes: [{ name: 'Alternative.me 공포탐욕', score: latest.s }],
        history: hist.map((x) => ({ t: x.md, s: x.s })),
        min: Math.min(...scores),
        avg: Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10,
        max: Math.max(...scores),
        as_of: latest.isoDate,
        note: 'Alternative.me Crypto Fear & Greed (최근 30일 · 실시간 갱신)',
      };
      const now = new Date();
      liveCryptoAt = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
      renderChrome();
      if (state.tab === 'macro') renderMacro();
    } catch (e) {
      // 실패 시 스냅샷 값 유지 (조용히 무시)
    }
  }

  async function reloadPagesSnapshot() {
    const btn = $('refreshBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await fetch('stock-data/snapshot.json?ts=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data && data.stocks && data.macro) {
        SNAP = data;
        if (!SNAP.stocks[state.symbol]) state.symbol = SNAP.watchlist[0].symbol;
        renderChrome();
        renderChips();
        switchTab(state.tab);
        await tryLiveCryptoRefresh();
      }
    } catch (e) {
      // 네트워크 실패 시 기존 화면 유지
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ---------------------------------------------------------------------
  // 부트스트랩
  // ---------------------------------------------------------------------
  async function boot() {
    if (window.__STOCK_SNAPSHOT__) {
      SNAP = window.__STOCK_SNAPSHOT__;
    } else {
      try {
        const res = await fetch('stock-data/snapshot.json', { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        SNAP = await res.json();
      } catch (e) {
        $('bootError').hidden = false;
        $('topMeta').textContent = '데이터를 불러오지 못했습니다';
        return;
      }
    }
    if (!SNAP || !SNAP.stocks || !SNAP.macro) {
      $('bootError').hidden = false;
      return;
    }

    const wl = SNAP.watchlist || [];
    let savedSym = null;
    let savedTab = null;
    try {
      savedSym = sessionStorage.getItem(SS_LAST);
      savedTab = sessionStorage.getItem(SS_TAB);
    } catch (e) { /* ignore */ }
    state.symbol = (savedSym && SNAP.stocks[savedSym]) ? savedSym : (wl[0] ? wl[0].symbol : Object.keys(SNAP.stocks)[0]);
    if (savedTab && TAB_IDS.includes(savedTab)) state.tab = savedTab;
    const nBars = (SNAP.stocks[state.symbol].chart.bars || []).length;
    state.chart.size = Math.min(120, nBars || 120);

    $('stockBar').hidden = false;
    renderChrome();
    renderChips();

    document.querySelectorAll('#tabs [data-tab]').forEach((b) => {
      b.addEventListener('click', () => switchTab(b.dataset.tab));
    });
    bindSearch();
    bindChart();
    const refBtn = $('refreshBtn');
    if (refBtn) refBtn.addEventListener('click', reloadPagesSnapshot);

    switchTab(state.tab);
    if (isPagesMode()) tryLiveCryptoRefresh();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
