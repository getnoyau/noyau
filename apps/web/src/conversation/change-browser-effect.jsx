// SPDX-License-Identifier: AGPL-3.0-only
// What creating the project's own Chrome does, and what stays for its owner to do in it.
import React from "react";
import { LANGUAGE, tr } from "../i18n.js";
import { Banner } from "../ui/banner.jsx";

export function BrowserEffect({ effect: { accounts } }) {
  const names = new Intl.ListFormat(LANGUAGE).format(accounts.map(({ network, account }) => (account ? `${network} (${account})` : network)));
  return <section className="chg-part">
    <h3>{tr("projectBrowser.title")}</h3>
    <div className="chg-effect"><p>{tr("changes.browserBody")}</p></div>
    <Banner tone="info" title={tr("changes.browserEmptyTitle")}>{tr("changes.browserEmptyBody")}{names && ` ${tr("changes.browserAccounts", names)}`}</Banner>
    <div className="chg-effect"><p>{tr("changes.browserNote")}</p></div>
  </section>;
}
