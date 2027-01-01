// SPDX-License-Identifier: AGPL-3.0-only
import { tr, trKey } from "../i18n.js";

const TITLES = { comments: trKey("changes.commentsTitle"), playbook: trKey("changes.playbookTitle"), browser: trKey("changes.browserTitle"), social: trKey("changes.socialTitle") };
// Loaded with the conversation, before the card itself.
export const changeTitle = ({ kind, agent }) => tr(TITLES[kind], agent.name);
