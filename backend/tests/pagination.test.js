import { Notification, Task, User } from "./helpers/fixtures.js";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import {
    connectTestDb,
    disconnectTestDb,
    jsonRequest,
    startTestServer,
    uniqueEmail
} from "./helpers/testApp.js";

describe("list pagination", () => {
    let testServer;
    let user;

    before(async () => {
        await connectTestDb();
        testServer = await startTestServer();

        user = await User.create({
            name: "Pagination User",
            email: uniqueEmail("pagination"),
            password: "test-password-hash"
        });

        await Task.create(["First", "Second", "Third"].map((title) => ({
            title: `Pagination ${title}`,
            description: "A task used to verify list pagination.",
            reward: 50,
            pickupLocation: "Test pickup",
            dropLocation: "Test drop",
            createdBy: user._id
        })));

        await Notification.create(["One", "Two", "Three"].map((label) => ({
            recipient: user._id,
            type: "general",
            message: `Notification ${label}`
        })));
    });

    after(async () => {
        await testServer?.close();
        await disconnectTestDb();
    });

    const token = () => jwt.sign({ userId: user._id.toString() }, process.env.JWT_SECRET);

    it("paginates notifications and reports totals", async () => {
        const response = await jsonRequest(testServer.baseUrl, "/api/notifications?limit=2", {
            token: token()
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.notifications.length, 2);
        assert.deepEqual(response.body.pagination, {
            page: 1,
            limit: 2,
            totalNotifications: 3,
            totalPages: 2,
            hasNextPage: true,
            hasPrevPage: false
        });
    });

    it("paginates posted tasks", async () => {
        const response = await jsonRequest(testServer.baseUrl, "/api/tasks/my/posted?limit=2", {
            token: token()
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.tasks.length, 2);
        assert.equal(response.body.pagination.totalTasks, 3);
        assert.equal(response.body.pagination.totalPages, 2);
    });

    it("rejects limits above the cap", async () => {
        const response = await jsonRequest(testServer.baseUrl, "/api/notifications?limit=101", {
            token: token()
        });

        assert.equal(response.status, 400);
    });

    it("filters tasks by reward range with pagination", async () => {
        const inRange = await jsonRequest(testServer.baseUrl, "/api/tasks?minReward=40&maxReward=60");
        assert.equal(inRange.status, 200);
        assert.equal(inRange.body.pagination.totalTasks, 3);

        const outOfRange = await jsonRequest(testServer.baseUrl, "/api/tasks?minReward=51");
        assert.equal(outOfRange.status, 200);
        assert.equal(outOfRange.body.pagination.totalTasks, 0);
    });
});
