const test = require("node:test");
const assert = require("node:assert/strict");
const {
  addContributorToMarkdown,
  isBotUser,
} = require("../../.github/scripts/update-contributors");

const SAMPLE_MD = `# Contributors

## Core Maintainer

| GitHub | Role | Focus |
| :--- | :--- | :--- |
| [@ragul023](https://github.com/ragul023) | Creator & Maintainer | Architecture |

---

## Community Contributors

*No external community contributions yet—be the first! See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.*

<!--
When adding contributors, use:
| [@username](https://github.com/username) | Contributor | Brief summary of contribution |
-->
`;

test("adds first community contributor and replaces placeholder cleanly", () => {
  const res = addContributorToMarkdown({
    markdown: SAMPLE_MD,
    username: "alice-dev",
    prNumber: 14,
    prTitle: "fix: handle | pipe in webhook title",
  });

  assert.equal(res.updated, true);
  assert.match(res.content, /\| GitHub \| Role \| Focus \|/);
  assert.match(
    res.content,
    /\| \[@alice-dev\]\(https:\/\/github\.com\/alice-dev\) \| Contributor \| PR #14: fix: handle \\\| pipe in webhook title \|/
  );
  assert.doesNotMatch(res.content, /No external community contributions yet/);
});

test("appends subsequent contributors without duplicating existing users or bots", () => {
  const first = addContributorToMarkdown({
    markdown: SAMPLE_MD,
    username: "alice-dev",
    prNumber: 14,
    prTitle: "fix: navbar toggle",
  });
  const second = addContributorToMarkdown({
    markdown: first.content,
    username: "bob-dev",
    prNumber: 18,
    prTitle: "feat: dark mode polish",
  });

  assert.equal(second.updated, true);
  assert.match(second.content, /@alice-dev/);
  assert.match(second.content, /@bob-dev/);

  const duplicate = addContributorToMarkdown({
    markdown: second.content,
    username: "ragul023",
    prNumber: 20,
    prTitle: "chore: update docs",
  });
  assert.equal(duplicate.updated, false);
  assert.equal(duplicate.reason, "already-listed");

  assert.equal(isBotUser("github-actions[bot]"), true);
  const botSkip = addContributorToMarkdown({
    markdown: second.content,
    username: "dependabot[bot]",
    prNumber: 21,
    prTitle: "chore(deps): bump",
  });
  assert.equal(botSkip.updated, false);
});
