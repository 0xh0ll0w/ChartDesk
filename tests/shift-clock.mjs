// Moves the process clock for a whole test run, to find tests that read the real date
// (final audit, part A2). A preload for Node:
//
//   SHIFT_TO=2027-03-15T15:00:00Z node --import ./tests/shift-clock.mjs tests/run.mjs
//
// From the moment it loads, Date.now() and `new Date()` read SHIFT_TO and then run on at the real
// pace (the offset is fixed); a Date built from a value (`new Date(ms)`, Date.UTC, Date.parse) is
// unchanged. Without SHIFT_TO it does nothing. Not loaded by the suites themselves: a case that
// needs its own clock sets Date.now in its own try/finally (as tests/hotpath-dom.test.js does).
const to = process.env.SHIFT_TO;
if(to){
  const target = Date.parse(to);
  if(!Number.isFinite(target)) throw new Error(`SHIFT_TO must be a date Date.parse reads (an ISO time), not ${JSON.stringify(to)}`);
  const RealDate = Date;
  const realNow = RealDate.now.bind(RealDate);
  const offset = target - realNow();
  class ShiftedDate extends RealDate {
    constructor(...args){
      if(args.length) super(...args);
      else super(realNow() + offset);
    }
    static now(){ return realNow() + offset; }
  }
  // Date() called without `new` gives the current time as a string, as the real one does
  globalThis.Date = new Proxy(ShiftedDate, { apply: () => new RealDate(realNow() + offset).toString() });
  if(process.env.SHIFT_QUIET !== "1") console.log(`shift-clock: the clock reads ${new RealDate(target).toISOString()} (moved ${Math.round(offset / 86400000)} days)`);
}
