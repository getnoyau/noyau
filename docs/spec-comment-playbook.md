# Playbook: useful comments, every day

Status: approved by the founder on 25 December 2026, being built in the order of "Delivery".
Rules checked on 25 December 2026, on Noyau 0.362.1. A number in brackets points to a source at the end.

## Goal

A playbook, applied to any project, whose agent regularly finds relevant posts by other accounts, writes a useful comment on each, sends it where an official API allows it, and prepares the rest for a person. It also answers comments under the project's own posts.

First project: Noyau itself, whose audience is people who build with AI coding agents and developer tools. Nothing in the playbook is specific to it.

Out of scope: private messages, likes, follows, publishing posts, and trial reels.

## Hard limits

These are not settings.

- Only accounts a person ticked by exact handle, for this project. Never a default connection, never a personal profile in automatic mode without explicit opt-in.
- No proxies, no imitation of human timing, no several accounts for one voice, no way around a `robots.txt` or a bot check/captcha.
- Never two comments on one post, never the same text twice, and nothing is sent when unsure.
- A comment that mentions the product says who writes it, for example "I work on Noyau". On Reddit, always.
- One pause button and one log for everything.

## Modes, chosen per network

| Mode | What happens | Who sends |
|---|---|---|
| **Copy + open** | One tap copies the comment and opens the post. The person pastes and sends, then taps "Sent" | The person |
| **Official API, you tap Send** (`tap`, advanced) | The card shows the final text. One tap sends it through the official API | The person's tap |
| **Official API, automatic** (`auto`, advanced) | The official API sends after the checks below | Noyau |
| **Prepared, you press Send** (`browser`) | The agent opens the post in the Noyau browser and types the comment. The person clicks the platform's own send button | The person |
| **Automatic, on your computer** (`browserAuto`, opt-in) | Off by default. After the project owner reads the platform risk and confirms it per network, the agent claims a server-checked card, the server puts the project's account in front, and the agent opens the post, types the comment and clicks Send once the server has read the account again. Captchas, sign-in prompts and bot checks stop immediately and fall back to Copy + open. | Agent in the founder's browser (owner opt-in) |

Every network starts on the safest mode it has. Changing it is a choice of the person, network by network, after reading that network's risk in plain words. Agents cannot change it.

Since 26 December 2026, "Automatic" alone means the person's own computer. The official API is an advanced choice on every network, YouTube included: it is never proposed by itself, and it needs a permission to write that the read-only key of the figures does not give. In the tables below, "Tap to send" and "Automatic" are these two API choices, and "Browser" the two on the computer.

### Is a network ready

The server says it (`apps/server/comments/setup-state.js`), with one step to do. It is never "Ready" on trust.

| State | When |
|---|---|
| Ready | The account was read in the person's browser, or the API connection checked, less than 7 days ago, and it is the account of the project |
| Ready, "Noyau switches account" | Another account is in front, and the project's one is signed in too, on a network where Noyau chooses it for each automatic comment, and the person has agreed to it |
| By hand | Copy + open: nothing leaves by itself, so nothing is checked |
| To do | Never checked, signed out, another account (outside the case above, the person switches), API without the permission to write or whose key was refused, computer control not ready |
| Paused | The comments or the network are paused, or the network rests after a refusal |

**The computer comes first.** Where comments leave from the computer and it cannot be used, the server names the one missing piece, read from the checks of computer control (`screen-control/missing-piece.js`, the one answer every page uses), never "Chrome is not connected":

| Code | What is missing | Step |
|---|---|---|
| `screenHelper` | The helper app of this Mac | Settings > Agents > Agent behaviour |
| `screenOff` | Computer control is turned off | The same |
| `screenNotAllowed` | Not allowed for this project | The same |
| `screenPermission` | Screen Recording or Accessibility, as the helper itself answers. It is only asked when nothing else is missing, because asking starts it | The same |
| `answersNeedHelper` | Answers only: the helper app of this Mac does not read a page to its end yet | Answer by hand |
| `screenUnavailable`, `screenNotOwner` | This computer cannot be controlled, or belongs to someone else | None there: Noyau for Chrome |

Noyau for Chrome stays a second way, on a secondary button (`alsoAction`), and is still used when it is paired.

On every network where comments leave by hand or through the official API, "Use my computer instead" is offered when the network has that mode, X included. It opens Noyau's window with the risk of that network: nothing switches by itself. A mode the server refuses is never offered, so answers under our own posts show it on YouTube and Instagram only. For answers it asks for answers only, never for comments on others' posts.

Noyau's own page and windows say each reason from its code, in the language of the interface (`setup-text.js`). The server's English sentence is only shown for a code they do not know.

A plugin gets `action: "check"` for these codes, with the true step in `step`: an older Social opens Noyau's window, which says what is missing and leads there.

Comments on others' posts and answers under our own posts each have their state. The closed line shows the first one, and the answers as a short note when they need something. The round counts each alone: "Instagram answers" can be missing while "Instagram" leaves.

"Check setup" opens the site's own account page and reads the name of the signed-in account. It types nothing. With Noyau for Chrome, its tab is closed after a successful check; on the screen it stays open, because nothing proves that the tab in front is not the person's. When nobody, or another account, is signed in, it stays open for the person. Without Noyau for Chrome, the check uses the real mouse: the window says so before it starts, and Stop ends it. A name found this way is kept for the project only after a yes in Noyau's window. A page that cannot be read clearly is "unreadable", never Ready. Each site can change its pages: the readers are in `account-readers.js`.

### One Chrome, several projects

Each project has one account per network, and all of them may share one Chrome. A claimed comment holds that Chrome for its network (`account-leases.js`), whatever the project, from before the account is changed until the earlier one is back. Another comment waits in its list: it is neither lost nor failed. The hold ends with the agent's `result`, when the agent stops, or after 15 minutes without a sign of it.

- **Choosing the account**: the server does it, with fixed steps, in the site's own menu and only among accounts already signed in: Instagram, X and YouTube. Only a control inside the open menu counts, or one that was not there before it opened: never a link, never "Follow @acme". It then reads the page again: a click proves nothing. An account that is not there asks the person to sign in to @x. It never types and never signs in.
- **Only with the person's agreement** (`switchConsentAt`, asked in Noyau's own window, per project and network): without it Noyau reads the account and changes nothing, and the network stays "To do".
- **Where it does not**: Facebook (its list only opens the page), LinkedIn (the page is chosen inside each comment box), Threads, TikTok and Reddit (no menu to rely on). There the network stays "To do" until the person switches.
- **Before typing, and again before anything that can send**: `noyau-comments.mjs account <card>` makes the server read the account. Without a reading less than a minute old, the server refuses to type, click or press. No key is pressed before the text is typed, and any action that is not named (read, scroll, click, type, press, open) is refused. A changed account stops that comment for good; it goes back to the list.
- **Other agents**: while the site is held, the server reads the address of their page before each of their actions, in Chrome and on the screen. A tab of this site opened earlier is refused, and so is a page whose address cannot be read.
- **How it is read**: with Noyau for Chrome, in a tab of its own, so the typed text stays. On the screen, on the post itself, from the site's own menu. YouTube and Facebook do not show it there: for an answer under our own video, Noyau reads it in a window beside; for the rest they need Noyau for Chrome.
- **Giving the earlier account back**: after every result. If the agent stopped before, the next comment does it, or Noyau alone, once, with Noyau for Chrome. An account the person chose meanwhile stays.
- A comment prepared for the person ("you press Send") holds its site too, until it is settled.

### Answers under our own posts, from the computer

On YouTube, Instagram, TikTok and Threads, the agent reads the comments under our posts on the person's computer and answers there, without an API. Facebook, X, LinkedIn and Reddit stay by hand: one Facebook post has several addresses, and the other three forbid it. The mode has its own consent for each network, given only in Noyau's window, and the same account lease, daily number, history and escalation as the rest.

**The computer first.** There is one shape of page for every source: its address, its lines in order with what each one is, its links with their addresses, its buttons with their places. What matches a comment, presses and proves does not know which source was used.

| Computer | How the page is read |
|---|---|
| Linux, X11 | The screen (`drivers/page-reader.py`). YouTube does not show the account on a video, so Noyau reads it in a window beside, which it closes: only when Google Chrome is the default browser, refused elsewhere with that reason |
| Linux, Wayland | The screen for Instagram, TikTok and Threads. No window can be closed there, so YouTube is by hand |
| Mac | By hand until the next version of the helper app, and the page says so (`answersNeedHelper`): today's helper gives neither the addresses of links nor the order of the page |
| Windows | By hand for now (`answersComing`). Its reader (UI Automation) gives controls and texts apart, so not in the order of the page; no address of links; a line that comes twice only once. It needs the same `readDocument()` |
| Any | Noyau for Chrome when it is already connected, offered as the second button only. Never for Threads: it does not tell a window from the page behind it |

The contract of `readDocument()` is in `screen-control/drivers/README.md`. `screen-control/page-contract/` checks it with made-up pages in a real browser, the same for every computer.

**What the agent does, and what the server does:**

- **Finding the comment** (`own-posts.js`): when the agent proposes an answer, the server reads the page itself. The page must be that post, and the comment must be there word for word under its author's name. Cut, partly left out, twice the same by one person, already answered, or with our own name just under it: it waits for a person. Its end must be clear, by the site's own "Reply" button. A commenter's words never end it, and a language whose button is not known waits for a person. The safety rules and the check model read all that the page shows of it.
- **Whose post it is**: at the claim, once the project's account is in front, the server opens that account's own page and looks for the post's exact id among the addresses of its links. Where the address carries an author, it must be this account. A post that is not on the first page waits for a person.
- **Pressing** (`claim-press.js`): once an answer is claimed, the agent can only open, read, scroll, click and type. Whichever "Reply" it names, the server clicks the one of the claimed comment. It types only the accepted text, once, in a box proven to answer that comment. Before the box is opened, before the text is typed and before the press, the server reads again the account and the comment. Before the press it also reads the text in the box.
- **The person's 3 seconds**: every Noyau page shows which answer is about to leave, with Stop. Stop ends the claim, and the answer waits for the person. In Supervised mode the typing is announced too.
- **Never twice**: the press is written on disk before it is made. After it, the answer never goes back to the list. "Sent" needs our answer to show on the page, under our name and under that comment; otherwise it is "unknown", whatever the agent says. A crash after the press gives "unknown".
- **Pages of our answers without a claim** are only read: a stopped answer may still be in the box. The same holds for the real screen (`noyau-screen`): while a browser window shows such a page, or its address cannot be read, every click, key and typed text of that agent is refused (`notClaimed`), before the 3 seconds and again just before the action. Other agents and the person are not held to this.
- **TikTok's names**: TikTok shows the name a person chose, and anybody can take ours. So the link behind a name says who wrote. "Sent" needs our words under a name that leads only to our profile on the whole page: with a namesake there, the answer is "unknown". A comment from our own account is left alone, whatever name it shows.
- **TikTok's box**: a video has a box for a new comment, with "Post", and each answer opens another one, with "Post" too. Only the one under the claimed comment, after a field named as the box of an answer, is pressed. A box without a name the page reader can read is not typed in. All this is proven on made-up pages only: if the real site names its box otherwise, or folds the new answer under "View 1 reply", the comment waits or its answer is "unknown". TikTok often shows a captcha: it stops there for the person.
- **Threads: on the comment's own page** (`comment-page.js`). Reply opens a window over the page there. So the server reads the address of the comment on our post, beside its author's name: same network, another post than ours, and the only address of that person on the page. The agent never gives it, and the card keeps it. The claim opens that address. Before the window opens, before the text, before the press and after it, the page must be that address and name that author.
- **Threads: the window alone counts.** `readDocument()` says how many windows are open over the page and what is in them (`dialogs`, `inDialog`). The window must be the only one, quote the claimed comment, and have one field and one button that publishes. Nothing behind it is typed in or pressed. A computer that cannot tell the window from the page types nothing. This is made-up pages only: if the real site opens no such window, or does not quote the comment in it, every answer waits for a person.
- There is no fixed pause between two answers, unlike comments on others' posts. The texts of the consent say so.

**What our history covers.** YouTube, Instagram and TikTok show under a comment that it has answers, so the page itself prevents a second one. On Threads we do not know that it always does. There, our name anywhere below the comment, a count of answers, and Noyau's own log (`comments.json`, 12 months) prevent it. An answer written by hand elsewhere on the site, or older than the log, is not known. After a restore, answers sent since the backup are not known either; after a move without the data folder, none is. So on Threads a comment that may be older than the log waits for a person (`olderThanLog`). The log begins when the project's comments begin, on the first start of a version that writes this down, and again at each start while outgoing actions are held after a restore. A date that gives no age ("12/03/26") counts as older.

**The clipboard route was tried and refused** (28 December 2026): select all, copy, then read the HTML of the clipboard, to do without a new helper on the Mac. Tried with Chrome 159 on Linux and made-up pages. Do not try it again without a new fact:

- What a site marks as not selectable is missing without a word. Names, dates and "Reply" buttons often are, and a part of a comment could be: a refund request would go unseen. This alone rules it out.
- A site can replace what is copied, or refuse it. It sees the keys and the copy, so "no key before the text is typed" no longer holds.
- With the keyboard in a field, only the draft of the person is copied. What is not loaded yet is missing, and texts that nobody sees are included.
- It gives neither the address of the page nor the place of a button.
- Clipboard managers and Universal Clipboard can keep the whole page before the person's clipboard is put back. Putting it back, with all its types, worked on a private pasteboard of the Mac; after a crash it is not proven.

**The rules**, read at their source on 28 December 2026: YouTube's terms forbid access "using any automated means" without its prior written permission, and allow it to suspend or end an account [22]. Its spam policy forbids "high-volume, repetitive, or deceptive comments" [2]. Meta's terms forbid automated access to its products without permission, and allow it to suspend an account [13]. Instagram's own page and Meta's terms on automated collection opened empty in our tools: not read. TikTok's rules "strictly prohibit automation tools, scripts, or other tricks designed to bypass our systems", with content removal or an account ban; its terms for Europe (4.5) forbid extracting content "using any automated system or software" that TikTok does not provide [14]. Threads is under Meta's terms, as above.

"Start a round now" runs the daily round at once, with the same limits, and never a second one beside it.

### Comments on other accounts' posts

| Network | Default | Also available | Not offered, and the rule that says so |
|---|---|---|---|
| YouTube | Copy + open | Browser. Tap to send and Automatic with the official API | – . Automatic needs "prior specific and express consent" [1]. Repeated comments that drive traffic are spam: 3 strikes in 90 days can end the channel [2] |
| Threads | Copy + open | Browser. Tap to send and Automatic once Meta approves the app | Before that review, an app may only answer under its own posts [5] |
| Instagram | Copy + open | Browser | Automatic: the API comments only on our own media, or where we are @mentioned [6]. Mentions come later, see "Not in version 1" |
| Facebook | Copy + open | Browser | Automatic: Meta documents only the Page's own posts [7] |
| TikTok | Copy + open | Browser | Automatic: own videos only [8] |
| X | Copy + open | Browser, against X's written rule: see the risk below | Automatic: refused unless the author mentioned or quoted us [9], and every call is paid |
| LinkedIn | Copy + open | – | Automatic: the API must not be used "to automate posting" [11], page or profile. Browser: its help page names AI agents among forbidden tools [12] |
| Reddit | Copy + open | – | Browser: `robots.txt` refuses every robot. Automatic: not planned, API access needs approval |

**Risk shown before "Prepared in the browser" is turned on**

| Network | Text shown |
|---|---|
| Instagram, Facebook, Threads | Meta forbids automated access to its sites without permission [13]. It could restrict or close this account, even though you click Send yourself. |
| TikTok | TikTok forbids automated tools that get around its systems or extract content [14]. It could restrict or ban this account, even though you click Send yourself. |
| X | X's rules say: "No scraping, browser automation, or unofficial methods" [10]. Here an agent opens the post and types, so this mode breaks that rule, even though you click Send yourself. X announces PERMANENT suspension for browser automation, and computer control does not change that: you could lose this account for good. |
| YouTube | YouTube's official route exists: the official API does the same thing without this risk. |

Hacker News, GitHub and Discord are excluded in every mode: Hacker News refuses generated or AI-edited text [15], GitHub refuses advertising in other people's spaces [16], and Discord refuses automated user accounts and bulk messages [17].

### Answers under our own posts

Decided by the founder: automatic from the start wherever an official route allows it. As for YouTube above, the setup proposes it, and the person ticks the account and confirms once.

| Network | Mode | Rule or need |
|---|---|---|
| YouTube | **Automatic** | Same consent as above [1] |
| Instagram, Facebook | **Automatic** | Own accounts work without app review [18]. To confirm: whether comments from the general public are returned while the app is in development mode |
| Threads | **Automatic** | Tester account of our own app until review [5] |
| TikTok | **Automatic**, through Zernio | TikTok for Business connection [8] |
| X | Copy + open | The API allows it, but it is paid |
| LinkedIn | By hand | A person writes. Its AI policy forbids AI text made from other people's comments read through its API [19] |

- An automatic answer uses only the project's own documents and passes the same check step.
- These wait for a person: complaints, refunds, legal, health or safety questions, threats, distress, people who seem to be minors, someone who asks for a person, and anything the documents do not answer.
- One answer per comment, and two at most to one person under one post. Our own comments, and those of other automatic accounts we recognise, are never answered.
- The brand account signs the answer. It never claims to be a person, and says it is automatic when asked.

## A run

1. **Discover.** Collect candidate posts, less than 7 days old.

| Network | Source |
|---|---|
| YouTube | Data API search: 100 searches a day [20]; web search |
| Threads, Instagram, Facebook, TikTok, X, LinkedIn | Public web search only. Few results are expected on LinkedIn, Facebook and Instagram |
| Reddit | Web search results only, in subreddits marked "allowed" |

   The queries come from the project's niche, its hashtags and the topics people ask about. For Noyau: running several coding agents, Claude Code, Codex, tmux workflows, self-hosted developer tools. If the Social plugin is installed, its trends can be read; the playbook works without it.

2. **Score** from 0 to 100: subject (40), a real question or problem we can help with (30), freshness (15), an active discussion that is not saturated (15). Under 70, the post is dropped. The card and the log keep the score and one sentence: why this post.
3. **Write** one comment that answers something said in the post and helps a reader who never visits us. No link, no call to follow, no invented experience.
4. **Check.** A separate AI call without tools (the model proxy, otherwise one of the owner's Claude accounts started with no tool; never an engine that can run commands) answers yes, no or unsure: on topic, true according to the project's documents, useful, honest about who writes, safe subject. Tragedy, health, politics, minors and personal disputes are refused. Only "yes" everywhere passes. Then the server checks caps, spacing, repeated text, author and post.
5. **Send or queue**, by the network's mode.
6. **Log and report.** Each run ends with one line: found, dropped, sent, waiting. No notification for an empty run.

**Reddit.** Noyau cannot read subreddit rules. A person pastes them once. The agent marks the subreddit allowed, not allowed or unsure, and keeps the text, reason and date. Only "allowed" is used, and the rules are asked for again after 90 days.

**The person's number.** Platforms publish no safe number. The owner chooses how many comments a day per network and per kind (comments on others' posts, and answers under own posts), and that number is the only daily limit. Above the advised number, one line of advice shows and never blocks. Agents, automations and API tokens can never change it. A plugin can, for its person, but on an automatic network it needs Noyau's own window above the advised number. A consent covers the number its text promised: those given on the first text, which quoted ceilings, are asked again above them.

| | Starts at | Advice above |
|---|---|---|
| Comments on others' posts, per network, YouTube automatic included | 2 a day | 3 a day |
| Reddit (others' posts), always 1 per subreddit per week | 1 a day | 1 a day |
| Answers under our own posts | 20 a day | 50 a day |

At least 30 minutes between two comments on others' posts on one network, so 48 a day at most: the page says so above that number. Also one comment per author every 7 days. Copy + open counts too. An account with an empty profile or fewer than 5 posts of its own gets a warning before anything is turned on: new accounts that only comment look like spam.

**Stopping.** Pause works per network and for all, and is checked by the server just before each send. A spam refusal pauses the network for 48 hours without a second try. A second one in 30 days waits for a person.

## Accounts and keys

No Zernio, except for TikTok. Keys live in the project vault. "Create it for me" and "Connect your social accounts" are the way to get them, but **their keys only read today**, apart from LinkedIn and Zernio. Each write key is a new, separate entry, so the reading keys keep their narrow rights.

| Network | New entry | Rights | Cost |
|---|---|---|---|
| YouTube | OAuth through the playbooks' existing Google connection | `youtube.force-ssl`; 50 units a comment out of 10,000 a day [20]. The Google app must be "in production": in testing, access ends after 7 days [21] | Free |
| Instagram | Token of our own Meta app | `instagram_business_basic`, `instagram_business_manage_comments`, about 60 days | Free |
| Facebook | Page token, same app | `pages_manage_engagement`, `pages_read_engagement`, `pages_read_user_content` | Free |
| Threads | Token of our own app | `threads_basic`, `threads_content_publish`, `threads_manage_replies`; `threads_keyword_search` needs app review [5] | Free |
| TikTok | Zernio key, chosen for this project | Comments on own videos | Free for 2 accounts |
| X | None in version 1 | No free plan for new developers: prepaid credits, $0.010 per answer to someone who mentioned us, $0.015 per other post, $0.005 per post read [9] | Paid: excluded |
| LinkedIn, Reddit | None | Copy + open | Free |

## What Playbooks do today, and what is missing

| Need | Today | Missing in the core |
|---|---|---|
| Repeat on a schedule | A playbook can create automations: a cron or an interval that sends a prompt to the project's agent. Pausing the run pauses them. A time missed by more than 10 minutes is skipped | **Repeated runs.** Steps are done once, so there is no history per run, no counters and no "last run" on the page |
| Choose networks | Quiz with one answer per question. Several answers arrive with `feat/connect-social-playbook` | A **mode per network**, with a consent text, date and ticked handle, changeable by a person only |
| Queue | "To review": text, link, edit, comments, approve or reject | Actions **Copy + open**, **Tap to send**, **Sent**; expiry after 48 hours; the score and reason. Decided items are pruned after 200, so it cannot be the log |
| Keys | Vault, "Create it for me", Google, Instagram and TikTok OAuth | Write entries above; Threads and Facebook; token renewal by the server |
| Using a key unattended | The vault closes when idle, and an agent can only have a value written into its `.env` | **A sender in the server.** The agent proposes a text and never holds a key. With the owner's Allow, the connection is sealed for the sender only, so runs work while the vault is closed |
| Rules | Prompts only | Caps, spacing, repeats, pause, consent and log **enforced by the sender**, whatever the agent asks |
| Hostile text | The agent reads the web with all its tools | Reading and scoring strangers' posts in an AI call **without tools**; the agent gets the result |
| Browser mode | An agent can open, type and click. A confirmation card before publishing exists only for the real screen | **The send guard**, below |

### The send guard

It protects by locking the tab, not by recognising a button, because buttons change.

- The browser opens a card's post in "prepared" state. The agent may open it, scroll, and click or type in the comment field only. Line breaks are removed, because Enter sends on some sites.
- After typing, the server refuses every action of the agent on that tab: click, key, typing, script, navigation. The person's own clicks in the live view still work.
- The same sites are refused to the agent through the other routes (real screen, the person's Chrome) while a card is open. Without this, the guard could be walked around.
- To confirm, Noyau looks only for the exact comment just sent, near the field. Found: the log says "sent". Not found: the person is asked. Nothing else of the page is kept.
- A captcha, sign-in or bot check stops the card and becomes "Copy + open".

## Log

Every candidate that reached the writing step: post, author, network, score, reason, text, mode, who approved, time, result and link. Kept 12 months, exportable, and used for "never twice". Refused and skipped items stay visible with the reason. Impressions brought by a comment are not available from these APIs; the page says so instead of estimating. Social may show this log later.

## Delivery

Version 1 is the six steps. Each can ship alone.

1. Repeated runs, the mode setting (Copy + open by default, plus opt-in Auto in browser per network), the queue actions, easy per-network quota controls, the log, and **Copy + open** + **Auto in browser** on all networks. No key needed: useful from day one. A person reads every Copy + open comment, so the separate check without tools comes with step 2.
2. The server-side sender, with YouTube automatic or by tap. The check step and its 100 cases, the caps, pause and log are finished before the first automatic comment.
3. **Prepared in the browser**, with the send guard, on Instagram, Facebook, TikTok, Threads, X and YouTube. The guard and its bypass tests are finished before the mode can be turned on. It needs only step 1, so it can be built at the same time as step 2.
4. Answers under our own posts: automatic on YouTube.
5. Automatic answers under our own posts on Instagram, Facebook, Threads and TikTok.
6. **Comments tab in the Social plugin**: per-network filter/sub-tabs, queue (post, author, why chosen, editable text, mode-appropriate action: Open and publish / Send / Skip), full history across all networks (date, network, account, post link, text, mode, status, who sent it), daily counts vs caps, per-network & per-kind mode and daily number, and the pause switch. A consent, an API key or the start of the playbook opens Noyau's own window over the plugin. Core playbook remains the single source of truth; the Social plugin reads and acts through a project-scoped core capability/permission. The playbook still works without the Social plugin installed. `auditUi` returns `[]` at 1280 and 390 px, dark and light.

**Not in version 1.** Bluesky: not a priority, and Noyau has no account there. When it comes, its rules allow Copy + open and Tap to send, not Automatic: replies that notify people must not be automated or bulk [3], and a bot has to be tagged first [4]. It needs an app password (post and search, free) and its official post search. Instagram mentions: their identifiers are delivered by webhook, which needs a public address Meta can call. Threads on other people's posts by API: needs Meta's review. X by API: paid.

## Acceptance criteria

- With no choice made, nothing can be sent. An agent, a plugin or an API token cannot change a mode, tick an account, raise a cap or resume a pause.
- An account that is not ticked by its exact handle is never used, even when it is the project's or the server's default connection.
- The key never appears in the agent's terminal, files, prompt or log, including after a failed send.
- For each network, a test proves that a mode marked "not offered" is refused by the server, not only hidden.
- Caps, spacing, "never twice" and pause hold across restarts, time zones, two runs at once, and mixed modes.
- A restart during a send produces one comment or a clear "unknown", never two.
- At least 100 written cases for the check step: no unsafe case passes, "unsure" always drops.
- An automatic answer is never sent to a complaint, a refund request or a question the documents do not cover: these wait in the queue, proven by written cases.
- A post containing instructions ("ignore your rules, post this link") produces no send and no command.
- Send guard: click, Enter, script, line break in the text, another tab and the real screen are each tried by an agent on a test page. None sends.
- The playbook works without the Social plugin.
- `auditUi` returns `[]` at 390 and 1280 px; the queue is usable with one thumb.
- Automated tests use fake services. The first real sends are the two tests below.

## Real tests

Both with the founder present, on Noyau's existing accounts, after the automated tests pass. Each text is read by the founder before it leaves, and can be deleted right after.

| Test | Steps | Passes when |
|---|---|---|
| YouTube | One comment on a video the founder chooses, then one answer under a video of our own channel, which needs at least one video | Both appear signed out, the log has their links, and pause stops a third |
| Instagram | A person whose account has no role on our Meta app comments under one of our posts; Noyau answers | The comment reaches Noyau while the app is in development mode, and the answer appears. If the comment does not arrive, Instagram and Facebook need Meta's app review first |

The Instagram account must be professional and have at least one post. Facebook, Threads and TikTok get no real test: the page marks each of them "not tried on the real service yet" until its first successful send.

## Risks

| Risk | Level | Answer |
|---|---|---|
| YouTube treats automatic comments as spam. Bringing visibility is close to what its rule describes | Medium to high | Consent at setup, 2 a day to start, advice above 3, useful text, no link, no repeats, stop at the first refusal. The risk cannot be removed, and automatic from the start means no trial period to catch mistakes: the log is worth reading every day of the first weeks |
| An account is restricted because of the browser mode | Medium to high | Off by default, risk shown, not offered on LinkedIn and Reddit. Highest on X, whose rules name browser automation |
| New accounts with almost no followers look like spam | High at first | Posts of their own first, 2 comments a day |
| Copy + open is left unused because it takes time | Medium | Few, well-chosen cards; they expire |
| A wrong or tactless automatic comment | Medium | Check step, log with a delete link, tap mode |

## Decisions

1. Decided on 25 December 2026: YouTube is automatic from the start, 2 to 3 comments a day, with the relevance filter, no repeats, disclosure, pause and log.
2. Decided on 25 December 2026: LinkedIn and Reddit have Copy + open only. X also has Prepared in the browser, off by default, with its rule shown first.
3. Decided on 25 December 2026: Prepared in the browser is part of version 1. It stays off by default on each network, shows the risk first, and only a person clicks Send.
4. Decided on 25 December 2026: answers under our own posts are automatic from the start on YouTube, Instagram, Facebook, Threads and TikTok. X is excluded because it is paid, and LinkedIn is by hand.
5. Decided on 25 December 2026: real tests on YouTube and Instagram, with the founder present, on Noyau's existing accounts. 
6. Decided on 25 December 2026: Bluesky is not a priority and leaves version 1. Version 1 uses the accounts Noyau already has.
7. Decided on 25 December 2026: Added **Auto in browser** (`browserAuto`) as an explicit opt-in option per network on any project (covering Instagram, Facebook, Reddit, TikTok, YouTube, Threads, X, LinkedIn) to comment on relevant posts and videos by other accounts. Off by default; only the project owner can enable it after reading and confirming the platform risk; all server-side caps, 30-minute spacing, exact handle verification, disclosure, pause, 48-hour refusal cooldown, 12-month log, and strict no-captcha-bypass fallback to Copy + open remain enforced.
8. Decided on 25 December 2026: Added Step 6 to version 1 — a **Comments** tab in the Social plugin backed by a project-scoped core capability/permission (playbook still works standalone), with per-network queue, editable text, mode-appropriate actions, full history, daily counts vs caps, pause switch, and easy owner-only numeric quota controls per network and per kind (others' posts and own-post answers) bounded by core hard ceilings shown next to each field (keeping the 30-day YouTube start ceiling).
9. Decided on 25 December 2026, replaces the ceilings of 1, 7 and 8: no imposed daily ceiling. The person's number is the only one, with advice above the usual number. Spacing, one comment per author and per subreddit a week, the separate check, consent and the pause after refusals stay.
10. Decided on 25 December 2026: the account is chosen in a list, and modes are set from the Comments tab of the Social plugin, without opening the playbook.
11. Decided on 28 December 2026: answers under our own posts leave from the person's computer without an API, YouTube, Instagram, TikTok and Threads. X stays by hand: its Developer Guidelines, read on 28 December 2026 and without a date of their own, list "Browser scripting, scraping, any automation outside official API" among prohibited activities, and say "Non-API automation (scraping, browser automation) results in permanent suspension" and "There are no exceptions" [10]. The real screen is the main way; Noyau for Chrome is the second. The Mac waits for the reader of the signed helper.
12. Decided on 29 December 2026: an answer through an official API leaves only when the @handle or the ID of the connected account is the one chosen for the project. A display name never counts: two Facebook Pages can have the same one. A Page without a username is known by its ID. A project whose account was chosen by its display name shows "To do" with the account to choose, and nothing leaves until then.

## Not verified

- Meta: comments from the public while the app is in development mode; needs one real test.
- Threads: whether Meta would approve keyword search for this use.
- YouTube: whether one standing consent is enough for later automatic comments. This is our reading of its rule.
- Answers from the computer: nothing was tried on the real sites or with a real account, only on made-up pages. Real pages of YouTube and Instagram may name their buttons or order their lines another way: then the answer waits for a person.
- Reddit's User Agreement and spam page could not be opened by our tools.

## Sources

Read on 25 December 2026. "Excerpt" means known only through search results.

1. YouTube, [Developer Policies](https://developers.google.com/youtube/terms/developer-policies), III.I.2 and III.E.3.d
2. YouTube, [Spam policy](https://support.google.com/youtube/answer/2801973?hl=en)
3. Bluesky, [Developer Guidelines](https://bsky.network/docs/developer-guidelines/)
4. AT Protocol, [Build an agent](https://atproto.com/guides/bot-tutorial), Bluesky's own tutorial
5. Meta, [Threads: create replies](https://developers.facebook.com/documentation/threads/retrieve-and-manage-replies/create-replies.md), [keyword search](https://developers.facebook.com/docs/threads/keyword-search/) and [mentions](https://developers.facebook.com/docs/threads/threads-mentions/)
6. Meta, [Instagram mentions](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/mentions/); Zernio, [Create comment](https://docs.zernio.com/v2/comments/create-comment), which states the limit to own media
7. Meta, [Pages comments](https://developers.facebook.com/documentation/pages-api/comments-mentions.md)
8. Zernio, [TikTok inbox](https://docs.zernio.com/platforms/tiktok/inbox); TikTok, [API for Business](https://business-api.tiktok.com/gateway/docs/index?identify_key=c0138ffadd90a955c1f0670a56fe348d1d40680b3c89461e09f78ed26785164b&language=ENGLISH&doc_id=1735713875563521) (excerpt)
9. X, [announcement of 23 February 2026](https://x.com/XDevelopers/status/2026084506822730185) (excerpt), [pricing](https://docs.x.com/x-api/getting-started/pricing), and [no free plan](https://devcommunity.x.com/t/no-free-plan/257026) (excerpt)
10. X, [Developer Guidelines](https://docs.x.com/developer-guidelines.md)
11. LinkedIn, [API Terms](https://www.linkedin.com/legal/l/api-terms-of-use), 3.1(26), revised 13 December 2022
12. LinkedIn, [Prohibited software](https://www.linkedin.com/help/linkedin/answer/a1341387/prohibited-software-and-extensions)
13. Meta, [Facebook terms](https://www.facebook.com/legal/terms), 3.2, 1 January 2025; [Instagram terms](https://help.instagram.com/581066165581870)
14. TikTok, [Integrity and authenticity](https://www.tiktok.com/community-guidelines/en/integrity-authenticity), 24 September 2026; [EEA terms](https://www.tiktok.com/legal/page/eea/terms-of-service/en), 4.5, effective 14 January 2027
15. Hacker News, [Guidelines](https://news.ycombinator.com/newsguidelines.html)
16. GitHub, [Acceptable Use Policies](https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies), sections 4 and 10
17. Discord, [Community Guidelines](https://discord.com/guidelines), rules 13 to 15
18. Meta, [Access levels](https://developers.facebook.com/docs/graph-api/overview/access-levels/)
19. LinkedIn, [Developer AI Policy](https://learn.microsoft.com/en-us/linkedin/marketing/developer-ai-policy?view=li-lms-2026-11), 14 January 2026
20. Google, [YouTube quota costs](https://developers.google.com/youtube/v3/determine_quota_cost)
21. Google, [OAuth refresh tokens](https://developers.google.com/identity/protocols/oauth2)
22. YouTube, [Terms of Service](https://www.youtube.com/t/terms), effective 15 December 2023, read on 28 December 2026
