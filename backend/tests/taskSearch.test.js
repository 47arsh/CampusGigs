import { Task, User } from "./helpers/fixtures.js";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    connectTestDb,
    disconnectTestDb,
    jsonRequest,
    startTestServer,
    uniqueEmail
} from "./helpers/testApp.js";

describe("public task search", () => {
    let server;
    let user;
    let tasks;

    before(async () => {
        await connectTestDb();
        server = await startTestServer();
        user = await User.create({
            name: "Search User",
            email: uniqueEmail("search"),
            password: "test-password-hash"
        });

        const defaults = {
            title: "Parcel pickup",
            description: "Collect a small parcel.",
            pickupLocation: "Mailroom",
            dropLocation: "Residence hall",
            reward: 50,
            createdBy: user._id
        };
        tasks = await Task.create([
            { ...defaults, title: "Library return", reward: 25 },
            { ...defaults, description: "Leave the parcel at the library desk.", deadline: new Date(Date.now() + 3600000) },
            { ...defaults, pickupLocation: "Main Library" },
            { ...defaults, dropLocation: "Science Library" },
            { ...defaults, title: "Library past deadline", deadline: new Date(0) },
            { ...defaults, title: "Pick up package marked .*( %_" },
            defaults
        ]);
    });

    after(async () => {
        await server?.close();
        await disconnectTestDb();
    });

    const browse = (query = {}) =>
        jsonRequest(server.baseUrl, "/api/tasks?" + new URLSearchParams(query));

    const ids = (response) => response.body.tasks.map((task) => task._id).sort();
    const expectedIds = (indexes) => indexes.map((index) => tasks[index].id).sort();

    it("matches all four fields case-insensitively, trims input, and hides expired tasks", async () => {
        const response = await browse({ search: "  LiBrArY  " });
        assert.equal(response.status, 200);
        assert.deepEqual(ids(response), expectedIds([0, 1, 2, 3]));
        assert.equal(response.body.pagination.totalTasks, 4);
    });

    it("returns an empty page for a term with no matches", async () => {
        const response = await browse({ search: "observatory" });
        assert.equal(response.status, 200);
        assert.deepEqual(ids(response), []);
        assert.equal(response.body.pagination.totalTasks, 0);
    });

    it("matches regex metacharacters literally", async () => {
        const response = await browse({ search: ".*(" });
        assert.equal(response.status, 200);
        assert.deepEqual(ids(response), expectedIds([5]));
    });

    it("matches PostgreSQL wildcard characters literally", async () => {
        const response = await browse({ search: "%_" });
        assert.equal(response.status, 200);
        assert.deepEqual(ids(response), expectedIds([5]));
    });

    it("applies reward filters before paginating matches", async () => {
        const query = { search: "library", minReward: "40", maxReward: "60", limit: "2" };
        const first = await browse(query);
        const second = await browse({ ...query, page: "2" });
        assert.equal(first.status, 200);
        assert.equal(second.status, 200);
        assert.equal(first.body.tasks.length, 2);
        assert.equal(second.body.tasks.length, 1);
        assert.equal(first.body.pagination.totalTasks, 3);
        assert.equal(second.body.pagination.totalTasks, 3);
        assert.deepEqual([...ids(first), ...ids(second)].sort(), expectedIds([1, 2, 3]));
    });

    it("preserves browse behavior when search is omitted or blank", async () => {
        const response = await jsonRequest(server.baseUrl, "/api/tasks");
        const blank = await browse({ search: "   " });
        assert.equal(response.status, 200);
        assert.equal(blank.status, 200);
        assert.deepEqual(ids(response), expectedIds([0, 1, 2, 3, 5, 6]));
        assert.deepEqual(blank.body, response.body);
    });

    it("accepts up to 100 characters after trimming", async () => {
        const valid = await browse({ search: " " + "a".repeat(100) + " " });
        const invalid = await browse({ search: "a".repeat(101) });
        assert.equal(valid.status, 200);
        assert.equal(invalid.status, 400);
    });
});
