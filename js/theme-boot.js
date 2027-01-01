/* Theme boot: runs from <head> before the stylesheets paint, so a saved Light/Midnight/Gold
   theme does not flash Dark first. A plain same-origin script (the CSP allows script-src
   'self'; no inline script). The saved theme lives in localStorage "cd.userdata"
   (settings.theme, as offline.html reads it); the app itself (js/toolbar.js) still owns
   applying the theme once it loads. No saved theme: Dark, the default in index.html. */
(function () {
  /* each theme's --surface-1 in css/tokens.css, for the browser chrome (theme-color) */
  var SURFACE = { dark: "#1e222d", light: "#f8f8f6", midnight: "#0a0b0d", gold: "#15171c" };
  var theme = "dark";
  try {
    var d = JSON.parse(localStorage.getItem("cd.userdata") || "null");
    if (d && d.settings && Object.prototype.hasOwnProperty.call(SURFACE, d.settings.theme)) theme = d.settings.theme;
  } catch (e) { /* storage unavailable or unreadable: keep the Dark default */ }
  document.documentElement.setAttribute("data-theme", theme);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", SURFACE[theme]);
})();
