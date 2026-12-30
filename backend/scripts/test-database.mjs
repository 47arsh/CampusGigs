import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";

const exec = promisify(execFile);
const backendDir = fileURLToPath(new URL("../", import.meta.url));
const defaultUrl = "postgresql://campusgigs:campusgigs_local_test@127.0.0.1:55432/campusgigs_test";
const schemaPattern = /^campusgigs_test_[a-f0-9]{16}$/;

export function disposableDatabase(value = process.env.TEST_DATABASE_URL || defaultUrl) {
    const base = new URL(value);
    if (!["postgresql:", "postgres:"].includes(base.protocol)
        || !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)
        || !/^\/campusgigs_test(?:_[a-z0-9_]+)?$/.test(base.pathname)
        || base.search || base.hash) {
        throw new Error("Tests require a dedicated loopback PostgreSQL test database.");
    }

    const schema = "campusgigs_test_" + randomBytes(8).toString("hex");
    const scoped = new URL(base);
    scoped.searchParams.set("schema", schema);
    const url = scoped.href;
    return {
        url,
        async migrate() {
            try {
                await exec(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
                    cwd: backendDir,
                    env: { ...process.env, DATABASE_URL: url, PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK: "1" }
                });
            } catch (error) {
                throw new Error("Test PostgreSQL migrations failed. Check TEST_DATABASE_URL and local database availability.", { cause: error });
            }
        },
        async drop() {
            if (!schemaPattern.test(schema)) throw new Error("Unexpected test schema name");
            const admin = new PrismaClient({ datasourceUrl: base.href });
            try {
                // PostgreSQL identifiers cannot be bound. This generated name is validated above.
                await admin.$executeRawUnsafe('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
            } finally {
                await admin.$disconnect();
            }
        }
    };
}
