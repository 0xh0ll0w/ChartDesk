/* Every pure-logic test file, in run order. Later items append their files here
   (time.test.js for items 1-2, metrics.test.js for item 14, ...). Both tests/run.mjs and
   tests/indicators.html import this list, so they always run the same assertions. */
import indicators from "./indicators.test.js";
import format from "./format.test.js";
import bootGate from "./boot-gate.test.js";
import time from "./time.test.js";
import requests from "./requests.test.js";
import shot from "./shot.test.js";
import drawings from "./drawings.test.js";
import carry from "./carry.test.js";
import access from "./access.test.js";          // security pass: the access token
import staleness from "./staleness.test.js";
import apiRoutes from "./api-routes.test.js";
import userdata from "./userdata.test.js";
import desktop from "./desktop.test.js";
import chart from "./chart.test.js";
import market from "./market.test.js";
import switching from "./switching.test.js";
import hotpath from "./hotpath.test.js";
import totalReturn from "./total-return.test.js";
import extended from "./extended.test.js";
import tokens from "./tokens.test.js";
import topbar from "./topbar.test.js";
import layout from "./layout.test.js";
import states from "./states.test.js";
import settings from "./settings.test.js";
import a11y from "./a11y.test.js";
import keystats from "./keystats.test.js";
import watchquote from "./watchquote.test.js";
import metrics from "./metrics.test.js";
import events from "./events.test.js";
import financials from "./financials.test.js";
import compare from "./compare.test.js";
import news from "./news.test.js";
import markets from "./markets.test.js";              // item 22
import insights from "./insights.test.js";            // item 23
import watchlists from "./watchlists.test.js";        // item 32
import screener from "./screener.test.js";
import explorer from "./explorer.test.js";
import localSeries from "./local-series.test.js";
import localSearch from "./local-search.test.js";
import portfolio from "./portfolio.test.js";          // item 28
import dividends from "./dividends.test.js";          // item 29
import alerts from "./alerts.test.js";                // item 30
import calendar from "./calendar.test.js";            // item 33
import notes from "./notes.test.js";                  // item 34
import risk from "./risk.test.js";                    // item 35
import scale from "./scale.test.js";                  // item 38
import shortcuts from "./shortcuts.test.js";          // item 40
import options from "./options.test.js";              // item 24
import macro from "./macro.test.js";                  // item 25
import history from "./history.test.js";              // item 18
import barStore from "./bar-store.test.js";           // item 27
import exportTests from "./export.test.js";          // item 27
import stream from "./stream.test.js";                // item 26
import instances from "./instances.test.js";          // item 39
import indicatorLibrary from "./indicator-library.test.js";   // item 36
import drawingModel from "./drawing-model.test.js";        // item 37
import cells from "./cells.test.js";                      // item 39 part 2
import mark from "./mark.test.js";                        // final audit A9
import dayBoundary from "./day-boundary.test.js";         // final audit A10
import welcome from "./welcome.test.js";                  // item 52
import stop from "./stop.test.js";                        // final audit STOP
import logo from "./logo.test.js";                        // final audit LOGO
import watchExport from "./watch-export.test.js";         // final audit NEWS
import tvSymbols from "./tv-symbols.test.js";            // final audit TVSYM

export const SUITES = [
  ["indicators.test.js", indicators],
  ["format.test.js", format],
  ["boot-gate.test.js", bootGate],
  ["time.test.js", time],
  ["requests.test.js", requests],
  ["shot.test.js", shot],
  ["drawings.test.js", drawings],
  ["carry.test.js", carry],
  ["access.test.js", access],
  ["staleness.test.js", staleness],
  ["api-routes.test.js", apiRoutes],
  ["userdata.test.js", userdata],
  ["desktop.test.js", desktop],
  ["chart.test.js", chart],
  ["market.test.js", market],
  ["switching.test.js", switching],
  ["hotpath.test.js", hotpath],
  ["total-return.test.js", totalReturn],
  ["extended.test.js", extended],
  ["tokens.test.js", tokens],
  ["topbar.test.js", topbar],
  ["layout.test.js", layout],
  ["states.test.js", states],
  ["settings.test.js", settings],
  ["a11y.test.js", a11y],
  ["keystats.test.js", keystats],
  ["watchquote.test.js", watchquote],
  ["metrics.test.js", metrics],
  ["events.test.js", events],
  ["financials.test.js", financials],
  ["compare.test.js", compare],
  ["news.test.js", news],
  ["markets.test.js", markets],
  ["insights.test.js", insights],
  ["watchlists.test.js", watchlists],
  ["screener.test.js", screener],
  ["explorer.test.js", explorer],
  ["local-series.test.js", localSeries],
  ["local-search.test.js", localSearch],
  ["portfolio.test.js", portfolio],
  ["dividends.test.js", dividends],
  ["alerts.test.js", alerts],
  ["calendar.test.js", calendar],
  ["notes.test.js", notes],
  ["risk.test.js", risk],
  ["scale.test.js", scale],
  ["shortcuts.test.js", shortcuts],
  ["options.test.js", options],
  ["macro.test.js", macro],
  ["history.test.js", history],
  ["bar-store.test.js", barStore],
  ["export.test.js", exportTests],
  ["stream.test.js", stream],
  ["instances.test.js", instances],         // item 39
  ["indicator-library.test.js", indicatorLibrary],     // item 36
  ["drawing-model.test.js", drawingModel],             // item 37
  ["cells.test.js", cells],                            // item 39 part 2
  ["mark.test.js", mark],                              // final audit A9
  ["day-boundary.test.js", dayBoundary],               // final audit A10
  ["welcome.test.js", welcome],                        // item 52
  ["stop.test.js", stop],                              // final audit STOP
  ["logo.test.js", logo],                              // final audit LOGO
  ["watch-export.test.js", watchExport],               // final audit NEWS
  ["tv-symbols.test.js", tvSymbols],                   // final audit TVSYM
];
