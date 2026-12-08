const crypto = require("crypto");
const eventDispatcher = require("../services/eventdispatcher.service");

const isValidSignature = (signature, rawBody, secret) => {
    if (
        typeof signature !== "string" ||
        !/^sha256=[a-f0-9]{64}$/i.test(signature) ||
        !rawBody ||
        rawBody.length === 0
    ) {
        return false;
    }

    const expected = `sha256=${crypto
        .createHmac("sha256", secret)
        .update(rawBody)
        .digest("hex")}`;
    const expectedBuffer = Buffer.from(expected);
    const signatureBuffer = Buffer.from(signature);

    return (
        expectedBuffer.length === signatureBuffer.length &&
        crypto.timingSafeEqual(expectedBuffer, signatureBuffer)
    );
};

const processWebhook = async (req, res) => {
    // console.log("GitHub webhook received");

    const event = req.headers["x-github-event"];
    const deliveryId = req.headers["x-github-delivery"];
    const body = req.body;

    console.log("Event:", event);
    console.log("Delivery ID:", deliveryId);

    if (!event) {
        return res.status(400).json({
            message: "GitHub event header is missing",
        });
    }

    if (!deliveryId) {
        return res.status(400).json({
            message: "GitHub delivery ID header is missing",
        });
    }

    if (!body) {
        return res.status(400).json({
            message: "Webhook body is missing",
        });
    }

    const secret = process.env.GITHUB_WEBHOOK_SECRET;
    if (!secret) {
        return res.status(503).json({
            message: "GitHub webhook verification is not configured",
        });
    }
    if (!isValidSignature(req.headers["x-hub-signature-256"], req.rawBody, secret)) {
        return res.status(401).json({
            message: "Invalid GitHub webhook signature",
        });
    }

    try {
        const processedEvent = await eventDispatcher.dispatch(event, body, deliveryId);

        return res.status(200).json({
            message: processedEvent ? "Webhook processed" : "Webhook received but ignored",
        });
    } catch (error) {
        console.error("Webhook processing failed:", error);

        return res.status(500).json({
            message: "Webhook processing failed",
        });
    }
};

module.exports = {
    processWebhook,
};