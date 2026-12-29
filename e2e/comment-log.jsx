// SPDX-License-Identifier: AGPL-3.0-only
import React from "react";
import { createRoot } from "react-dom/client";
import { CommentLog } from "../apps/web/src/views/comments/comment-log.jsx";
import "../apps/web/src/styles.css";
import "../apps/web/src/design/theme-neutral.css";
import "../apps/web/src/design/themes.css";
import "../apps/web/src/design/tokens.css";
import "../apps/web/src/views/comments/comments.css";

const TOTAL = 150;
const cards = Array.from({ length: TOTAL }, (_, index) => ({ id: `c${index}`, status: "sent", network: "youtube", author: "Alex", decidedAt: Date.parse("2026-02-01"), url: "https://example.com", title: `Post ${index + 1}`, text: "A useful comment." }));
// The server never sends more than 100 entries at once (routes/comments.js).
async function api(url) {
  const limit = Math.min(100, Number(new URL(url, "http://x").searchParams.get("limit")));
  return { total: TOTAL, items: cards.slice(0, limit) };
}
createRoot(document.getElementById("root")).render(<CommentLog api={api} base="/api/comments/atlas" labels={{ youtube: "YouTube" }} version="1" />);
