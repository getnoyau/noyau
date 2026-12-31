# Instagram keys with Unified login: what the real trial must settle

A first real run on 31/12/2026 (app of type Business, use case "Other") answered part of this list; see "Seen" below. Publishing and Live are still untried. Do not merge the recipe before the Social version that reads `EAA` keys is published, and this trial.

Run "Create it for me" for Instagram with a Meta app created today, and note for each point what Meta showed.

1. **Messages.** In the new configuration, can `instagram_manage_messages` be removed? If not, did the agent ask before going on? If it can, the sentence about messages in the service's note, prerequisites of the playbook and Social's form can go.
2. **Redirect address.** Does the dashboard ask for an https redirect URL before it gives a test token? If it does, is any page of the person's accepted? If it never does, remove that step from the recipe.
3. **Tester invitation.** Where does the app made for Unified login offer "Add account", and is the invitation found in Instagram on the web under Settings > Website permissions > Apps and websites > Tester Invites?
4. **The token itself.** Does it start with `EAA`, does the check pass (the account is listed, its `reach` is read), and what expiry does Meta show?
5. **Publishing in development mode.** Does a post to one's own account work without app review, and do other people see it? Check from a signed-out browser.
6. **Going Live.** What does the dashboard require to switch to Live, and does it ask for an app review or a business verification?
7. **The publishing right.** With "Figures only", is `content_publishing_limit` refused (code 10 or 200)? Can `instagram_content_publish` be removed from the default configuration?
8. **Direct upload.** Does a key made with "Generate token" upload a reel?
9. **The account kept.** What is saved as the Instagram account, confirmed or kept, must be the username and not the display name: the check compares it with `username`.

Seen on 31/12/2026, Meta in English:

- The configuration needs the product "Facebook Login for Business", which the app did not have; `instagram_manage_messages` could be removed.
- No redirect address was asked for.
- The tester was added under App roles > Roles > Add People, and accepted on instagram.com/accounts/manage_access.
- The token starts with `EAB`, "Token will never expire", and shows once in "Token generated", behind an "I understand" box.
- At 853 px wide, "See more" and "Close" near the right edge did nothing until the zoom was 80%; the cause is not known.

If Noyau's check refuses a good token, the server log has `[access] Instagram account list refused: … code …`: code 100 can be a wrong field or version on our side, not a wrong token.

## Facebook Pages (same day)

The Facebook recipe has no recorded trial on a real account.

1. **One app.** Do the use cases "Manage everything on your Page" and "Manage messaging & content on Instagram" go on one app, and does Graph API Explorer then offer every right of both?
2. **The token.** Do the three figure rights pass the check, and `pages_manage_posts` when posts are chosen? Does "Extend Access Token" give about 60 days, and is the date shown right?
3. **Rights for posting.** Is a text post, a photo and a reel accepted with `pages_manage_posts`, or are `publish_video`, `pages_manage_engagement` or `pages_read_user_engagement` needed?
4. **Live.** Does the app have a Live switch at all? After it, is a post seen from a signed-out browser, and does the key still publish without App Review?
