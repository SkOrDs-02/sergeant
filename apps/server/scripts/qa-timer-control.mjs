// Status: Active. Окремий процес без запитів та з’єднань, лише таймер і IPC.
import assert from "node:assert/strict";
import { maxTimerOverrun } from "./qa-pool-trace.ts";
assert(process.send && process.env.NODE_ENV === "test");
const period = 10;
let timer, start;
const ticks = [];
process.on("disconnect", () => process.exit(0));
process.on("message", (command) => {
  if (command === "begin") {
    assert(!timer);
    ticks.length = 0;
    start = performance.now();
    timer = setInterval(() => ticks.push(performance.now()), period);
    process.send("ok");
  } else if (command === "end") {
    assert(timer);
    const end = performance.now();
    clearInterval(timer);
    timer = undefined;
    process.send({
      durationMs: end - start,
      maxTimerOverrunMs: maxTimerOverrun(start, end, ticks, period),
    });
  }
});
process.send("ready");
