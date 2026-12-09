const fs = require("fs");
const path = require("path");

const PLACEHOLDER_LINE =
  "*No external community contributions yet—be the first! See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.*";
const TABLE_HEADER = "| Avatar | GitHub | Role | Focus |\n| :---: | :--- | :--- | :--- |";

const getAvatarUrl = (username, avatarUrl = "") => {
  const cleanAvatar = String(avatarUrl || "").trim();
  if (/^https:\/\/avatars\.githubusercontent\.com\/[^\s"'<>]+$/i.test(cleanAvatar)) {
    const separator = cleanAvatar.includes("?") ? "&" : "?";
    return cleanAvatar.includes("s=") || cleanAvatar.includes("size=")
      ? cleanAvatar
      : `${cleanAvatar}${separator}s=80`;
  }
  return `https://github.com/${encodeURIComponent(username)}.png?size=80`;
};

const sanitizeSummary = (text = "") =>
  String(text || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\|/g, "\\|")
    .trim()
    .slice(0, 120);

const isBotUser = (username = "") =>
  !username || /\[bot\]$/i.test(username) || username.toLowerCase() === "dependabot";

/**
 * Add a merged PR author under "## Community Contributors" in CONTRIBUTORS.md if not already present.
 */
const addContributorToMarkdown = ({
  markdown,
  username,
  prNumber,
  prTitle = "",
  avatarUrl = "",
}) => {
  const cleanUser = String(username || "").trim();
  if (!cleanUser || isBotUser(cleanUser)) {
    return { updated: false, reason: "bot-or-empty", content: markdown };
  }

  const escapedUser = cleanUser.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const alreadyListedRegex = new RegExp(`\\[@${escapedUser}\\]\\(https://github\\.com/${escapedUser}\\)`, "i");
  if (alreadyListedRegex.test(markdown)) {
    return { updated: false, reason: "already-listed", content: markdown };
  }

  const summary = sanitizeSummary(prTitle);
  const contributionText = prNumber
    ? summary
      ? `PR #${prNumber}: ${summary}`
      : `PR #${prNumber}`
    : summary || "Merged pull request";
  const resolvedAvatarUrl = getAvatarUrl(cleanUser, avatarUrl);
  const newRow = `| <a href="https://github.com/${cleanUser}"><img src="${resolvedAvatarUrl}" width="40" height="40" alt="@${cleanUser}" /></a> | [@${cleanUser}](https://github.com/${cleanUser}) | Contributor | ${contributionText} |`;

  const sectionMarker = "## Community Contributors";
  const sectionIdx = markdown.indexOf(sectionMarker);
  if (sectionIdx === -1) {
    const trimmed = markdown.trimEnd();
    const content = `${trimmed}\n\n${sectionMarker}\n\n${TABLE_HEADER}\n${newRow}\n`;
    return { updated: true, reason: "section-created", content };
  }

  let updatedMarkdown = markdown;
  if (updatedMarkdown.includes(PLACEHOLDER_LINE)) {
    updatedMarkdown = updatedMarkdown.replace(
      PLACEHOLDER_LINE,
      `${TABLE_HEADER}\n${newRow}`
    );
    return { updated: true, reason: "added-first-contributor", content: updatedMarkdown };
  }

  const commentIdx = updatedMarkdown.indexOf("<!--", sectionIdx);
  if (commentIdx !== -1) {
    const before = updatedMarkdown.slice(0, commentIdx).trimEnd();
    const after = updatedMarkdown.slice(commentIdx);
    const content = `${before}\n${newRow}\n\n${after}`;
    return { updated: true, reason: "appended-before-comment", content };
  }

  const content = `${updatedMarkdown.trimEnd()}\n${newRow}\n`;
  return { updated: true, reason: "appended-end", content };
};

if (require.main === module) {
  const filePath = path.resolve(
    process.cwd(),
    process.env.CONTRIBUTORS_FILE || "CONTRIBUTORS.md"
  );
  const username = process.env.PR_AUTHOR || "";
  const prNumber = process.env.PR_NUMBER || "";
  const prTitle = process.env.PR_TITLE || "";
  const avatarUrl = process.env.PR_AVATAR_URL || "";

  const current = fs.readFileSync(filePath, "utf8");
  const result = addContributorToMarkdown({
    markdown: current,
    username,
    prNumber,
    prTitle,
    avatarUrl,
  });

  if (result.updated) {
    fs.writeFileSync(filePath, result.content, "utf8");
    console.log(`Updated ${filePath} for @${username} (${result.reason})`);
  } else {
    console.log(`Skipped ${filePath} for @${username || "unknown"} (${result.reason})`);
  }
}

module.exports = {
  addContributorToMarkdown,
  getAvatarUrl,
  isBotUser,
  sanitizeSummary,
};
