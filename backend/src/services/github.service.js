const axios = require("axios");

const githubApi = axios.create({
  baseURL: "https://api.github.com",
  headers: {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  },
});

const authConfig = (accessToken) => ({
  headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
});

const getGithubAccessToken = async (code) => {
  const response = await axios.post(
    "https://github.com/login/oauth/access_token",
    {
      client_id: process.env.GITHUB_CLIENT_ID,
      client_secret: process.env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: process.env.GITHUB_CALLBACK_URL,
    },
    {
      headers: {
        Accept: "application/json",
      },
    }
  );

  if (!response.data.access_token) {
    throw new Error(
      response.data.error_description ||
        "Failed to get GitHub access token"
    );
  }

  return response.data.access_token;
};

const getGithubUser = async (accessToken) => {
  const response = await githubApi.get("/user", authConfig(accessToken));

  return response.data;
};

const getGithubEmail = async (accessToken) => {
  const response = await githubApi.get("/user/emails", authConfig(accessToken));

  const primaryEmail = response.data.find(
    (email) => email.primary && email.verified
  );

  return primaryEmail?.email || null;
};

const getGithubRepositories = async (accessToken) => {
  const repositories = [];
  let page = 1;

  while (true) {
    const response = await githubApi.get("/user/repos", {
      ...authConfig(accessToken),
      params: {
        per_page: 100,
        page,
        sort: "updated",
        affiliation: "owner,collaborator,organization_member",
      },
    });

    repositories.push(...response.data);
    if (response.data.length < 100) {
      return repositories;
    }

    page += 1;
  }
};

const getGithubRepositoryById = async (accessToken, repositoryId) => {
  const response = await githubApi.get(
    `/repositories/${encodeURIComponent(repositoryId)}`,
    authConfig(accessToken)
  );
  return response.data;
};

const getGithubRepositoryByFullName = async (accessToken, owner, repository) => {
  const response = await githubApi.get(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`,
    authConfig(accessToken)
  );
  return response.data;
};

const getGithubRepositoryBranches = async ({
  accessToken,
  owner,
  repository,
}) => {
  const branches = [];
  let page = 1;
  const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/branches`;

  while (true) {
    const response = await githubApi.get(path, {
      ...authConfig(accessToken),
      params: { per_page: 100, page },
    });
    branches.push(...response.data);
    if (response.data.length < 100) return branches;
    page += 1;
  }
};

const getGithubBranchCommitPage = async ({
  accessToken,
  owner,
  repository,
  branch,
  page,
}) => {
  const response = await githubApi.get(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/commits`,
    {
      ...authConfig(accessToken),
      params: { sha: branch, per_page: 100, page },
    }
  );
  return response.data;
};

const getGithubRepositoryTree = async ({ accessToken, owner, repository, ref }) => {
  const response = await githubApi.get(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/git/trees/${encodeURIComponent(ref)}`,
    {
      ...authConfig(accessToken),
      params: { recursive: 1 },
    }
  );
  return response.data;
};

const getGithubFileContent = async ({ accessToken, owner, repository, path, ref }) => {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const response = await githubApi.get(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/contents/${encodedPath}`,
    {
      ...authConfig(accessToken),
      params: { ref },
    }
  );
  if (response.data?.encoding !== "base64" || typeof response.data.content !== "string") {
    throw new Error(`GitHub returned unsupported content for ${path}`);
  }
  return Buffer.from(response.data.content, "base64").toString("utf8");
};

const configureRepositoryWebhook = async ({
  accessToken,
  owner,
  repository,
  webhookUrl,
  secret,
  events,
}) => {
  const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/hooks`;
  const payload = {
    name: "web",
    active: true,
    events,
    config: {
      url: webhookUrl,
      content_type: "json",
      secret,
      insecure_ssl: "0",
    },
  };
  const config = authConfig(accessToken);
  const existingHooks = await githubApi.get(path, {
    ...config,
    params: { per_page: 100 },
  });
  const existingHook = existingHooks.data.find(
    (hook) => hook.config?.url === webhookUrl
  );

  if (existingHook) {
    const response = await githubApi.patch(
      `${path}/${existingHook.id}`,
      payload,
      config
    );
    return { hook: response.data, created: false };
  }

  const response = await githubApi.post(path, payload, config);
  return { hook: response.data, created: true };
};

const setRepositoryWebhookActive = async ({
  accessToken,
  owner,
  repository,
  webhookId,
  active,
}) => {
  const response = await githubApi.patch(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/hooks/${encodeURIComponent(webhookId)}`,
    { active },
    authConfig(accessToken)
  );
  return response.data;
};

const deleteRepositoryWebhook = async ({
  accessToken,
  owner,
  repository,
  webhookId,
}) => {
  try {
    await githubApi.delete(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/hooks/${encodeURIComponent(webhookId)}`,
      authConfig(accessToken)
    );
  } catch (error) {
    if (error.response?.status !== 404) {
      throw error;
    }
  }
};

const getGithubRepositoryWebhooks = async ({
  accessToken,
  owner,
  repository,
}) => {
  const response = await githubApi.get(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/hooks`,
    {
      ...authConfig(accessToken),
      params: { per_page: 100 },
    }
  );
  return Array.isArray(response.data) ? response.data : [];
};

const getGithubWebhookDeliveries = async ({
  accessToken,
  owner,
  repository,
  webhookId,
  perPage = 50,
}) => {
  const response = await githubApi.get(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/hooks/${encodeURIComponent(webhookId)}/deliveries`,
    {
      ...authConfig(accessToken),
      params: { per_page: Math.min(Math.max(Number(perPage) || 50, 1), 100) },
    }
  );
  return Array.isArray(response.data) ? response.data : [];
};

const getGithubWebhookDeliveryDetails = async ({
  accessToken,
  owner,
  repository,
  webhookId,
  deliveryId,
}) => {
  const response = await githubApi.get(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/hooks/${encodeURIComponent(webhookId)}/deliveries/${encodeURIComponent(deliveryId)}`,
    authConfig(accessToken)
  );
  return response.data;
};

const redeliverGithubWebhookDelivery = async ({
  accessToken,
  owner,
  repository,
  webhookId,
  deliveryId,
}) => {
  await githubApi.post(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/hooks/${encodeURIComponent(webhookId)}/deliveries/${encodeURIComponent(deliveryId)}/attempts`,
    {},
    authConfig(accessToken)
  );
};

module.exports = {
  getGithubAccessToken,
  getGithubUser,
  getGithubEmail,
  getGithubRepositories,
  getGithubRepositoryById,
  getGithubRepositoryByFullName,
  getGithubRepositoryBranches,
  getGithubBranchCommitPage,
  getGithubRepositoryTree,
  getGithubFileContent,
  configureRepositoryWebhook,
  setRepositoryWebhookActive,
  deleteRepositoryWebhook,
  getGithubRepositoryWebhooks,
  getGithubWebhookDeliveries,
  getGithubWebhookDeliveryDetails,
  redeliverGithubWebhookDelivery,
};