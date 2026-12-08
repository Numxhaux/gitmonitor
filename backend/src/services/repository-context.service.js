const {
  getGithubRepositoryTree,
  getGithubFileContent,
} = require("./github.service");

const MAX_FILES = 10;
const MAX_FILE_CHARACTERS = 6000;
const MAX_TOTAL_CHARACTERS = 24000;
const MAX_CODE_FILE_BYTES = 80_000;
const MAX_DOC_FILE_BYTES = 500_000;
const IGNORED_PATH_PARTS = new Set([
  ".git",
  "node_modules",
  "vendor",
  "dist",
  "build",
  "coverage",
  "fixtures",
]);
const IGNORED_FILE_PATTERN =
  /(^|\/)\.(?:env(?:\.|$)|npmrc$|pypirc$|netrc$|dockerconfigjson$)|(^|\/)(?:secrets?|credentials?)(?:\/|\.|$)|(^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|poetry\.lock|composer\.lock|gemfile\.lock|cargo\.lock)$|\.(?:lock|pem|key|crt|cer|p12|pfx)$/i;
const TOKEN_IGNORES = new Set([
  "about", "after", "all", "are", "can", "does", "from", "give", "help",
  "how", "into", "most", "please", "repo", "repository", "show", "tell",
  "that", "the", "their", "there", "this", "what", "when", "where", "which",
  "who", "with", "would",
]);

const getQueryTokens = (question) =>
  [...new Set(
    question
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 2 && !TOKEN_IGNORES.has(token))
  )];

const isReadmeFile = (filePath = "") => {
  const base = String(filePath || "").split("/").pop() || "";
  return /^readme(?:\.[^/]*)?$/i.test(base);
};

const isMarkdownDocFile = (filePath = "") =>
  /\.(?:md|mdx|rst)$/i.test(String(filePath || ""));

const isEligibleFile = (entry) => {
  if (!entry || entry.type !== "blob" || !entry.path || IGNORED_FILE_PATTERN.test(entry.path)) {
    return false;
  }

  const maxSize = isReadmeFile(entry.path) || isMarkdownDocFile(entry.path)
    ? MAX_DOC_FILE_BYTES
    : MAX_CODE_FILE_BYTES;
  if (typeof entry.size === "number" && entry.size > maxSize) {
    return false;
  }

  const parts = entry.path.toLowerCase().split("/");
  if (parts.some((part) => IGNORED_PATH_PARTS.has(part))) return false;
  return /\.(?:md|mdx|txt|rst|json|ya?ml|toml|js|jsx|ts|tsx|py|go|rs|java|cs|rb|php|sh|sql|html|css)$/i.test(entry.path);
};

const scorePath = (path, tokens) => {
  const normalizedPath = path.toLowerCase();
  return tokens.reduce(
    (score, token) => score + (normalizedPath.includes(token) ? 1 : 0),
    0
  );
};

const selectFiles = (entries, question) => {
  const files = entries.filter(isEligibleFile);
  const readmes = files
    .filter((file) => /^readme(?:\.[^/]*)?$/i.test(file.path.split("/").pop()))
    .sort((left, right) => left.path.split("/").length - right.path.split("/").length);
  const tests = files
    .filter((file) => /(^|\/)(__tests__|tests?|spec)(\/|$)|\.(test|spec)\.[^.]+$/i.test(file.path))
    .sort((left, right) => {
      const scoreDifference =
        scorePath(right.path, getQueryTokens(question)) -
        scorePath(left.path, getQueryTokens(question));
      return scoreDifference || left.path.localeCompare(right.path);
    });
  const manifests = files.filter((file) =>
    /(^|\/)(package\.json|pyproject\.toml|cargo\.toml|go\.mod)$/i.test(file.path)
  );
  const tokens = getQueryTokens(question);
  const relatedFiles = files
    .filter((file) => !readmes.includes(file) && !tests.includes(file) && !manifests.includes(file))
    .map((file) => ({ file, score: scorePath(file.path, tokens) }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score || left.file.path.localeCompare(right.file.path))
    .map(({ file }) => file);

  return [...readmes.slice(0, 2), ...tests.slice(0, 4), ...manifests.slice(0, 2), ...relatedFiles]
    .filter((file, index, selected) =>
      selected.findIndex((candidate) => candidate.path === file.path) === index
    )
    .slice(0, MAX_FILES);
};

const redactFileContent = (content) =>
  content
    .replace(/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g, "[REDACTED PRIVATE KEY]")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,})\b/g, "[REDACTED]")
    .replace(
      /(["']?[A-Za-z0-9_.-]*(?:secret|token|password|api[_-]?key|private[-_]?key)[A-Za-z0-9_.-]*["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi,
      "$1[REDACTED]"
    )
    .replace(
      /^(\s*(?:export\s+)?[A-Za-z0-9_.-]*(?:secret|token|password|api[_-]?key|private[-_]?key)[A-Za-z0-9_.-]*\s*[:=]\s*).+$/gim,
      "$1[REDACTED]"
    );

const getRepositoryContext = async ({
  accessToken,
  owner,
  repository,
  ref,
  private: isPrivate = false,
  question,
}) => {
  if (!owner || !repository || !ref) {
    const error = new Error(
      "Repository metadata is incomplete. Refresh the connected repository from GitHub."
    );
    error.statusCode = 409;
    throw error;
  }
  if (isPrivate && !accessToken) {
    const error = new Error(
      "Connect or reconnect GitHub to grant access to this private repository."
    );
    error.statusCode = 409;
    throw error;
  }

  let tree;
  try {
    tree = await getGithubRepositoryTree({
      accessToken,
      owner,
      repository,
      ref,
    });
  } catch (error) {
    if (error && typeof error === "object") error.githubOperation = "tree";
    throw error;
  }
  const candidates = selectFiles(tree.tree || [], question);
  const context = [];
  let totalCharacters = 0;

  for (const file of candidates) {
    if (totalCharacters >= MAX_TOTAL_CHARACTERS) break;
    let rawContent;
    try {
      rawContent = await getGithubFileContent({
        accessToken,
        owner,
        repository,
        path: file.path,
        ref,
      });
    } catch (error) {
      if (error && typeof error === "object") {
        error.githubOperation = "file";
        error.githubPath = file.path;
      }
      throw error;
    }
    const remaining = MAX_TOTAL_CHARACTERS - totalCharacters;
    const content = redactFileContent(rawContent).slice(
      0,
      Math.min(MAX_FILE_CHARACTERS, remaining)
    );
    if (!content.trim()) continue;
    context.push({ path: file.path, content });
    totalCharacters += content.length;
  }

  return context;
};

module.exports = {
  getRepositoryContext,
  selectFiles,
  isEligibleFile,
  isReadmeFile,
  isMarkdownDocFile,
  redactFileContent,
  getQueryTokens,
};
