// SPDX-License-Identifier: AGPL-3.0-only
// Moves the page clock to today at hh:mm local time; it keeps ticking from there. Runs in the page: plain function.
export function shiftClock({ hours, minutes = 0 }) {
  const RealDate = Date;
  const target = new RealDate();
  target.setHours(hours, minutes, 0, 0);
  const offset = target.getTime() - RealDate.now();
  class ShiftedDate extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + offset); }
    static now() { return RealDate.now() + offset; }
  }
  globalThis.Date = ShiftedDate;
}
