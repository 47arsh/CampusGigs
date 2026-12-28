import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import jwt from "jsonwebtoken";

const sharedToken = "test-internal-ai-token";
const agentPayload = {
    history: [
        { role: "assistant", content: "How can I help?" },
        { role: "user", content: "Find tasks near the library." }
    ],
    timezone: "America/New_York"
};
const agentResponse = {
    reply: "Here is a task.",
    tasks: [{ id: "task-1", title: "Library return" }],
    draft: null,
    sources: []
};

describe("AI agent proxy", () => {
    let upstream;
    let upstreamHandler;
    let helpers;
    let server;
    let token;
    let calls;

    before(async () => {
        calls = [];
        upstream = createServer(async (req, res) => {
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            calls.push({
                method: req.method,
                url: req.url,
                headers: req.headers,
                body: JSON.parse(Buffer.concat(chunks))
            });
            upstreamHandler(req, res);
        });
        upstream.listen(0, "127.0.0.1");
        await once(upstream, "listening");
        process.env.AI_SERVICE_URL = `http://127.0.0.1:${upstream.address().port}`;
        process.env.AI_SERVICE_TOKEN = sharedToken;
        helpers = await import("./helpers/testApp.js");
        server = await helpers.startTestServer();
        token = jwt.sign({ userId: "a".repeat(24) }, process.env.JWT_SECRET);
    });

    after(async () => {
        await server?.close();
        if (upstream?.listening) {
            upstream.close();
            upstream.closeAllConnections();
            await once(upstream, "close");
        }
    });

    const send = (payload = agentPayload, auth = token, path = "/api/ai/agent") =>
        helpers.jsonRequest(server.baseUrl, path, {
            method: "POST",
            token: auth,
            body: JSON.stringify(payload)
        });

    const reply = (res, status, data) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(data));
    };

    it("requires a bearer token before contacting the AI service", async () => {
        const response = await send(agentPayload, null);
        assert.equal(response.status, 401);
        assert.equal(calls.length, 0);
    });

    it("validates history, roles, message lengths, and timezone", async () => {
        const badBodies = [
            { ...agentPayload, history: [] },
            { ...agentPayload, history: Array(11).fill(agentPayload.history[1]) },
            { ...agentPayload, history: [{ role: "system", content: "Hello" }] },
            { ...agentPayload, history: [{ role: "assistant", content: "Hello" }] },
            { ...agentPayload, history: [{ role: "user", content: " " }] },
            { ...agentPayload, history: [{ role: "user", content: "x".repeat(2001) }] },
            { ...agentPayload, timezone: "unknown/timezone" },
            { ...agentPayload, timezone: "+01:00" }
        ];
        for (const payload of badBodies) {
            assert.equal((await send(payload)).status, 400, JSON.stringify(payload).slice(0, 150));
        }
        assert.equal(calls.length, 0);
    });

    it("forwards only sanitized history and timezone with the internal token", async () => {
        upstreamHandler = (_req, res) => reply(res, 200, { ...agentResponse, internal: true });
        const response = await send({
            ...agentPayload,
            token,
            userId: "private",
            history: agentPayload.history.map((message) => ({ ...message, private: "omit" }))
        });

        assert.equal(response.status, 200);
        assert.deepEqual(response.body, agentResponse);
        const [call] = calls;
        assert.equal(call.method, "POST");
        assert.equal(call.url, "/agent");
        assert.equal(call.headers["x-internal-token"], sharedToken);
        assert.equal(call.headers.authorization, undefined);
        assert.deepEqual(call.body, agentPayload);
    });

    it("uses the existing status mapping for upstream errors", async () => {
        for (const [upstreamStatus, status] of [[429, 429], [502, 502], [503, 500], [422, 400]]) {
            upstreamHandler = (_req, res) => reply(res, upstreamStatus, { detail: "Upstream error" });
            const response = await send();
            assert.equal(response.status, status);
            assert.deepEqual(response.body, { message: "Upstream error" });
        }
    });

    it("returns 503 when the AI service connection fails", async () => {
        upstreamHandler = (req) => req.socket.destroy();
        const response = await send();
        assert.equal(response.status, 503);
        assert.equal(response.body.message, "AI service is unavailable");
    });

    it("applies a 45-second deadline to the upstream response body", async (t) => {
        const timeout = AbortSignal.timeout.bind(AbortSignal);
        const timeouts = [];
        t.mock.method(AbortSignal, "timeout", (duration) => {
            timeouts.push(duration);
            return timeout(duration === 45_000 ? 500 : duration);
        });
        upstreamHandler = (_req, res) => {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.write('{"reply":');
        };
        const response = await send();
        assert.deepEqual(timeouts, [45_000]);
        assert.equal(response.status, 504);
        assert.equal(response.body.message, "AI service did not respond in time");
    });

    it("returns 502 for a malformed success response", async () => {
        upstreamHandler = (_req, res) => reply(res, 200, { reply: "Missing agent fields" });
        const response = await send();
        assert.equal(response.status, 502);
        assert.equal(response.body.message, "AI service returned an invalid response");
    });

    it("keeps the existing chat payload, response, and timeout", async (t) => {
        const timeout = AbortSignal.timeout.bind(AbortSignal);
        const timer = t.mock.method(AbortSignal, "timeout", timeout);
        upstreamHandler = (_req, res) => reply(res, 200, { answer: "Policy answer" });
        const response = await send({ message: "  What is the policy?  " }, token, "/api/ai/chat");
        assert.equal(response.status, 200);
        assert.deepEqual(response.body, { answer: "Policy answer", sources: [] });
        assert.equal(calls.at(-1).url, "/chat");
        assert.deepEqual(calls.at(-1).body, { message: "What is the policy?" });
        assert.deepEqual(timer.mock.calls.map(({ arguments: args }) => args), [[20_000]]);
    });
});
