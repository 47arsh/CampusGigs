import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";

const databaseUrl = new URL(process.env.DATABASE_URL);
assert.equal(databaseUrl.protocol, "postgresql:");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(databaseUrl.hostname));
assert.match(databaseUrl.pathname, /^\/campusgigs_test(?:_[a-z0-9_]+)?$/);
assert.equal(databaseUrl.search, "");

const db = new PrismaClient();
const rollback = new Error("Rollback schema check");
const invalid = (code) => ({ code });

try {
    await assert.rejects(db.$transaction(async (tx) => {
        const owner = await tx.user.create({ data: {
            id: "1".repeat(24), name: "Test Owner", email: "owner@example.test", password: "test-only",
        } });
        const worker = await tx.user.create({ data: {
            id: "2".repeat(24), name: "Test Worker", email: "worker@example.test", password: "test-only",
        } });
        const task = await tx.task.create({ data: {
            id: "3".repeat(24), title: "Return books", description: "Return two borrowed books.",
            reward: 45.5, pickupLocation: "Hall", dropLocation: "Library",
            createdById: owner.id, assignedToId: worker.id,
        } });
        assert.equal(task.status, "open");
        assert.equal(task.reward, 45.5);
        const review = await tx.review.create({ data: {
            id: "4".repeat(24), taskId: task.id, reviewerId: worker.id, revieweeId: owner.id, rating: 5,
        } });
        assert.equal(review.rating, 5);

        // Recover after each PostgreSQL constraint error without keeping fixture data.
        const check = async (operation, expected) => {
            await tx.$executeRaw`SAVEPOINT check_constraint`;
            await assert.rejects(operation(), expected);
            await tx.$executeRaw`ROLLBACK TO SAVEPOINT check_constraint`;
            await tx.$executeRaw`RELEASE SAVEPOINT check_constraint`;
        };
        await check(() => tx.user.create({ data: { ...owner, id: "5".repeat(24) } }), invalid("P2002"));
        await check(() => tx.review.create({ data: { ...review, id: "6".repeat(24) } }), invalid("P2002"));
        await check(() => tx.task.update({ where: { id: task.id }, data: { createdById: "7".repeat(24) } }), invalid("P2003"));
        await check(() => tx.task.update({ where: { id: task.id }, data: { reward: 9 } }), /Task_valid_reward/);
        await check(() => tx.review.update({ where: { id: review.id }, data: { rating: 6 } }), /Review_valid_rating/);
        throw rollback;
    }), (error) => error === rollback);
    console.log("PostgreSQL schema checks passed.");
} finally {
    await db.$disconnect();
}
