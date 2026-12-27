// SPDX-License-Identifier: AGPL-3.0-only
// The stop shortcut names the computer Noyau runs on, not the device reading: a Mac calls Alt "Option".
let name = "Alt";

export const setStopKeyName = (value) => { name = value === "Option" ? "Option" : "Alt"; };
export const stopKeyName = () => name;
