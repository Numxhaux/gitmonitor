import { del, get, patch, post } from "./api";

const getRepositories = () => get("/repositories");

const getAvailableRepositories = () => get("/repositories/available");

const connectRepository = (data) => post("/repositories", data);

const updateRepositoryWebhook = (id) => post(`/repositories/${id}/webhook`);

const pauseRepositoryMonitoring = (id) => patch(`/repositories/${id}/pause`);

const deleteWebhook = (id) => del(`/repositories/${id}/webhook`);

const deleteRepository = (id) => del(`/repositories/${id}`);

const stopMonitoring = deleteRepository;

const recoverAllWebhooks = () => post("/repositories/webhooks/recover-all");

export {
  getRepositories,
  getAvailableRepositories,
  connectRepository,
  updateRepositoryWebhook,
  pauseRepositoryMonitoring,
  deleteWebhook,
  deleteRepository,
  recoverAllWebhooks,
  stopMonitoring,
};
