const mongoose = require("mongoose");
const Repository = require("../models/Repository.model");
const User = require("../models/User.model");
const Event = require("../models/Events.models");
const eventDispatcher = require("./eventdispatcher.service");
const {
  getGithubRepositoryWebhooks,
  getGithubWebhookDeliveries,
  getGithubWebhookDeliveryDetails,
  redeliverGithubWebhookDelivery,
} = require("./github.service");

const DEFAULT_MAX_AGE_HOURS = 168; // 7 days
const MAX_RECOVERIES_PER_REPO = 25;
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

const isEligibleDelivery = (delivery, maxAgeHours, now = Date.now()) => {
  if (!delivery || !delivery.id || delivery.event === "ping") {
    return false;
  }
  return isWithinMaxAge(delivery.delivered_at, maxAgeHours, now);
};

const isWithinMaxAge = (deliveredAt, maxAgeHours, now = Date.now()) => {
  if (!deliveredAt) return true;
  const timestamp = new Date(deliveredAt).getTime();
  if (Number.isNaN(timestamp)) return true;
  return now - timestamp <= maxAgeHours * 60 * 60 * 1000;
};

const resolveWebhookId = async ({ repository, accessToken }) => {
  if (repository.webhookId) return repository.webhookId;

  const hooks = await getGithubRepositoryWebhooks({
    accessToken,
    owner: repository.owner.username,
    repository: repository.name,
  });
  if (hooks.length === 0) return null;

  const publicBase = (process.env.BACKEND_PUBLIC_URL || "").replace(/\/+$/, "");
  const expectedUrl = publicBase ? `${publicBase}/api/webhooks/github` : "";
  const matched =
    (expectedUrl && hooks.find((h) => h.config?.url === expectedUrl)) ||
    hooks.find((h) => String(h.config?.url || "").includes("/api/webhooks/github")) ||
    hooks[0];

  if (matched?.id) {
    if (mongoose.connection.readyState === 1) {
      await Repository.updateOne(
        { _id: repository._id },
        { $set: { webhookId: matched.id, webhookActive: Boolean(matched.active) } }
      ).catch(() => {});
    }
    return matched.id;
  }
  return null;
};

/**
 * Inspect recent GitHub webhook deliveries for a repository and directly ingest
 * any missed deliveries whose guid is not yet stored in MongoDB.
 */
const recoverMissedWebhooksForRepository = async ({
  repository,
  accessToken,
  maxAgeHours = DEFAULT_MAX_AGE_HOURS,
}) => {
  if (
    !repository?._id ||
    !repository.monitoringEnabled ||
    !repository.owner?.username ||
    !repository.name ||
    !accessToken
  ) {
    return { checked: 0, missed: 0, recovered: 0, redelivered: 0, skipped: true };
  }

  const repoKey = String(repository._id);
  if (activeRepoRecoveries.has(repoKey)) {
    return { checked: 0, missed: 0, recovered: 0, redelivered: 0, skipped: true };
  }

  activeRepoRecoveries.add(repoKey);
  try {
    let webhookId = await resolveWebhookId({ repository, accessToken });
    if (!webhookId) {
      return { checked: 0, missed: 0, recovered: 0, redelivered: 0, skipped: true };
    }

    let deliveries;
    try {
      deliveries = await getGithubWebhookDeliveries({
        accessToken,
        owner: repository.owner.username,
        repository: repository.name,
        webhookId,
        perPage: 50,
      });
    } catch (err) {
      if (err.response?.status === 404) {
        webhookId = await resolveWebhookId({
          repository: { ...repository, webhookId: null },
          accessToken,
        });
        if (!webhookId) {
          return { checked: 0, missed: 0, recovered: 0, redelivered: 0, skipped: true };
        }
        deliveries = await getGithubWebhookDeliveries({
          accessToken,
          owner: repository.owner.username,
          repository: repository.name,
          webhookId,
          perPage: 50,
        });
      } else {
        throw err;
      }
    }

    const now = Date.now();
    const candidates = deliveries.filter((delivery) =>
      isEligibleDelivery(delivery, maxAgeHours, now)
    );

    if (candidates.length === 0) {
      return { checked: deliveries.length, missed: 0, recovered: 0, redelivered: 0, skipped: false };
    }

    const guids = candidates
      .map((item) => (item.guid ? String(item.guid) : ""))
      .filter(Boolean);

    const existingEvents = guids.length
      ? await Event.find({ deliveryId: { $in: guids } }).select("deliveryId").lean()
      : [];
    const storedDeliveryIds = new Set(existingEvents.map((e) => e.deliveryId));

    const missingDeliveries = candidates
      .filter((item) => !item.guid || !storedDeliveryIds.has(String(item.guid)))
      .slice(0, MAX_RECOVERIES_PER_REPO);

    let recovered = 0;
    let redelivered = 0;

    for (const delivery of missingDeliveries) {
      try {
        const fullDelivery = await getGithubWebhookDeliveryDetails({
          accessToken,
          owner: repository.owner.username,
          repository: repository.name,
          webhookId,
          deliveryId: delivery.id,
        });
        const eventName = fullDelivery?.event || delivery.event;
        const payload = fullDelivery?.request?.payload;
        const deliveryGuid = String(fullDelivery?.guid || delivery.guid || delivery.id);

        if (eventName && payload) {
          await eventDispatcher.dispatch(eventName, payload, deliveryGuid);
          recovered += 1;
          continue;
        }
      } catch (detailErr) {
        if (detailErr.response?.status === 401) throw detailErr;
      }

      try {
        await redeliverGithubWebhookDelivery({
          accessToken,
          owner: repository.owner.username,
          repository: repository.name,
          webhookId,
          deliveryId: delivery.id,
        });
        redelivered += 1;
      } catch (err) {
        if (err.response?.status === 401) throw err;
        console.warn(
          `Webhook recovery failed for ${repository.owner.username}/${repository.name} delivery ${delivery.id}:`,
          err.response?.status || err.message
        );
      }
    }

    return {
      checked: deliveries.length,
      missed: missingDeliveries.length,
      recovered,
      redelivered,
      skipped: false,
    };
  } finally {
    activeRepoRecoveries.delete(repoKey);
  }
};

const recoverMissedWebhooksForUser = async (userId, { force = false } = {}) => {
  if (!userId || mongoose.connection.readyState !== 1) {
    return { repositoriesChecked: 0, recovered: 0, redelivered: 0, authExpired: false };
  }

  const key = String(userId);
  const now = Date.now();
  const lastRun = lastUserRecoveryAt.get(key) || 0;
  if (!force && now - lastRun < USER_RECOVERY_COOLDOWN_MS) {
    return { repositoriesChecked: 0, recovered: 0, redelivered: 0, throttled: true };
  }
  lastUserRecoveryAt.set(key, now);

  const [user, repositories] = await Promise.all([
    User.findById(userId).select("+githubAccessToken").lean(),
    Repository.find({
      userId,
      monitoringEnabled: true,
    })
      .select("_id owner name webhookId monitoringEnabled")
      .lean(),
  ]);

  if (!user?.githubAccessToken || repositories.length === 0) {
    return { repositoriesChecked: 0, recovered: 0, redelivered: 0, authExpired: false };
  }

  let recovered = 0;
  let redelivered = 0;
  let authExpired = false;

  for (const repository of repositories) {
    try {
      const result = await recoverMissedWebhooksForRepository({
        repository,
        accessToken: user.githubAccessToken,
      });
      recovered += result.recovered;
      redelivered += result.redelivered;
    } catch (err) {
      if (err.response?.status === 401) {
        authExpired = true;
        console.warn("Webhook recovery skipped (401): GitHub token expired or revoked — reconnect GitHub in Settings.");
        break;
      }
      console.warn(
        `Webhook recovery check skipped for ${repository.owner?.username}/${repository.name}:`,
        err.response?.status || err.message
      );
    }
  }

  return {
    repositoriesChecked: repositories.length,
    recovered,
    redelivered,
    authExpired,
  };
};

const recoverMissedWebhooksOnStartup = async () => {
  if (mongoose.connection.readyState !== 1) {
    return { repositoriesChecked: 0, recovered: 0, redelivered: 0 };
  }

  const repositories = await Repository.find({
    monitoringEnabled: true,
  })
    .select("_id userId owner name webhookId monitoringEnabled")
    .lean();

  if (repositories.length === 0) {
    return { repositoriesChecked: 0, recovered: 0, redelivered: 0 };
  }

  const userIds = [...new Set(repositories.map((repo) => String(repo.userId)))];
  const users = await User.find({ _id: { $in: userIds } })
    .select("_id +githubAccessToken")
    .lean();
  const tokenByUser = new Map(
    users.map((u) => [String(u._id), u.githubAccessToken || ""])
  );

  const expiredUsers = new Set();
  let recovered = 0;
  let redelivered = 0;

  for (const repository of repositories) {
    const uid = String(repository.userId);
    if (expiredUsers.has(uid)) continue;
    const accessToken = tokenByUser.get(uid);
    if (!accessToken) continue;
    try {
      const result = await recoverMissedWebhooksForRepository({
        repository,
        accessToken,
      });
      recovered += result.recovered;
      redelivered += result.redelivered;
    } catch (err) {
      if (err.response?.status === 401) {
        expiredUsers.add(uid);
        console.warn(`Startup webhook recovery skipped for user ${uid} (401): Reconnect GitHub in Settings.`);
        continue;
      }
      console.warn(
        `Startup webhook recovery skipped for ${repository.owner?.username}/${repository.name}:`,
        err.response?.status || err.message
      );
    }
  }

  if (recovered > 0 || redelivered > 0) {
    console.log(`Startup webhook recovery restored ${recovered} missed events (${redelivered} redeliveries)`);
  }

  return { repositoriesChecked: repositories.length, recovered, redelivered };
};

module.exports = {
  isEligibleDelivery,
  isFailedDelivery,
  isWithinMaxAge,
  recoverMissedWebhooksForRepository,
  recoverMissedWebhooksForUser,
  recoverMissedWebhooksOnStartup,
};
