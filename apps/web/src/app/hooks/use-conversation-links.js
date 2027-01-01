// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from "react";
import { wantWaitingCard } from "../../conversation/waiting-card.js";
import { noyauAlert } from "../../dialog-host.jsx";
import { tr } from "../../i18n.js";
import { sessionByAnyId } from "../session-identity.js";

// A link in a reply opens another agent's conversation, on the card that waits there. It only opens.
export function useConversationLinks(sessions, openConversation, setMenu) {
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  useEffect(() => {
    const open = (event) => {
      const session = sessionByAnyId(sessionsRef.current, event.detail?.id);
      // The same words whether it is gone or not shared: the answer must not tell which.
      if (!session) { noyauAlert(tr("conversation.linkedAgentMissing")); return; }
      setMenu(false);
      openConversation(session.id);
      wantWaitingCard(session.id);
    };
    window.addEventListener("noyau:open-conversation", open);
    return () => window.removeEventListener("noyau:open-conversation", open);
  }, [openConversation, setMenu]);
}
