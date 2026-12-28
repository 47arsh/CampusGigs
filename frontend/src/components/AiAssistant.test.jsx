import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext.jsx";
import { api } from "../lib/api.js";
import AiAssistant from "./AiAssistant.jsx";

vi.mock("../lib/api.js", () => ({ api: vi.fn() }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const reply = (content, fields = {}) => ({
  reply: content,
  tasks: [],
  draft: null,
  sources: [],
  ...fields,
});

const listing = {
  id: "library-task",
  title: "Library return",
  description: "Return a book to the campus library.",
  reward: 75,
  pickupLocation: "Residence hall",
  dropLocation: "Main library",
  deadline: "2030-01-01T15:00:00Z",
};

describe("AiAssistant", () => {
  let container;
  let root;

  const agentCalls = () => api.mock.calls.filter(([path]) => path === "/ai/agent");

  const inputMessage = async (value) => {
    const input = container.querySelector("#ai-message");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  const send = async (content) => {
    await inputMessage(content);
    await act(async () => {
      container.querySelector("#ai-message").form.requestSubmit();
    });
  };

  beforeEach(async () => {
    localStorage.setItem("campusgigs_token", "test-token");
    api.mockResolvedValue({});
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<AuthProvider><AiAssistant /></AuthProvider>);
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
    vi.resetAllMocks();
  });

  it("sends authenticated conversation history and timezone, and renders tasks and sources as text", async () => {
    const untrustedText = '<img src="ignored" onerror="alert(1)">';
    api.mockResolvedValueOnce(reply(untrustedText, {
      tasks: [{ ...listing, description: untrustedText }],
      sources: [{ source_filename: "campus_policy.md" }],
    }));
    await send("  Find tasks near the library.  ");

    const [[path, options]] = agentCalls();
    expect(path).toBe("/ai/agent");
    expect(options).toMatchObject({ method: "POST", token: "test-token" });
    expect(JSON.parse(options.body)).toEqual({
      history: [{ role: "user", content: "Find tasks near the library." }],
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    });
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector('[role="log"]').textContent).toContain(untrustedText);
    const task = container.querySelector("article");
    expect(task.textContent).toContain("Library return");
    expect(task.textContent).toContain(untrustedText);
    expect(task.textContent).toContain("₹75");
    expect(task.textContent).toContain("Residence hall");
    expect(task.textContent).toContain("Main library");
    expect(task.querySelector("time").dateTime).toBe(listing.deadline);
    expect(container.textContent).toContain("campus_policy.md");

    api.mockResolvedValueOnce(reply("This task pays ₹75."));
    await send("What is the reward?");
    expect(JSON.parse(agentCalls()[1][1].body).history).toEqual([
      { role: "user", content: "Find tasks near the library." },
      { role: "assistant", content: untrustedText },
      { role: "user", content: "What is the reward?" },
    ]);
  });

  it("sends only ten recent messages and caps model replies forwarded in history", async () => {
    for (let index = 0; index < 6; index += 1) {
      api.mockResolvedValueOnce(reply(index === 4 ? "a".repeat(2100) : "Reply " + index));
      await send("Question " + index);
    }
    const history = JSON.parse(agentCalls().at(-1)[1].body).history;
    expect(history).toHaveLength(10);
    expect(history[0]).toEqual({ role: "assistant", content: "Reply 0" });
    expect(history.at(-2)).toEqual({ role: "assistant", content: "a".repeat(2000) });
    expect(history.at(-1)).toEqual({ role: "user", content: "Question 5" });
    expect(container.querySelectorAll('[role="log"] > li')).toHaveLength(12);
  });

  it("blocks repeated sends in flight and restores the message after a failure", async () => {
    let reject;
    api.mockReturnValueOnce(new Promise((_resolve, rejectRequest) => { reject = rejectRequest; }));
    await inputMessage("Find tasks.");
    const form = container.querySelector("#ai-message").form;
    await act(async () => {
      form.requestSubmit();
      form.requestSubmit();
    });
    expect(agentCalls()).toHaveLength(1);
    expect(form.querySelector("button").disabled).toBe(true);
    expect(container.querySelector('[role="status"]').textContent).toContain("Waiting");

    await act(async () => reject(new Error("Agent unavailable")));
    expect(container.querySelector('[role="alert"]').textContent).toContain("Agent unavailable");
    expect(container.querySelector("#ai-message").value).toBe("Find tasks.");

    api.mockResolvedValueOnce(reply("Try the main library."));
    await act(async () => form.requestSubmit());
    expect(container.querySelector('[role="log"]').textContent).toContain("Try the main library.");
    expect(JSON.parse(agentCalls().at(-1)[1].body).history).toEqual([
      { role: "user", content: "Find tasks." },
    ]);
  });
});
