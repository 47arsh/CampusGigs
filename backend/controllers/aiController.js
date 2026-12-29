import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";

const AI_CHAT_TIMEOUT_MS = 45_000;
const AI_AGENT_TIMEOUT_MS = 45_000;

const sendAgentResponse = (res, data) => {
    if (typeof data?.reply !== "string" || !Array.isArray(data.tasks)
        || !Array.isArray(data.sources) || !Object.hasOwn(data, "draft")
        || (data.draft !== null && (typeof data.draft !== "object" || Array.isArray(data.draft)))) {
        logger.error("AI agent returned an invalid response");
        return res.status(502).json({ message: "AI service returned an invalid response" });
    }

    const { reply, tasks, draft, sources } = data;
    return res.status(200).json({ reply, tasks, draft, sources });
};

const proxyAiRequest = async (res, path, payload) => {
    if (!env.AI_SERVICE_URL) {
        return res.status(500).json({
            message: "AI service is not configured"
        });
    }

    const isAgent = path === "agent";
    try {
        const baseUrl = isAgent ? env.AI_SERVICE_URL.replace(/\/+$/, "") : env.AI_SERVICE_URL;
        const signal = AbortSignal.timeout(isAgent ? AI_AGENT_TIMEOUT_MS : AI_CHAT_TIMEOUT_MS);
        const response = await fetch(`${baseUrl}/${path}`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(env.AI_SERVICE_TOKEN
                    ? { "X-Internal-Token": env.AI_SERVICE_TOKEN }
                    : {})
            },
            body: JSON.stringify(payload),
            signal,
            ...(isAgent ? { redirect: "error" } : {})
        });

        const data = await response.json().catch(() => ({}));
        signal.throwIfAborted();

        if (!response.ok) {
            const status = response.status === 429 || (!isAgent && response.status === 504)
                ? response.status
                : response.status >= 500
                    ? response.status === 502 ? 502 : 500
                    : 400;
            const detail = isAgent ? data?.detail : data.detail;
            const upstreamMessage = typeof detail === "string" ? detail : undefined;

            logger.error("AI service request failed", {
                status: response.status,
                upstreamMessage
            });

            return res.status(status).json({
                message: upstreamMessage ?? "AI service could not process the request"
            });
        }

        if (isAgent) return sendAgentResponse(res, data);

        return res.status(200).json({
            answer: data.answer,
            sources: data.sources || []
        });
    } catch (error) {
        if (error.name === "TimeoutError") {
            logger.error("AI service request timed out");
            return res.status(504).json({
                message: "AI service did not respond in time"
            });
        }

        logger.error("AI service is unreachable", { name: error.name });
        return res.status(503).json({
            message: "AI service is unavailable"
        });
    }
};

const chatWithAi = (req, res) => {
    const { message } = req.body || {};
    return proxyAiRequest(res, "chat", { message });
};

const runAiAgent = (req, res) => {
    const { history, timezone } = req.body;
    return proxyAiRequest(res, "agent", { history, timezone });
};

export { chatWithAi, runAiAgent };
