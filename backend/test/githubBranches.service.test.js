const test = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");

const servicePath = require.resolve("../src/services/github.service");

test("paginates repository branches and requests branch commit pages", async (t) => {
    const originalCreate = axios.create;
    const requests = [];
    axios.create = () => ({
        get: async (path, config) => {
            requests.push({ path, config });
            if (path.endsWith("/branches")) {
                return {
                    data: config.params.page === 1
                        ? Array.from({ length: 100 }, (_, index) => ({ name: `branch-${index}` }))
                        : [{ name: "contributor/feature" }],
                };
            }
            return { data: [{ sha: `commit-page-${config.params.page}` }] };
        },
    });
    delete require.cache[servicePath];
    const githubService = require(servicePath);

    t.after(() => {
        axios.create = originalCreate;
        delete require.cache[servicePath];
    });

    const branches = await githubService.getGithubRepositoryBranches({
        accessToken: "test-token",
        owner: "owner",
        repository: "repo",
    });
    assert.equal(branches.length, 101);
    assert.deepEqual(requests.slice(0, 2).map(({ config }) => config.params), [
        { per_page: 100, page: 1 },
        { per_page: 100, page: 2 },
    ]);

    const commits = await githubService.getGithubBranchCommitPage({
        accessToken: "test-token",
        owner: "owner",
        repository: "repo",
        branch: "contributor/feature",
        page: 3,
    });
    assert.deepEqual(commits, [{ sha: "commit-page-3" }]);
    assert.equal(requests[2].config.params.sha, "contributor/feature");
    assert.equal(requests[2].config.params.page, 3);
    assert.equal(requests[2].config.headers.Authorization, "Bearer test-token");
});
