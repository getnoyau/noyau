---
name: verify
description: Run the app and exercise a change the way a user would, with real output or a screenshot as proof - start from a fresh clone, get test data, try the change, then one case that must fail. Use before saying a change works, before a commit or a pull request, and when asked to verify or prove something.
---

# Verify a change

Tests passing is not proof that the change works. Run the real thing and show what it did.

## 0. Is this skill filled in?
Look at "This project" at the end. If it still has `TODO`, fill it in first:
1. Find how the app starts: README, `package.json` scripts, `Makefile`, `docker-compose.yml`, CI workflow.
2. Run each command yourself and write down the ones that worked, with the URL or output that shows the app is ready.
3. Try them from a fresh clone in a temporary folder (`git clone . "$(mktemp -d)/check"`). Whatever is missing there (a variable, a service, a build step) goes into the list.
4. Never write a secret value: name the variable and where to get it.

## 1. Start it
- Use the commands under "This project". Use a free port and a separate data folder or test database, never production.
- Wait for the ready sign (a URL that answers, a log line), not for a fixed time.
- Does not start? Report the exact error and stop. Do not fall back to "the tests pass".

## 2. Get test data
- Create what the change needs with the seed command, fixtures or the app itself.
- Include the awkward case: empty list, very long text, missing field, second user.

## 3. Exercise the change
- Do exactly what the user would do: click through the screen, call the endpoint, run the command.
- Keep the evidence: a screenshot for an interface (wide and phone sizes), the full command and its output for the rest.
- Look at the evidence. A screenshot nobody opened proves nothing.

## 4. One step that must fail
- Try an input that must be refused: wrong password, invalid value, missing right. It must fail with the right message.
- Then check that your verification can fail: undo the change in a scratch copy, or look at the version before it, and confirm the same steps give the old result. If they still pass, they do not test the change.

## 5. Clean up and report
- Stop what you started and delete the temporary data, only what you created.
- Report in this form:

| Step | Command or action | Expected | Seen |
|---|---|---|---|

- Add the evidence, what you did not check, and why. Say "not verified" when it was not.

## This project
Keep this section short and true: correct it as soon as a command stops working.

- Install: `TODO`
- Start: `TODO` (ready when: `TODO`)
- Test data: `TODO`
- Test account, without its password: `TODO`
- Stop and clean up: `TODO`
- Must fail: `TODO`
- Known traps: `TODO`
