import assert from "node:assert/strict";
import mongoose from "mongoose";
import { PrismaClient } from "@prisma/client";

const args = process.argv.slice(2);
const apply = args.length === 1 && args[0] === "--apply";
if (args.length && !apply) throw new Error("Usage: node scripts/import-mongo.mjs [--apply]");

function localUrl(value, protocols, databasePattern) {
    const url = new URL(value);
    assert.ok(protocols.includes(url.protocol), "Unexpected database protocol");
    assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname), "Database must be local");
    assert.match(url.pathname, databasePattern, "Use a dedicated migration database");
    assert.equal(url.search, "", "Connection options are forbidden for this local import");
    return value;
}

const source = localUrl(process.env.MIGRATION_MONGO_URI, ["mongodb:"], /^\/campusgigs_migration_[a-z0-9_]+$/);
const destination = localUrl(process.env.DATABASE_URL, ["postgresql:", "postgres:"], /^\/campusgigs_migration_[a-z0-9_]+$/);
const postgres = new PrismaClient({ datasourceUrl: destination });
const mongo = new mongoose.mongo.MongoClient(source, { serverSelectionTimeoutMS: 5000 });

function pick(document, fields) {
    return Object.fromEntries(fields.map((field) => [field, document[field]]));
}

const id = (value) => value == null ? null : String(value);
const identity = (document) => ({ id: id(document._id), ...pick(document, ["createdAt", "updatedAt"]) });
const quotaCutoff = new Date();

const collections = [
    ["users", "user", (d) => ({ ...identity(d), ...pick(d, ["name", "email", "password"]),
        ratingSum: d.ratingSum ?? 0, ratingCount: d.ratingCount ?? 0 })],
    ["tasks", "task", (d) => ({ ...identity(d),
        ...pick(d, ["title", "description", "reward", "pickupLocation", "dropLocation"]),
        status: d.status ?? "open",
        createdById: id(d.createdBy), assignedToId: id(d.assignedTo),
        deadline: d.deadline ?? null, submittedAt: d.submittedAt ?? null, cancelReason: d.cancelReason ?? null })],
    ["reviews", "review", (d) => ({ ...identity(d), taskId: id(d.task), reviewerId: id(d.reviewer),
        revieweeId: id(d.reviewee), rating: d.rating, comment: d.comment ?? null })],
    ["notifications", "notification", (d) => ({ ...identity(d), recipientId: id(d.recipient), taskId: id(d.task),
        type: d.type ?? "general", message: d.message, read: d.read ?? false })],
    ["aiagentusages", "aiAgentUsage", (d) => ({ id: id(d._id), count: d.count, expiresAt: d.expiresAt }),
        { expiresAt: { $gt: quotaCutoff } }],
];

const dryRun = new Error("Roll back dry run");

try {
    await mongo.connect();
    const db = mongo.db();
    const batches = [];
    for (const [name, model, map, filter = {}] of collections) {
        const rows = (await db.collection(name).find(filter).toArray()).map(map);
        batches.push({ model, rows });
    }

    try {
        await postgres.$transaction(async (tx) => {
            await tx.aiAgentUsage.deleteMany({ where: { expiresAt: { lte: quotaCutoff } } });
            for (const { model, rows } of batches) {
                const expected = new Set(rows.map((row) => row.id));
                const existing = await tx[model].findMany({ select: { id: true } });
                assert.ok(existing.every(({ id }) => expected.has(id)), model + " destination contains unrelated rows");
                for (const row of rows) {
                    assert.ok(Object.values(row).every((value) => value !== undefined), model + " source row has missing required fields");
                    const { id, ...update } = row;
                    const stored = await tx[model].upsert({ where: { id }, create: row, update });
                    assert.deepEqual(stored, row, model + " imported fields differ");
                }
                assert.equal(await tx[model].count(), rows.length, model + " row count mismatch");
                console.log(model + ": verified " + rows.length + " rows");
            }

            if (!apply) throw dryRun;
        }, { timeout: 120_000 });
        console.log("Import committed.");
    } catch (error) {
        if (error !== dryRun) throw error;
        console.log("Dry run passed and rolled back.");
    }
} catch (error) {
    // Prisma errors may contain row contents. Emit only classification.
    console.error("Migration failed:", error.code ?? error.name);
    process.exitCode = 1;
} finally {
    await Promise.all([mongo.close(), postgres.$disconnect()]);
}
