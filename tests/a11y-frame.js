/* Final audit A5b: loaded by the frames of tests/a11y.test.js's browser cases, as a module script of the frame's own (the
   app's Content-Security-Policy allows no eval and no inline script): the checker, js/a11y-check.js, loaded in the
   frame's realm so it measures the frame's document, handed to the test through the frame's window. Not a test suite. */
import * as checker from "../js/a11y-check.js";
window.a11yChecker = checker;
