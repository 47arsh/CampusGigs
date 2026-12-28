import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext.jsx";
import { api } from "../lib/api.js";
import Dashboard from "./Dashboard.jsx";

vi.mock("../components/Navbar.jsx", () => ({ default: () => null }));
vi.mock("../lib/api.js", () => ({ api: vi.fn() }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const task = (id, title) => ({
  _id: id,
  title,
  description: "Pagination test task description.",
  status: "open",
  reward: 50,
  pickupLocation: "Library",
  dropLocation: "Hostel",
});

const completedTask = {
  _id: "p1",
  title: "Completed audit task",
  description: "A completed task ready for a review.",
  status: "completed",
  reward: 60,
  pickupLocation: "Library",
  dropLocation: "Hostel",
  createdBy: { _id: "creator-1", name: "Phase A", ratingSum: 8, ratingCount: 2 },
  assignedTo: { _id: "worker-1", name: "Phase B" },
  reviewedByMe: false,
};

const acceptedTask = {
  _id: "a1",
  title: "Accepted audit task",
  description: "An accepted task awaiting submission.",
  status: "accepted",
  reward: 50,
  pickupLocation: "Library",
  dropLocation: "Hostel",
  createdBy: { _id: "creator-1", name: "Phase A", ratingSum: 8, ratingCount: 2 },
};

const submittedTask = {
  _id: "s1",
  title: "Submitted audit task",
  description: "A submitted task awaiting poster confirmation.",
  status: "submitted",
  reward: 50,
  pickupLocation: "Library",
  dropLocation: "Hostel",
  createdBy: { _id: "creator-1", name: "Phase A", ratingSum: 8, ratingCount: 2 },
  assignedTo: { _id: "worker-1", name: "Phase B" },
};

const openPostedTask = {
  _id: "e1",
  title: "Editable open task",
  description: "An open task that can still be edited.",
  status: "open",
  reward: 50,
  pickupLocation: "Library",
  dropLocation: "Hostel",
  createdBy: { _id: "creator-1", name: "Phase A", ratingSum: 8, ratingCount: 2 },
};

const acceptedPostedTask = {
  _id: "c1",
  title: "Cancelable accepted task",
  description: "An accepted task the poster may cancel.",
  status: "accepted",
  reward: 50,
  pickupLocation: "Library",
  dropLocation: "Hostel",
  createdBy: { _id: "creator-1", name: "Phase A", ratingSum: 8, ratingCount: 2 },
  assignedTo: { _id: "worker-1", name: "Phase B" },
};

const expiredTask = {
  _id: "x1",
  title: "Expired open task",
  description: "An open task whose deadline has passed.",
  status: "open",
  reward: 50,
  pickupLocation: "Library",
  dropLocation: "Hostel",
  deadline: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  createdBy: { _id: "creator-1", name: "Phase A", ratingSum: 8, ratingCount: 2 },
};

describe("Dashboard", () => {
  let container;
  let root;
  let postedTasks;
  let acceptedTasks;

  const renderDashboard = () => act(async () => {
    root.render(
      <MemoryRouter>
        <AuthProvider>
          <Dashboard />
        </AuthProvider>
      </MemoryRouter>,
    );
  });

  const clickButton = async (label) => {
    const button = Array.from(container.querySelectorAll("button")).find(
      (candidate) => candidate.textContent.includes(label),
    );
    expect(button).toBeTruthy();
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  };

  beforeEach(() => {
    localStorage.setItem("campusgigs_token", "test-token");
    postedTasks = [completedTask];
    acceptedTasks = [];

    api.mockImplementation((path) => {
      if (path.startsWith("/tasks?status=open")) {
        if (path.includes("page=2")) {
          return Promise.resolve({ tasks: [task("2", "Second page task")], pagination: { hasNextPage: false } });
        }
        return Promise.resolve({ tasks: [task("1", "First page task")], pagination: { hasNextPage: true } });
      }
      if (path.startsWith("/tasks/my/posted")) {
        return Promise.resolve({ tasks: postedTasks });
      }
      if (path.startsWith("/tasks/my/accepted")) return Promise.resolve({ tasks: acceptedTasks });
      return Promise.resolve({});
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("loads additional pages when more open tasks exist", async () => {
    await renderDashboard();
    await act(async () => {});
    expect(container.querySelectorAll("article")).toHaveLength(1);

    const loadMore = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent.includes("Load more tasks"),
    );
    expect(loadMore).toBeTruthy();

    await act(async () => {
      loadMore.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelectorAll("article")).toHaveLength(2);
    expect(
      Array.from(container.querySelectorAll("button")).some((button) =>
        button.textContent.includes("Load more tasks"),
      ),
    ).toBe(false);
    expect(api).toHaveBeenCalledWith(expect.stringContaining("page=2"));
  });

  it("publishes an assistant draft with the user's token and refreshes the dashboard lists", async () => {
    const draft = {
      title: "Assistant parcel draft",
      description: "Bring a parcel from the mailroom to the hostel.",
      reward: 65,
      pickupLocation: "Mailroom",
      dropLocation: "Hostel",
    };
    const previousApi = api.getMockImplementation();
    api.mockImplementation((path, options) => {
      if (path === "/ai/agent") {
        return Promise.resolve({ reply: "Review this parcel draft.", tasks: [], sources: [], draft });
      }
      if (path === "/tasks" && options?.method === "POST") {
        postedTasks = [{ ...draft, _id: "posted-draft", status: "open" }, ...postedTasks];
        return Promise.resolve({ task: postedTasks[0] });
      }
      return previousApi(path, options);
    });

    await renderDashboard();
    await clickButton("AI Assistant");
    const composer = container.querySelector("#ai-message");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(composer, "Draft a parcel pickup.");
      composer.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => composer.form.requestSubmit());
    expect(api).not.toHaveBeenCalledWith("/tasks", expect.anything());

    await clickButton("Browse tasks");
    await clickButton("AI Assistant");
    const draftForm = container.querySelector('form[aria-label="Task draft"]');
    expect(draftForm).not.toBeNull();
    api.mockClear();
    await act(async () => draftForm.requestSubmit());

    expect(api).toHaveBeenCalledWith("/tasks", {
      method: "POST",
      token: "test-token",
      body: JSON.stringify(draft),
    });
    expect(api).toHaveBeenCalledWith("/tasks?status=open&limit=50&page=1");
    expect(api).toHaveBeenCalledWith("/tasks/my/posted?limit=100", { token: "test-token" });
    expect(api).toHaveBeenCalledWith("/tasks/my/accepted?limit=100", { token: "test-token" });
    expect(draftForm.querySelector('button[type="submit"]').disabled).toBe(true);
    await clickButton("My posted (2)");
    expect([...container.querySelectorAll("main section:not([hidden]) article h3")]
      .some((heading) => heading.textContent === draft.title)).toBe(true);
  });

  it("submits a review for a completed task", async () => {
    await renderDashboard();
    await act(async () => {});

    await clickButton("My posted");
    await clickButton("Leave a review");

    const form = container.querySelector("article form");
    expect(form).toBeTruthy();

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(api).toHaveBeenCalledWith(
      "/tasks/p1/reviews",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("submits an accepted gig for poster confirmation", async () => {
    acceptedTasks = [acceptedTask];
    await renderDashboard();
    await act(async () => {});

    await clickButton("My gigs");
    await clickButton("Submit for confirmation");

    expect(api).toHaveBeenCalledWith(
      "/tasks/a1/submit",
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  it("confirms a submitted task from my posted", async () => {
    postedTasks = [submittedTask];
    await renderDashboard();
    await act(async () => {});

    await clickButton("My posted");
    await clickButton("Confirm completion");

    expect(api).toHaveBeenCalledWith(
      "/tasks/s1/confirm",
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  it("edits an open task from my posted", async () => {
    postedTasks = [openPostedTask];
    await renderDashboard();
    await act(async () => {});

    await clickButton("My posted");
    await clickButton("Edit task");

    const form = container.querySelector("article form");
    expect(form).toBeTruthy();

    const titleInput = form.querySelector("input");
    const setValue = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    await act(async () => {
      setValue.call(titleInput, "Renamed open task");
      titleInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(api).toHaveBeenCalledWith(
      "/tasks/e1",
      expect.objectContaining({
        method: "PATCH",
        body: expect.stringContaining("Renamed open task"),
      }),
    );
  });

  it("cancels an accepted task with a reason", async () => {
    postedTasks = [acceptedPostedTask];
    await renderDashboard();
    await act(async () => {});

    await clickButton("My posted");
    await clickButton("Cancel task");

    const form = container.querySelector("article form");
    expect(form).toBeTruthy();

    const reasonInput = form.querySelector("input");
    const setValue = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    await act(async () => {
      setValue.call(reasonInput, "Found another helper");
      reasonInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(api).toHaveBeenCalledWith(
      "/tasks/c1/cancel",
      expect.objectContaining({
        method: "PATCH",
        body: expect.stringContaining("Found another helper"),
      }),
    );
  });

  it("marks over-deadline open tasks as expired", async () => {
    postedTasks = [expiredTask];
    await renderDashboard();
    await act(async () => {});

    await clickButton("My posted");

    expect(container.textContent).toContain("expired");
    expect(container.textContent).toContain("Deadline:");
  });
});
