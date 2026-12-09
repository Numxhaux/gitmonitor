const test = require("node:test");
const assert = require("node:assert/strict");
const {
  addContributorToMarkdown,
  addContributorToReadme,
  getAvatarUrl,
  isBotUser,
} = require("../../.github/scripts/update-contributors");

const SAMPLE_MD = `# Contributors

## Core Maintainer

| Avatar | GitHub | Role | Focus |
| :---: | :--- | :--- | :--- |
| <a href="https://github.com/ragul023"><img src="https://github.com/ragul023.png?size=80" width="40" height="40" alt="@ragul023" /></a> | [@ragul023](https://github.com/ragul023) | Creator & Maintainer | Architecture |

---

## Community Contributors

*No external community contributions yet—be the first! See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.*

<!--
When adding contributors, use:
| <a href="https://github.com/username"><img src="https://github.com/username.png?size=80" width="40" height="40" alt="@username" /></a> | [@username](https://github.com/username) | Contributor | Brief summary of contribution |
-->
`;

test("adds first community contributor with avatar and replaces placeholder cleanly", () => {
  const res = addContributorToMarkdown({
    markdown: SAMPLE_MD,
    username: "alice-dev",
    prNumber: 14,
    prTitle: "fix: handle | pipe in webhook title",
  });

  assert.equal(res.updated, true);
  assert.match(res.content, /\| Avatar \| GitHub \| Role \| Focus \|/);
  assert.match(
    res.content,
    /\| <a href="https:\/\/github\.com\/alice-dev"><img src="https:\/\/github\.com\/alice-dev\.png\?size=80" width="40" height="40" alt="@alice-dev" \/><\/a> \| \[@alice-dev\]\(https:\/\/github\.com\/alice-dev\) \| Contributor \| PR #14: fix: handle \\\| pipe in webhook title \|/
  );
  assert.doesNotMatch(res.content, /No external community contributions yet/);
});

test("uses GitHub avatar_url when provided and falls back for untrusted URLs", () => {
  assert.equal(
    getAvatarUrl("alice-dev", "https://avatars.githubusercontent.com/u/12345?v=4"),
    "https://avatars.githubusercontent.com/u/12345?v=4&s=80"
  );
  assert.equal(
    getAvatarUrl("alice-dev", "https://evil.example.com/img.png"),
    "https://github.com/alice-dev.png?size=80"
  );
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
  assert.match(second.content, /https:\/\/github\.com\/bob-dev\.png\?size=80/);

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

test("syncs contributors into README.md between CONTRIBUTORS markers without duplicating", () => {
  const sampleReadme = `# Repo

## Contributors

<!-- CONTRIBUTORS:START -->
| Avatar | GitHub | Role | Focus |
| :---: | :--- | :--- | :--- |
| <a href="https://github.com/ragul023"><img src="https://github.com/ragul023.png?size=80" width="40" height="40" alt="@ragul023" /></a> | [@ragul023](https://github.com/ragul023) | Creator & Maintainer | Maintainer |
<!-- CONTRIBUTORS:END -->
`;

  const added = addContributorToReadme({
    markdown: sampleReadme,
    username: "alice-dev",
    prNumber: 14,
    prTitle: "feat: export markdown",
  });

  assert.equal(added.updated, true);
  assert.match(added.content, /\[@alice-dev\]\(https:\/\/github\.com\/alice-dev\)/);
  assert.match(added.content, /<!-- CONTRIBUTORS:END -->/);

  const duplicate = addContributorToReadme({
    markdown: added.content,
    username: "alice-dev",
    prNumber: 15,
    prTitle: "fix: second pr",
  });
  assert.equal(duplicate.updated, false);
  assert.equal(duplicate.reason, "already-listed");
});
