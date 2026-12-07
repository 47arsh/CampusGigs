import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import Notification from "../models/Notification.js";
import Task from "../models/Task.js";
import User from "../models/User.js";
import {
    connectTestDb,
    disconnectTestDb,
    jsonRequest,
    startTestServer,
    uniqueEmail
} from "./helpers/testApp.js";

describe("task editing, cancellation and deadlines", () => {
    let testServer;
    let creator;
    let other;
    let worker;
    let taskIds = [];

    const tokenFor = (user) => jwt.sign({ userId: user._id.toString() }, process.env.JWT_SECRET);

    const createTask = async (overrides = {}) => {
        const task = await Task.create({
            title: "Editable test task",
            description: "A task used to verify editing and deadlines.",
            reward: 50,
            pickupLocation: "Test pickup",
            dropLocation: "Test drop",
            createdBy: creator._id,
            ...overrides
        });
        taskIds.push(task._id);
        return task;
    };

    before(async () => {
        await connectTestDb("campusgigs_test_editing");
        testServer = await startTestServer();

        [creator, other, worker] = await User.create([
            { name: "Editing Creator", email: uniqueEmail("editing-creator"), password: "test-password-hash" },
            { name: "Editing Outsider", email: uniqueEmail("editing-outsider"), password: "test-password-hash" },
            { name: "Editing Worker", email: uniqueEmail("editing-worker"), password: "test-password-hash" }
        ]);
    });

    after(async () => {
        await Notification.deleteMany({ task: { $in: taskIds } });
        await Task.deleteMany({ _id: { $in: taskIds } });
        await User.deleteMany({ _id: { $in: [creator._id, other._id, worker._id] } });
        await testServer?.close();
        await disconnectTestDb();
    });

    it("lets the poster edit an open task", async () => {
        const task = await createTask();

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}`, {
            method: "PATCH",
            token: tokenFor(creator),
            body: JSON.stringify({ title: "Edited open task", reward: 80 })
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.task.title, "Edited open task");
        assert.equal(response.body.task.reward, 80);
        assert.equal(response.body.task.description, "A task used to verify editing and deadlines.");
    });

    it("rejects edits from users who did not post the task", async () => {
        const task = await createTask();

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}`, {
            method: "PATCH",
            token: tokenFor(other),
            body: JSON.stringify({ title: "Hijacked title" })
        });

        assert.equal(response.status, 403);

        const stored = await Task.findById(task._id);
        assert.equal(stored.title, "Editable test task");
    });

    it("rejects edits once the task is accepted", async () => {
        const task = await createTask();

        const accept = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}/accept`, {
            method: "PATCH",
            token: tokenFor(worker)
        });
        assert.equal(accept.status, 200);

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}`, {
            method: "PATCH",
            token: tokenFor(creator),
            body: JSON.stringify({ title: "Too late" })
        });

        assert.equal(response.status, 400);
        assert.equal(response.body.message, "Only open tasks can be edited");
    });

    it("validates edit payloads", async () => {
        const task = await createTask();

        const empty = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}`, {
            method: "PATCH",
            token: tokenFor(creator),
            body: JSON.stringify({})
        });
        assert.equal(empty.status, 400);

        const lowReward = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}`, {
            method: "PATCH",
            token: tokenFor(creator),
            body: JSON.stringify({ reward: 5 })
        });
        assert.equal(lowReward.status, 400);
    });

    it("cancels an accepted task with a reason and tells the assignee", async () => {
        const task = await createTask();

        await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}/accept`, {
            method: "PATCH",
            token: tokenFor(worker)
        });

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}/cancel`, {
            method: "PATCH",
            token: tokenFor(creator),
            body: JSON.stringify({ reason: "Found another helper" })
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.task.status, "cancelled");
        assert.equal(response.body.task.cancelReason, "Found another helper");

        const notification = await Notification.findOne({
            task: task._id,
            recipient: worker._id,
            type: "task_cancelled"
        });
        assert.ok(notification, "the assignee should be told about the cancellation");
        assert.match(notification.message, /Found another helper/);
    });

    it("still cancels an open task without a reason", async () => {
        const task = await createTask();

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}/cancel`, {
            method: "PATCH",
            token: tokenFor(creator)
        });

        assert.equal(response.status, 200);
        assert.equal(response.body.task.status, "cancelled");
        assert.equal(response.body.task.cancelReason, undefined);
    });

    it("keeps submitted tasks from being cancelled", async () => {
        const task = await createTask({ status: "accepted", assignedTo: worker._id });

        await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}/submit`, {
            method: "PATCH",
            token: tokenFor(worker)
        });

        const response = await jsonRequest(testServer.baseUrl, `/api/tasks/${task._id}/cancel`, {
            method: "PATCH",
            token: tokenFor(creator)
        });

        assert.equal(response.status, 400);
        assert.equal(response.body.message, "Submitted tasks cannot be cancelled");
    });

    it("excludes expired tasks from browse but keeps them in my posted", async () => {
        const expired = await createTask({
            title: "Expired browse task",
            deadline: new Date(Date.now() - 60 * 60 * 1000)
        });
        const fresh = await createTask({
            title: "Fresh deadline task",
            deadline: new Date(Date.now() + 24 * 60 * 60 * 1000)
        });
        const undated = await createTask({ title: "Undated browse task" });

        const browse = await jsonRequest(testServer.baseUrl, "/api/tasks?status=open&limit=50");
        const browseIds = browse.body.tasks.map((task) => task._id);

        assert.equal(browse.status, 200);
        assert.ok(browseIds.includes(fresh._id.toString()));
        assert.ok(browseIds.includes(undated._id.toString()));
        assert.ok(!browseIds.includes(expired._id.toString()), "expired open tasks are hidden");

        const posted = await jsonRequest(testServer.baseUrl, "/api/tasks/my/posted?limit=100", {
            token: tokenFor(creator)
        });
        const expiredView = posted.body.tasks.find((task) => task._id === expired._id.toString());
        assert.ok(expiredView, "the poster still sees expired tasks");
        assert.equal(expiredView.status, "open");
        assert.ok(expiredView.deadline);
    });

    it("rejects deadlines in the past at creation", async () => {
        const response = await jsonRequest(testServer.baseUrl, "/api/tasks", {
            method: "POST",
            token: tokenFor(creator),
            body: JSON.stringify({
                title: "Past deadline task",
                description: "A task used to verify deadline validation.",
                reward: 50,
                pickupLocation: "Test pickup",
                dropLocation: "Test drop",
                deadline: new Date(Date.now() - 60 * 60 * 1000).toISOString()
            })
        });

        assert.equal(response.status, 400);
    });
});
