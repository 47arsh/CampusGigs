import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import Task from "../models/Task.js";
import User from "../models/User.js";
import {
    connectTestDb,
    disconnectTestDb,
    jsonRequest,
    startTestServer,
    uniqueEmail
} from "./helpers/testApp.js";

describe("task editing and lifecycle", () => {
    let testServer;
    let owner;
    let other;

    const tokenFor = (user) => jwt.sign({ userId: user._id.toString() }, process.env.JWT_SECRET);

    before(async () => {
        await connectTestDb("campusgigs_test_editing");
        testServer = await startTestServer();

        [owner, other] = await User.create([
            { name: "Editing Owner", email: uniqueEmail("editing-owner"), password: "test-password-hash" },
            { name: "Editing Other", email: uniqueEmail("editing-other"), password: "test-password-hash" }
        ]);
    });

    after(async () => {
        await User.deleteMany({ _id: { $in: [owner._id, other._id] } });
        await testServer?.close();
        await disconnectTestDb();
    });

    const openTask = (overrides = {}) => Task.create({
        title: "Original title",
        description: "Original description with enough detail.",
        reward: 50,
        pickupLocation: "Original pickup",
        dropLocation: "Original drop",
        createdBy: owner._id,
        ...overrides
    });

    it("lets the poster edit title, description and reward of an open task", async () => {
        const task = await openTask();

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}`, {
            method: "PATCH",
            token: tokenFor(owner),
            body: JSON.stringify({
                title: "Updated title",
                description: "Updated description with enough detail here.",
                reward: 90
            })
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.task.title, "Updated title");
        assert.equal(response.body.task.description, "Updated description with enough detail here.");
        assert.equal(response.body.task.reward, 90);
        assert.equal(response.body.task.status, "open");
        assert.equal(response.body.task.pickupLocation, "Original pickup");

        const stored = await Task.findById(task._id);
        assert.equal(stored.title, "Updated title");
        assert.equal(stored.reward, 90);
    });

    it("lets the poster edit a single field of an open task", async () => {
        const task = await openTask();

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}`, {
            method: "PATCH",
            token: tokenFor(owner),
            body: JSON.stringify({ reward: 120 })
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.task.reward, 120);
        assert.equal(response.body.task.title, "Original title");
    });

    it("rejects an empty edit", async () => {
        const task = await openTask();

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}`, {
            method: "PATCH",
            token: tokenFor(owner),
            body: JSON.stringify({})
        });

        assert.equal(response.status, 400);
    });

    it("rejects edits with invalid values", async () => {
        const task = await openTask();

        const shortTitle = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}`, {
            method: "PATCH",
            token: tokenFor(owner),
            body: JSON.stringify({ title: "x" })
        });
        assert.equal(shortTitle.status, 400);

        const lowReward = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}`, {
            method: "PATCH",
            token: tokenFor(owner),
            body: JSON.stringify({ reward: 5 })
        });
        assert.equal(lowReward.status, 400);
    });

    it("rejects edits by a non-poster", async () => {
        const task = await openTask();

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}`, {
            method: "PATCH",
            token: tokenFor(other),
            body: JSON.stringify({ title: "Hacked title" })
        });

        assert.equal(response.status, 403);

        const stored = await Task.findById(task._id);
        assert.equal(stored.title, "Original title");
    });

    it("rejects edits after the task has been accepted", async () => {
        const task = await openTask({ status: "accepted", assignedTo: other._id });

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}`, {
            method: "PATCH",
            token: tokenFor(owner),
            body: JSON.stringify({ title: "Too late" })
        });

        assert.equal(response.status, 400);
        assert.equal(response.body.message, "Only open tasks can be edited");

        const stored = await Task.findById(task._id);
        assert.equal(stored.title, "Original title");
        assert.equal(stored.status, "accepted");
    });

    it("lets the poster cancel an open task with an optional reason", async () => {
        const task = await openTask();

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}/cancel`, {
            method: "PATCH",
            token: tokenFor(owner),
            body: JSON.stringify({ reason: "I found someone else to help." })
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.task.status, "cancelled");
        assert.equal(response.body.task.cancelReason, "I found someone else to help.");

        const stored = await Task.findById(task._id);
        assert.equal(stored.cancelReason, "I found someone else to help.");
    });

    it("lets the poster cancel without a reason", async () => {
        const task = await openTask();

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}/cancel`, {
            method: "PATCH",
            token: tokenFor(owner)
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.task.status, "cancelled");
        assert.equal(response.body.task.cancelReason, undefined);
    });

    it("rejects cancellation by a non-poster", async () => {
        const task = await openTask();

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}/cancel`, {
            method: "PATCH",
            token: tokenFor(other),
            body: JSON.stringify({ reason: "Not your call" })
        });

        assert.equal(response.status, 403);

        const stored = await Task.findById(task._id);
        assert.equal(stored.status, "open");
        assert.equal(stored.cancelReason, undefined);
    });

    it("excludes expired open tasks from the default browse", async () => {
        const now = new Date();

        const expired = await Task.create({
            title: "Expired open task",
            description: "An open task whose deadline passed.",
            reward: 50,
            pickupLocation: "Test pickup",
            dropLocation: "Test drop",
            createdBy: owner._id,
            status: "open",
            deadline: new Date(now - 60 * 60 * 1000) // one hour ago
        });

        const fresh = await Task.create({
            title: "Fresh open task",
            description: "An open task with a future deadline.",
            reward: 60,
            pickupLocation: "Test pickup",
            dropLocation: "Test drop",
            createdBy: owner._id,
            status: "open",
            deadline: new Date(now.getTime() + 60 * 60 * 1000) // one hour ahead
        });

        const undated = await Task.create({
            title: "Undated open task",
            description: "An open task without any deadline.",
            reward: 70,
            pickupLocation: "Test pickup",
            dropLocation: "Test drop",
            createdBy: owner._id,
            status: "open"
        });

        try {
            const response = await jsonRequest(testServer.baseUrl, "/api/tasks?status=open&limit=50");

            assert.equal(response.status, 200);
            const titles = response.body.tasks.map((task) => task.title);
            assert.ok(titles.includes("Fresh open task"), "the fresh task should be browsable");
            assert.ok(titles.includes("Undated open task"), "the undated task should be browsable");
            assert.ok(!titles.includes("Expired open task"), "the expired task should be excluded");
        } finally {
            await Task.deleteMany({ _id: { $in: [expired._id, fresh._id, undated._id] } });
        }
    });

    it("still returns an expired open task by its direct id", async () => {
        const now = new Date();
        const expired = await Task.create({
            title: "Directly fetched expired task",
            description: "Still reachable directly even though expired.",
            reward: 50,
            pickupLocation: "Test pickup",
            dropLocation: "Test drop",
            createdBy: owner._id,
            status: "open",
            deadline: new Date(now - 60 * 60 * 1000)
        });

        try {
            const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${expired._id}`);

            assert.equal(response.status, 200);
            assert.equal(response.body.task.status, "open");
        } finally {
            await Task.deleteOne({ _id: expired._id });
        }
    });
});
