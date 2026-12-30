import { db } from "./testApp.js";
import { newId, notificationResponse, taskResponse, withPublicId } from "../../utils/records.js";

function fixture(model, convert, read) {
    const create = (data) => db[model].create({ data: { id: newId(), ...convert(data) } }).then(read);
    return {
        create: (data) => Array.isArray(data) ? Promise.all(data.map(create)) : create(data),
        findById: (id) => db[model].findUnique({ where: { id } }).then(read),
        findOne: (filter) => db[model].findFirst({ where: convert(filter) }).then(read),
        countDocuments: (filter) => db[model].count({ where: convert(filter) })
    };
}

export const User = fixture("user", (data) => data, withPublicId);
export const Task = fixture("task", ({ createdBy, assignedTo, ...fields }) => ({
    ...fields, createdById: createdBy, assignedToId: assignedTo
}), (row) => row && { ...taskResponse(row), id: row.id });
export const Notification = fixture("notification", ({ recipient, task, ...fields }) => ({
    ...fields, recipientId: recipient, taskId: task
}), (row) => row && notificationResponse(row));
