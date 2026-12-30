// SPDX-License-Identifier: AGPL-3.0-only
// The entries (sidebar, phone menu, palette) ask for the window; the host draws it.
export const REMOTE_CONTROL_EVENT = "noyau:remote-control";
export const openRemoteControl = () => window.dispatchEvent(new Event(REMOTE_CONTROL_EVENT));
