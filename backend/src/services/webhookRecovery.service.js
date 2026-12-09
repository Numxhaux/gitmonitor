const mongoose = require("mongoose");
const Repository = require("../models/Repository.model");
const User = require("../models/User.model");
const Event = require("../models/Events.models");
const {
  getGithubWebhookDeliveries,
  redeliverGithubWebhookDelivery,
} = require("./github.service");

const DEFAULT_MAX_AGE_HOURS = 48;
const MAX_REDELIVERIES_PER_REPO = 15;
const USER_RECOVERY_COOLDOWN_MS = 2 * 60_000;

const lastUserRecoveryAt = new Map();
const activeRepoRecoveries = new Set();

const isFailedDelivery = (delivery) => {
  if (!delivery || !delivery.id || delivery.event === "ping") {
    return false;
  }
  if (delivery.redelivery === true && delivery.status === "OK") {
    return false;
  }
  const statusCode = Number(delivery.status_code) || 0;
  return delivery.status !== "OK" || statusCode === 0 || statusCode >= 400;
};

const isWithinMaxAge = (deliveredAt, maxAgeHours, now = Date.now()) => {
  if (!deliveredAt) return true;
  const timestamp = new Date(deliveredAt).getTime();
  if (Number.isNaN(timestamp)) return true;
  return now - timestamp <= maxAgeHours * 60 * 60 * 1000;
};

/**
 * Inspect recent GitHub webhook deliveries for a repository and trigger redelivery
 * for failed/timed-out events that are not yet stored in MongoDB.
 */
const recoverMissedWebhooksForRepository = async ({
  repository,
  accessToken,
  maxAgeHours = DEFAULT_MAX_AGE_HOURS,
}) => {
  if (
    !repository?._id ||
    !repository.monitoringEnabled ||
    !repository.webhookId ||
    !repository.owner?.username ||
    !repository.name ||
    !accessToken
  ) {
    return { checked: 0, missed: 0, redelivered: 0, skipped: true };
  }

  const repoKey = String(repository._id);
  if (activeRepoRecoveries.has(repoKey)) {
    return { checked: 0, missed: 0, redelivered: 0, skipped: true };
  }

  activeRepoRecoveries.add(repoKey);
  try {
    const deliveries = await getGithubWebhookDeliveries({
      accessToken,
      owner: repository.owner.username,
      repository: repository.name,
      webhookId: repository.webhookId,
      perPage: 30,
    });

    const now = Date.now();
    const candidates = deliveries.filter(
      (delivery) =>
        isFailedDelivery(delivery) &&
        isWithinMaxAge(delivery.delivered_at, maxAgeHours, now)
    );

    if (candidates.length === 0) {
      return { checked: deliveries.length, missed: 0, redelivered: 0, skipped: false };
    }

    const guids = candidates
      .map((item) => (item.guid ? String(item.guid) : ""))
      .filter(Boolean);

    const existingEvents = guids.length
      ? await Event.find({ deliveryId: { $in: guids } }).select("deliveryId").lean()
      : [];
    const storedDeliveryIds = new Set(existingEvents.map((e) => e.deliveryId));

    const toRedeliver = candidates
      .filter((item) => !item.guid || !storedDeliveryIds.has(String(item.guid)))
      .slice(0, MAX_REDELIVERIES_PER_REPO);

    let redelivered = 0;
    for (const delivery of toRedeliver) {
      try {
        await redeliverGithubWebhookDelivery({
          accessToken,
          owner: repository.owner.username,
          repository: repository.name,
          webhookId: repository.webhookId,
          deliveryId: delivery.id,
        });
        redelivered += 1;
      } catch (err) {
        console.warn(
          `Webhook redelivery failed for ${repository.owner.username}/${repository.name} delivery ${delivery.id}:`,
          err.response?.status || err.message
        );
      }
    }

    return {
      checked: deliveries.length,
      missed: toRedeliver.length,
      redelivered,
      skipped: false,
    };
  } finally {
    activeRepoRecoveries.delete(repoKey);
  }
};

const recoverMissedWebhooksForUser = async (userId, { force = false } = {}) => {
  if (!userId || mongoose.connection.readyState !== 1) {
    return { repositoriesChecked: 0, redelivered: 0 };
  }

  const key = String(userId);
  const now = Date.now();
  const lastRun = lastUserRecoveryAt.get(key) || 0;
  if (!force && now - lastRun < USER_RECOVERY_COOLDOWN_MS) {
    return { repositoriesChecked: 0, redelivered: 0, throttled: true };
  }
  lastUserRecoveryAt.set(key, now);

  const [user, repositories] = await Promise.all([
    User.findById(userId).select("+githubAccessToken").lean(),
    Repository.find({
      userId,
      monitoringEnabled: true,
      webhookId: { $exists: true, $ne: null },
    })
      .select("_id owner name webhookId monitoringEnabled")
      .lean(),
  ]);

  if (!user?.githubAccessToken || repositories.length === 0) {
    return { repositoriesChecked: 0, redelivered: 0 };
  }

  let redelivered = 0;
  for (const repository of repositories) {
    try {
      const result = await recoverMissedWebhooksForRepository({
        repository,
        accessToken: user.githubAccessToken,
      });
      redelivered += result.redelivered;
    } catch (err) {
      console.warn(
        `Webhook recovery check skipped for ${repository.owner?.username}/${repository.name}:`,
        err.response?.status || err.message
      );
    }
  }

  return { repositoriesChecked: repositories.length, redelivered };
};

const recoverMissedWebhooksOnStartup = async () => {
  if (mongoose.connection.readyState !== 1) return { repositoriesChecked: 0, redelivered: 0 };

  const repositories = await Repository.find({
    monitoringEnabled: true,
    webhookId: { $exists: true, $ne: null },
  })
    .select("_id userId owner name webhookId monitoringEnabled")
    .lean();

  if (repositories.length === 0) {
    return { repositoriesChecked: 0, redelivered: 0 };
  }

  const userIds = [...new Set(repositories.map((repo) => String(repo.userId)))];
  const users = await User.find({ _id: { $in: userIds } })
    .select("_id +githubAccessToken")
    .lean();
  const tokenByUser = new Map(
    users.map((u) => [String(u._id), u.githubAccessToken || ""])
  );

  let redelivered = 0;
  for (const repository of repositories) {
    const accessToken = tokenByUser.get(String(repository.userId));
    if (!accessToken) continue;
    try {
      const result = await recoverMissedWebhooksForRepository({
        repository,
        accessToken,
      });
      redelivered += result.redelivered;
    } catch (err) {
      console.warn(
        `Startup webhook recovery skipped for ${repository.owner?.username}/${repository.name}:`,
        err.response?.status || err.message
      );
    }
  }

  if (redelivered > 0) {
    console.log(`Startup webhook recovery triggered ${redelivered} missed redeliveries`);
  }

  return { repositoriesChecked: repositories.length, redelivered };
};

module.exports = {
  isFailedDelivery,
  isWithinMaxAge,
  recoverMissedWebhooksForRepository,
  recoverMissedWebhooksForUser,
  recoverMissedWebhooksOnStartup,
};
