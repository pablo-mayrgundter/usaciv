// Exclusive-time sections (ported from celestiary's js/perf/sections.js). Opening a section suspends the one under
// it and closing it resumes that one, so each name's time is its own, the ones inside it taken out, and the sections
// add up to the frame. The clock is a pair of callbacks, so the tests drive it with a fake.

export default class Sections {
  /** clock: {start(name), stop(name)} */
  constructor(clock) {
    this.clock = clock;
    this.stack = [];
  }

  get top() { return this.stack.length ? this.stack[this.stack.length - 1] : null; }
  get depth() { return this.stack.length; }

  open(name) {
    const under = this.top;
    if (under !== null) this.clock.stop(under);
    this.stack.push(name);
    this.clock.start(name);
  }

  /** Close a section, and any left open inside it (an exception skipped its end); a name not open is ignored. */
  close(name) {
    if (!this.stack.includes(name)) return false;
    this.clock.stop(this.stack[this.stack.length - 1]);
    while (this.stack.pop() !== name) { /* left open inside it */ }
    const under = this.top;
    if (under !== null) this.clock.start(under);
    return true;
  }

  closeAll() {
    if (this.stack.length) {
      this.clock.stop(this.stack[this.stack.length - 1]);
      this.stack = [];
    }
  }
}

/** A Sections clock over a time source: milliseconds per name. */
export class CpuClock {
  constructor(now) {
    this.now = now;
    this.startedAt = new Map();
    this.ms = {};
  }

  start(name) { this.startedAt.set(name, this.now()); }

  stop(name) {
    const t0 = this.startedAt.get(name);
    if (t0 === undefined) return;
    this.startedAt.delete(name);
    this.ms[name] = (this.ms[name] ?? 0) + (this.now() - t0);
  }

  /** Add (or, negative, take away) time from a name. */
  credit(name, ms) { this.ms[name] = (this.ms[name] ?? 0) + ms; }

  /** What accumulated; the clock starts afresh. */
  take() {
    const ms = this.ms;
    this.ms = {};
    this.startedAt.clear();
    return ms;
  }
}
