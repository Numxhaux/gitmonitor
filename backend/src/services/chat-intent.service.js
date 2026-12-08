const REPO_OR_GITHUB_PATTERNS = [
  /\b(repo|repos|repository|repositories|github|git|commit|commits|committed|committing|branch|branches|pull\s*requests?|prs?|issues?|webhooks?|contributors?|collaborators?|maintainers?|merges?|merged|merging|push|pushes|pushed|pushing|sha|shas|diffs?|codebase|source\s*code|readme|changelog|package\.json|pyproject\.toml|cargo\.toml|go\.mod|ci\/cd|stargazers?|monitored|branch\s*sync|synced)\b/i,
  /\b(this\s+project|the\s+project|my\s+project|this\s+app|the\s+app|my\s+app|this\s+code|the\s+code|these\s+files?|the\s+files?|folder\s+structure|project\s+structure|directory\s+structure|in\s+the\s+backend|in\s+the\s+frontend)\b/i,
  /\b(webhook\s+activity|daily\s+activity|commit\s+timing|peak\s+hour|peak\s+day|event\s+count|event\s+types?|activity\s+stats?|repository\s+analytics|repo\s+stats?|github\s+stats?|project\s+dependencies|project\s+tests?)\b/i,
  /\bhow\s+(?:does\s+|do\s+)?(?:the\s+|our\s+|my\s+|this\s+)?(?:auth|authentication|login|oauth|jwt|rag|webhook|webhooks|sync|api|backend|frontend|database|project|app)\s+works?\b/i,
  /\b(?:auth|authentication|login|oauth)\s+flow\b/i,
  /(?:^|\s|["'`])[\w.-]+\/(?:[\w.-]+\/)*[\w.-]+\.(?:js|jsx|ts|tsx|py|go|rs|java|cs|rb|php|sh|sql|md|mdx|json|ya?ml|toml|css|html)\b/i,
  /(?:^|\s|["'`])[\w.-]+\.(?:js|jsx|ts|tsx|py|go|rs|java|cs|rb|php|sh|sql|md|mdx|json|ya?ml|toml)\b/i,
];

const FOLLOW_UP_PATTERN =
  /^(?:tell\s+me\s+more|more\s+details|explain\s+(?:it|that|this|more)|what\s+about|how\s+about|why\??|elaborate|expand\s+on|summarize\s+that|which\s+(?:file|files|branch|branches|commit|commits)|who\s+else|show\s+more)\b/i;

const EXPLICIT_GENERAL_TOPIC_PATTERN =
  /\b(unrelated|different\s+topic|general\s+question|not\s+about\s+the\s+repo)\b/i;

/**
 * Determine whether a user message should trigger Repository/GitHub RAG + statistical analysis
 * ("rag") or be handled as a normal conversational OpenAI-style chat ("general").
 */
const classifyChatIntent = ({ question = "", history = [] } = {}) => {
  const normalized = String(question || "").trim();
  if (!normalized) {
    return { mode: "general", reason: "empty" };
  }

  if (EXPLICIT_GENERAL_TOPIC_PATTERN.test(normalized)) {
    return { mode: "general", reason: "explicit-general" };
  }

  for (const pattern of REPO_OR_GITHUB_PATTERNS) {
    if (pattern.test(normalized)) {
      return { mode: "rag", reason: "repo-or-github-match" };
    }
  }

  // If the previous assistant turn was a RAG response and the user sends a short follow-up,
  // stay in RAG mode so follow-up questions keep repository context.
  if (Array.isArray(history) && history.length > 0 && FOLLOW_UP_PATTERN.test(normalized)) {
    const lastAssistantMsg = [...history]
      .reverse()
      .find((entry) => entry && entry.role === "assistant");
    if (lastAssistantMsg?.mode === "rag") {
      return { mode: "rag", reason: "rag-follow-up" };
    }
  }

  return { mode: "general", reason: "general-chat" };
};

module.exports = {
  classifyChatIntent,
};
