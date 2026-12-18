// SPDX-License-Identifier: AGPL-3.0-only
import { LOCALE, tr } from "./i18n.js";

export const formatKb = (kb) => {
  const gb = kb / 1048576;
  return gb >= 1 ? tr("common.gb", gb.toLocaleString(LOCALE, { maximumFractionDigits: gb >= 10 ? 0 : 1 })) : tr("common.mb", Math.round(kb / 1024));
};
