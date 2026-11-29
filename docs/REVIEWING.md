# Reviewing a pull request

A review here aims for a correct verdict at the lowest cost: light, quick, few tokens.

- **Scope.** Read the Issue's acceptance and `git diff base...head`. Open other files only where the diff or an
  acceptance item needs them; do not survey the codebase.
- **Checks.** Run `node --test` once, from the repository root, on the head. Run `web-ext lint` only when
  `Firefox/manifest.json`, the packaging or `Firefox/lib/` changed. Run the Chrome smoke test only when the Chrome
  package, `background.js` or the popup changed, and only if `EM_TEST_CHROME` is set. Run nothing twice, and do not
  rebuild vendored libraries or install packages unless the change itself needs it.
- **Judge acceptance, not taste.** A FAIL needs a missed acceptance item, a bug, data loss or a security problem.
  Style, naming and refactoring ideas are not blockers and not conditions; leave them out.
- **Report briefly.** One line of evidence per acceptance item (a command and its result, or `file:line`); a summary
  of two sentences at most.
