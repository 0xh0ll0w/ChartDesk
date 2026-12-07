/* file:// is dropped: main.js boots (wiring, timers, data fetches) only over http(s). */
import { canRunApp } from "../js/boot-gate.js";

export default function(t){
  t.test("canRunApp allows http: and https: only", a => {
    a.eq(canRunApp("http:"), true); a.eq(canRunApp("https:"), true);
    a.eq(canRunApp("file:"), false); a.eq(canRunApp("data:"), false);
    a.eq(canRunApp(""), false); a.eq(canRunApp(undefined), false);
  });
}
