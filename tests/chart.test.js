/* Item 48: the chart object (js/chart.js createChartView) against a fake lightweight-charts that
   records every call. Runs in Node and in the self-test page (the fake is passed in; nothing
   global is touched). Item 41 (the separate copy ChartDesk-v5): the fake has lightweight-charts 5.3.0's API and only
   that (vendor/lightweight-charts-5.3.0.d.ts): series are made with `chart.addSeries(<Kind>Series, options, paneIndex)`
   (no add<Kind>Series), markers through `createSeriesMarkers(series, markers, options)` (a primitive on the series,
   no series.setMarkers; the markers set are still on `series.markers` for the checks), the watermark through
   `createTextWatermark(chart.panes()[0], options)` (on `chart.watermark`), and a time string must be "YYYY-MM-DD"
   exactly (5.3.0 throws on any other, e.g. "2026-1-5"). The fake models the library behaviours the app depends on
   (measured on 4.2.0; item 41 re-checked them on 5.3.0, see its log entry):
   - setVisibleLogicalRange and fitContent only queue a range change, applied at that chart's next
     frame; a later call replaces an earlier one (last call wins); getVisibleLogicalRange reads the
     range already applied (fix round 1: the old fake applied at once and hid a clobber);
   - every change asks for one frame per chart, on the chart's first change since its last frame,
     so which chart draws first depends on which one was touched first;
   - a chart's first non-empty setData picks its own visible range and fires the range event
     synchronously (section 2, pitfall 3, in its harshest form);
   - the range event fires only when the applied range changes; a user zoom or pan
     (chart.userRange, a test hook) is applied at once, as wheel and drag are;
   - fitContent = all bars plus the 4-bar right offset;
   - series draw in creation order (chart.series is that order);
   - #17 fix round 2, the crosshair: a chart whose crosshair is up (chart.hover(i), a test hook for
     the mouse resting on bar index i, or a mirrored position from setCrosshairPosition) fires its
     crosshairMove handlers SYNCHRONOUSLY from inside every setData/update of any of its series,
     with the time now at that index (the library's updateCrosshair); setCrosshairPosition fires
     nothing and throws "Value is null" when the series holds no value (ensureNotNull of the price
     scale's first value) or the chart has no time points; clearCrosshairPosition takes it down;
   - final audit A8 fix round 1, opt-in (`fakeLwc({ priceModel: true })`): the auto-scale range and the crosshair's saved
     pixel (see `pm` in createChart). Without it prices are pixels, as before;
   - item 41 fix round 1, two 5.3.0 behaviours read in its vendored build: the markers plugin keeps each marker as an index
     among the chart's time points, worked out when it is given the markers and when its own series' data changes (at
     the next frame), never when another series moves the time points (`createSeriesMarkers`: `idx`, `drawnAt()`;
     `chart.timePoints()` / `timeIndex(t)`); and a resize applied with autoSize off writes px on the library's own
     container (`chart.chartElement().style`), which nothing but the app puts back to 100%. */
import { createChartView, themeOptions, mainSeriesSpec, overlayKeys, pointFor, volumeData, paneData, histData, IND_DEFS, lastPriceColor,
         createCrossMirror, crossLook, crossDash }
  from "../js/chart.js";
import { axisText } from "../js/price-lines.js";
import { pal, APP_CSS, TOKENS_CSS } from "./css-tokens.js";            // item 42: the palettes of css/tokens.css; #41 fix round 1: the stylesheets
import { THEME_IDS, SCHEME_IDS } from "../js/theme.js";
import { mergeLive } from "../js/candles.js";
import { smaOf, emaOf, bbOf, vwapOf, rsiOf, macdOf } from "../js/indicators.js";

const clone = o => JSON.parse(JSON.stringify(o));
function merge(dst, src){
  for(const [k, v] of Object.entries(src)){
    if(v && typeof v === "object" && !Array.isArray(v)){ if(!dst[k] || typeof dst[k] !== "object") dst[k] = {}; merge(dst[k], v); }
    else dst[k] = v;
  }
  return dst;
}

/** A recording lightweight-charts stand-in. `raf` is the frame source the charts draw on; pass
    the same one to createChartView so view and charts share one frame order (frames() below). */
export function fakeLwc({ raf = frames(), priceModel = false } = {}){
  const charts = [];
  const LineStyle = { Solid:0, Dotted:1, Dashed:2, LargeDashed:3, SparseDotted:4 };
  function createChart(el, opts){
    let range = null;              // the applied visible logical range
    let queued = null;             // a queued range change: {from, to} | "fit" | null
    let framed = false;            // this chart's next frame is already requested
    const subs = { range: new Set(), cross: new Set(), click: new Set() };
    /* Item 41 part 2: 5.3.0's panes. A chart starts with pane 0; addSeries(def, options, i) with i = the number of panes
       makes one; a pane left with no series is removed (unless setPreserveEmptyPane(true)), the panes under it moving up
       one index; each pane has its own price scales (chart.priceScale(id, i) / pane.priceScale(id)) and stretch factor,
       its height laid out by the stretch factors over `chart.height` (a test hook; 0: none) without the 1 px separators
       and the time axis (`chart.axisH`), the last pane taking what rounding left (5.3.0's layout). */
    const paneList = [];
    const scaleOf = (pane, id) => pane.scales[id] || (pane.scales[id] = { options: {}, applyOptions(o){ merge(this.options, o); touch(); } });
    const scales = new Proxy({}, { get: (o, id) => paneList[0]?.scales[id] });       // pane 0's (the auto-scale model below)
    const fire = () => { for(const f of [...subs.range]) f(range && { ...range }); };
    const applyRange = r => {
      const same = (!range && !r) || (range && r && range.from === r.from && range.to === r.to);
      range = r && { from: r.from, to: r.to };
      if(!same) fire();
    };
    /* Final audit A8 fix round 1 (`priceModel`, opt-in): 4.2's auto-scale and the crosshair's saved pixel. A chart has
       one price range over the values of its right-scale series (`pm`), marked stale by a series' setData / update only
       while that scale auto-scales (4.2's recalculatePriceScale; a scale's applyOptions does not mark it), fitted again
       when a conversion needs it while stale (4.2's _makeSureItIsValid) and at each of its frames while it auto-scales
       (its paint); price <-> y over 0..100 px. A crosshair keeps its pixel: setCrosshairPosition converts the price on
       the range of that moment, and a re-run (fireCross) reads the price back from that pixel. */
    const pm = { lo: 0, hi: 1, stale: true, fits: 0 };
    const autoOn = () => scales.right?.options?.autoScale !== false;
    const markStale = () => { if(priceModel && autoOn()) pm.stale = true; };      // item 41 part 2: pane 0's series only (callers check)
    const refit = () => {
      if(!pm.stale) return;
      pm.stale = false; pm.fits++;
      let lo = Infinity, hi = -Infinity;
      for(const s of chart.series){
        if((s.options.priceScaleId ?? "right") !== "right" || s.pane !== paneList[0]) continue;     // item 41 part 2: pane 0's scale
        for(const p of s.data) for(const v of [p.value, p.high, p.low]) if(Number.isFinite(v)){ if(v < lo) lo = v; if(v > hi) hi = v; }
      }
      if(hi >= lo){ pm.lo = lo; pm.hi = hi > lo ? hi : lo + 1; }
    };
    const toY = p => { refit(); return 100 * (pm.hi - p) / (pm.hi - pm.lo); };
    const toP = y => { refit(); return pm.hi - y * (pm.hi - pm.lo) / 100; };
    // any change asks for this chart's next frame, once; the frame applies the queued range
    const touch = () => {
      if(framed) return;
      framed = true;
      raf(() => {
        framed = false;
        if(chart.removed) return;
        const q = queued; queued = null;
        if(q) applyRange(q === "fit" ? (chart.bars() ? { from: 0, to: chart.bars() - 1 + 4 } : null) : q);
        if(priceModel && autoOn()){ pm.stale = true; refit(); }
        // item 41 fix round 1: the paint's updateAllViews: a markers plugin whose own series' data changed re-indexes now
        for(const s of chart.series) for(const p of s.primitives) if(p.markersPlugin && p.dirty) p.reindex();
      });
    };
    // the crosshair: null, or {index, synthetic} (the bar index it is on); `mirrored` records the
    // last setCrosshairPosition ({price, time}) while it stands
    const times = () => chart.series.reduce((best, s) => s.data.length > best.length ? s.data : best, []);
    const fireCross = () => {
      const t = times()[chart.cross.index]?.time;
      if(priceModel) refit();                           // 4.2: the price at the saved pixel, on a fitted range
      // item 41 part 2: the event names the pane the crosshair is in (5.x's paneIndex)
      for(const f of [...subs.cross]) f({ time: t, point: { x: chart.cross.index, y: chart.cross.y ?? 10 }, paneIndex: chart.cross.pane ?? 0 });
    };
    const hasValue = d => d.some(p => "value" in p || "close" in p);
    const box = { className: "tv-lightweight-charts", style: { width: "100%", height: "100%" } };
    const chart = {
      el, options: clone(opts), applied: [], series: [], removed: false, subs, fits: 0, rangeSets: 0,
      cross: null, mirrored: null,
      // item 41 part 2: test hooks of the panes' layout (the chart's height, its time axis) and what was asked of them
      height: 0, axisH: 0, stretchSets: 0, moves: 0, panesRemoved: 0,
      timeScale: () => ts,
      priceScale(id, i = 0){ const p = paneList[i]; if(!p) throw new Error(`priceScale: no pane ${i}`); return scaleOf(p, id); },
      applyOptions(o){ this.applied.push(clone(o)); merge(this.options, o); touch(); },
      removeSeries(s){ if(!this.series.includes(s)) throw new Error("removeSeries: not on this chart");
        if(s.primitives && s.primitives.length) this.removedWithPrimitive = true;     // item 19: the app detaches first
        this.series = this.series.filter(x => x !== s); s.removed = true;
        // item 41 part 2: a pane left with no series goes (not the last one, not a preserved one)
        const p = s.pane;
        if(p && !p.preserve && paneList.length > 1 && !this.series.some(x => x.pane === p)){ paneList.splice(paneList.indexOf(p), 1); p.gone = true; this.panesRemoved++; }
        touch(); },
      /** item 41 part 2: 5.x's panes */
      panes: () => paneList.slice(),
      removePane(i){ if(paneList.length === 1) return; const p = paneList[i]; if(!p) throw new Error("removePane: invalid pane index");
        for(const s of this.series.filter(x => x.pane === p)){ s.removed = true; } this.series = this.series.filter(x => x.pane !== p);
        paneList.splice(i, 1); p.gone = true; this.panesRemoved++; touch(); },
      /** item 41 part 2: the heights the library lays the panes out at now (the stretch factors over `height`) */
      paneHeights(){
        const n = paneList.length, room = Math.max(0, this.height - (n - 1) - this.axisH), S = paneList.reduce((s, p) => s + p.stretch, 0);
        if(!(room > 0) || !(S > 0)) return paneList.map(() => 0);
        let used = 0;
        return paneList.map((p, i) => { const h = i === n - 1 ? room - used : Math.max(2, Math.round(p.stretch * room / S)); used += h; return h; });
      },
      subscribeCrosshairMove: f => subs.cross.add(f), unsubscribeCrosshairMove: f => subs.cross.delete(f),
      subscribeClick: f => subs.click.add(f), unsubscribeClick: f => subs.click.delete(f),
      remove(){ if(this.removed) throw new Error("removed twice"); this.removed = true; },
      // item 44: resize(w, h, forceRepaint) is ignored by the library while autoSize is on (4.2.0
      // resize(): `this.autoSizeActive() || ...`); each call is recorded with the autoSize then in force
      resizes: [],
      // item 41 fix round 1: 5.3.0's own container (div.tv-lightweight-charts, chartElement()) starts at 100% x 100% of
      // its host; a resize applied (autoSize off) writes its size in px there, and nothing puts 100% back: with autoSize
      // on, 5.3.0's resize leaves the container alone (4.2.0 wrote it every time), so a px size outlives the resize
      resize(w, h, force){ const applied = this.options.autoSize === false;
        this.resizes.push({ w, h, force: !!force, autoSize: !applied, applied });
        if(applied){ box.style.width = `${Math.floor(w) - Math.floor(w) % 2}px`; box.style.height = `${Math.floor(h) - Math.floor(h) % 2}px`; }
        touch(); },
      chartElement: () => box,
      takeScreenshot: () => ({ width: 100, height: 50 }),
      // item 30 fix round 2: the plot's size (4.2.0 paneSize(): the axes left out); 0 until a test sets it. Item 41 part 2:
      // paneSize(i) of pane i (pane 0: `plot`; another: its pane's `plot`)
      plot: null, paneSize(i = 0){ return (i === 0 ? this.plot : paneList[i]?.plot) || { width: 0, height: 0 }; },
      clearCrosshairPosition(){ this.cross = null; this.mirrored = null; },
      setCrosshairPosition(price, time, s){
        if(!this.series.includes(s)) throw new Error("setCrosshairPosition: series not on this chart");
        if(!hasValue(s.data) || !times().length) throw new Error("Value is null");
        const i = times().findIndex(p => p.time === time);
        this.cross = { index: i < 0 ? times().length - 1 : i, synthetic: true, y: priceModel ? toY(price) : undefined, pane: s.paneIndex };
        this.mirrored = { price, time };
      },
      /** test hook: the mouse moves onto bar index i of this chart (or off it: null), at pixel y (priceModel), in pane
          `pane` (item 41 part 2: the event's paneIndex) */
      hover(i, y = 10, pane = 0){ this.mirrored = null; this.cross = i == null ? null : { index: i, synthetic: false, y, pane };
        if(i == null) for(const f of [...subs.cross]) f({ time: undefined, point: undefined }); else fireCross(); },
      /** test hooks (priceModel): the price the crosshair's label shows (its saved pixel on the range now), the range,
          how many times it was fitted */
      crossPrice(){ return this.cross && priceModel ? toP(this.cross.y) : null; },
      priceRange: () => (refit(), { lo: pm.lo, hi: pm.hi }),
      priceFits: () => pm.fits,
      bars: () => Math.max(0, ...chart.series.map(s => s.data.length)),
      /** item 41 fix round 1: the chart's time points, as the library keeps them: every time any of its series holds
          (whitespace too), in order, once; and a time's index among them (-1: none) */
      timePoints(){
        const all = new Set(); for(const s of chart.series) for(const p of s.data) all.add(p.time);
        return [...all].sort((x, y) => x < y ? -1 : x > y ? 1 : 0);
      },
      timeIndex(t){ return chart.timePoints().indexOf(t); },
      /** test hook: a user wheel zoom or drag pan, applied at once (and the event fired) */
      userRange(r){ applyRange(r); touch(); },
      /** test hook: the range change waiting for this chart's next frame */
      queued: () => queued,
    };
    const ts = {
      subscribeVisibleLogicalRangeChange: f => subs.range.add(f),
      unsubscribeVisibleLogicalRangeChange: f => subs.range.delete(f),
      getVisibleLogicalRange: () => range && { ...range },
      setVisibleLogicalRange(r){ chart.rangeSets++; queued = { from: r.from, to: r.to }; touch(); },
      fitContent(){ chart.fits++; queued = "fit"; touch(); },
      timeToCoordinate: t => t, coordinateToTime: x => x,
      // item 19: logical index -> x of the bar's centre (10 px per bar in the fake); as in 4.2.0, a
      // fractional index answers 0 (its indexToCoordinate checks t % 1 === 0), an empty chart null
      logicalToCoordinate: l => (!chart.bars() ? null : l % 1 === 0 ? l * 10 : 0),
      // item 36: the way back (a double click on an indicator's line): x / 10
      coordinateToLogical: x => (!chart.bars() ? null : x / 10),
      // item 41 part 2: the one time axis' height (a test hook, `chart.axisH`)
      height: () => chart.axisH,
    };
    const add = (kind, pane) => o => {
      const s = {
        // item 36 fix round 1: a function option given at creation (autoscaleInfoProvider) is kept, as the library keeps it
        kind, pane, options: { ...clone(o || {}), ...Object.fromEntries(Object.entries(o || {}).filter(([, v]) => typeof v === "function")) },
        // item 41 part 2: the index of its pane now (it moves when a pane above it goes), and its pane
        get paneIndex(){ return paneList.indexOf(this.pane); },
        getPane(){ return this.pane; },
        data: [], markers: [], lines: [], updates: [], removed: false,
        // item 41 fix round 1: 5.x's subscribeDataChanged (the markers plugin listens to its own series only)
        dataSubs: new Set(),
        subscribeDataChanged(f){ this.dataSubs.add(f); }, unsubscribeDataChanged(f){ this.dataSubs.delete(f); },
        dataChanged(scope){ for(const f of [...this.dataSubs]) f(scope); },
        applyOptions(x){ merge(this.options, x); touch(); },
        setData(d){
          for(const p of d) checkTime(p.time);              // item 41: 5.3.0's "YYYY-MM-DD" rule
          const chartWasEmpty = chart.bars() === 0;
          // record a chart holding "YYYY-MM-DD" and epoch-second times at the same moment
          if(d.length && chart.series.some(o => o !== this && o.data.length && typeof o.data[0].time !== typeof d[0].time)) chart.mixed = true;
          this.data = d.slice();
          this.dataChanged("full");
          if(this.pane === paneList[0]) markStale();
          touch();
          // pitfall 3: a chart's first data picks a default range (the last 80 bars) and says so at once
          if(chartWasEmpty && d.length) applyRange({ from: d.length - 80, to: d.length - 1 + 4 });
          if(chart.cross) fireCross();                  // fix round 2: the crosshair event, synchronously
        },
        // as the library does: the same time replaces the last point, a later time appends (item 49)
        // item 20 fix round 2: a time older than the last point (whitespace counts) throws, as 4.2 and 5.3 do; item 41:
        // 5.3's `historicalUpdate` (the second argument) replaces an older point of that time instead (and throws on a
        // time the series has not)
        // item 41 part 3 fix: as 5.3.0 does (measured in the browser), the point object handed in gets a field of the
        // library's own, `th` (the time it parsed), while the series keeps an object of its own (setData writes nothing)
        // #41 fix round 1 (a checker's finding): 5.3.0's update() also rewrites a "YYYY-MM-DD" `time` of the object handed
        // in into {day, month, year} (its time behaviour's preprocessData, `t.time = un(t.time)` for a string: read in the
        // vendored build), so a D, W or M point the app keeps and hands over would no longer match its bar's time
        update(b, historicalUpdate = false){
          checkTime(b.time);
          const { th, ...own } = b, d = this.data;          // eslint-disable-line no-unused-vars (its own object: the item's fields)
          const mark = () => { b.th = b.time; if(typeof b.time === "string"){ const [y, mo, dd] = b.time.split("-").map(Number); b.time = { day: dd, month: mo, year: y }; } };
          if(d.length && b.time < d[d.length - 1].time){
            const k = historicalUpdate ? d.findIndex(p => p.time === b.time) : -1;
            if(k < 0) throw new Error(`Cannot update oldest data, last time=${d[d.length - 1].time}, new time=${b.time}`);
            this.updates.push(own); this.historical = (this.historical || 0) + 1; d[k] = own; mark(); this.dataChanged("update"); if(this.pane === paneList[0]) markStale(); touch();
            if(chart.cross) fireCross();
            return;
          }
          this.updates.push(own);
          if(d.length && d[d.length - 1].time === b.time) d[d.length - 1] = own; else d.push(own);
          mark(); this.dataChanged("update"); if(this.pane === paneList[0]) markStale(); touch();
          if(chart.cross) fireCross(); },
        createPriceLine(po){ const pl = { options: { ...po }, applyOptions(x){ Object.assign(this.options, x); touch(); } }; this.lines.push(pl); touch(); return pl; },
        removePriceLine(pl){ this.lines = this.lines.filter(x => x !== pl); touch(); },
        priceToCoordinate: p => priceModel ? toY(p) : p, coordinateToPrice: y => priceModel ? toP(y) : y,
        // #41 fix round 1: 5.x's priceFormatter() (its priceFormat: "price" to `precision` decimals, "volume" as 1.23K), a
        // minus as the library writes it (U+2212)
        priceFormatter(){ const pf = this.options.priceFormat || {};
          return { format: x => (x < 0 ? "−" : "") + (pf.type === "volume" ? (Math.abs(x) / 1000).toFixed(2) + "K" : Math.abs(x).toFixed(pf.precision ?? 2)) }; },
        // item 19: series primitives (4.1+ plugin API): attached() gets {chart, series, requestUpdate}
        primitives: [], primitiveUpdates: 0,
        attachPrimitive(p){
          if(this.primitives.includes(p)) throw new Error("attachPrimitive: attached twice");
          this.primitives.push(p);
          p.attached?.({ chart, series: this, requestUpdate: () => { this.primitiveUpdates++; touch(); } });
          touch();
        },
        detachPrimitive(p){
          if(!this.primitives.includes(p)) throw new Error("detachPrimitive: not attached");
          this.primitives = this.primitives.filter(x => x !== p); p.detached?.(); touch();
        },
      };
      chart.series.push(s);
      touch();
      return s;
    };
    // item 41: 5.x's one way to make a series: addSeries(definition, options, paneIndex); a definition is the library's
    // own object (LineSeries ...), never a kind's name. Item 41 part 2: paneIndex = the number of panes makes a pane.
    chart.addSeries = (def, o, paneIndex = 0) => {
      if(!def || !DEFS.includes(def)) throw new Error("addSeries: not a series definition of this library");
      if(!Number.isInteger(paneIndex) || paneIndex < 0 || paneIndex > paneList.length) throw new Error(`addSeries: no pane ${paneIndex}`);
      return add(def.type, paneIndex === paneList.length ? makePane() : paneList[paneIndex])(o);
    };
    /* item 41 part 2: a pane (5.x's IPaneApi, what the app uses of it). The text watermark plugin attaches to pane 0. */
    function makePane(){
      const pane = {
        chart, stretch: 1, preserve: false, plot: null, scales: {}, gone: false,
        paneIndex: () => paneList.indexOf(pane),
        getStretchFactor: () => pane.stretch,
        setStretchFactor(f){ pane.stretch = f; chart.stretchSets++; touch(); },
        getHeight(){ return chart.paneHeights()[paneList.indexOf(pane)] ?? 0; },
        moveTo(i){ const j = paneList.indexOf(pane); if(!(i >= 0 && i < paneList.length)) throw new Error("moveTo: invalid pane index");
          if(i === j) return; paneList.splice(j, 1); paneList.splice(i, 0, pane); chart.moves++; touch(); },
        getSeries: () => chart.series.filter(s => s.pane === pane),
        /** test hook: its series (creation order) */
        get series(){ return chart.series.filter(s => s.pane === pane); },
        getHTMLElement: () => null,
        priceScale: id => scaleOf(pane, id),
        setPreserveEmptyPane(b){ pane.preserve = !!b; }, preserveEmptyPane: () => pane.preserve,
      };
      paneList.push(pane);
      return pane;
    }
    makePane();
    charts.push(chart);
    return chart;
  }
  // item 41: 5.3.0 accepts a time string in exactly this form (its `/^\d\d\d\d-\d\d-\d\d$/`), else throws
  function checkTime(t){
    if(typeof t === "string" && !/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new Error(`Invalid date string=${t}, expected format=yyyy-mm-dd`);
  }
  const def = type => Object.freeze({ type, isBuiltIn: true, defaultOptions: {} });
  const SERIES = { LineSeries: def("Line"), CandlestickSeries: def("Candlestick"), BarSeries: def("Bar"), AreaSeries: def("Area"),
                   BaselineSeries: def("Baseline"), HistogramSeries: def("Histogram") };
  const DEFS = Object.values(SERIES);
  /* item 41: createSeriesMarkers(series, markers, options): a primitive on that series (as 5.x attaches it), whose
     setMarkers / markers / detach the app uses; the markers set are kept on series.markers (the checks read them there).
     The same series gets one plugin from the app (a second would draw its markers twice: recorded, `markerPlugins`).
     Item 41 fix round 1: as 5.3.0's plugin, it turns each marker's time into an index among the chart's time points when
     it is given the markers (setMarkers: at once) and when ITS OWN series' data changes (subscribeDataChanged: marked,
     re-indexed at the chart's next frame, the library's paint), never when another series moves the time points (a
     compare line re-set after the main series); `idx` is what it holds, `drawnAt()` the bar index each marker is drawn
     on (the chart's time points; -1: past them, not drawn). */
  function createSeriesMarkers(series, markers = [], options = {}){
    for(const m of markers) checkTime(m.time);
    let chart = null;
    const onData = () => { api.dirty = true; };
    const api = {
      options: { autoScale: true, zOrder: "normal", ...options }, gone: false, markersPlugin: true,
      idx: [], dirty: true, reindexes: 0,
      reindex(){
        if(!chart) return;
        const at = new Map(chart.timePoints().map((t, i) => [t, i]));
        api.idx = series.markers.map(m => at.get(m.time) ?? -1); api.dirty = false; api.reindexes++;
      },
      drawnAt(){ const pts = chart ? chart.timePoints() : []; return api.idx.map(i => i >= 0 && i < pts.length ? i : -1); },
      setMarkers(m){ if(api.gone) throw new Error("setMarkers: detached"); for(const x of m) checkTime(x.time); series.markers = m; api.sets++; api.reindex(); },
      markers: () => series.markers, sets: 0,
      detach(){ if(api.gone) return; api.gone = true; series.detachPrimitive(api); series.markers = []; },
      attached(p){ chart = p.chart; series.subscribeDataChanged(onData); api.reindex(); },
      detached(){ series.unsubscribeDataChanged(onData); chart = null; },
      getSeries: () => series,
      paneViews: () => [],
    };
    series.markers = markers;
    series.markerPlugins = (series.markerPlugins || 0) + 1;
    series.attachPrimitive(api);
    return api;
  }
  /* item 41: createTextWatermark(pane, options): the chart's `watermark` ({options, applied}); applyOptions merges the
     top level as 5.x does (`lines` is replaced as a whole). */
  function createTextWatermark(pane, options){
    const chart = pane.chart;
    if(chart.watermark && !chart.watermark.detached) throw new Error("createTextWatermark: a second watermark on this pane");
    const wm = chart.watermark = { options: clone(options), applied: [clone(options)], detached: false,
      applyOptions(o){ wm.options = { ...wm.options, ...clone(o) }; wm.applied.push(clone(o)); },
      detach(){ wm.detached = true; }, getPane: () => pane };
    return wm;
  }
  return { charts, raf, lwc: { createChart, LineStyle, CrosshairMode: { Normal: 0, Magnet: 1 },
                              PriceScaleMode: { Normal: 0, Logarithmic: 1, Percentage: 2, IndexedTo100: 3 },
                              LineType: { Simple: 0, WithSteps: 1, Curved: 2 },
                              ...SERIES, createSeriesMarkers, createTextWatermark } };
}

/** Item 41: the text watermark a fake chart shows ({visible, text, color, fontSize, fontFamily, fontStyle, horzAlign,
    vertAlign, applied (how many option sets it was given)}), or null when none was ever made. */
export function watermarkOf(c){
  const w = c && c.watermark;
  if(!w || w.detached) return null;
  const l = (w.options.lines || [])[0] || {};
  return { visible: w.options.visible !== false, text: l.text, color: l.color, fontSize: l.fontSize, fontFamily: l.fontFamily, fontStyle: l.fontStyle,
           horzAlign: w.options.horzAlign, vertAlign: w.options.vertAlign, lines: (w.options.lines || []).length, applied: w.applied.length };
}

/** n daily bars (string times) or intraday bars (epoch numbers). */
export function bars(n, { start = 100, intraday = false } = {}){
  const out = [];
  for(let i = 0; i < n; i++){
    const time = intraday ? 1794000000 + i * 300 : new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
    const o = start + i, c = start + i + (i % 3 === 0 ? -0.5 : 0.7);
    out.push({ time, open: o, high: Math.max(o, c) + 1, low: Math.min(o, c) - 1, close: c, volume: 1000 + i, ts: 1794000000 + i });
  }
  return out;
}
export function model(over = {}){
  return { candles: bars(300), meta: { chartPreviousClose: 99 }, interval: "1d", type: "candles", theme: "dark",
           scaleLog: false, scalePct: false,
           ind: { vol: true, sma20: true, sma50: true, sma200: false, ema9: false, ema21: false, bb: false,
                  vwap: false, rsi: false, macd: false, events: true }, ...over };
}
/** A manual requestAnimationFrame: run(n) runs n frames (a callback requested during a frame runs
    in the next one, as in a browser); flush() runs frames until none is requested, and throws if
    they never stop (an endless range echo between the charts). */
export function frames(){
  let q = [];
  const raf = fn => { q.push(fn); return q.length; };
  raf.run = (n = 1) => { for(let i = 0; i < n; i++){ const now = q; q = []; now.forEach(f => f()); } };
  raf.pending = () => q.length;
  raf.flush = (max = 50) => {
    for(let i = 0; q.length && i < max; i++) raf.run(1);
    if(q.length) throw new Error(`frames still requested after ${max} frames`);
  };
  return raf;
}
const hosts = () => ({ main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } });
function setup(over){
  const raf = frames(), f = fakeLwc({ raf }), m = model(over), h = hosts();
  const calls = { range: 0, cross: [], click: 0 };
  const handlers = { rangeChange(){ calls.range++; }, crosshair(p, key){ calls.cross.push(key); }, click(){ calls.click++; } };
  const v = createChartView({ hosts: h, model: m, handlers, lwc: f.lwc, raf });
  return { f, raf, m, h, v, calls };
}
const live = f => f.charts.filter(c => !c.removed);
const subCount = c => c.subs.range.size + c.subs.cross.size + c.subs.click.size;
const mainOf = f => f.charts[0];
const kindsOf = c => c.series.map(s => s.kind);
/** Item 41 part 2: pane i of fake chart `c` (0: the main pane): {pane, series (its own, in creation order), priceScale(id),
    timeScale() (the chart's one), options (the chart's), chart}, or null when there is no such pane. */
export function paneOf(c, i){
  const p = c && c.panes()[i];
  return p ? { pane: p, get series(){ return p.series; }, priceScale: id => p.priceScale(id), timeScale: () => c.timeScale(), options: c.options, chart: c } : null;
}
/** Item 41 part 2: the series of fake chart `c`'s pane i (creation order). */
export const paneSeries = (c, i) => c.series.filter(s => s.paneIndex === i);
const mainKinds = c => paneSeries(c, 0).map(s => s.kind);

export default function(t){
  t.test("pure: themeOptions never carries a time-scale offset or size option", assert => {
    for(const th of THEME_IDS) for(const sc of SCHEME_IDS){
      const name = th + "/" + sc, p = pal(th, sc), o = themeOptions(p);
      assert.eq(JSON.stringify(Object.keys(o.timeScale)), JSON.stringify(["borderColor"]), name + " timeScale keys");
      assert.ok(!("autoSize" in o) && !("width" in o) && !("height" in o), name + " no size options");
      assert.eq(o.layout.background.color, p.bg, name + " background");
      assert.eq(o.crosshair.vertLine.labelBackgroundColor, p.label, name + " crosshair label");
    }
  });

  t.test("pure: mainSeriesSpec / pointFor / overlayKeys / volumeData", assert => {
    const d = pal("dark"), l = pal("light");
    assert.eq(mainSeriesSpec("candles", d).kind, "Candlestick");
    assert.eq(mainSeriesSpec("bars", d).kind, "Bar");
    assert.eq(mainSeriesSpec("line", d).kind, "Line");
    assert.eq(mainSeriesSpec("area", l).options.topColor, l.area, "area colour follows the theme");
    assert.eq(mainSeriesSpec("baseline", d, 123.5).options.baseValue.price, 123.5);
    // item 42: candles take the scheme; monochrome is hollow up (transparent body, coloured border and wick), filled down
    const mono = pal("dark", "mono"), cm = mainSeriesSpec("candles", mono).options, cg = mainSeriesSpec("candles", d).options;
    assert.eq(cg.upColor, d.up, "green/red: filled up candles"); assert.eq(cg.downColor, d.down);
    assert.eq(cm.upColor, "rgba(0, 0, 0, 0)", "monochrome: hollow up body");
    assert.ok(cm.borderUpColor === mono.up && cm.wickUpColor === mono.up && cm.borderUpColor !== "rgba(0, 0, 0, 0)", "the outline carries the colour");
    assert.eq(cm.downColor, mono.down, "monochrome: filled down");
    const bl = mainSeriesSpec("baseline", pal("light", "blue-orange")).options, lb = pal("light", "blue-orange");
    assert.ok(bl.topLineColor === lb.up && bl.topFillColor1 === lb.baseUpStrong && bl.bottomFillColor2 === lb.baseDnStrong, "baseline fills from the scheme");
    // the MACD histogram is coloured by sign from the palette; whitespace points stay as they are
    const h = histData([{ time: 1 }, { time: 2, value: 0.5 }, { time: 3, value: -0.2 }, { time: 4, value: 0 }], d);
    assert.eq(JSON.stringify(h[0]), '{"time":1}', "warm-up whitespace kept");
    assert.ok(h[1].color === d.histUp && h[2].color === d.histDn && h[3].color === d.histUp, "up / down / zero");
    const c = { time: "2026-11-13", open: 1, high: 3, low: 0.5, close: 2, volume: 9 };
    assert.eq(JSON.stringify(pointFor("bars", c)), JSON.stringify({ time: c.time, open: 1, high: 3, low: 0.5, close: 2 }));
    assert.eq(JSON.stringify(pointFor("area", c)), JSON.stringify({ time: c.time, value: 2 }));
    const ind = { sma50: true, sma20: true, bb: true, vwap: true, rsi: true, vol: true };
    assert.eq(overlayKeys(ind, false).join(), "sma20,sma50,bb", "IND_DEFS order, no VWAP on daily");
    assert.eq(overlayKeys(ind, true).join(), "sma20,sma50,bb,vwap", "VWAP intraday");
    assert.eq(IND_DEFS.findIndex(x => x.key === "sma20") < IND_DEFS.findIndex(x => x.key === "bb"), true);
    const v = volumeData([c, { ...c, close: 0.9 }], true, d);
    assert.eq(v[0].color, d.volUp); assert.eq(v[1].color, d.volDn); assert.eq(v[0].value, 9);
    assert.eq(volumeData([c], false, d).length, 0, "hidden volume: no bars");
  });

  t.test("first data builds the chart once; a new symbol and a new interval reuse it (setData only)", assert => {
    const { f, raf, m, v } = setup();
    assert.eq(f.charts.length, 0, "nothing is built before data");
    v.setData({ prec: 2, range: "fit" });
    assert.eq(f.charts.length, 1, "one chart");
    const c = mainOf(f), seriesBefore = c.series.slice();
    assert.eq(kindsOf(c).join(), "Candlestick,Histogram,Line,Line", "main, volume, SMA 20, SMA 50 in that order");
    assert.eq(c.fits, 0, "a new chart is not fitted before autoSize has its size (pitfall 1)");
    raf.run(2);
    assert.eq(c.fits, 1, "fitted after two frames");
    // another symbol
    m.candles = bars(250, { start: 500 }); v.setData({ prec: 3, range: "fit" });
    assert.eq(f.charts.length, 1, "no new chart for a new symbol");
    assert.eq(c.series.length, seriesBefore.length, "same series");
    assert.ok(c.series.every((s, i) => s === seriesBefore[i]), "the very same series objects");
    assert.eq(c.series[0].data.length, 250, "setData on the existing main series");
    assert.eq(c.series[0].options.priceFormat.precision, 3, "price format updated");
    assert.eq(c.fits, 2, "an existing chart is fitted at once (no frame at the old zoom)");
    raf.run(2);
    assert.eq(c.fits, 3, "and again after two frames");
    // another interval (daily -> intraday: the time kind changes)
    m.interval = "5m"; m.candles = bars(390, { intraday: true });
    v.setData({ prec: 2, range: "fit" });
    assert.eq(f.charts.length, 1, "no new chart for a new interval");
    assert.ok(c.series.every(s => s.data.every(p => typeof p.time === "number")), "every series holds the new time kind");
    assert.ok(!c.mixed, "no moment where one chart held daily and intraday times together");
    assert.eq(c.options.timeScale.timeVisible, true, "time axis shows times on intraday");
    assert.eq(c.series[0].data.length, 390);
  });

  t.test("theme change: applyOptions in place, no build, no series change, range and data untouched", assert => {
    const { f, raf, m, v } = setup({ type: "area", ind: { ...model().ind, rsi: true, macd: true } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    // item 41 part 2: one chart, its panes main + RSI + MACD
    assert.eq(f.charts.length, 1, "one chart");
    const c = mainOf(f);
    assert.eq(c.panes().length, 3, "main + RSI + MACD panes");
    const range = JSON.stringify(c.timeScale().getVisibleLogicalRange()), seriesBefore = c.series.slice(), dataBefore = c.series.map(s => s.data);
    // dark -> midnight: other surfaces, the same up/down colours (item 42 tokens)
    assert.eq(pal("midnight").volUp, pal("dark").volUp, "fixture: Midnight keeps Dark's up/down");
    m.theme = "midnight"; v.applyTheme();
    assert.eq(c.queued(), null, "no range change queued");
    raf.flush();
    assert.eq(f.charts.length, 1, "no chart created");
    assert.eq(c.panes().length, 3, "no pane made or removed");
    const M = pal("midnight");
    assert.eq(JSON.stringify(c.timeScale().getVisibleLogicalRange()), range, "range unchanged");
    assert.ok(c.series.length === seriesBefore.length && c.series.every((s, j) => s === seriesBefore[j]), "same series");
    assert.ok(c.series.every((s, j) => s.data === dataBefore[j]), "no setData (volume and histogram colours equal)");
    assert.eq(c.options.layout.background.color, M.bg, "background");
    assert.eq(c.options.grid.vertLines.color, M.grid, "grid");
    assert.eq(c.options.layout.panes.separatorColor, M.border, "item 41 part 2: the pane separators in the border colour");
    const last = c.applied[c.applied.length - 1];
    assert.ok(!("rightOffset" in last.timeScale) && !("barSpacing" in last.timeScale), "theme options leave the time scale alone");
    assert.eq(paneSeries(c, 0)[0].options.topColor, M.area, "area fill recoloured");
    const rsi = paneSeries(c, 1), macd = paneSeries(c, 2);
    assert.ok(rsi[0].lines.length === 3 && rsi[0].lines.every(l => l.options.color === M.cross), "RSI 70/50/30 guides recoloured (item 36 part 2: 50)");
    // -> gold with blue/orange: every colour follows, the bars that carry their own colour are re-set
    const main = paneSeries(c, 0), volBefore = main[1].data, mainData = main[0].data, histBefore = macd[0].data;
    m.theme = "gold"; m.scheme = "blue-orange"; v.applyTheme(); raf.flush();
    const G = pal("gold", "blue-orange");
    assert.ok(main[1].data !== volBefore && main[1].data.every(p => p.color === G.volUp || p.color === G.volDn), "volume bars re-coloured (the up/down colours differ)");
    assert.ok(main[0].data === mainData, "the main series keeps its data");
    assert.ok(main[0].options.lineColor === G.line && main[0].options.topColor === G.area, "area line and fill in Gold's");
    assert.eq(main.find(s => s.kind === "Line").options.color, G.ind.sma20, "overlay recoloured (SMA 20)");
    assert.eq(rsi[0].options.color, G.ind.rsi, "RSI line recoloured");
    assert.ok(macd[1].options.color === G.ind.macd && macd[2].options.color === G.ind.macdSignal, "MACD lines recoloured");
    assert.ok(macd[0].data !== histBefore && macd[0].data.filter(p => p.value != null).every(p => p.color === (p.value >= 0 ? G.histUp : G.histDn)),
      "MACD histogram re-coloured by sign");
    assert.eq(c.options.layout.background.color, G.bg, "the chart on Gold's background");
    // again the same: nothing per bar is re-set
    const volNow = main[1].data, histNow = macd[0].data;
    v.applyTheme();
    assert.ok(main[1].data === volNow && macd[0].data === histNow, "same palette: no bar re-set");
    assert.eq(f.charts.length, 1, "still no chart created");
  });

  t.test("theme change: indicator lines, price lines, markers and new overlays follow the palette", assert => {
    // the tokens give every theme the same indicator colours, so this view's palette gives Gold its
    // own (opts.palette, one object per theme + scheme as chartPalette does): a missed recolour shows
    const raf = frames(), f = fakeLwc({ raf }), m = model({ ind: { ...model().ind, rsi: true, macd: true } });
    const cache = new Map();
    const P = (th, sc) => { const k = th + "|" + sc;
      if(!cache.has(k)){ const p = pal(th, sc);
        cache.set(k, th === "gold" ? { ...p, ind: Object.fromEntries(Object.keys(p.ind).map((key, i) => [key, `rgb(${i + 1}, 2, 3)`])) } : p); }
      return cache.get(k); };
    const v = createChartView({ hosts: hosts(), model: m, lwc: f.lwc, raf, palette: P });
    v.setEvents(DIVIDEND, UTC_META); v.setPriceLines([150]);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = mainOf(f), rsi = paneOf(main, 1), macd = paneOf(main, 2), D = P("dark");     // item 41 part 2: panes of one chart
    const lineOf = key => paneSeries(main, 0).filter(s => s.kind === "Line").map(s => s.options.color);
    // item 37: a drawn price line is the drawing overlay's (js/drawings.js); the view writes its price on the axis
    main.plot = { width: 500, height: 400 };
    const lab = () => v.axisInfo()?.list.find(l => l.keys.includes("line0"));
    assert.eq(main.series[0].lines.length, 0, "no library price line for a drawing");
    assert.eq(lab()?.back, D.draw, "its axis label in the theme's drawing colour");
    assert.ok(main.series[0].markers.length && main.series[0].markers.every(x => x.color === D.divMark), "dividend markers in --info");
    assert.eq(lineOf().join(), [D.ind.sma20, D.ind.sma50].join(), "overlays in their tokens");
    m.theme = "gold"; v.applyTheme();
    const G = P("gold");
    assert.ok(G.draw !== D.draw && G.divMark !== D.divMark && G.ind.sma20 !== D.ind.sma20, "fixture: Gold differs");
    assert.eq(lab()?.back, G.draw, "its label recoloured");
    assert.ok(main.series[0].markers.every(x => x.color === G.divMark), "markers recoloured");
    assert.eq(lineOf().join(), [G.ind.sma20, G.ind.sma50].join(), "overlays recoloured in place");
    assert.eq(rsi.series[0].options.color, G.ind.rsi, "RSI line recoloured");
    assert.ok(macd.series[1].options.color === G.ind.macd && macd.series[2].options.color === G.ind.macdSignal, "MACD and signal recoloured");
    m.ind = { ...m.ind, ema9: true }; v.syncIndicators();
    assert.ok(main.series.some(s => s.kind === "Line" && s.options.color === G.ind.ema9), "an overlay added later takes the current theme");
    m.scheme = "mono"; v.applyTheme();
    const mono = P("gold", "mono");
    assert.eq(main.series[0].options.upColor, "rgba(0, 0, 0, 0)", "monochrome: hollow up candles");
    assert.eq(main.series[0].options.borderUpColor, mono.up);
    assert.ok(lab()?.back === G.draw, "a scheme leaves the drawing colour");
    v.setPriceLines([{ price: 150, color: "#ff9800" }]);
    assert.eq(lab()?.back, "#ff9800", "item 37: a line of its own colour: its label in that colour");
    v.dispose();
  });

  t.test("item 42 fix round 1: monochrome's hollow up candles keep the last-price label and line, in the last bar's colour", assert => {
    // lightweight-charts 4.2 colours the last-price label and the price line with the last bar's
    // BODY colour unless priceLineColor is set; monochrome's up body is transparent, so an up last
    // bar gave a black label and no line at all
    const up = { open: 1, close: 2 }, down = { open: 2, close: 1 }, flat = { open: 1, close: 1 };
    for(const th of THEME_IDS){
      const mono = pal(th, "mono");
      for(const sc of ["green-red", "blue-orange"]) for(const bar of [up, down])
        assert.eq(lastPriceColor("candles", pal(th, sc), bar), "", `${th}/${sc}: the library's own (the body carries the colour)`);
      assert.eq(lastPriceColor("candles", mono, up), mono.up, `${th}/mono, up bar: the up colour`);
      assert.eq(lastPriceColor("candles", mono, down), mono.down, `${th}/mono, down bar: the down colour`);
      assert.eq(lastPriceColor("candles", mono, flat), mono.up, `${th}/mono: open == close is up, as the library counts it`);
      assert.eq(lastPriceColor("candles", mono, undefined), mono.up, `${th}/mono: no bar yet`);
      for(const ty of ["bars", "line", "area", "baseline"]) assert.eq(lastPriceColor(ty, mono, up), "", `${th}/mono ${ty}: the library's own`);
    }
    // the view: setData, live ticks that turn the last bar, a scheme and a theme change, type swaps
    const { f, raf, m, v } = setup({ scheme: "mono" });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const c = mainOf(f), cs = m.candles, M = pal("dark", "mono"), G = pal("dark", "green-red");
    const lastBar = () => cs[cs.length - 1], plc = () => c.series[0].options.priceLineColor;
    assert.ok(lastBar().open <= lastBar().close, "fixture: the last bar is up");
    assert.eq(c.series[0].options.upColor, "rgba(0, 0, 0, 0)", "fixture: hollow up body");
    assert.eq(plc(), M.up, "label and line in the up colour, not the transparent body");
    let writes = 0;
    const ao = c.series[0].applyOptions;
    c.series[0].applyOptions = function(x){ if("priceLineColor" in x) writes++; return ao.call(this, x); };
    v.tickBars(mergeLive(cs, [{ ...lastBar(), close: lastBar().close + 0.5 }]));
    assert.eq(writes, 0, "still up: nothing written on the tick");
    v.tickBars(mergeLive(cs, [{ ...lastBar(), close: lastBar().open - 1 }]));
    assert.eq(plc(), M.down, "the last bar turned down: the down colour");
    v.tickBars(mergeLive(cs, [{ ...lastBar(), time: "2025-10-28", ts: lastBar().ts + 86400, open: 300, close: 301 }]));
    assert.eq(plc(), M.up, "a new up bar: the up colour again");
    assert.eq(writes, 2, "one write per turn");
    m.scheme = "green-red"; v.applyTheme();
    assert.eq(plc(), "", "green/red: back to the library's own (the body colour)");
    assert.eq(c.series[0].options.upColor, G.candleUpBody, "fixture: a filled up body");
    m.scheme = "mono"; v.applyTheme();
    assert.eq(plc(), M.up, "monochrome again");
    m.theme = "light"; v.applyTheme();
    assert.eq(plc(), pal("light", "mono").up, "Light's own monochrome up colour");
    m.type = "line"; v.setType("line");
    assert.eq(c.series[0].kind, "Line"); assert.ok(!c.series[0].options.priceLineColor, "a line series: the library's own (its line colour)");
    m.type = "candles"; v.setType("candles");
    assert.eq(c.series[0].kind, "Candlestick"); assert.eq(plc(), pal("light", "mono").up, "a new candle series takes it at once");
    // a new load whose last bar is down
    const ds = bars(120); ds[ds.length - 1] = { ...ds[ds.length - 1], close: ds[ds.length - 1].open - 2 };
    m.candles = ds; v.setData({ prec: 2, range: "fit" }); raf.flush();
    assert.eq(plc(), pal("light", "mono").down, "a load ending on a down bar: the down colour");
    v.dispose();
  });

  t.test("chart type: only the main series is swapped, from the bars on screen; range, order, price lines, markers kept", assert => {
    const { f, raf, m, v } = setup({ ind: { ...model().ind, bb: true, rsi: true } });
    v.setEvents(DIVIDEND, UTC_META);
    v.setPriceLines([150, 160]);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const c = mainOf(f);
    c.userRange({ from: 101.25, to: 180.5 }); raf.flush();                  // the user zoomed
    const r = JSON.stringify(c.timeScale().getVisibleLogicalRange());
    const rsiSeries = paneSeries(c, 1);                                      // item 41 part 2: RSI is the chart's pane 1
    const main0 = () => paneSeries(c, 0);
    const markers = main0()[0].markers.length;
    assert.ok(markers > 0, "a dividend marker on the candles");
    const restData = main0().slice(1).map(s => JSON.stringify(s.data));
    m.type = "line"; v.setType("line");
    assert.eq(f.charts.length, 1, "no chart created");
    assert.eq(c.panes().length, 2, "the RSI pane kept");
    assert.eq(mainKinds(c).join(), "Line,Histogram,Line,Line,Line,Line,Line", "new main first, volume and overlays still drawn above it");
    assert.eq(main0()[0].data.length, 300, "the bars on screen");
    assert.eq(JSON.stringify(main0()[0].data[5]), JSON.stringify({ time: m.candles[5].time, value: m.candles[5].close }), "line points");
    assert.eq(v.linePriceInfo().map(l => l.price).join(), "150,160", "item 37: the drawings' axis labels kept (their lines are the overlay's)");
    assert.eq(main0()[0].lines.length, 0, "no library price line for them");
    assert.eq(main0()[0].markers.length, markers, "markers re-applied");
    assert.eq(main0()[0].options.priceFormat.precision, 2, "price format kept");
    assert.ok(main0().slice(1).every((s, i) => s.data.length > 0 && JSON.stringify(s.data) === restData[i]),
      "volume and overlays carry the same data");
    assert.eq(JSON.stringify(c.timeScale().getVisibleLogicalRange()), r, "range identical at once");
    raf.flush();
    assert.eq(JSON.stringify(c.timeScale().getVisibleLogicalRange()), r, "range identical after the deferred frames");
    assert.ok(paneSeries(c, 1).length === rsiSeries.length && paneSeries(c, 1).every((s, i) => s === rsiSeries[i]), "RSI pane untouched");
    assert.ok(!c.removedWithPrimitive, "no series removed with a primitive still on it");
    v.setType("line");
    assert.eq(mainKinds(c).join(), "Line,Histogram,Line,Line,Line,Line,Line", "same type: nothing happens");
  });

  t.test("a sub-pane is a pane of the one chart: its first data leaves the range where it is (pitfall 3 is gone); toggles add / remove only that pane, the panes under it move up", assert => {
    const { f, raf, m, v, calls } = setup();
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const c = mainOf(f);
    c.userRange({ from: 10, to: 60 }); raf.flush();
    const sets = c.rangeSets;
    m.ind = { ...m.ind, rsi: true }; v.syncIndicators();
    assert.eq(f.charts.length, 1, "no chart made for the pane");
    assert.eq(c.panes().length, 2, "RSI pane made");
    assert.eq(c.rangeSets, sets, "no range given back: the pane's data cannot move the one time scale");
    raf.flush();
    assert.eq(JSON.stringify(c.timeScale().getVisibleLogicalRange()), JSON.stringify({ from: 10, to: 60 }), "the range as it was");
    assert.ok(paneSeries(c, 1).length === 1 && paneSeries(c, 1)[0].data.length === 300, "RSI's line in pane 1, a point per bar");
    m.ind = { ...m.ind, macd: true }; v.syncIndicators(); raf.flush();
    assert.eq(c.panes().length, 3, "MACD pane made, RSI kept");
    assert.eq(v.paneKeys().join(), "rsi,macd", "in stacking order");
    assert.eq(c.options.timeScale.visible, true, "the one time axis (under the last pane)");
    const macd = paneSeries(c, 2);
    assert.eq(macd.length, 3, "MACD's histogram, line and signal in pane 2");
    m.ind = { ...m.ind, rsi: false }; v.syncIndicators();
    assert.eq(c.panes().length, 2, "RSI pane removed (its series taken off the chart: the library removes the empty pane)");
    assert.ok(macd.every(s => s.paneIndex === 1), "MACD moved up to pane 1");
    assert.eq(v.paneKeys().join(), "macd");
    assert.eq(subCount(c), 3, "the chart's own subscriptions only (range, crosshair, click): nothing per pane");
    const ovBefore = c.series.slice();
    m.ind = { ...m.ind }; v.syncIndicators();
    assert.ok(c.series.every((s, i) => s === ovBefore[i]), "unchanged indicator set: no series churn");
    raf.flush(); calls.range = 0;
    c.userRange({ from: 0, to: 50 });
    assert.eq(calls.range, 0, "the drawings handler runs a frame later, not inside the range event");
    raf.run(1);
    assert.eq(calls.range, 1, "range change reaches the drawings handler in the next frame");
    raf.flush();
    assert.eq(JSON.stringify(c.timeScale().getVisibleLogicalRange()), JSON.stringify({ from: 0, to: 50 }), "the range as the user left it");
    assert.eq(calls.range, 1, "one range change: nothing echoes it");
  });

  t.test("an overlay change and a new pane in ONE call keep the range (one chart: nothing to put back)", assert => {
    // fix round 1 (4.2: a pane's own chart queued its default range on the main chart through the sync); item 41 part 2:
    // the panes are the chart's, so whatever the change, the range is never touched
    const { f, raf, m, v } = setup();
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const c = mainOf(f);
    const base = { sma20: true, sma50: true, sma200: false, bb: false, rsi: false, macd: false };
    const cases = [["SMA 200 + RSI", { sma200: true, rsi: true }], ["SMA 20 off + MACD", { sma20: false, macd: true }],
                   ["BB + RSI + MACD", { bb: true, rsi: true, macd: true }], ["RSI alone", { rsi: true }]];
    for(const [name, change] of cases){
      m.ind = { ...m.ind, ...base }; v.syncIndicators(); raf.flush();
      c.userRange({ from: 10, to: 60 }); raf.flush();                      // the user zoomed
      const sets = c.rangeSets;
      m.ind = { ...m.ind, ...change }; v.syncIndicators();                  // e.g. item 10's applyRemote
      raf.flush();
      assert.eq(JSON.stringify(c.timeScale().getVisibleLogicalRange()), JSON.stringify({ from: 10, to: 60 }), `${name}: range kept`);
      assert.eq(c.rangeSets, sets, `${name}: no range set`);
    }
    assert.eq(f.charts.length, 1);
    assert.eq(c.panes().length, 2, "RSI pane only, at the end");
  });

  t.test("quiet catch-up keeps an exact range and a dragged price scale; a new view resets the scale", assert => {
    const { f, raf, m, v } = setup();
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const c = mainOf(f);
    c.priceScale("right").applyOptions({ autoScale: false });               // the user dragged the price axis
    m.candles = bars(305);
    v.setData({ prec: 2, range: { from: 120.5, to: 210.5 }, resetScale: false });
    raf.run(1);
    assert.eq(JSON.stringify(c.timeScale().getVisibleLogicalRange()), JSON.stringify({ from: 120.5, to: 210.5 }),
      "range at the chart's next frame (an existing chart does not wait for the double frame)");
    raf.flush();
    assert.eq(JSON.stringify(c.timeScale().getVisibleLogicalRange()), JSON.stringify({ from: 120.5, to: 210.5 }), "range after frames");
    assert.eq(c.priceScale("right").options.autoScale, false, "dragged scale kept");
    m.candles = bars(200, { start: 50 });
    v.setData({ prec: 2, range: "fit" });
    assert.eq(c.priceScale("right").options.autoScale, true, "new view: auto-scale again");
    // a later call cancels a pending deferred range
    m.candles = bars(300);
    v.setData({ prec: 2, range: { from: 1, to: 2 }, resetScale: false });
    v.setData({ prec: 2, range: "fit" });
    raf.flush();
    assert.eq(JSON.stringify(c.timeScale().getVisibleLogicalRange()), JSON.stringify({ from: 0, to: 303 }), "the last request wins");
    v.setData({ prec: 2, range: null, resetScale: false });
    raf.flush();
    assert.eq(JSON.stringify(c.timeScale().getVisibleLogicalRange()), JSON.stringify({ from: 0, to: 303 }), "range null leaves the view");
    assert.eq(f.charts.length, 1);
  });

  t.test("item 27 fix round 2: placement() reports a range placed with new bars once the library shows it (a chart made by that setData: three frames), another placed since, and a window placed while the late apply waits replaces it", assert => {
    const { f, raf, m, v } = setup();
    const J = o => JSON.stringify(o);
    assert.eq(v.placement(), null, "nothing placed yet");
    v.setData({ prec: 2, range: { from: 200, to: 303 } });                     // this setData makes the chart
    const c = mainOf(f), p0 = v.placement();
    assert.ok(p0.current && p0.waiting && p0.at === null, J(p0));
    raf.run(1); assert.eq(v.placement().at, null, "frame 1: the new chart's own range " + J(c.timeScale().getVisibleLogicalRange()));
    raf.run(1); assert.eq(v.placement().at, null, "frame 2: asked of the library"); assert.eq(v.placement().waiting, false);
    raf.run(1); assert.eq(J(v.placement().at), J({ from: 200, to: 303 }), "frame 3: shown");
    // an existing chart: applied at once, shown at its next frame (and again after the late apply)
    v.setData({ prec: 2, range: { from: 100, to: 150 }, resetScale: false });
    const p1 = v.placement(); assert.ok(p1.id !== p0.id && p1.waiting);
    raf.run(1); assert.eq(J(v.placement().at), J({ from: 100, to: 150 }), "the next frame");
    assert.eq(v.placeWindow({ from: 10, to: 60 }), true);                       // a range button while the late apply waits
    const p2 = v.placement(); assert.ok(p2.id !== p1.id && p2.current, "a new placement");
    raf.flush();
    assert.eq(J(c.timeScale().getVisibleLogicalRange()), J({ from: 10, to: 60 }), "the late apply never takes it back");
    assert.eq(J(v.placement().at), J({ from: 10, to: 60 }));
    // nothing waits: placeWindow moves the window as the keys do (no new placement); a prepend places none of its own
    assert.eq(v.placeWindow({ from: 20, to: 70 }), true); raf.flush();
    assert.eq(v.placement().id, p2.id, "no new placement"); assert.eq(J(c.timeScale().getVisibleLogicalRange()), J({ from: 20, to: 70 }));
    v.setData({ prec: 2, range: null, resetScale: false });
    assert.eq(v.placement().current, false, "a setData that leaves the window: the last placement is not current");
  });

  t.test("dispose: every subscription off, every chart removed, later calls and pending frames do nothing", assert => {
    const { f, raf, m, v, calls } = setup({ ind: { ...model().ind, rsi: true, macd: true } });
    v.setData({ prec: 2, range: "fit" });
    assert.eq(f.charts.length, 1, "item 41 part 2: one chart");
    assert.eq(f.charts[0].panes().length, 3, "with three panes");
    assert.ok(f.charts.every(c => subCount(c) > 0), "subscribed");
    v.dispose();
    assert.ok(f.charts.every(c => c.removed), "the chart removed (its panes with it)");
    assert.ok(f.charts.every(c => subCount(c) === 0), "all handlers unsubscribed");
    assert.ok(v.disposed && !v.hasChart() && !v.hasPane("rsi"), "dead");
    assert.eq(v.paneKeys().length, 0, "no pane left");
    const fits = f.charts.map(c => c.fits);
    raf.run(3);
    assert.ok(f.charts.every((c, i) => c.fits === fits[i]), "a pending fit after dispose does nothing");
    calls.range = 0;
    m.theme = "light"; v.applyTheme(); v.setData({ prec: 2 }); v.setType("line"); v.syncIndicators(); v.refreshIndicators();
    v.dispose();
    assert.eq(f.charts.length, 1, "nothing built after dispose");
    assert.eq(calls.range, 0);
  });

  t.test("live tick, crosshair keys (the event's pane), clicks of the main pane only, Import-style type change with a new view", assert => {
    const { f, raf, m, v, calls } = setup({ ind: { ...model().ind, rsi: true, macd: true } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const c = mainOf(f);
    v.updateBar({ ...m.candles[299], close: 999 });
    assert.eq(c.series[0].updates.length, 1, "main series update");
    assert.eq(c.series[1].updates.length, 1, "volume update");
    // item 41 part 2: one chart's crosshair; the event names its pane by index, the handler gets the pane's key
    for(const fn of c.subs.cross) fn({ time: m.candles[3].time, point: { x: 3, y: 5 }, paneIndex: 1 });
    for(const fn of c.subs.cross) fn({ time: m.candles[3].time, point: { x: 3, y: 5 }, paneIndex: 2 });
    for(const fn of c.subs.cross) fn({ time: m.candles[3].time, point: { x: 3, y: 5 }, paneIndex: 0 });
    for(const fn of c.subs.cross) fn({ time: undefined, point: undefined });
    assert.eq(calls.cross.join(), "rsi,macd,main,main", "crosshair handler gets the pane key (main without a pane: the pointer left)");
    for(const fn of c.subs.click) fn({ paneIndex: 0 });
    for(const fn of c.subs.click) fn({ paneIndex: 1 });
    for(const fn of c.subs.click) fn({});
    assert.eq(calls.click, 2, "a click in a sub-pane is no chart click (it was its own chart's, which had none)");
    m.type = "bars"; m.candles = bars(120, { start: 7 });
    v.setData({ prec: 2, range: "fit" });
    assert.eq(f.charts.length, 1, "no chart created");
    assert.eq(mainKinds(c)[0], "Bar", "type taken with the new view");
    assert.eq(paneSeries(c, 0)[0].data.length, 120);
    assert.ok("open" in paneSeries(c, 0)[0].data[0], "bar points");
  });

  t.test("Baseline base level comes from the load on screen: a live tick's meta merge does not move it", assert => {
    // fix round 1: loader refreshLive does Object.assign(state.meta, liveMeta); for a daily chart the
    // live request is 5d, whose chartPreviousClose is a different price
    const { f, raf, m, v } = setup({ type: "baseline", meta: { chartPreviousClose: 272.95 } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const c = mainOf(f);
    const baseOf = () => c.series[0].options.baseValue.price;
    assert.eq(c.series[0].kind, "Baseline");
    assert.eq(baseOf(), 272.95, "base from the load's meta");
    m.meta.chartPreviousClose = 342.37;                                    // a live tick merged its meta
    m.theme = "light"; v.applyTheme();
    assert.eq(baseOf(), 272.95, "theme change only recolours");
    m.type = "candles"; v.setType("candles"); m.type = "baseline"; v.setType("baseline");
    assert.eq(c.series[0].kind, "Baseline");
    assert.eq(baseOf(), 272.95, "a type swap draws what the fresh build drew");
    v.setData({ prec: 2, range: null, resetScale: false });                // a Retry redrawing the bars on screen
    assert.eq(baseOf(), 272.95, "same meta object again: same base");
    m.meta = { chartPreviousClose: 120.5 }; m.candles = bars(200, { start: 110 });
    v.setData({ prec: 2, range: "fit" });                                  // a new load
    assert.eq(baseOf(), 120.5, "a new load's meta sets the base");
    m.type = "line"; v.setType("line"); m.meta.chartPreviousClose = 1; m.type = "baseline"; v.setType("baseline");
    assert.eq(baseOf(), 120.5, "and it is kept from then on");
  });

  t.test("a load that left no bars: type, theme and indicator changes keep the bars on screen", assert => {
    // fix round 1: loader sets state.candles = [] and throws "no bars"; the chart still shows the
    // previous symbol and must stay consistent (not an empty price series under the old overlays).
    // fix round 2: like the real loader, the failed load also replaces the meta and passes its own
    // events (none) before the throw; the markers must stay those of the bars on screen
    const { f, raf, m, v } = setup({ ind: { ...model().ind, bb: true, rsi: true, macd: true } });
    v.setEvents(DIVIDEND, UTC_META);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    // item 41 part 2: the panes are the chart's; RSI is its pane 1, MACD its pane 2 (pane 1 once RSI goes)
    const c = mainOf(f), rsiSeries = paneSeries(c, 1), macdSeries = paneSeries(c, 2);
    const m0 = () => paneSeries(c, 0)[0];
    const lens = list => list.map(s => s.data.length).join();
    const mainBefore = lens(paneSeries(c, 0)), rsiBefore = lens(rsiSeries), macdBefore = lens(macdSeries);
    assert.eq(m0().data.length, 300);
    assert.eq(m0().markers.length, 1, "a dividend marker");
    m.meta = {}; m.candles = []; v.setEvents(null);                         // the failed load (loader "apply", then the throw)
    assert.eq(m0().markers.length, 1, "the failed load's events are not drawn on the bars on screen");
    m.type = "line"; v.setType("line");
    assert.eq(m0().kind, "Line");
    assert.eq(lens(paneSeries(c, 0)), mainBefore, "the new main series has the bars on screen; volume and overlays agree");
    assert.eq(m0().markers.length, 1, "the marker moved with them");
    assert.eq(m0().data[299].value, bars(300)[299].close, "the previous symbol's last close");
    m.ind = { ...m.ind, rsi: false }; v.syncIndicators();
    assert.eq(lens(paneSeries(c, 0)), mainBefore, "indicator toggle: main, volume and overlays still the bars on screen");
    assert.eq(m0().markers.length, 1, "indicator toggle: the marker stays");
    assert.eq(lens(macdSeries), macdBefore, "MACD pane still computed from them");
    assert.ok(macdSeries.every(s => s.paneIndex === 1), "MACD is pane 1 now");
    const macdHist = macdSeries[0].data;
    assert.ok(pal("light").volUp !== pal("dark").volUp, "fixture: Light's volume colours differ (item 42 tokens)");
    m.theme = "light"; v.applyTheme();
    assert.eq(lens(paneSeries(c, 0)), mainBefore, "theme with new volume colours: volume re-set from the bars on screen");
    assert.ok(macdSeries[0].data !== macdHist && lens(macdSeries) === macdBefore, "MACD histogram re-coloured from the bars on screen");
    assert.eq(m0().markers.length, 1, "theme: the marker stays (recoloured)");
    assert.ok(rsiBefore.length > 0 && rsiSeries.every(s => s.removed) && c.panes().length === 2, "RSI pane removed by the toggle");
    m.meta = { chartPreviousClose: 40 }; m.candles = bars(120, { start: 40 }); v.setEvents(null);
    v.setData({ prec: 2, range: "fit" });                                  // the next load works
    assert.eq(m0().data.length, 120, "a successful load replaces them");
    assert.eq(m0().markers.length, 0, "and its own events (none) with them");
  });

  t.test("a failed interval change (no bars, or no answer) keeps the daily chart as drawn: markers, no VWAP, dates only", assert => {
    // fix round 2: the toolbar sets model.interval before the load. The view took daily vs intraday
    // from it at call time, so after a failed 5m load a type swap or indicator toggle treated the
    // daily bars still on screen as intraday (markers cleared, VWAP drawn on them, times on the axis)
    const { f, raf, m, v } = setup({ ind: { ...model().ind, bb: true } });
    const daily = () => {                                                   // a good daily load, VWAP and RSI off
      m.interval = "1d"; m.meta = { chartPreviousClose: 99 }; m.candles = bars(300);
      m.ind = { ...m.ind, vwap: false, rsi: false };
      v.setEvents(DIVIDEND, UTC_META); v.setData({ prec: 2, range: "fit" }); raf.flush();
    };
    const cases = [["no bars", () => { m.meta = {}; m.candles = []; v.setEvents(null); }],
                   ["no answer", () => {}]];                              // a 4xx / network error: nothing replaced
    for(const [name, fail] of cases){
      daily();
      const main = mainOf(f), ms = () => paneSeries(main, 0);              // item 41 part 2: the main pane's series
      const count = ms().length;                                            // main, volume, SMA 20, SMA 50, BB x3
      assert.eq(count, 7, `${name}: daily chart`);
      assert.eq(main.options.timeScale.timeVisible, false, `${name}: daily axis shows dates only`);
      assert.eq(ms()[0].markers.length, 1, `${name}: a dividend marker`);
      m.interval = "5m"; fail();                                            // the 5m load failed
      m.type = m.type === "line" ? "area" : "line"; v.setType(m.type);
      assert.eq(ms()[0].data.length, 300, `${name}: type swap draws the daily bars on screen`);
      assert.eq(typeof ms()[0].data[0].time, "string", `${name}: as dates`);
      assert.eq(ms()[0].markers.length, 1, `${name}: type swap keeps the marker`);
      m.ind = { ...m.ind, vwap: true }; v.syncIndicators();
      assert.eq(ms().length, count, `${name}: no VWAP overlay on the daily bars`);
      assert.eq(ms()[0].markers.length, 1, `${name}: VWAP toggle keeps the marker`);
      m.ind = { ...m.ind, rsi: true }; v.syncIndicators();
      const pane = paneSeries(main, 1);
      assert.ok(pane.length && pane[0].data.length > 0, `${name}: an RSI pane opened on the bars on screen`);
      assert.eq(main.options.timeScale.timeVisible, false, `${name}: the axis still shows dates only`);
      assert.eq(ms().length, count, `${name}: still no VWAP overlay`);
      assert.eq(ms()[0].markers.length, 1, `${name}: still the marker`);
      raf.flush();
      // the 5m load then works: now it is intraday
      m.meta = { chartPreviousClose: 99 }; m.candles = bars(390, { intraday: true }); v.setEvents(null);
      v.setData({ prec: 2, range: "fit" }); raf.flush();
      assert.eq(ms().length, count + 1, `${name}: VWAP drawn on the intraday bars`);
      assert.eq(main.options.timeScale.timeVisible, true, `${name}: times on the intraday axis`);
      assert.eq(ms()[0].markers.length, 0, `${name}: no markers on intraday`);
      assert.ok(!main.mixed, `${name}: no chart held both time kinds`);
    }
    daily();
    assert.eq(paneSeries(mainOf(f), 0).length, 7, "back on daily: VWAP gone");
    assert.eq(paneSeries(mainOf(f), 0)[0].markers.length, 1, "and the marker back");
    assert.eq(f.charts.length, 1, "one chart throughout");
    assert.eq(mainOf(f).panes().length, 1, "each RSI pane removed by the next daily load (RSI off)");
  });

  t.test("item 49: a live tick is update() on every series plus an O(1) indicator tail: no setData, equal to a full recompute", assert => {
    const all = { vol: true, sma20: true, sma50: true, sma200: true, ema9: true, ema21: true, bb: true, vwap: true,
                  rsi: true, macd: true, events: true };
    const { f, raf, m, v } = setup({ interval: "5m", candles: bars(400, { intraday: true }), ind: all });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const series = f.charts.flatMap(c => c.series), dataBefore = series.map(s => s.data);
    assert.eq(series.length, 1 + 1 + 6 + 3 + 1 + 3, "main, volume, 5 averages + VWAP + BB x3 overlays, RSI, MACD x3");
    const cs = m.candles, last = cs[cs.length - 1];
    const t1 = { ...last, close: last.close + 1.5, high: Math.max(last.high, last.close + 1.5), volume: last.volume + 10 };
    const t2 = { time: t1.time + 300, ts: t1.ts + 300, open: t1.close, high: t1.close + 0.2, low: t1.close - 0.5, close: t1.close - 0.4, volume: 50 };
    const t3 = { ...t2, time: t2.time + 300, ts: t2.ts + 300, close: t2.close + 0.1 };
    const applied = mergeLive(cs, [t1, t2, t3]);
    assert.eq(applied.length, 3);
    v.tickBars(applied);
    assert.ok(series.every((s, i) => s.data === dataBefore[i]), "no series got setData");
    assert.ok(series.every(s => s.updates.length === 3), "every series got exactly one update() per applied bar");
    const c = mainOf(f), cs0 = () => paneSeries(c, 0);       // item 41 part 2: the main pane's series
    assert.eq(cs0()[0].data.length, 402, "main series: last bar replaced, two appended");
    assert.eq(cs0()[0].data[401].close, t3.close);
    const ic = v.indCache(), tol = 1e-9;
    const same = (got, want, label) => {
      assert.eq(got.length, want.length, label + " length");
      want.forEach((p, i) => { if(got[i].time !== p.time || Math.abs(got[i].value - p.value) > tol) assert.near(got[i].value, p.value, tol, `${label}[${i}]`); });
    };
    same(ic.sma20, smaOf(cs, 20), "sma20"); same(ic.sma50, smaOf(cs, 50), "sma50"); same(ic.sma200, smaOf(cs, 200), "sma200");
    same(ic.ema9, emaOf(cs, 9), "ema9"); same(ic.ema21, emaOf(cs, 21), "ema21"); same(ic.vwap, vwapOf(cs), "vwap");
    const bb = bbOf(cs); same(ic.bb.up, bb.up, "bb.up"); same(ic.bb.mid, bb.mid, "bb.mid"); same(ic.bb.lo, bb.lo, "bb.lo");
    same(ic.rsi, rsiOf(cs), "rsi");
    const md = macdOf(cs); same(ic.macd.line, md.line, "macd.line"); same(ic.macd.signal, md.signal, "macd.signal"); same(ic.macd.hist, md.hist, "macd.hist");
    // what the series show equals the recompute too (the update() points landed on the right bars)
    same(cs0().find((s, i) => i >= 2 && s.data.length === smaOf(cs, 200).length).data, smaOf(cs, 200), "SMA 200 series");
    // a type swap after the ticks re-adds the volume series from the ticked volume data
    m.type = "line"; v.setType("line");
    assert.eq(cs0()[1].kind, "Histogram"); assert.eq(cs0()[1].data.length, 402, "volume re-added with the ticked bars");
    assert.eq(cs0()[1].data[401].value, t3.volume);
    // the fallbacks: a tracker that cannot take the bar, or bars that are not the ones on screen
    delete v.trackers().sma20;
    const t4 = { ...t3, close: t3.close + 1 }; cs[cs.length - 1] = t4;
    const sma20Series = cs0()[2], dataSma = sma20Series.data;
    v.tickBars([t4]);
    assert.ok(sma20Series.data !== dataSma, "full recompute (setData) when a tracker is missing");
    same(v.indCache().sma20, smaOf(cs, 20), "sma20 after the fallback");
    assert.ok(v.trackers().sma20, "trackers rebuilt");
    m.candles = cs.slice();
    const before2 = cs0()[2].data;
    v.tickBars([t4]);
    assert.ok(cs0()[2].data !== before2, "model.candles replaced behind the view's back: full recompute");
  });

  t.test("item 49 / 16: a new bar re-places the markers (an earnings date it now holds gets its E); a changed last bar, or a new bar that changes nothing, sets none", assert => {
    // the last of bars(300) is 2025-10-27; an earnings date on 2025-10-28 (after the close) that
    // has passed by the clock's now but has no results yet is an "E" once its bar exists
    const raf = frames(), f = fakeLwc({ raf }), m = model({ meta: { chartPreviousClose: 99, symbol: "TEST", ...UTC_META } });
    m.ind = { ...m.ind, earnings: true };
    const NOW = Date.UTC(2025, 9, 29, 12) / 1000;
    const v = createChartView({ hosts: hosts(), model: m, lwc: f.lwc, raf, now: () => NOW * 1000 });
    v.setEvents(DIVIDEND, UTC_META);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    v.setEarnings("test", { past: [], next: { kind: "next", ts: Date.UTC(2025, 9, 28, 21, 30) / 1000, estimated: false }, divRate: null });
    const c = mainOf(f), cs = m.candles, mk = c.series[0].markers;
    assert.eq(mk.map(x => x.text).join(), "D", "the dividend; the earnings date is after the last bar (and past now: no line)");
    assert.eq(v.markInfo().future, null);
    const last = cs[cs.length - 1];
    v.tickBars(mergeLive(cs, [{ ...last, close: last.close + 1 }]));
    assert.ok(c.series[0].markers === mk, "same bar: markers untouched");
    const next = { ...last, time: "2025-10-28", ts: last.ts + 86400 };
    v.tickBars(mergeLive(cs, [next]));
    const mk2 = c.series[0].markers;
    assert.ok(mk2 !== mk && mk2.map(x => x.text).join() === "D,E", "a new bar: re-placed, its earnings date drawn on it");
    assert.eq(mk2[1].time, "2025-10-28"); assert.eq(mk2[1].color, pal("dark").earnMark, "no results yet: neutral");
    v.tickBars(mergeLive(cs, [{ ...next, time: "2025-10-29", ts: next.ts + 86400 }]));
    assert.ok(c.series[0].markers === mk2, "another new bar that changes no marker: setMarkers not called");
  });

  t.test("item 41 fix round 1: the markers stay on their own bars when a view change moves the time points with a compare line on (D -> W, BTC-USD -> SPY, an older start dropped): 5.3.0's plugin indexes them only when handed them or when its own series changes", assert => {
    const { f, raf, m, v } = setup({ symbol: "SPY", meta: { symbol: "SPY", chartPreviousClose: 99, ...UTC_META } });
    const day = (y, mo, d) => Date.UTC(y, mo - 1, d) / 1000;
    const DIVS = { dividends: Object.fromEntries([day(2025, 3, 21), day(2025, 6, 20), day(2025, 9, 19), day(2025, 10, 17)].map((t, i) => ["d" + i, { date: t, amount: 1 }])) };
    const weekday = b => ![0, 6].includes(new Date(b.time + "T00:00:00Z").getUTCDay());
    const all = bars(300), weekdays = all.filter(weekday);
    let c = null;
    const plugin = () => c.series[0].primitives.find(p => p.markersPlugin);
    // every marker drawn on its own bar: the plugin's index of it (what 5.3.0 draws by) is that bar's index in the bars on screen
    const onBars = what => {
      c = mainOf(f);
      const mk = c.series[0].markers, p = plugin(), want = mk.map(x => m.candles.findIndex(b => b.time === x.time));
      assert.ok(mk.length >= 2 && want.every(i => i >= 0), `${what}: markers on bars (${mk.length})`);
      assert.eq(c.timePoints().length, m.candles.length, `${what}: the chart's time points are the bars on screen`);
      assert.eq(p.idx.join(), want.join(), `${what}: the plugin's indexes are the bars' own`);
      raf.flush();
      assert.eq(p.drawnAt().join(), want.join(), `${what}: and after the next frames`);
    };
    const qqq = list => v.setCompares([{ sym: "QQQ", ci: 0, bars: list.map(b => ({ ...b, close: b.close / 2 })), interval: "1d", asOf: 0, last: null }]);
    // 1. SPY D with QQQ compared, then W (the compare's daily bars are not drawn on weekly ones: its line empties after
    // the markers are placed, taking the daily-only dates out of the time points)
    m.candles = weekdays; v.setEvents(DIVS, m.meta); v.setData({ prec: 2, range: "fit" }); qqq(weekdays); raf.flush();
    onBars("SPY D");
    m.interval = "1wk"; m.candles = weekdays.filter(b => new Date(b.time + "T00:00:00Z").getUTCDay() === 1);
    v.setEvents(DIVS, m.meta); v.setData({ prec: 2, range: "fit" });
    onBars("D -> W with a compare on");
    m.interval = "1d"; m.candles = weekdays; v.setEvents(DIVS, m.meta); v.setData({ prec: 2, range: "fit" }); qqq(weekdays);
    onBars("W -> D");
    // 2. BTC-USD (every day of the week) with QQQ compared, then SPY (weekdays): the weekends go after the markers are placed
    m.symbol = "BTC-USD"; m.meta = { symbol: "BTC-USD", chartPreviousClose: 99, ...UTC_META }; m.candles = all;
    v.setEvents(DIVS, m.meta); v.setData({ prec: 2, range: "fit" }); qqq(weekdays); raf.flush();
    onBars("BTC-USD D");
    m.symbol = "SPY"; m.meta = { symbol: "SPY", chartPreviousClose: 99, ...UTC_META }; m.candles = weekdays;
    v.setEvents({ dividends: { ...DIVS.dividends, e: { date: day(2025, 2, 7), amount: 1 } } }, m.meta); v.setData({ prec: 2, range: "fit" });
    onBars("BTC-USD -> SPY with a compare on");
    // 3. the same view again with its oldest bars dropped (a slid window), the markers unchanged: handed in again at the end
    const sets = plugin().sets;
    m.candles = weekdays.slice(20); v.setData({ prec: 2, range: "fit" });
    assert.eq(plugin().sets, sets + 1, "the unchanged list handed in once more, when every series holds the bars");
    onBars("an older start dropped");
    // a theme or an indicator outside a load sends nothing more (no data change of the main series)
    const s2 = plugin().sets; m.ind = { ...m.ind, sma20: false }; v.syncIndicators(); assert.eq(plugin().sets, s2, "an indicator off: not handed in again");
    v.dispose();
  });

  t.test("sub-panes hold one point per bar on screen (whitespace while warming up): every series of the one chart is on the bars' indexes", assert => {
    // Pre-existing until #17 fix round 1: the RSI/MACD series started at their first value, so a
    // pane's logical index 0 was bar 14 (RSI) / 25 (MACD) and the pane sat that many bars left of
    // the main chart, with the time axis under it (the bottom pane's) showing the wrong dates.
    const pts = [{ time: "2025-01-03", value: 1 }, { time: "2025-01-04", value: 2 }];
    const cs = bars(4);
    const pd = paneData(cs, pts);
    assert.eq(JSON.stringify(pd), JSON.stringify([{ time: "2025-01-01" }, { time: "2025-01-02" }, pts[0], pts[1]]), "paneData: whitespace, then the points");
    assert.ok(pd[2] === pts[0], "the points themselves, not copies");
    assert.eq(JSON.stringify(paneData(cs, [])), JSON.stringify(cs.map(b => ({ time: b.time }))), "no value yet: all whitespace");
    assert.eq(paneData([], []).length, 0);

    const { f, raf, m, v } = setup({ ind: { ...model().ind, rsi: true, macd: true } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = mainOf(f), rsi = paneOf(main, 1), macd = paneOf(main, 2);      // item 41 part 2: panes of one chart
    const times = s => s.data.map(p => p.time).join();
    const mainTimes = times(paneSeries(main, 0)[0]);
    const pSeries = [["RSI", rsi.series[0], 14, v.values("rsi")], ["MACD hist", macd.series[0], 25, v.values("macd").hist],
                        ["MACD line", macd.series[1], 25, v.values("macd").line], ["MACD signal", macd.series[2], 25, v.values("macd").signal]];
    for(const [name, s, warm, vals] of pSeries){
      assert.eq(times(s), mainTimes, `${name}: the main chart's bars, in order (pane logical index = main logical index)`);
      assert.ok(s.data.slice(0, warm).every(p => !("value" in p)), `${name}: bars 0..${warm - 1} are whitespace`);
      assert.near(s.data[warm].value, vals[warm], 1e-12, `${name}: bar ${warm} is the first value, at its own bar`);
      assert.near(s.data[299].value, vals[299], 1e-12, `${name}: the last bar's value`);
    }
    assert.eq(rsi.series[0].data.length, paneSeries(main, 0)[0].data.length, "same number of points as the main series");
    // a live tick: an appended bar lands at the same index on every pane
    const last = m.candles[299], next = { ...last, time: "2025-10-28", ts: last.ts + 86400, close: last.close + 1 };
    v.tickBars(mergeLive(m.candles, [next]));
    for(const [name, s] of pSeries) assert.eq(times(s), times(paneSeries(main, 0)[0]), `${name}: still the main chart's bars after a tick`);

    // a short history: the bars still in the warm-up are whitespace, at setData and on a tick
    const short = setup({ candles: bars(10), ind: { ...model().ind, rsi: true, macd: true } });
    short.v.setData({ prec: 2, range: "fit" }); short.raf.flush();
    const sc = mainOf(short.f), [sm, sr, sd] = [paneOf(sc, 0), paneOf(sc, 1), paneOf(sc, 2)];
    assert.eq(sr.series[0].data.length, 10, "RSI: 10 whitespace points"); assert.eq(sd.series[1].data.length, 10, "MACD: 10");
    const l10 = short.m.candles[9];
    short.v.tickBars(mergeLive(short.m.candles, [{ ...l10, time: "2025-01-11", ts: l10.ts + 86400 }]));
    assert.eq(times(sr.series[0]), times(sm.series[0]), "RSI pane takes the appended warm-up bar");
    for(const s of sd.series) assert.eq(times(s), times(sm.series[0]), "every MACD series too");
    short.v.tickBars(mergeLive(short.m.candles, [{ ...l10, time: "2025-01-11", ts: l10.ts + 86400, close: 1 }]));
    assert.eq(sr.series[0].data.length, 11, "a replaced warm-up bar adds nothing");
    // item 25 fix round 1: never whitespace alone (4.2 counts a chart's base index from its last value: the pane sat a bar off
    // the main chart, the time axis with it): a placeholder at the last bar, not drawn, and no value for the legend
    const valued = s => s.data.map((p, i) => "value" in p ? i : null).filter(i => i != null).join();
    assert.eq(valued(sr.series[0]), "9,10", "the placeholder moves on with the bars"); assert.eq(valued(sd.series[1]), "9,10"); assert.eq(valued(sd.series[0]) + valued(sd.series[2]), "");
    assert.ok(sr.series[0].options.visible === false && sd.series.every(s => s.options.visible === false), "nothing of it is drawn");
    assert.eq(short.v.values("rsi").filter(x => x != null).length + short.v.values("macd").line.filter(x => x != null).length, 0, "no value yet");
    const more = n => { const l = short.m.candles.at(-1); short.v.tickBars(mergeLive(short.m.candles, [{ ...l, time: `2025-01-${n}`, ts: l.ts + 86400, close: l.close + 1 }])); };
    for(let n = 12; n <= 14; n++) more(n);
    assert.eq(valued(sr.series[0]), "9,10,11,12,13"); more(15);
    assert.eq(valued(sr.series[0]), "14", "its first value: the placeholders are gone"); assert.near(sr.series[0].data[14].value, short.v.values("rsi")[14], 1e-12); assert.eq(sr.series[0].options.visible, true, "and it is drawn");
    assert.eq(sd.series[1].options.visible, false, "MACD still waits"); assert.eq(times(sr.series[0]), times(sm.series[0])); assert.eq(times(sd.series[1]), times(sm.series[0]));
    for(let n = 16; n <= 26; n++) more(n);
    assert.eq(valued(sd.series[1]), "25"); assert.ok(sd.series.every(s => s.options.visible === true)); for(const s of [...sr.series, ...sd.series]) assert.eq(times(s), times(sm.series[0]));
    more(27); assert.eq(valued(sd.series[1]), "25,26"); assert.eq(valued(sr.series[0]), Array.from({ length: 13 }, (_, i) => i + 14).join());
    // hidden by the legend's eye, it stays hidden with its first value; fewer bars again: the placeholder again
    short.m.indHidden = { rsi: true }; short.v.applyHidden(); assert.eq(sr.series[0].options.visible, false);
    short.m.candles = bars(12); short.v.setData({ prec: 2, range: "fit" }); short.raf.flush(); assert.eq(valued(sr.series[0]), "11"); assert.eq(sd.series[1].options.visible, false);
    short.m.candles = bars(60); short.v.setData({ prec: 2, range: "fit" }); short.raf.flush(); assert.eq(sr.series[0].options.visible, false, "the eye's"); assert.ok(sd.series.every(s => s.options.visible === true)); short.m.indHidden = {}; short.v.applyHidden(); assert.eq(sr.series[0].options.visible, true);
  });

  t.test("#17 fix round 2: a crosshair event fired inside setData (pointer on the chart) cannot break a data change; it is handed on once the change is done", assert => {
    // Pre-existing since the original app: lightweight-charts fires crosshairMove synchronously from setData/update of a chart
    // whose crosshair is up. On a daily <-> intraday change the panes are emptied first; 4.2's separate pane charts were then
    // mirrored from the old values ("Value is null" out of setData). Item 41 part 2: one chart, nothing mirrored, but the
    // event still comes from inside the change, when the trackers are another bars': it is held and handed on once, after.
    const raf = frames(), f = fakeLwc({ raf }), m = model({ ind: { ...model().ind, rsi: true, macd: true } });
    const got = [];
    let v = null;
    // what legend.js onCrosshair reads of an event: its bar (by time) and the values of that bar
    const handlers = { crosshair(p, key){ const i = p.time == null ? -1 : v.indexOfTime(p.time);
      got.push([key, p.time, i >= 0 ? v.values("rsi")?.[i] ?? null : null, v.values("rsi")?.length ?? 0, v.barCount()]); } };
    v = createChartView({ hosts: hosts(), model: m, handlers, lwc: f.lwc, raf });
    v.setPriceLines([150]);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const [main] = f.charts;
    assert.eq(f.charts.length, 1, "item 41 part 2: one chart");
    main.hover(150);                                                       // the pointer rests on bar 150 of the main pane
    assert.eq(got.at(-1)[0], "main"); assert.eq(main.mirrored, null, "nothing set by code: the library draws the crosshair through every pane");
    const filled = () => [0, 1, 2].map(i => paneSeries(main, i).map(s => s.data.length).join("/")).join(" ");
    const complete = (n, name) => {
      // main: candles, volume, SMA 20 and SMA 50 (values only); the panes one point per bar (paneData)
      assert.eq(filled(), `${n}/${n}/${n - 19}/${n - 49} ${n} ${n}/${n}/${n}`, `${name}: every series of every pane has the new bars`);
      assert.eq(v.values("rsi").length, n, `${name}: RSI computed on the new bars`); assert.eq(v.values("macd").line.length, n);
      assert.eq(v.barCount(), n);
    };
    const handedOnce = (name, key, i) => {
      assert.eq(got.length, 1, `${name}: one event handed on, after the change`);
      assert.eq(got[0][0], key, `${name}: the pane the pointer is on`); assert.eq(got[0][1], m.candles[i].time, `${name}: at the new bar under the pointer`);
      assert.eq(got[0][3], v.barCount(), `${name}: read when the trackers are the new bars'`);
      assert.near(got[0][2], v.values("rsi")[i], 1e-12, `${name}: the new bars' value`);
    };

    // daily -> intraday with the pointer still there (the 5m answer arrives while the user hovers)
    let fits = main.fits;
    m.interval = "5m"; m.candles = bars(390, { intraday: true }); m.meta = { chartPreviousClose: 99 };
    got.length = 0;
    v.setData({ prec: 2, range: "fit" });
    complete(390, "daily -> intraday");
    assert.eq(main.options.timeScale.timeVisible, true, "the axis shows times (syncIndicators ran)");
    assert.eq(JSON.stringify(v.linePriceInfo()), JSON.stringify([{ price: 150, color: null }]), "item 37: the drawing's axis label kept through the change");
    assert.eq(main.fits, fits + 1, "the range was placed (placeRange ran)");
    assert.ok(!main.mixed, "no moment where the chart held both time kinds");
    handedOnce("daily -> intraday", "main", 150);

    // intraday -> daily (a cached paint is the same setData), the pointer on the RSI pane this time
    raf.flush();
    main.hover(200, 10, 1);
    assert.eq(got.at(-1)[0], "rsi", "the event names the RSI pane");
    fits = main.fits; got.length = 0;
    m.interval = "1d"; m.candles = bars(300);
    v.setData({ prec: 2, range: "fit" });
    complete(300, "intraday -> daily");
    assert.eq(main.fits, fits + 1, "range placed");
    handedOnce("intraday -> daily", "rsi", 200);

    // the other data changes while hovering: a total-return switch, a live tick, an indicator toggle
    raf.flush();
    main.hover(250);
    m.candles = bars(300).map((b, i) => i < 280 ? { ...b, af: 0.5 } : b);
    v.setData({ prec: 2, range: null, resetScale: false });
    m.totalReturn = true; got.length = 0;
    assert.ok(v.applyTotalReturn(), "switched on");
    assert.eq(got.length, 1, "TR switch: one event, after it");
    assert.near(v.barAt(250).close, m.candles[250].close * 0.5, 1e-12);
    const last = m.candles[299];
    got.length = 0;
    v.tickBars(mergeLive(m.candles, [{ ...last, time: "2025-10-28", ts: last.ts + 86400 }]));
    assert.eq(got.length, 1, "live tick: one event, after it"); assert.eq(v.values("rsi").length, 301);
    got.length = 0;
    m.ind = { ...m.ind, rsi: false }; v.syncIndicators();
    assert.eq(main.panes().length, 2, "RSI pane closed"); assert.eq(got.length, 1, "indicator toggle: one event, after it");
    main.hover(null);
    assert.eq(got.at(-1)[1], undefined, "pointer gone: the event without a bar");
  });

  t.test("final audit A2 (item 17): a held crosshair event is handed on only once: not again by a later change that held none, not by a change nested in another before the outer one ends", assert => {
    const raf = frames(), f = fakeLwc({ raf }), m = model({ ind: { ...model().ind, rsi: true } });
    const got = [];
    let v = null, nested = null, seenInside = null;
    const handlers = {
      crosshair(p, key){ got.push([key, p.time]); },
      // a handler called inside a data change that starts another one (panes.js and the layers answer
      // panesChanged / marksChanged synchronously; any of them may call a view method)
      panesChanged(){ if(nested){ nested(); seenInside = got.length; } },
    };
    v = createChartView({ hosts: hosts(), model: m, handlers, lwc: f.lwc, raf });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const [main] = f.charts;
    main.hover(150);
    got.length = 0;
    v.setData({ prec: 2, range: null, resetScale: false });          // events fired inside, held
    assert.eq(got.length, 1, "one event handed on, after the change");
    main.hover(null);                                                 // the pointer leaves: no crosshair is up
    got.length = 0;
    v.setData({ prec: 2, range: null, resetScale: false });           // fires no event
    v.refreshIndicators(); v.applyTheme();
    assert.eq(JSON.stringify(got), "[]", "a change that held no event hands on nothing: the earlier one was handed on already");
    // a change nested in another: handed on once, when the OUTER one is done
    main.hover(100);
    got.length = 0;
    nested = () => v.refreshIndicators();                             // runs inside syncIndicators' change
    m.ind = { ...m.ind, macd: true };
    v.syncIndicators();                                               // opens the MACD pane: panesChanged
    assert.eq(seenInside, 0, "nothing handed on while the outer change is still under way");
    assert.eq(got.length, 1, "then exactly one event");
    assert.eq(got[0][0], "main", "the pointer's pane"); assert.eq(got[0][1], m.candles[100].time);
  });

  t.test("item 41 part 2: one chart's crosshair is every pane's: an event names its pane (paneIndex -> key, the panes under a removed one moving up); nothing is set on the panes by code, on a warm-up bar or a short history either", assert => {
    // 4.2 (#17 fix round 2): a pane's own chart got the vertical line by setCrosshairPosition, its horizontal line put above
    // the pane on a warm-up bar; 5.x draws one crosshair through the chart's panes itself
    const raf = frames(), f = fakeLwc({ raf }), m = model({ ind: { ...model().ind, rsi: true, macd: true } });
    const got = [];
    const v = createChartView({ hosts: hosts(), model: m, handlers: { crosshair(p, key){ got.push(key); } }, lwc: f.lwc, raf });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = f.charts[0];
    main.hover(5, 10, 0); main.hover(5, 10, 1); main.hover(20, 10, 2); main.hover(40, 10, 9);
    assert.eq(got.join(), "main,rsi,macd,main", "the pane under the pointer (an index without a pane: main)");
    assert.eq(main.mirrored, null, "no position set by code");
    m.ind = { ...m.ind, rsi: false }; v.syncIndicators(); got.length = 0;
    main.hover(30, 10, 1);
    assert.eq(got.join(), "macd", "MACD is pane 1 now");
    // a history shorter than the warm-up: the panes hold a placeholder that is not drawn; the crosshair is the library's
    const short = frames(), fs = fakeLwc({ raf: short }), ms = model({ candles: bars(10), ind: { ...model().ind, rsi: true, macd: true } });
    const keys = [];
    const vs = createChartView({ hosts: hosts(), model: ms, handlers: { crosshair(p, key){ keys.push(key); } }, lwc: fs.lwc, raf: short });
    vs.setData({ prec: 2, range: "fit" }); short.flush();
    fs.charts[0].hover(5, 10, 2);
    assert.eq(keys.join(), "macd"); assert.eq(fs.charts[0].mirrored, null);
    assert.ok(vs.crossTo(ms.candles[5].time), "the layout's sync crosses the main pane"); assert.eq(fs.charts[0].mirrored.time, ms.candles[5].time);
    vs.clearCrosshairs(); assert.eq(fs.charts[0].cross, null, "and takes it down: the chart's one crosshair");
  });

  t.test("#41 fix round 1 (a checker's finding): the crosshair's horizontal line and price label in each pane the pointer is not on, at that pane's value of the hovered bar, as 4.2.0's crosshair mirroring put each pane's own crosshair (the main pane: the close; RSI, MACD: the first line; none on a warm-up bar, in the pointer's pane, in a folded pane or under a maximised one); the layout's sync; a held event; the mirrors move with their series", assert => {
    const raf = frames(), f = fakeLwc({ raf }), m = model({ ind: { ...model().ind, rsi: true, macd: true } });
    const v = createChartView({ hosts: hosts(), model: m, lwc: f.lwc, raf });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const c = f.charts[0];
    const mirrorOf = k => {
      const on = paneOf(c, k).series.filter(s => s.primitives.some(p => p.crossMirror));
      assert.eq(on.length, 1, `one mirror in pane ${k}`);
      return on[0].primitives.find(p => p.crossMirror);
    };
    const specs = () => [0, 1, 2].map(k => mirrorOf(k).spec());
    const shown = () => specs().map(s => s ? s.text : "-").join(" | ");
    assert.eq(shown(), "- | - | -", "no crosshair: nothing");
    assert.eq(paneOf(c, 0).series.find(s => s.primitives.some(p => p.crossMirror)).kind, "Candlestick", "on the main series");
    assert.ok(paneOf(c, 2).series.find(s => s.primitives.some(p => p.crossMirror)) === paneOf(c, 2).series.find(s => s.kind === "Line"),
              "on MACD's first line (the one 4.2.0 put its crosshair on)");
    const close = m.candles[150].close, rsi = v.values("rsi")[150], macd = v.values("macd").line[150];
    c.hover(150, 10, 1);                                                  // the pointer on RSI's pane, bar 150
    assert.eq(shown(), `${close.toFixed(2)} | - | ${macd.toFixed(2)}`, "the close in the main pane, MACD's line in its pane, none in the pointer's (the library's own)");
    const [sm, , sd] = specs(), look = crossLook(c.options);
    assert.eq(sm.y, close, "at the close's y on the main series' scale"); assert.eq(sd.y, macd, "at MACD's y on its line's scale");
    assert.eq(JSON.stringify({ ...sm, y: 0, v: 0, tick: false, text: "" }), JSON.stringify({ ...look, y: 0, v: 0, tick: false, text: "" }), "the chart's crosshair look");
    assert.eq(`${look.color}|${look.width}|${look.style}|${look.label}|${look.fontSize}`,
              `${c.options.crosshair.horzLine.color}|1|${f.lwc.LineStyle.LargeDashed}|true|11`, "its colour, 1 px, LargeDashed, a label, the chart's font size");
    c.hover(150, 10, 2);
    assert.eq(shown(), `${close.toFixed(2)} | ${rsi.toFixed(2)} | -`, "the pointer on MACD's pane: RSI's now");
    c.hover(150, 10, 0);
    assert.eq(shown(), `- | ${rsi.toFixed(2)} | ${macd.toFixed(2)}`, "on the main pane: both sub-panes");
    // a warm-up bar: no value, no line (4.2.0 put that pane's horizontal line above it, out of sight)
    c.hover(5, 10, 0);
    assert.eq(shown(), "- | - | -", "bar 5: RSI and MACD still warming up");
    assert.eq(v.values("macd").line[20] ?? null, null);
    c.hover(20, 10, 1);
    assert.eq(shown(), `${m.candles[20].close.toFixed(2)} | - | -`, "bar 20: MACD still warming up");
    c.hover(null);
    assert.eq(shown(), "- | - | -", "the pointer gone: nothing");
    // a data change under way holds the crosshair's events; the one handed on after it moves the mirrors as one outside it
    c.hover(150, 10, 1); v.refreshIndicators(); raf.flush();
    assert.eq(shown(), `${close.toFixed(2)} | - | ${macd.toFixed(2)}`, "after a change: the same");
    // new bars under the resting pointer (the same pixel, another bar there now): the event the change held moves them
    const orig = m.candles, later = orig.map((b, i) => ({ ...b, time: new Date(Date.UTC(2025, 0, 11 + i)).toISOString().slice(0, 10), close: b.close + 1000 }));
    m.candles = later; v.setData({ prec: 2, range: null, resetScale: false }); raf.flush();
    assert.eq(specs()[0].text, later[150].close.toFixed(2), "the bar now under the pointer (index 150), not the old bar's time (index 140 now)");
    m.candles = orig; v.setData({ prec: 2, range: null, resetScale: false }); raf.flush();
    // a folded pane (its label only) and the panes under a maximised one are not shown: nothing drawn there
    m.paneFolded = { macd: true }; c.hover(150, 10, 0);
    assert.eq(shown(), `- | ${rsi.toFixed(2)} | -`, "MACD folded: none in it");
    m.paneFolded = {};
    v.setMaximised("rsi"); raf.flush(); c.hover(150, 10, 1);
    assert.eq(shown(), "- | - | -", "RSI maximised: the main pane and MACD are not shown");
    v.setMaximised(null); raf.flush();
    // the layout's crosshair sync crosses the main pane: the sub-panes at their values (4.2.0: cells.js mirrored it)
    c.hover(null);
    assert.ok(v.crossTo(m.candles[150].time));
    assert.eq(shown(), `- | ${rsi.toFixed(2)} | ${macd.toFixed(2)}`, "the sync: the sub-panes at the bar's values");
    v.clearCrosshairs(); assert.eq(shown(), "- | - | -", "taken down: nothing");
    v.crossTo(m.candles[150].time); c.userRange({ from: 100, to: 140 });
    assert.eq(v.crossTo(m.candles[150].time), false); assert.eq(shown(), "- | - | -", "a bar outside the window: cleared, nothing");
    // the percent scale: the main pane's label is the scale's text (percent from the first bar in view)
    m.scalePct = true; v.applyScaleMode(); raf.flush();
    c.hover(120, 10, 1);
    const base = m.candles[Math.floor(c.timeScale().getVisibleLogicalRange().from)].close, pct = specs()[0].text;
    assert.eq(pct, axisText(m.candles[120].close, "pct", base, 2)); assert.ok(pct.endsWith("%"), pct);
    m.scalePct = false; v.applyScaleMode(); raf.flush();
    // the mirrors go with their series: off them before they go
    m.ind = { ...m.ind, rsi: false }; v.syncIndicators(); raf.flush();
    assert.ok(!c.removedWithPrimitive, "RSI's mirror off its line before the line went");
    assert.eq(c.series.filter(s => s.primitives.some(p => p.crossMirror)).length, 2, "the main pane's and MACD's");
    m.type = "line"; v.setType("line"); raf.flush();
    const mainLine = c.series.find(s => s.pane === c.panes()[0] && s.primitives.some(p => p.crossMirror));
    assert.eq(mainLine?.kind, "Line", "on the new main series"); assert.ok(!c.removedWithPrimitive, "off the old one before it went");
    assert.eq(c.series.filter(s => s.primitives.some(p => p.crossMirror)).length, 2, "one each still");
    v.dispose();
    assert.ok(!mainLine.primitives.some(p => p.crossMirror), "detached with the view");
  });

  t.test("#41 fix round 1: the mirror draws its line and label as 5.3.0 draws its crosshair's (read in the vendored build): the dashes in the line's width, the half pixel of an odd width, nothing above the pane; the label's box (height of the tick's parity, rounded right corners), the text's place, at 1x and 2x; the tick only on a scale that shows ticks; crossLook / crossDash", assert => {
    const rec = () => {
      const log = [];
      return { log, save(){ log.push("save"); }, restore(){ log.push("restore"); }, beginPath(){},
        setLineDash(d){ log.push(`dash ${d.join(",")}`); }, moveTo(x, y){ log.push(`move ${x},${y}`); }, lineTo(x, y){ log.push(`to ${x},${y}`); },
        stroke(){ log.push(`stroke ${this.strokeStyle} w${this.lineWidth} ${this.lineCap}`); }, fill(){ log.push(`fill ${this.fillStyle}`); },
        roundRect(x, y, w, h, r){ log.push(`box ${x},${y},${w},${h} [${r.join(",")}]`); }, rect(){ log.push("rect"); },
        fillRect(x, y, w, h){ log.push(`tick ${x},${y},${w},${h} ${this.fillStyle}`); },
        measureText(s){ log.push(`measure ${s} ${this.font} ${this.textBaseline}`); return { width: 6 * s.length, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 0 }; },
        fillText(s, x, y){ log.push(`text ${s} ${Math.round(x * 1e4) / 1e4},${y} ${this.font} ${this.textAlign} ${this.textBaseline} ${this.fillStyle}`); } };
    };
    const target = (ctx, r) => ({
      useBitmapCoordinateSpace: fn => fn({ context: ctx, bitmapSize: { width: 300 * r, height: 200 * r }, mediaSize: { width: 300, height: 200 }, horizontalPixelRatio: r, verticalPixelRatio: r }),
      useMediaCoordinateSpace: fn => fn({ context: ctx, mediaSize: { width: 300, height: 200 } }) });
    let spec = { y: 50.3, v: 1, text: "123.45", color: "rgb(117, 134, 150)", width: 1, style: 3, label: true, back: "rgb(54, 58, 69)", fore: "white",
                 fontSize: 11, fontFamily: "F", tick: false };
    const mir = createCrossMirror(() => spec), { line, label } = mir.renderers();
    assert.eq(`${mir.paneViews()[0].zOrder()}|${mir.priceAxisPaneViews()[0].zOrder()}`, "top|top", "the top layer: repainted with the crosshair on every move");
    assert.ok(mir.paneViews()[0].renderer() === line && mir.priceAxisPaneViews()[0].renderer() === label);
    const draw = (rd, r) => { const ctx = rec(); rd.draw(target(ctx, r)); return ctx.log.join(" ; "); };
    assert.eq(draw(line, 1), "save ; dash 6,6 ; move 0,50.5 ; to 300,50.5 ; stroke rgb(117, 134, 150) w1 butt ; restore", "1x: y round(50.3) = 50, half a pixel down (odd width), LargeDashed 6 6");
    assert.eq(draw(line, 2), "save ; dash 12,12 ; move 0,101 ; to 600,101 ; stroke rgb(117, 134, 150) w2 butt ; restore", "2x: round(100.6), width 2, 12 12");
    // the label: fs 11, padding (2.5 + 2) / 12 x 11 a side, 5 / 12 x 11 inside and out, the text measured with 2-9 as 0 (36 px)
    assert.eq(draw(label, 1), "save ; measure 100.00 11px F middle ; box 0,41,51,19 [0,2,2,0] ; fill rgb(54, 58, 69) ; restore ; save ; text 123.45 9.5833,54.5 11px F left middle white ; restore",
              "1x: height round(19.25) = 19 (odd, as the 1 px tick), width round(1 + 9.17 + 36 + 5) = 51, top floor(50 + 0.5 - 9.5)");
    assert.eq(draw(label, 2), "save ; measure 100.00 11px F middle ; box 0,81,102,40 [0,4,4,0] ; fill rgb(54, 58, 69) ; restore ; save ; text 123.45 9.5833,54.5 11px F left middle white ; restore",
              "2x: height round(38.5) = 39 made even (the 2 px tick), width 102, T = 101 - 1, top floor(100 + 1 - 20)");
    spec = { ...spec, tick: true };
    assert.ok(draw(label, 2).includes("tick 0,100,10,2 white"), "the tick: 5 px, the tick's height, at T, in the text colour");
    spec = { ...spec, tick: false, y: -3 };
    assert.eq(draw(line, 1), "", "above the pane: no line");
    assert.ok(draw(label, 1).includes("box 0,-12,51,19"), "the label still drawn where it falls (cut by the axis' edge)");
    spec = { ...spec, label: false }; assert.eq(draw(label, 1), "", "no label when the crosshair has none");
    spec = null; assert.eq(draw(line, 1) + draw(label, 1), "", "nothing to draw");
    // crossLook: the chart's crosshair options; null when the crosshair is hidden or has no horizontal line
    const o = { crosshair: { mode: 0, horzLine: { color: "#758696", width: 1, style: 3, labelBackgroundColor: "rgba(255, 255, 255, 0.4)" } }, layout: { fontSize: 11, fontFamily: "F" } };
    assert.eq(JSON.stringify(crossLook(o)), JSON.stringify({ color: "#758696", width: 1, style: 3, label: true, back: "rgb(255, 255, 255)", fore: "black", fontSize: 11, fontFamily: "F" }),
              "the label's colour without its alpha (the library's), its text black on a light one");
    assert.eq(crossLook({ ...o, crosshair: { ...o.crosshair, mode: 2 } }), null, "CrosshairMode.Hidden");
    assert.eq(crossLook({ ...o, crosshair: { ...o.crosshair, horzLine: { ...o.crosshair.horzLine, visible: false } } }), null, "no horizontal line");
    assert.eq(crossLook({ ...o, crosshair: { ...o.crosshair, horzLine: { ...o.crosshair.horzLine, labelVisible: false } } }).label, false);
    assert.eq([0, 1, 2, 3, 4].map(s => crossDash(s, 2).join(",")).join(" / "), " / 2,2 / 4,4 / 12,12 / 2,8", "the library's dashes in width 2");
  });

  t.test("item 39 part 2 fix round 2: crossTo (the layout's crosshair sync) puts the crosshair on a bar in the window only; a bar outside it clears the crosshair and answers false", assert => {
    // Pre-existing: a bar outside the window was crossed: the library drew the time axis' label at the window's edge
    // (another time) while the cell's legend showed the bar off screen
    const raf = frames(), f = fakeLwc({ raf }), m = model();
    const v = createChartView({ hosts: hosts(), model: m, lwc: f.lwc, raf });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = f.charts[0];
    main.userRange({ from: 100, to: 150 });
    assert.eq(v.crossTo(m.candles[120].time), true, "a bar in the window");
    assert.eq(main.mirrored.time, m.candles[120].time); assert.eq(main.mirrored.price, m.candles[120].close, "at its close");
    assert.eq(v.crossTo(m.candles[150].time, 7), true, "the bar at the right edge, at a price given"); assert.eq(main.mirrored.price, 7);
    assert.eq(v.crossTo(m.candles[60].time), false, "a bar left of the window"); assert.eq(main.cross, null, "the crosshair cleared");
    v.crossTo(m.candles[100].time);
    assert.eq(v.crossTo(m.candles[151].time), false, "one right of it"); assert.eq(main.cross, null);
    assert.eq(v.crossTo("1999-01-01"), false, "a time not in the bars");
    main.userRange({ from: 40, to: 70 });
    assert.eq(v.crossTo(m.candles[60].time), true, "the window moved over it: crossed");
  });

  t.test("item 44 / 41 part 2: resizeNow / live resize paint the one chart at its host's size with autoSize off; the panes' heights are stretch factors in px; folded panes stay out of the image; maximise turns the separators off; panesChanged", assert => {
    const raf = frames(), f = fakeLwc({ raf }), m = model({ ind: { ...model().ind, rsi: true, macd: true } });
    const h = { main: { id: "main", clientWidth: 900, clientHeight: 740 }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } };
    const calls = { panes: 0, observed: 0 };
    const v = createChartView({ hosts: h, model: m, lwc: f.lwc, raf,
      handlers: { panesChanged(){ calls.panes++; }, sizeObserved(){ calls.observed++; } } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    assert.eq(calls.panes, 1, "two panes shown at the first data: told once");
    assert.ok(calls.observed >= 1, "the chart made: told (the overlay observes after the library)");
    v.syncIndicators(); assert.eq(calls.panes, 1, "nothing shown or hidden: not told");
    assert.eq(f.charts.length, 1, "one chart");
    const main = f.charts[0];
    assert.ok(main.panes()[0].preserveEmptyPane(), "the main pane is kept even if it is left without a series for a moment");
    const auto = c => c.options.autoSize !== false;
    // a one-off resize: off, resize (forced repaint) at the host's size, on again
    h.main.clientHeight = 700;
    const obs0 = calls.observed;
    v.resizeNow();
    assert.eq(JSON.stringify(main.resizes.at(-1)), JSON.stringify({ w: 900, h: 700, force: true, autoSize: false, applied: true }), "the chart: its host's size, painted now, with autoSize off");
    assert.eq(main.resizes.length, 1, "one chart resized, once");
    assert.ok(auto(main), "autoSize back on after it");
    assert.eq(calls.observed, obs0 + 1, "autoSize on again = new library observers: told once");
    assert.eq(v.stats.syncResizes, 1);
    // item 41 fix round 1: the library's own container follows its host again
    const box = () => `${main.chartElement().style.width}x${main.chartElement().style.height}`;
    assert.eq(box(), "100%x100%", "the chart's container: 100% of its host again, not the px of the resize");
    // a drag: autoSize off for its whole length, every frame a forced resize, on again at its end
    v.beginLiveResize();
    assert.ok(v.liveResizing() && !auto(main), "a drag: autoSize off");
    for(const hh of [690, 680, 670]){ h.main.clientHeight = hh; v.resizeNow(); assert.ok(!auto(main), "still off between frames"); }
    assert.eq(main.resizes.slice(-3).map(r => r.h).join(), "690,680,670", "each frame at the host's height of that frame");
    const n = main.applied.length;
    h.main.clientHeight = 660;
    v.endLiveResize();
    assert.ok(!v.liveResizing() && auto(main), "the end: autoSize back on");
    assert.eq(box(), "100%x100%", "item 41 fix round 1: the container follows its host after a drag too");
    assert.eq(main.resizes.at(-1).h, 660, "the last size painted before autoSize returns");
    assert.eq(main.applied.length - n, 1, "one applyOptions at the end (autoSize on), none per frame");
    v.endLiveResize(); assert.eq(main.applied.length - n, 1, "a second end does nothing");
    // a host with no size (not laid out) is left to autoSize
    const r0 = main.resizes.length; h.main.clientHeight = 0; v.resizeNow(); assert.eq(main.resizes.length, r0, "no size: not resized");
    h.main.clientHeight = 660;
    // the panes' heights: px as stretch factors, laid out by the library (the fake: over its `height` without the 1 px
    // separators and the time axis); paneLayout says what it laid out
    main.height = 660; main.axisH = 28;
    const room = 660 - 2 - 28;
    v.setPaneHeights({ main: room - 118 - 140, rsi: 118, macd: 140 });
    assert.eq(main.panes().map(p => p.getStretchFactor()).join(), `${room - 258},118,140`, "each pane's stretch factor: its px");
    const lay = v.paneLayout();
    assert.eq(lay.keys.join(), "main,rsi,macd");
    assert.eq(JSON.stringify(lay.heights), JSON.stringify({ main: room - 258, rsi: 118, macd: 140 }), "laid out at exactly those px (they sum to the room)");
    assert.eq(lay.axis, 28); assert.eq(lay.height, 660, "the panes, the separators and the axis: the chart's height");
    const sets = main.stretchSets;
    assert.eq(v.setPaneHeights({ main: room - 258, rsi: 118, macd: 140 }), false, "the same heights: nothing asked of the library");
    assert.eq(main.stretchSets, sets);
    // folds: the one time axis stays the library's (under the last pane); folded panes are not in the image
    const axis = () => main.options.timeScale.visible;
    assert.ok(axis(), "the one time axis");
    m.paneFolded = { macd: true }; v.applyPaneLayout();
    assert.ok(axis(), "MACD folded: still the axis (under the last pane)");
    assert.eq(v.takeSubPaneScreenshots().map(s => s.key).join(), "rsi", "the image leaves the folded pane out");
    m.paneFolded = { macd: true, rsi: true }; v.applyPaneLayout();
    assert.eq(v.takeSubPaneScreenshots().length, 0);
    assert.ok(v.takeMainScreenshot(), "the main pane's");
    // maximise: the library's separators off while it lasts (item 44 hid the splitters), panesChanged told
    m.paneFolded = {}; v.applyPaneLayout();
    const p0 = calls.panes;
    v.setMaximised("rsi");
    assert.eq(main.options.layout.panes.enableResize, false, "no separator drag while a pane is maximised");
    assert.eq(calls.panes, p0 + 1, "the panes' heights are js/panes.js's to set again: told");
    v.setMaximised("rsi"); assert.eq(calls.panes, p0 + 1, "the same: not told");
    v.setMaximised(null);
    assert.eq(main.options.layout.panes.enableResize, true, "back on");
    assert.eq(calls.panes, p0 + 2);
    // a pane turned off: told; the dispose leaves no live resize behind
    m.ind = { ...m.ind, macd: false }; v.syncIndicators();
    assert.eq(calls.panes, p0 + 3, "MACD hidden: told");
    assert.eq(main.panes().length, 2);
    v.beginLiveResize(); v.dispose(); v.endLiveResize();
    assert.ok(true, "dispose during a drag: no throw");
  });

  t.test("item 23 fix round 2: a new price-scale mode (log, %, back) tells scaleChanged two frames later, once the library has re-mapped the prices (the trend-line overlay follows); the same mode, a setData or a disposed view tell nothing", assert => {
    const raf = frames(), f = fakeLwc({ raf }), m = model();
    let told = 0;
    const v = createChartView({ hosts: hosts(), model: m, lwc: f.lwc, raf, handlers: { scaleChanged(){ told++; } } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    assert.eq(told, 0, "the chart made in its mode: nothing changed");
    const mode = () => mainOf(f).priceScale("right").options.mode;
    m.scaleLog = true; v.applyScaleMode();
    assert.eq(mode(), 1, "logarithmic");
    assert.eq(told, 0, "not in the same frame");
    raf.run(1); assert.eq(told, 0, "nor the next (the library re-fits first)");
    raf.run(1); assert.eq(told, 1, "log on: told after two frames");
    v.applyScaleMode(); v.setData({ prec: 2 }); raf.flush();
    assert.eq(told, 1, "the same mode again, a setData: not told");
    m.scaleLog = false; m.scalePct = true; v.applyScaleMode(); raf.flush();
    assert.eq(mode(), 2); assert.eq(told, 2, "percent: told");
    m.scalePct = false; v.setData({ prec: 2 }); raf.flush();
    assert.eq(mode(), 0); assert.eq(told, 3, "a setData that brings another mode (another tab's view): told");
    m.scaleLog = true; v.applyScaleMode(); v.dispose(); raf.flush();
    assert.eq(told, 3, "disposed before the frames: not told");
  });

  t.test("item 40: the keys move the chart by whole ranges: several in one frame add up, one per frame too (item 41 part 2: one time scale, no pane to echo a range); jumps, pages, zoom; nothing without bars", assert => {
    const { f, raf, m, v } = setup({ ind: { ...model().ind, rsi: true, macd: true } });
    assert.eq(v.panBars(-1), false, "no chart yet");
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = mainOf(f), R = () => JSON.stringify(v.visibleLogicalRange()), all = r => live(f).every(c => JSON.stringify(c.timeScale().getVisibleLogicalRange()) === r);
    main.plot = { width: 1200, height: 400 };
    assert.eq(R(), '{"from":0,"to":303}');
    for(let i = 0; i < 10; i++) v.panBars(-1);
    raf.flush(); assert.eq(R(), '{"from":-10,"to":293}', "ten inside one frame"); assert.ok(all(R()), "every pane with it");
    for(let i = 0; i < 10; i++){ v.panBars(1); raf.run(1); }
    raf.flush(); assert.eq(R(), '{"from":0,"to":303}', "one a frame: no echo of an older range takes one back"); assert.ok(all(R()));
    for(let i = 0; i < 7; i++){ v.panBars(-1); if(i % 3) raf.run(1); }
    raf.flush(); assert.eq(R(), '{"from":-7,"to":296}', "and unevenly");
    main.userRange({ from: 50, to: 149 }); raf.flush(); v.panBars(-1); raf.flush(); assert.eq(R(), '{"from":49,"to":148}', "after a drag: from where it is now, not from the last key"); main.userRange({ from: -7, to: 296 }); raf.flush();
    assert.eq(v.jumpTo("last"), true); raf.flush(); assert.eq(R(), '{"from":0,"to":303}'); assert.eq(v.jumpTo("last"), false, "there already"); assert.eq(v.jumpTo("first"), false, "all of them in view");
    for(let i = 0; i < 6; i++) v.zoomBars(1);
    raf.flush(); const r = v.visibleLogicalRange(); assert.eq(r.to, 303, "the right edge stays"); assert.near(r.to - r.from + 1, 304 / 1.2 ** 6, 1e-6, "six steps"); assert.ok(all(R()));
    v.jumpTo("first"); raf.flush(); assert.near(v.visibleLogicalRange().from, 0, 1e-9); const w = v.visibleLogicalRange().to;
    v.panBars(1, { page: true }); raf.flush(); assert.near(v.visibleLogicalRange().from, Math.floor(w + 1) - 1, 1e-9, "a page"); v.panBars(-1, { page: true }); raf.flush(); assert.near(v.visibleLogicalRange().from, 0, 1e-9); assert.eq(v.panBars(-1, { page: true }), false, "at the first bar");
    for(let i = 0; i < 80; i++){ v.zoomBars(1); raf.run(1); } raf.flush(); assert.near(v.visibleLogicalRange().to - v.visibleLogicalRange().from, 1, 1e-6, "two bars at the closest"); assert.eq(v.zoomBars(1), false);
    for(let i = 0; i < 80; i++){ v.zoomBars(-1); raf.run(1); } raf.flush(); assert.near(v.visibleLogicalRange().to - v.visibleLogicalRange().from + 1, 120000, 1e-6, "item 18: a hundredth of a px per bar at the widest (1,200 px)");
    v.dispose(); assert.eq(v.panBars(-1), false, "disposed");
  });

  t.test("item 18: a prepend through setData({shift}): the same bars stay in view (the range moved by the bars added, placed once: never again two frames later over a drag), a key range waiting for its frame moves with them, the indicators and the crosshair's index are over every bar; placeWindow; the time axis' hit test; the library's time-axis reset is off", assert => {
    const { f, raf, m, v } = setup({ ind: { ...model().ind, rsi: true } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = mainOf(f), R = () => JSON.stringify(v.visibleLogicalRange()), all = r => live(f).every(c => JSON.stringify(c.timeScale().getVisibleLogicalRange()) === r);
    main.plot = { width: 1200, height: 400 };
    main.userRange({ from: 20, to: 120 }); raf.flush();
    for(let i = 0; i < 3; i++) v.panBars(-1);                     // three keys inside one frame: {17, 117} asked, not drawn yet
    const first = m.candles[0];
    const older = bars(400).slice(0, 100).map((b, i) => ({ ...b, time: new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10), ts: 1700000000 + i }));
    m.candles = older.concat(m.candles);
    // (the loader moves the range applied, {20, 120}, by the bars added; the keys' {17, 117} waits for its frame)
    v.setData({ prec: 2, resetScale: false, range: { from: 120, to: 220 }, shift: 100 });
    // fix round 1: the keys' range, moved with the bars, is the window placed (the latest chosen), not the library's before it
    assert.eq(JSON.stringify(main.queued()), '{"from":117,"to":217}', "placed at once");
    const mts = main.timeScale(), set0 = mts.setVisibleLogicalRange, log = [];
    mts.setVisibleLogicalRange = r => { log.push(JSON.stringify({ from: r.from, to: r.to })); set0.call(mts, r); };
    v.panBars(-1);                                                 // the next key goes on from the moved key range
    raf.flush();
    assert.eq(R(), '{"from":116,"to":216}', "the keys' bars in view, one key further"); assert.ok(all(R()), "every pane with it");
    assert.ok(!log.includes('{"from":120,"to":220}'), "no deferred re-placement two frames later (it would take back a drag in progress)");
    mts.setVisibleLogicalRange = set0;
    assert.eq(v.barCount(), 400); assert.eq(v.indexOfTime(first.time), 100, "the crosshair's index over every bar"); assert.eq(v.indexOfTime(older[0].time), 0);
    assert.eq(v.values("rsi").length, 400, "RSI over every bar"); assert.eq(v.values("rsi")[14] != null, true, "warmed up on the older bars");
    // the window of a range button, a date gone to, the time axis' double click
    assert.eq(v.placeWindow({ from: 10, to: 60 }), true); raf.flush(); assert.eq(R(), '{"from":10,"to":60}'); assert.ok(all(R()));
    assert.eq(v.placeWindow("fit"), true); raf.flush(); assert.eq(R(), '{"from":0,"to":403}', "every bar");
    // the time axis: the strip under the chart's last pane, left of the price axis (item 41 part 2: one chart, its one
    // time axis at the foot of the library's own element; its height is the chart's, the element may be a pixel taller)
    const ts = main.timeScale();
    assert.eq(v.timeAxisAt(10, 10), false, "no time axis height yet: never");
    main.height = 520; main.axisH = 28; ts.width = () => 1128;
    main.el.getBoundingClientRect = () => ({ left: 0, top: 50, right: 1200, bottom: 571, width: 1200, height: 521 });
    m.paneFolded = {};
    assert.eq(v.timeAxisAt(500, 440), false, "the RSI pane above it");
    assert.eq(v.timeAxisAt(500, 560), true, "on the time axis under the RSI pane"); assert.eq(v.timeAxisAt(1150, 560), false, "the price axis' corner");
    assert.eq(v.timeAxisAt(500, 570.5), false, "the element's odd pixel under the chart");
    assert.eq(v.timeAxisAt(500, 500), false, "the RSI plot");
    // #41 fix round 2: RSI folded under the main pane (js/panes.js lays it out at the library's least and has its rows
    // collapsed): the axis lies that pane and its separator higher, right under the main pane's plot
    main.panes()[1].setStretchFactor(2); raf.flush();
    const up = v.paneLayout().heights.rsi + 1;
    assert.ok(up >= 3, "fixture: RSI's pane and its separator: " + up);
    v.setCollapsed(["rsi"]); assert.eq(JSON.stringify(v.collapsed()), '["rsi"]');
    assert.eq(v.timeAxisAt(500, 560 - up), true, "on the axis, moved up");
    assert.eq(v.timeAxisAt(500, 570 - up + 0.5), false, "under it: the collapsed rows' room at the chart's foot");
    assert.eq(v.timeAxisAt(500, 540 - up - 1), false, "the main pane's plot above it");
    v.setCollapsed(["main", "nope"]); assert.eq(JSON.stringify(v.collapsed()), "[]", "only the sub-panes it has");
    assert.eq(v.timeAxisAt(500, 560), true, "nothing collapsed: at the chart's foot again");
    m.ind = { ...m.ind, rsi: false }; v.syncIndicators(); raf.flush();
    assert.eq(v.timeAxisAt(500, 560), true, "no pane: under the main pane"); assert.eq(v.timeAxisAt(500, 400), false, "its plot");
    assert.eq(JSON.stringify(main.options.handleScale), JSON.stringify({ axisDoubleClickReset: { time: false, price: true } }), "a double click on the time axis is the app's");
    v.dispose(); assert.eq(v.placeWindow({ from: 0, to: 10 }), false); assert.eq(v.timeAxisAt(500, 560), false);
  });

  t.test("item 18 fix round 2: a key range moved by a prepend is dropped at the next frame as the key's own is: a drag made since stays at the next prepend and is where the next key starts; a new view's range drops a key range waiting", assert => {
    const { f, raf, m, v } = setup({});
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = mainOf(f), R = () => JSON.stringify(v.visibleLogicalRange());
    main.plot = { width: 1200, height: 400 };
    const older = (n, y) => bars(400).slice(0, n).map((b, i) => ({ ...b, time: new Date(Date.UTC(y, 0, 1 + i)).toISOString().slice(0, 10), ts: 1000000000 + y * 1000 + i }));
    main.userRange({ from: 20, to: 120 }); raf.flush();
    v.panBars(-1);                                                 // {19, 119} asked, waiting for its frame
    m.candles = older(100, 2023).concat(m.candles);                // a chunk lands in that frame
    v.setData({ prec: 2, resetScale: false, range: { from: 120, to: 220 }, shift: 100 });
    raf.flush();
    assert.eq(R(), '{"from":119,"to":219}', "the key's bars in view after the prepend");
    main.userRange({ from: 300, to: 380 }); raf.flush();           // a drag
    m.candles = older(50, 2010).concat(m.candles);                 // the next chunk: the range on screen moved by 50
    v.setData({ prec: 2, resetScale: false, range: { from: 350, to: 430 }, shift: 50 });
    raf.flush();
    assert.eq(R(), '{"from":350,"to":430}', "the dragged bars stay in view (not the old key's window moved again)");
    main.userRange({ from: 300, to: 380 }); raf.flush();
    v.panBars(-1); raf.flush();
    assert.eq(R(), '{"from":299,"to":379}', "the next key goes on from where the drag left it");
    // a key range waiting when a new view's bars come with their own window: that window is the one in view, and
    // the next key goes on from it
    v.panBars(-1);
    v.setData({ prec: 2, range: { from: 10, to: 60 }, fresh: true });
    raf.flush();
    assert.eq(R(), '{"from":10,"to":60}', "the new view's window");
    v.panBars(-1); raf.flush();
    assert.eq(R(), '{"from":9,"to":59}', "a key goes on from it");
    // a key range waiting when the same frame brings the bars with their own window and then a prepend: the prepend
    // keeps that window (moved), not the key's from before it
    v.panBars(-1);                                                 // {8, 58} asked
    v.setData({ prec: 2, range: { from: 30, to: 80 } });           // (a reload of the view, placed at its window)
    m.candles = older(20, 1990).concat(m.candles);
    v.setData({ prec: 2, resetScale: false, range: { from: 50, to: 100 }, shift: 20 });
    raf.flush();
    assert.eq(R(), '{"from":50,"to":100}', "the window placed with the bars, moved by the prepend (not the key's {28, 78})");
    v.dispose();
  });

  if(typeof document !== "undefined" && typeof window !== "undefined" && document.body){
    t.test("item 41 (browser): the real lightweight-charts 5.3.0 in a frame: ONE chart in the main host's .cd-stack, its sub-panes the library's own panes (laid out at the px handed in as stretch factors, the time axis under the last), the library's separators named by the pane under them, the image cut pane by pane; and (fix round 1) after the app sizes the chart itself (resizeNow, the end of a drag) its container follows the stack again when it grows", async assert => {
      const json = o => JSON.stringify(o);
      const vendor = new URL("../vendor/lightweight-charts-5.3.0.standalone.production.js", import.meta.url).href;
      const loader = new URL("./mark-frame.js", import.meta.url).href;
      const f = document.createElement("iframe");
      f.style.cssText = "position:absolute; left:-20000px; top:0; width:1000px; height:900px; border:0";
      // app.css's rules for the stack and the hosts (item 41 part 2), the rest of the page left out
      f.srcdoc = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>panes frame</title>`
        + `<style>#col{display:flex; flex-direction:column; position:relative; --stack-h:500px} .pane{position:relative; min-height:0; overflow:hidden}`
        + ` #main{flex:1 1 auto; overflow:visible} .cd-stack{position:absolute; left:0; top:0; width:100%; height:var(--stack-h, 100%); z-index:0}`
        + ` .sub{flex:0 0 118px; pointer-events:none}</style>`
        + `<script src="${vendor}"></script><script type="module" src="${loader}"></script></head><body style="margin:0">`
        + `<div id="col" style="width:700px; height:500px"><div id="main" class="pane"></div>`
        + `<div id="rsi" class="pane sub" hidden></div><div id="macd" class="pane sub" hidden></div></div></body></html>`;
      const loaded = new Promise(r => f.addEventListener("load", r, { once: true }));
      document.body.append(f);
      let v = null;
      try{
        await loaded;
        const w = f.contentWindow, doc = f.contentDocument;
        for(let i = 0; i < 100 && !(w.markFrame && w.LightweightCharts); i++) await new Promise(r => setTimeout(r, 50));
        if(!w.markFrame || !w.LightweightCharts) throw new Error("the frame's chart module or library did not load");
        const C = w.markFrame.chart, L = w.LightweightCharts, q = s => doc.querySelector(s);
        const col = q("#col"), mainHost = q("#main"), rsiHost = q("#rsi"), macdHost = q("#macd");
        const m = { timezone: "exchange", indHidden: {}, ...model({ ind: { ...model().ind, rsi: true, macd: true } }) };
        let told = 0;
        v = C.createChartView({ hosts: { main: mainHost, rsi: rsiHost, macd: macdHost, col }, model: m, handlers: { panesChanged(){ told++; } }, lwc: L, palette: () => pal("dark") });
        v.setData({ prec: 2, range: "fit" });
        const frame = () => new Promise(r => { let done = false; w.requestAnimationFrame(() => { done = true; r(true); }); setTimeout(() => { if(!done) r(false); }, 600); });
        const frames = async n => { let ok = true; for(let i = 0; i < n; i++) ok = (await frame()) && ok; return ok; };
        const live = await frames(3);
        const stack = mainHost.querySelector(".cd-stack"), box = stack?.querySelector(".tv-lightweight-charts");
        assert.ok(stack && stack.parentNode === mainHost && mainHost.firstChild === stack, "the chart's stack: the main host's first child");
        assert.eq(doc.querySelectorAll(".tv-lightweight-charts").length, 1, "ONE chart for the main pane, RSI and MACD");
        assert.ok(!rsiHost.querySelector("canvas") && !macdHost.querySelector("canvas"), "the sub-pane hosts hold no chart (they are boxes over the panes)");
        assert.eq(json(v.paneKeys()), '["rsi","macd"]'); assert.ok(told >= 1, "panesChanged told");
        if(!live){ assert.ok(true, "no frames here (a background tab): the layout's checks need the library's frames"); return; }
        // the rows of the library's table: pane, separator, pane, separator, pane, time axis
        const rows = () => [...box.querySelector("table").rows].map(r => Math.round(r.getBoundingClientRect().height));
        const layH = () => v.paneLayout().heights;
        // the px handed in become the stretch factors; they sum to the panes' room: the library lays out exactly them
        const lay0 = v.paneLayout();
        assert.ok(lay0.axis > 0, "the time axis has its height: " + lay0.axis);
        const room = 500 - 2 - lay0.axis;
        v.setPaneHeights({ main: room - 118 - 140, rsi: 118, macd: 140 });
        await frames(2);
        assert.eq(json(rows()), json([room - 258, 1, 118, 1, 140, lay0.axis]), "the library's rows: those px, its 1 px separators, the axis under the last pane");
        assert.eq(json(layH()), json({ main: room - 258, rsi: 118, macd: 140 }), "paneLayout says what it laid out");
        assert.eq(v.paneLayout().height, 500, "the panes, the separators and the axis: the chart's height");
        // the separators: their drag zone named by the pane under them; nothing else is a separator
        const seps = [...box.querySelector("table").rows].filter(r => r.cells.length === 1).map(r => r.cells[0].querySelector("div[style*='row-resize']") || r.cells[0]);
        assert.eq(seps.length, 2, "two separators");
        assert.eq(seps.map(e => v.separatorKey(e)).join(), "rsi,macd", "the pane under each");
        assert.eq(v.separatorKey(box.querySelector("canvas")), null, "a pane's canvas is no separator"); assert.eq(v.separatorKey(rsiHost), null, "nor a host");
        // the panes' sizes and the pane under a page point (the hosts laid over the panes as js/panes.js lays them)
        mainHost.style.flex = `0 0 ${room - 258}px`; rsiHost.style.flex = "0 0 118px"; macdHost.style.flex = `0 0 ${140 + lay0.axis}px`;
        const ps = v.plotSizeOf("macd");
        assert.eq(ps && ps.height, 140, "MACD's plot: its pane, the axis left out");
        const r = rsiHost.getBoundingClientRect();
        assert.eq(v.paneAt(r.left + 10, r.top + 10), "rsi"); assert.eq(v.paneAt(r.left + 10, mainHost.getBoundingClientRect().top + 5), "main");
        assert.ok(v.timeAxisAt(r.left + 10, macdHost.getBoundingClientRect().bottom - 3), "the time axis at the foot of the last pane's host");
        assert.ok(!v.timeAxisAt(r.left + 10, r.top + 10), "not in RSI's pane");
        // a crosshair event names its pane by the library's paneIndex
        // the image: one screenshot cut into the panes, the time axis under the last
        const shots = v.takePaneScreenshots();
        assert.eq(`${shots.main.height}/${shots.subs.map(s => s.key + ":" + s.canvas.height).join()}`, `${room - 258}/rsi:118,macd:${140 + lay0.axis}`, "the main pane, RSI, MACD with the axis");
        assert.ok(shots.subs.every(s => s.canvas.width === shots.main.width), "each as wide as the chart");
        m.paneFolded = { macd: true };
        assert.eq(v.takeSubPaneScreenshots().map(s => s.key + ":" + s.canvas.height).join(), `rsi:${118 + lay0.axis}`, "a folded pane left out, the axis under the pane above it");
        m.paneFolded = {};
        // a pane taken away: the panes under it move up; its host hidden
        m.ind = { ...m.ind, rsi: false }; v.syncIndicators(); await frames(2);
        assert.ok(rsiHost.hidden, "RSI's host hidden"); assert.eq(box.querySelector("table").rows.length, 4, "pane, separator, pane, axis");
        assert.eq(v.separatorKey([...box.querySelector("table").rows][1].cells[0]), "macd", "MACD is the pane under the one separator now");
        m.ind = { ...m.ind, rsi: true }; v.syncIndicators(); await frames(2);
        assert.eq(json(v.paneKeys()), '["rsi","macd"]', "made again, in the list's order (the library's pane moved to its place)");
        assert.eq(v.separatorKey([...box.querySelector("table").rows][1].cells[0]), "rsi");
        // fix round 1: sized by the app, then the stack grows (only autoSize sees it): its container follows
        const size = el => { const b = el.getBoundingClientRect(); return `${Math.round(b.width)}x${Math.round(b.height)}`; };
        col.style.setProperty("--stack-h", "460px"); v.resizeNow();
        assert.eq(size(box), size(stack), "resizeNow: the chart's container is its stack's box");
        col.style.width = "900px"; col.style.setProperty("--stack-h", "640px"); col.style.height = "640px";
        assert.eq(size(box), size(stack), "a larger window after resizeNow");
        v.beginLiveResize(); col.style.setProperty("--stack-h", "560px"); v.resizeNow(); v.endLiveResize();
        col.style.width = "980px"; col.style.setProperty("--stack-h", "700px"); col.style.height = "700px";
        assert.eq(size(box), size(stack), "a larger window after a drag");
        for(let i = 0; i < 20 && size(box.querySelector("table")) !== "980x700"; i++) await frame();
        assert.eq(size(box.querySelector("table")), "980x700", "the canvases follow (the library keeps them an even number of px)");
      }finally{
        try{ v?.dispose(); }catch(e){}
        f.remove();
      }
    });
    t.test("item 41 fix round 1 (browser): the real lightweight-charts 5.3.0 in a frame with the app's stylesheets: the time axis under a folded bottom pane, and under a maximised pane above it, is never under a cover (--axis-h on the last host); the legend is clipped at the main pane's foot (its rows never lie over a sub-pane); a separator next to a folded pane has no drag zone; under a finger the others' zone is 24 px to touch, 9 px painted, ending where the label of the pane below starts; (fix round 2) the legend leaves room for its last control's focus ring at its foot, and the library's hover band is taken off a separator a drag was let go of away from", async assert => {
      const vendor = new URL("../vendor/lightweight-charts-5.3.0.standalone.production.js", import.meta.url).href;
      const loader = new URL("./mark-frame.js", import.meta.url).href;
      const f = document.createElement("iframe");
      f.style.cssText = "position:absolute; left:-20000px; top:0; width:1000px; height:700px; border:0";
      const rowsHtml = Array.from({ length: 30 }, (_, i) => `<div class="row">legend row ${i} with a name long enough to be wide</div>`).join("");
      f.srcdoc = `<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"><title>covers frame</title><style>${TOKENS_CSS}</style><style>${APP_CSS}</style>`
        + `<script src="${vendor}"></script><script type="module" src="${loader}"></script></head><body style="margin:0">`
        + `<div class="cell" id="cA" style="width:900px; height:600px"><div class="pane" data-h="paneMain"><div data-h="legend"><div data-h="indLegend">${rowsHtml}</div></div></div>`
        + `<div class="pane-split"></div><div class="pane sub" data-pane="rsi" hidden><div class="pane-label">RSI</div></div>`
        + `<div class="pane-split"></div><div class="pane sub" data-pane="macd" hidden><div class="pane-label">MACD</div></div></div></body></html>`;
      const loaded = new Promise(r => f.addEventListener("load", r, { once: true }));
      document.body.append(f);
      let v = null;
      try{
        await loaded;
        const w = f.contentWindow, doc = f.contentDocument;
        for(let i = 0; i < 100 && !(w.markFrame && w.LightweightCharts); i++) await new Promise(r => setTimeout(r, 50));
        if(!w.markFrame || !w.LightweightCharts) throw new Error("the frame's chart module or library did not load");
        const C = w.markFrame.chart, L = w.LightweightCharts, q = s => doc.querySelector(s);
        const col = q("#cA"), mainH = q('[data-h="paneMain"]'), rsiH = q('[data-pane="rsi"]'), macdH = q('[data-pane="macd"]');
        const m = { timezone: "exchange", indHidden: {}, ...model({ ind: { ...model().ind, rsi: true, macd: true } }) };
        v = C.createChartView({ hosts: { main: mainH, rsi: rsiH, macd: macdH, col }, model: m, handlers: {}, lwc: L, palette: () => pal("dark") });
        v.setData({ prec: 2, range: "fit" });
        v.resizeNow();                                       // laid out and painted now (no frame needed: a background tab has none)
        const axis = v.paneLayout().axis, room = 600 - 2 - axis;
        assert.ok(axis > 0, "the time axis has its height: " + axis);
        // what js/panes.js writes (tests/hotpath-dom.test.js checks that it does): the stack, the panes' px as stretch factors,
        // the hosts as tall as their panes, the last one with the axis and its height as --axis-h
        const layOut = ({ fold = false, max = null } = {}) => {
          col.style.setProperty("--stack-h", "600px"); col.classList.add("laid");
          v.setMaximised(max);
          const hs = max ? { main: 2, rsi: max === "rsi" ? room - 4 : 2, macd: max === "macd" ? room - 4 : 2 }
                         : { main: room - 118 - (fold ? 24 : 118), rsi: 118, macd: fold ? 24 : 118 };
          mainH.style.setProperty("--pane-h", hs.main + "px");
          if(max === "rsi"){
            // #41 fix round 2: the axis right under the maximised RSI (its host holds it), MACD's rows collapsed under it and
            // its host (2 px, covered) under the axis
            rsiH.style.setProperty("--pane-h", (hs.rsi + axis) + "px"); rsiH.style.setProperty("--axis-h", axis + "px");
            macdH.style.setProperty("--pane-h", hs.macd + "px"); macdH.style.setProperty("--axis-h", "0px");
          } else {
            rsiH.style.setProperty("--pane-h", hs.rsi + "px"); rsiH.style.setProperty("--axis-h", "0px");
            macdH.style.setProperty("--pane-h", (hs.macd + axis) + "px"); macdH.style.setProperty("--axis-h", axis + "px");
          }
          macdH.classList.toggle("folded", fold);
          v.setCollapsed(max === "rsi" ? ["macd"] : []);
          v.resizeNow();                                     // the chart as tall as its stack now (autoSize would wait for a frame)
          v.setPaneHeights(hs); v.takeMainScreenshot();      // the library's screenshot applies a pending layout at once
          return hs;
        };
        const box = mainH.querySelector(".cd-stack .tv-lightweight-charts"), rows = () => [...box.querySelector("table").rows];
        const axisRow = () => rows()[rows().length - 1].getBoundingClientRect();
        // a host's cover (its ::before, or the main host's ::after): its rows on the page, or null when it has none
        const cover = (el, pseudo = "::before") => {
          const cs = w.getComputedStyle(el, pseudo);
          if(!cs.content || cs.content === "none" || cs.display === "none") return null;
          const r = el.getBoundingClientRect(), top = r.top + parseFloat(cs.top);
          return { top, bottom: top + parseFloat(cs.height) };
        };
        const near = (x, y, msg) => assert.ok(Math.abs(x - y) <= 0.5, `${msg}: ${x} vs ${y}`);
        // 1. the bottom pane folded: its host is its 24 px and the axis; the cover is the 24 px only
        layOut({ fold: true });
        const mb = macdH.getBoundingClientRect(), ax = axisRow();
        near(ax.top, mb.top + 24, "fixture: the library's axis row right under MACD's 24 px (the host laid over it)");
        near(ax.height, axis, "the axis row"); near(mb.bottom, ax.bottom, "MACD's host ends with the axis");
        let c = cover(macdH);
        assert.ok(c, "the folded pane's cover");
        near(c.top, mb.top, "it starts at the host's top"); near(c.bottom, ax.top, "and stops above the time axis (was: over it, so no dates)");
        macdH.style.setProperty("--axis-h", "0px");
        near(cover(macdH).bottom, mb.bottom, "fixture: without the axis' height the cover would reach over the axis");
        macdH.style.setProperty("--axis-h", axis + "px");
        assert.eq(cover(rsiH), null, "an open pane has no cover");
        // 1b (#41 fix round 2, a checker's finding). MACD folded at the bottom as js/panes.js lays it out since #41 fix round 1
        // (tests/hotpath-dom.test.js checks that it does): RSI, the last open pane, holds the axis; MACD's library pane at
        // the least (2 px) and its separator were a covered 3 px strip between RSI's plot and the axis (the price axis'
        // border, the grid's vertical lines and the crosshair's stopped short). Their rows are collapsed now: the axis right
        // under RSI's plot, MACD's strip under the app's 4 px separator below it. The column: 600 - (4 + 24) + (1 + 2) = 575,
        // a 574 px stack; the room 574 - 1 - 3 = 570: the main pane 452, RSI 118 with the axis
        {
          const splitM = macdH.previousElementSibling;
          col.style.setProperty("--stack-h", "574px"); col.classList.add("laid"); v.setMaximised(null);
          const hs = { main: 452, rsi: 118 - axis, macd: 2 };
          mainH.style.setProperty("--pane-h", "452px"); rsiH.style.setProperty("--pane-h", "118px"); rsiH.style.setProperty("--axis-h", axis + "px");
          macdH.style.setProperty("--pane-h", "24px"); macdH.style.setProperty("--axis-h", "0px"); macdH.classList.add("folded");
          splitM.classList.add("under-axis"); splitM.style.setProperty("--split-h", "4px");
          m.paneFolded = { macd: true };
          v.resizeNow(); v.setPaneHeights(hs); v.setCollapsed(["macd"]); v.takeMainScreenshot();
          const rs = rows(), ax = axisRow(), rr = rs[2].getBoundingClientRect(), rb = rsiH.getBoundingClientRect();
          assert.eq(rs.length, 6, "fixture: pane, separator, pane, separator, pane, axis");
          assert.eq(`${rs[3].hasAttribute("data-cd-collapsed")}/${rs[4].hasAttribute("data-cd-collapsed")}/${rs.filter(r => r.hasAttribute("data-cd-collapsed")).length}`, "true/true/2", "MACD's rows marked, no other");
          near(rs[3].getBoundingClientRect().height, 0, "MACD's separator row takes no room"); near(rs[4].getBoundingClientRect().height, 0, "nor its pane's");
          near(rr.top, rb.top, "fixture: RSI's plot under its host"); near(rr.height, 118 - axis, "RSI's plot");
          near(ax.top, rr.bottom, "the axis right under RSI's plot (was 3 px under it: MACD's 2 px pane and its separator)");
          near(ax.bottom, rb.bottom, "...at the foot of RSI's host, which holds it");
          const cv = [...rs[4].querySelectorAll("canvas")];
          assert.ok(cv.length >= 2 && cv.every(c => c.height >= 2 && Math.round(c.getBoundingClientRect().height) === 2), "MACD's canvases keep their 2 px and their bitmaps (the library's screenshot and layout unchanged)");
          const sb = splitM.getBoundingClientRect();
          near(sb.top, rb.bottom, "the app's separator right under the axis"); near(sb.height, 4, "4 px: the collapsed rows' room and its own line");
          assert.eq(w.getComputedStyle(splitM, "::before").top, "1px", "its line 1 px down, as 4.2.0's splitter");
          near(macdH.getBoundingClientRect().top, sb.bottom, "MACD's strip under it");
          const mid = ax.top + ax.height / 2, hit = doc.elementFromPoint(300, mid);
          assert.ok(hit && hit.tagName === "CANVAS" && rs[5].contains(hit), "the axis takes the pointer where it is drawn: " + hit?.tagName);
          assert.ok(v.timeAxisAt(300, mid), "timeAxisAt finds it there"); assert.ok(!v.timeAxisAt(300, ax.bottom + 2), "...and nothing under it");
          const shots = v.takePaneScreenshots();
          assert.eq(`${shots.main.height}/${shots.subs.map(s => s.key + ":" + s.canvas.height).join()}`, `452/rsi:118`, "the image: the main pane, RSI with the axis under it");
          // the main build's 4.2.0 look as well with RSI folded too: the axis right under the main pane's plot
          v.setPaneHeights({ main: 574 - 2 - axis - 4, rsi: 2, macd: 2 }); v.setCollapsed(["rsi", "macd"]); v.takeMainScreenshot();
          near(axisRow().top, rows()[0].getBoundingClientRect().bottom, "both folded: the axis right under the main pane's plot");
          assert.eq(rows().filter(r => r.hasAttribute("data-cd-collapsed")).length, 4, "both panes' rows and their separators'");
          v.setCollapsed([]);
          assert.eq(rows().filter(r => r.hasAttribute("data-cd-collapsed")).length, 0, "none collapsed: every row shown again");
          m.paneFolded = {}; macdH.classList.remove("folded"); splitM.classList.remove("under-axis"); splitM.style.removeProperty("--split-h");
        }
        // 2. the legend: clipped at the main pane's foot (the host lets the chart's stack overflow, so the legend clips itself)
        layOut();
        const lg = q('[data-h="legend"]'), lr = lg.getBoundingClientRect(), mr = mainH.getBoundingClientRect();
        assert.eq(w.getComputedStyle(lg).overflowY, "clip", "the legend clips its rows"); assert.eq(w.getComputedStyle(lg).overflowX, "visible", "...never across");
        near(lr.top, mr.top, "its box from the main pane's top"); near(lr.bottom, mr.bottom, "to its foot");
        const rowEls = [...lg.querySelectorAll(".row")], over = rowEls.find(r => r.getBoundingClientRect().top > mr.bottom + 4);
        assert.ok(over, "fixture: rows run on past the main pane's foot");
        const inside = rowEls.find(r => r.getBoundingClientRect().bottom < mr.bottom - 4), ir = inside.getBoundingClientRect();
        assert.eq(doc.elementFromPoint(200, ir.top + ir.height / 2), inside, "fixture: a row in the main pane takes the pointer");
        const orr = over.getBoundingClientRect(), hit = doc.elementFromPoint(200, orr.top + orr.height / 2);
        assert.ok(hit && !lg.contains(hit), "a row past the foot is cut: the point is RSI's (was: the legend's row over RSI's pane): " + (hit?.tagName));
        assert.ok(!rsiH.contains(hit) && box.contains(hit), "...the chart under RSI's host");
        // 2b (fix round 2). a legend that fits, ending with its "+N more" button (legend.js; its focus ring is the global one,
        // focus-width at focus-offset outside it): the legend's clip edge (its padding box: overflow clip) leaves the ring's
        // foot shown (was: the padding box ended at the button's foot, so the ring's bottom side was cut)
        rowEls.slice(3).forEach(r => r.remove());
        const moreB = doc.createElement("button"); moreB.type = "button"; moreB.className = "lg-line lg-more"; moreB.textContent = "+3 more";
        lg.append(moreB);
        const root = w.getComputedStyle(doc.documentElement), ring = parseFloat(root.getPropertyValue("--focus-width")) + parseFloat(root.getPropertyValue("--focus-offset"));
        assert.ok(ring >= 4, "fixture: the ring reaches " + ring + " px outside its control");
        const lr2 = lg.getBoundingClientRect(), br = moreB.getBoundingClientRect(), lcs = w.getComputedStyle(lg);
        assert.ok(lr2.bottom < mr.bottom - 20, "fixture: the legend fits in the main pane now");
        assert.eq(lcs.overflowClipMargin || "0px", "0px", "fixture: the clip is the padding box's edge");
        near(lr2.bottom - parseFloat(lcs.borderBottomWidth || 0), br.bottom + ring, "the legend's clip edge is the ring's outer edge below the button (the ring's foot shown)");
        // 3. the separators (chart.js separators(): the library's cells); next to a folded pane js/panes.js marks it fixed
        const seps = v.separators();
        assert.eq(seps.map(s => s.key).join(), "rsi,macd", "the library's two separators, by the pane under each");
        assert.ok(seps.every(s => s.el.tagName === "TD" && v.separatorKey(s.el) === s.key), "their cells, which separatorKey names");
        const zone = td => td.querySelector('div[style*="absolute"]');
        const tdR = s => s.el.getBoundingClientRect();
        assert.eq(doc.elementFromPoint(600, tdR(seps[1]).top + 3), zone(seps[1].el), "fixture: the drag zone takes the pointer 3 px under the line");
        seps[1].el.setAttribute("data-cd-fixed", "");
        assert.eq(w.getComputedStyle(zone(seps[1].el)).display, "none", "a fixed separator: no drag zone");
        const under = doc.elementFromPoint(600, tdR(seps[1]).top + 3);
        assert.ok(under && under.tagName === "CANVAS", "the pane under it takes the pointer there: " + under?.tagName);
        // 4. under a finger: the coarse block's rule for the zone (applied here as it is, the media query left out)
        const coarse = [...doc.styleSheets].flatMap(s => [...s.cssRules]).filter(r => r.media && r.media.mediaText === "(pointer: coarse)");
        const zr = coarse.flatMap(r => [...r.cssRules]).find(r => r.selectorText && r.selectorText.includes('td[colspan="3"]'));
        assert.ok(zr, "the coarse block has the zone's rule");
        assert.ok(zone(seps[0].el).matches(zr.selectorText), "it matches the library's drag zone");
        const labelTop = coarse.flatMap(r => [...r.cssRules]).find(r => r.selectorText === ".pane-label");
        assert.eq(labelTop?.style.top, "10px", "fixture: under a finger an open pane's label starts 10 px down");
        const st = doc.createElement("style"); st.textContent = zr.cssText; doc.head.append(st);
        try{
          const z = zone(seps[0].el), zb = z.getBoundingClientRect(), line = tdR(seps[0]), cs = w.getComputedStyle(z);
          near(zb.height, 24, "24 px to touch (item 46's splitter's touch area; the library's own zone is 9 px)");
          near(zb.top, line.top - 13, "13 px over the pane above"); near(zb.bottom, rsiH.getBoundingClientRect().top + 10, "ending where RSI's label starts");
          assert.eq(`${cs.backgroundClip}/${cs.paddingTop}/${cs.height}`, "content-box/9px/9px", "painted: the library's own 9 px band (its hover)");
          assert.eq(w.getComputedStyle(zone(seps[1].el)).display, "none", "a fixed separator still has none");
          assert.eq(doc.elementFromPoint(600, line.top - 10), z, "a finger 10 px above the line takes the separator");
        }finally{ st.remove(); }
        // 4b (fix round 2). the library's hover band: painted at the zone's mouseenter, taken off at its mouseleave only while
        // no drag is on, never at the drag's mouseup; so a drag let go of with the pointer off the zone (the library stopped
        // RSI at its 30 px floor) left it on. The view takes it off every zone the pointer was not let go over (js/panes.js
        // calls it at the window's pointerup, tests/hotpath-dom.test.js)
        seps[1].el.removeAttribute("data-cd-fixed");
        // 5.3.0 takes a mouse event within 500 ms of the page's clock start (no touch yet) for a touch's: past it first
        for(let i = 0; i < 40 && w.performance.now() < 700; i++) await new Promise(r => setTimeout(r, 50));
        const z0 = zone(seps[0].el), z1 = zone(seps[1].el), y0 = tdR(seps[0]).top, far = tdR(seps[1]).top + 60;
        const mouse = (type, el, y) => el.dispatchEvent(new w.MouseEvent(type, { bubbles: !/enter|leave/.test(type), cancelable: true, clientX: 600, clientY: y, button: 0, view: w }));
        const band = z => z.style.backgroundColor;
        assert.eq(`${band(z0)}|${band(z1)}`, "|", "fixture: no band before the pointer comes");
        mouse("mouseenter", z0, y0);
        assert.ok(band(z0), "fixture: the library paints its band when the pointer enters the zone: " + band(z0));
        const f0 = v.paneLayout().stretch.rsi;
        mouse("mousedown", z0, y0); mouse("mousemove", doc.documentElement, far); mouse("mouseleave", z0, far); mouse("mouseup", doc.documentElement, far);
        assert.ok(v.paneLayout().stretch.rsi < f0, `fixture: the library dragged the separator (RSI's factor ${f0} -> ${v.paneLayout().stretch.rsi})`);
        assert.ok(band(z0), "fixture (5.3.0): the drag let go of with the pointer off the zone: the band is still on");
        assert.eq(v.clearSeparatorHover(z0), 0, "let go over the zone: none taken off");
        assert.ok(band(z0), "...the zone under the pointer keeps its band (its own mouseleave takes it off later)");
        const at = doc.elementFromPoint(600, far);
        assert.ok(at && !z0.contains(at), "fixture: the pointer was let go over " + at?.tagName);
        assert.eq(v.clearSeparatorHover(at), 1, "let go away from it: its band taken off");
        assert.eq(`${band(z0)}|${band(z1)}`, "|", "no band left on any separator");
        mouse("mouseenter", z0, y0);
        assert.eq(v.clearSeparatorHover(null), 1, "no element named (a blur): the zone not under the pointer (:hover) loses it");
        assert.eq(band(z0), "", "...taken off");
        // 5. RSI maximised (the library's separators off meanwhile): MACD (2 px) and the main pane (2 px) covered, never the axis.
        // #41 fix round 2: MACD's rows collapsed, so the axis lies right under RSI's plot (was: under MACD's 2 px pane and
        // its separator), RSI's host holds it, MACD's host (2 px, covered) under the axis
        layOut({ max: "rsi" });
        assert.eq(`${col.dataset.max}/${rsiH.classList.contains("maxed")}`, "rsi/true", "fixture: RSI maximised");
        const mb2 = macdH.getBoundingClientRect(), ax2 = axisRow(), rr2 = rows()[2].getBoundingClientRect();
        near(ax2.top, rr2.bottom, "the axis row right under RSI's plot");
        near(ax2.bottom, rsiH.getBoundingClientRect().bottom, "...at the foot of RSI's host"); near(mb2.top, ax2.bottom + 1, "MACD's host under it (its hidden separator between)");
        c = cover(macdH);
        near(c.top, mb2.top, "MACD's cover"); near(c.bottom, mb2.bottom, "its 2 px, never over the axis");
        assert.eq(cover(rsiH), null, "the maximised pane is not covered");
        const mc = cover(mainH, "::after"), mainB = mainH.getBoundingClientRect();
        near(mc.top, mainB.top, "the main pane's cover"); near(mc.bottom, mainB.bottom, "its 2 px (it is not the last pane)");
        assert.eq(w.getComputedStyle(macdH.querySelector(".pane-label")).visibility, "hidden", "MACD's label hidden meanwhile");
      }finally{
        try{ v?.dispose(); }catch(e){}
        f.remove();
      }
    });
  }
}
const DIVIDEND = { dividends: { a: { date: Date.UTC(2025, 3, 1) / 1000, amount: 1 } } };
const UTC_META = { exchangeTimezoneName: "UTC", gmtoffset: 0 };
