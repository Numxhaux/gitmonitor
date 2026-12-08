import { get, post } from "./api";

const getRepositoryBranches = (repositoryId) =>
  get(`/repositories/${repositoryId}/branches`);

const getRepositoryBranchSyncStatus = (repositoryId) =>
  get(`/repositories/${repositoryId}/branches/sync`);

const startRepositoryBranchSync = (repositoryId) =>
  post(`/repositories/${repositoryId}/branches/sync`);

const getRepositoryBranchCommits = (repositoryId, params) =>
  get(`/repositories/${repositoryId}/branch-commits`, { params });

const getRepositoryBranchContributors = (repositoryId, params) =>
  get(`/repositories/${repositoryId}/branch-contributors`, { params });

export {
  getRepositoryBranches,
  getRepositoryBranchSyncStatus,
  startRepositoryBranchSync,
  getRepositoryBranchCommits,
  getRepositoryBranchContributors,
};
