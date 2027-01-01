// SPDX-License-Identifier: AGPL-3.0-only
import { tr } from "../i18n.js";

// Loaded with the conversation, before the card itself.
export const changeTitle = ({ kind, agent }) => tr(kind === "playbook" ? "changes.playbookTitle" : "changes.commentsTitle", agent.name);
