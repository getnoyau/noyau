---
name: review-rules
description: Write or improve REVIEW.md, the short file that tells an AI reviewer what matters in this repository - worst failure, evidence, past breakages, what to skip. Use when setting up code review, after a bug slipped through a review, or when reviews are noisy.
---

# Review rules

`REVIEW.md` sits at the root of the repository. Reviewers read it from the branch a pull request goes to, so a change to it counts only once merged.

## Write it
1. No `REVIEW.md` yet? Copy the one next to this file to the root of the repository.
2. Replace the first line with the worst failure of this project, in concrete terms: "an order is charged twice", not "bugs".
3. Find what broke before: reverted commits (`git log --grep=revert -i`), fixes that followed a merge within days, review comments that came back more than once.
4. Add one line for each: "When <this part> changes, check <what broke there last time>."
5. Remove the `<!-- -->` hints.

## Keep it short
- One page at most. Every line must change what a reviewer reports; delete the others.
- A rule a tool can check belongs in a lint rule, a test or CI, not here.
- No description of the code and no general advice ("write clean code").
- Keep the evidence rule (file and line) and the limit on nits: they are what keeps reviews worth reading.

## After a bug slipped through
Ask whether a test would have caught it. If so, write the test. If not, add one line here and link the bug in the commit message.

## Check it
Review a past pull request that contained a known bug with the new rules. The bug must be reported, with at most five nits.
