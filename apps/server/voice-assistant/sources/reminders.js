// SPDX-License-Identifier: AGPL-3.0-only
// The voice owner's reminders ({ title|label, at (ms), repeat }).
export const source = {
  name: "reminders",
  create: (deps) => async () => {
    const owner = deps.owner?.();
    return owner ? deps.reminders.list(owner) : [];
  },
};
