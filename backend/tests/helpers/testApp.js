import { once } from "node:events";
import { disposableDatabase } from "../../scripts/test-database.mjs";
import { newId } from "../../utils/records.js";

const testDb = disposableDatabase();
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = testDb.url;
process.env.JWT_SECRET ||= "campusgigs-test-secret-at-least-32-characters";
process.env.CORS_ORIGINS ||= "http://localhost:5173";
process.env.LOG_LEVEL ||= "error";

export const app = (await import("../../app.js")).default;
export const { db } = await import("../../config/db.js");

export async function connectTestDb() {
    await testDb.migrate();
    await db.$connect();
}

export async function disconnectTestDb() {
    await db.$disconnect();
    await testDb.drop();
}
export async function startTestServer() {
    const server = app.listen(0);
    await once(server, "listening");
    const { port } = server.address();

    return {
        server,
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
        })
    };
}

export function uniqueEmail(prefix) {
    return `${prefix}-${newId()}@example.test`;
}

export async function request(baseUrl, path, { token, ...options } = {}) {
    return fetch(baseUrl + path, {
        ...options,
        headers: {
            ...(options.body ? { "Content-Type": "application/json" } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...options.headers
        }
    });
}

export async function jsonRequest(baseUrl, path, options) {
    const response = await request(baseUrl, path, options);
    const body = await response.json().catch(() => null);

    return { status: response.status, body };
}
