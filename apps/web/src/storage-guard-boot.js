// SPDX-License-Identifier: AGPL-3.0-only
// First import of main.jsx: the guard must be in place before any module writes to localStorage.
import { installStorageGuard } from "./storage-budget.js";

try { installStorageGuard(); } catch { /* no Storage (tests, private mode) */ }
