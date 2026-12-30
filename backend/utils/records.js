import { randomBytes } from "node:crypto";

export const newId = () => randomBytes(12).toString("hex");

export const newestFirst = [{ createdAt: "desc" }, { id: "desc" }];

export function withPublicId({ id, ...fields }) {
    return { _id: id, ...fields };
}

export function taskResponse(task) {
    const { id, createdById, assignedToId, createdBy, assignedTo, ...fields } = task;
    return {
        _id: id,
        ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null)),
        createdBy: createdBy ? withPublicId(createdBy) : createdById,
        ...(assignedTo ? { assignedTo: withPublicId(assignedTo) } : assignedToId ? { assignedTo: assignedToId } : {}),
        __v: 0
    };
}

export function notificationResponse({ id, recipientId, taskId, ...fields }) {
    return { _id: id, recipient: recipientId, ...(taskId ? { task: taskId } : {}), ...fields, __v: 0 };
}

export function reviewResponse({ id, taskId, reviewerId, revieweeId, comment, ...fields }) {
    return {
        _id: id, task: taskId, reviewer: reviewerId, reviewee: revieweeId,
        ...(comment !== null ? { comment } : {}), ...fields, __v: 0
    };
}
