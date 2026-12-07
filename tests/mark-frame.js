/* Final audit A9: loaded by the frame of tests/mark.test.js's browser case (and item 41 fix round 1's in
   tests/chart.test.js), as a module script of the frame's own (the
   app's Content-Security-Policy allows no eval and no inline script): js/chart.js in the frame's realm, so the chart
   view it makes lays out in the frame's document (with the app's stylesheets), handed to the test through the frame's
   window. The frame loads the vendored lightweight-charts itself (a classic script). Not a test suite. */
import * as chart from "../js/chart.js";
window.markFrame = { chart };
