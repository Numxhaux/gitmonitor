const eventHandler = require("../handlers/eventHandler");
const pushHandler = require("../handlers/push.Handler")
const genericHandler = require("../handlers/generic.Handler");

const eventHandlers = {
    push:pushHandler,
    pull_request: eventHandler.pullHandler,
    issues: eventHandler.issuesHandler,
};

const dispatch = (event, body , deliveryId) => {
    if (!body || event === "ping") {
        return null;
    }

    const handler = eventHandlers[event]
        || ((payload, webhookDeliveryId) => genericHandler(event, payload, webhookDeliveryId));

    console.log(`Dispatching ${event} event`);

    return handler(body,deliveryId);
};

module.exports = {
    dispatch,
};