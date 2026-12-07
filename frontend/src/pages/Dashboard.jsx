import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AiAssistant from "../components/AiAssistant.jsx";
import Navbar from "../components/Navbar.jsx";
import { api } from "../lib/api.js";
import { useAuth } from "../context/AuthContext.jsx";

const emptyTask = {
  title: "",
  description: "",
  reward: "",
  pickupLocation: "",
  dropLocation: "",
  deadline: "",
};

const deadlineFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

const formatDeadline = (value) => deadlineFormatter.format(new Date(value));

const badgeStyles = {
  open: "bg-emerald-50 text-emerald-700",
  accepted: "bg-amber-50 text-amber-700",
  submitted: "bg-violet-50 text-violet-700",
  completed: "bg-sky-50 text-sky-700",
  cancelled: "bg-slate-100 text-slate-600",
};

function Field({ label, children }) {
  return (
    <label className="block text-sm font-semibold">
      {label}
      <span className="mt-1.5 block">{children}</span>
    </label>
  );
}

function PersonLink({ person, label, showRating }) {
  if (!person?.name || !person?._id) return null;

  const ratingCount = person.ratingCount || 0;
  const ratingAverage = ratingCount
    ? Math.round((person.ratingSum / ratingCount) * 10) / 10
    : null;

  return (
    <span>
      {label}{" "}
      <Link to={"/users/" + person._id} className="font-semibold text-slate-800 hover:text-indigo-600">
        {person.name}
      </Link>
      {showRating && (
        <span className="ml-1 text-xs font-semibold text-amber-600">
          {ratingAverage == null ? "· New" : "★ " + ratingAverage}
        </span>
      )}
    </span>
  );
}

function TaskCard({ task, actions = [], onReview, onEdit, onCancel, nowMs = 0 }) {
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewRating, setReviewRating] = useState("5");
  const [reviewComment, setReviewComment] = useState("");
  const [reviewSaving, setReviewSaving] = useState(false);
  const [reviewError, setReviewError] = useState("");

  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    title: task.title,
    description: task.description,
    reward: String(task.reward),
  });
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState("");

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelSaving, setCancelSaving] = useState(false);
  const [cancelError, setCancelError] = useState("");

  const availableActions = actions.filter((action) => action.status === task.status);
  const isExpired = Boolean(
    task.status === "open" &&
    task.deadline &&
    new Date(task.deadline).getTime() <= nowMs,
  );
  const canReview = Boolean(onReview) && task.status === "completed";
  const canEdit = Boolean(onEdit) && task.status === "open";
  const canCancel = Boolean(onCancel) && ["open", "accepted"].includes(task.status);

  async function submitReview(event) {
    event.preventDefault();
    setReviewSaving(true);
    setReviewError("");

    try {
      await onReview(task._id, {
        rating: Number(reviewRating),
        comment: reviewComment.trim(),
      });
      setReviewOpen(false);
      setReviewComment("");
      setReviewRating("5");
    } catch (requestError) {
      setReviewError(requestError.message);
    } finally {
      setReviewSaving(false);
    }
  }

  async function submitEdit(event) {
    event.preventDefault();
    setEditSaving(true);
    setEditError("");

    try {
      await onEdit(task._id, {
        title: editForm.title.trim(),
        description: editForm.description.trim(),
        reward: Number(editForm.reward),
      });
      setEditOpen(false);
    } catch (requestError) {
      setEditError(requestError.message);
    } finally {
      setEditSaving(false);
    }
  }

  async function submitCancel(event) {
    event.preventDefault();
    setCancelSaving(true);
    setCancelError("");

    try {
      await onCancel(task._id, cancelReason.trim());
      setCancelOpen(false);
      setCancelReason("");
    } catch (requestError) {
      setCancelError(requestError.message);
    } finally {
      setCancelSaving(false);
    }
  }

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-[Manrope] text-lg font-bold">{task.title}</h3>
          <p className="mt-1 text-sm leading-6 text-slate-600">
            {task.description}
          </p>
        </div>
        <span className={"shrink-0 rounded-full px-2.5 py-1 text-xs font-bold capitalize " + (isExpired ? "bg-red-50 text-red-700" : badgeStyles[task.status])}>
          {isExpired ? "expired" : task.status}
        </span>
      </div>

      <div className="mt-5 grid gap-2 border-t border-slate-100 pt-4 text-sm text-slate-600">
        <span>Pickup: <b className="text-slate-800">{task.pickupLocation}</b></span>
        <span>Drop: <b className="text-slate-800">{task.dropLocation}</b></span>
        {task.deadline && (
          <span>
            Deadline:{" "}
            <b className={isExpired ? "text-red-700" : "text-slate-800"}>{formatDeadline(task.deadline)}</b>
            {isExpired ? " · expired" : ""}
          </span>
        )}
        <PersonLink person={task.createdBy} label="Posted by" showRating />
        <PersonLink person={task.assignedTo} label="Assigned to" />
      </div>

      <div className="mt-5 flex items-center justify-between">
        <span className="font-[Manrope] text-xl font-extrabold text-indigo-600">
          ₹{task.reward}
        </span>
        <div className="flex flex-wrap justify-end gap-2">
          {availableActions.map((action) => (
            <button
              key={action.label}
              onClick={() => action.run(task._id)}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              {action.label}
            </button>
          ))}
          {canEdit && (
            <button
              onClick={() => { setEditOpen((current) => !current); setEditError(""); }}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Edit task
            </button>
          )}
          {canCancel && (
            <button
              onClick={() => { setCancelOpen((current) => !current); setCancelError(""); }}
              className="rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50"
            >
              Cancel task
            </button>
          )}
        </div>
      </div>

      {canEdit && editOpen && (
        <form onSubmit={submitEdit} className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          {editError && (
            <p role="alert" className="text-xs text-red-700">{editError}</p>
          )}
          <label className="block text-xs font-bold text-slate-600">
            Title
            <input
              value={editForm.title}
              onChange={(event) => setEditForm((current) => ({ ...current, title: event.target.value }))}
              required
              minLength={2}
              maxLength={100}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm font-normal"
            />
          </label>
          <label className="block text-xs font-bold text-slate-600">
            Reward (₹)
            <input
              type="number"
              min="10"
              value={editForm.reward}
              onChange={(event) => setEditForm((current) => ({ ...current, reward: event.target.value }))}
              required
              className="mt-1 block w-40 rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm font-normal"
            />
          </label>
          <label className="block text-xs font-bold text-slate-600">
            Description
            <textarea
              value={editForm.description}
              onChange={(event) => setEditForm((current) => ({ ...current, description: event.target.value }))}
              required
              minLength={10}
              maxLength={200}
              rows={3}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm font-normal"
            />
          </label>
          <div className="flex gap-2">
            <button
              disabled={editSaving}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {editSaving ? "Saving…" : "Save changes"}
            </button>
            <button
              type="button"
              onClick={() => { setEditOpen(false); setEditError(""); }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Discard
            </button>
          </div>
        </form>
      )}

      {canCancel && cancelOpen && (
        <form onSubmit={submitCancel} className="mt-4 space-y-3 rounded-lg border border-red-200 bg-red-50/60 p-3">
          {cancelError && (
            <p role="alert" className="text-xs text-red-700">{cancelError}</p>
          )}
          <label className="block text-xs font-bold text-slate-600">
            Reason (optional, shown to the helper)
            <input
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
              maxLength={200}
              placeholder="Why is this task being cancelled?"
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm font-normal"
            />
          </label>
          <div className="flex gap-2">
            <button
              disabled={cancelSaving}
              className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
            >
              {cancelSaving ? "Cancelling…" : "Confirm cancellation"}
            </button>
            <button
              type="button"
              onClick={() => { setCancelOpen(false); setCancelReason(""); setCancelError(""); }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Keep task
            </button>
          </div>
        </form>
      )}

      {task.status === "submitted" && (
        <p className="mt-3 text-xs font-semibold text-slate-500">
          Submitted — awaiting poster confirmation. It completes automatically after 72 hours.
        </p>
      )}

      {task.status === "cancelled" && task.cancelReason && (
        <p className="mt-3 text-xs font-semibold text-slate-500">
          Cancellation reason: {task.cancelReason}
        </p>
      )}

      {canReview && task.reviewedByMe && (
        <p className="mt-3 text-xs font-semibold text-slate-500">
          Thanks — you already reviewed this task.
        </p>
      )}

      {canReview && !task.reviewedByMe && (
        reviewOpen ? (
          <form onSubmit={submitReview} className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
            {reviewError && (
              <p role="alert" className="text-xs text-red-700">{reviewError}</p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-bold text-slate-600">
                Rating
                <select
                  value={reviewRating}
                  onChange={(event) => setReviewRating(event.target.value)}
                  className="ml-2 rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm font-normal"
                >
                  {[5, 4, 3, 2, 1].map((value) => (
                    <option key={value} value={value}>{value} ★</option>
                  ))}
                </select>
              </label>
              <input
                value={reviewComment}
                onChange={(event) => setReviewComment(event.target.value)}
                maxLength={300}
                placeholder="Optional note (max 300)"
                className="min-w-40 flex-1 rounded-lg border border-slate-300 px-2 py-1 text-sm"
              />
            </div>
            <div className="flex gap-2">
              <button
                disabled={reviewSaving}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {reviewSaving ? "Submitting…" : "Submit review"}
              </button>
              <button
                type="button"
                onClick={() => { setReviewOpen(false); setReviewError(""); }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-4">
            <button
              onClick={() => setReviewOpen(true)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Leave a review
            </button>
          </div>
        )
      )}
    </article>
  );
}

function TaskGrid({ loading, tasks, emptyMessage, actions, onReview, onEdit, onCancel, nowMs }) {
  if (loading) {
    return <p className="py-12 text-center text-slate-500">Loading tasks…</p>;
  }

  if (!tasks.length) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white py-14 text-center text-slate-500">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2 xl:grid-cols-3">
      {tasks.map((task) => (
        <TaskCard
          key={task._id}
          task={task}
          actions={actions}
          onReview={onReview}
          onEdit={onEdit}
          onCancel={onCancel}
          nowMs={nowMs}
        />
      ))}
    </div>
  );
}

function Dashboard() {
  const { token } = useAuth();
  const [tab, setTab] = useState("browse");
  const [tasks, setTasks] = useState([]);
  const [posted, setPosted] = useState([]);
  const [accepted, setAccepted] = useState([]);
  const [form, setForm] = useState(emptyTask);
  const [filters, setFilters] = useState({ minReward: "", maxReward: "" });
  const [browseLoading, setBrowseLoading] = useState(true);
  const [browseLoadingMore, setBrowseLoadingMore] = useState(false);
  const [browseHasNext, setBrowseHasNext] = useState(false);
  const [browsePage, setBrowsePage] = useState(1);
  const [listsLoading, setListsLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const [browseRefresh, setBrowseRefresh] = useState(0);
  const [listsRefresh, setListsRefresh] = useState(0);
  // Captured when task data lands so expired badges render without impure calls.
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ status: "open", limit: "50", page: "1" });
    if (filters.minReward) params.set("minReward", filters.minReward);
    if (filters.maxReward) params.set("maxReward", filters.maxReward);

    api("/tasks?" + params)
      .then((available) => {
        if (active) {
          setTasks(available.tasks);
          setBrowsePage(1);
          setBrowseHasNext(Boolean(available.pagination?.hasNextPage));
          setNowMs(Date.now());
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setBrowseLoading(false);
      });

    return () => {
      active = false;
    };
  }, [filters, browseRefresh]);

  useEffect(() => {
    let active = true;

    Promise.all([
      api("/tasks/my/posted?limit=100", { token }),
      api("/tasks/my/accepted?limit=100", { token }),
    ])
      .then(([myPosted, myAccepted]) => {
        if (active) {
          setPosted(myPosted.tasks);
          setAccepted(myAccepted.tasks);
          setNowMs(Date.now());
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setListsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token, listsRefresh]);

  function refreshAll() {
    setBrowseLoading(true);
    setListsLoading(true);
    setBrowseRefresh((count) => count + 1);
    setListsRefresh((count) => count + 1);
  }

  async function updateTask(taskId, operation, successMessage) {
    setError("");
    try {
      await api("/tasks/" + taskId + "/" + operation, {
        method: "PATCH",
        token,
      });
      setMessage(successMessage);
      refreshAll();
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function editTask(taskId, changes) {
    setError("");
    await api("/tasks/" + taskId, {
      method: "PATCH",
      token,
      body: JSON.stringify(changes),
    });
    setMessage("Task updated — helpers will see the new details.");
    refreshAll();
  }

  async function cancelTask(taskId, reason) {
    setError("");
    await api("/tasks/" + taskId + "/cancel", {
      method: "PATCH",
      token,
      body: JSON.stringify({ reason: reason || undefined }),
    });
    setMessage("Task cancelled.");
    refreshAll();
  }

  async function submitReview(taskId, review) {
    setError("");
    await api("/tasks/" + taskId + "/reviews", {
      method: "POST",
      token,
      body: JSON.stringify(review),
    });
    setMessage("Review submitted. Thanks for the feedback!");
    setListsRefresh((count) => count + 1);
  }

  async function createTask(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api("/tasks", {
        method: "POST",
        token,
        body: JSON.stringify({
          ...form,
          reward: Number(form.reward),
          deadline: form.deadline ? new Date(form.deadline).toISOString() : undefined,
        }),
      });
      setForm(emptyTask);
      setMessage("Your task is live and ready for helpers.");
      setTab("posted");
      refreshAll();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  }

  async function loadMoreTasks() {
    setBrowseLoadingMore(true);
    setError("");
    try {
      const params = new URLSearchParams({
        status: "open",
        limit: "50",
        page: String(browsePage + 1),
      });
      if (filters.minReward) params.set("minReward", filters.minReward);
      if (filters.maxReward) params.set("maxReward", filters.maxReward);

      const available = await api("/tasks?" + params);
      setTasks((current) => {
        const seen = new Set(current.map((task) => task._id));
        return [...current, ...available.tasks.filter((task) => !seen.has(task._id))];
      });
      setBrowsePage((page) => page + 1);
      setBrowseHasNext(Boolean(available.pagination?.hasNextPage));
      setNowMs(Date.now());
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBrowseLoadingMore(false);
    }
  }

  function updateFilters(nextFilters) {
    setBrowseLoading(true);
    setFilters(nextFilters);
  }

  function updateForm(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  const tabClass = (id) =>
    tab === id
      ? "border-b-2 border-indigo-600 px-1 pb-3 text-sm font-semibold text-indigo-600"
      : "border-b-2 border-transparent px-1 pb-3 text-sm font-semibold text-slate-500 hover:text-slate-800";

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />
      <main className="mx-auto max-w-7xl px-5 py-9 sm:px-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="text-sm font-bold tracking-wide text-indigo-600">
              CAMPUS MARKETPLACE
            </p>
            <h1 className="mt-1 font-[Manrope] text-3xl font-extrabold sm:text-4xl">
              Your gigs dashboard
            </h1>
            <p className="mt-2 text-slate-600">
              Browse open work, post a request, and track your progress.
            </p>
          </div>
          <button onClick={() => setTab("create")} className="rounded-lg bg-indigo-600 px-5 py-3 font-semibold text-white shadow-sm hover:bg-indigo-700">
            + Post a task
          </button>
        </div>

        <div className="mt-8 flex gap-6 overflow-x-auto border-b border-slate-200">
          <button onClick={() => setTab("browse")} className={tabClass("browse")}>Browse tasks</button>
          <button onClick={() => setTab("create")} className={tabClass("create")}>Post a task</button>
          <button onClick={() => setTab("posted")} className={tabClass("posted")}>My posted ({posted.length})</button>
          <button onClick={() => setTab("accepted")} className={tabClass("accepted")}>My gigs ({accepted.length})</button>
          <button onClick={() => setTab("assistant")} className={tabClass("assistant")}>AI Assistant</button>
        </div>

        {(error || message) && (
          <p className={"mt-6 rounded-lg px-4 py-3 text-sm " + (error ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700")}>
            {error || message}
          </p>
        )}

        {tab === "browse" && (
          <section className="mt-7">
            <div className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
              <Field label="Minimum reward">
                <input type="number" min="10" value={filters.minReward} onChange={(event) => updateFilters({ ...filters, minReward: event.target.value })} className="input" placeholder="₹10" />
              </Field>
              <Field label="Maximum reward">
                <input type="number" min="10" value={filters.maxReward} onChange={(event) => updateFilters({ ...filters, maxReward: event.target.value })} className="input" placeholder="Any" />
              </Field>
              <button onClick={() => updateFilters({ minReward: "", maxReward: "" })} className="pb-2 text-sm font-semibold text-indigo-600">Clear filters</button>
            </div>
            <TaskGrid loading={browseLoading} tasks={tasks} emptyMessage="No open tasks match these filters." actions={[{ label: "Accept task", status: "open", run: (id) => updateTask(id, "accept", "Task accepted — it is now in My gigs.") }]} nowMs={nowMs} />
            {browseHasNext && !browseLoading && (
              <div className="mt-6 text-center">
                <button
                  onClick={loadMoreTasks}
                  disabled={browseLoadingMore}
                  className="rounded-lg border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  {browseLoadingMore ? "Loading more…" : "Load more tasks"}
                </button>
              </div>
            )}
          </section>
        )}

        {tab === "posted" && (
          <section className="mt-7">
            <TaskGrid loading={listsLoading} tasks={posted} emptyMessage="You have not posted a task yet." actions={[{ label: "Confirm completion", status: "submitted", run: (id) => updateTask(id, "confirm", "Task confirmed — it is now completed.") }]} onReview={submitReview} onEdit={editTask} onCancel={cancelTask} nowMs={nowMs} />
          </section>
        )}

        {tab === "accepted" && (
          <section className="mt-7">
            <TaskGrid loading={listsLoading} tasks={accepted} emptyMessage="No accepted tasks yet. Browse the marketplace to get started." actions={[{ label: "Submit for confirmation", status: "accepted", run: (id) => updateTask(id, "submit", "Task submitted — waiting for the poster to confirm.") }]} onReview={submitReview} nowMs={nowMs} />
          </section>
        )}

        {tab === "assistant" && <AiAssistant />}

        {tab === "create" && (
          <section className="mt-7 max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="font-[Manrope] text-2xl font-extrabold">Post a new task</h2>
            <p className="mt-1 text-sm text-slate-600">Be specific so a fellow student can help quickly.</p>
            <form onSubmit={createTask} className="mt-6 grid gap-5 sm:grid-cols-2">
              <Field label="Task title"><input required minLength="2" value={form.title} onChange={(event) => updateForm("title", event.target.value)} className="input" placeholder="Pick up library books" /></Field>
              <Field label="Reward (₹)"><input required type="number" min="10" value={form.reward} onChange={(event) => updateForm("reward", event.target.value)} className="input" placeholder="100" /></Field>
              <Field label="Pickup location"><input required value={form.pickupLocation} onChange={(event) => updateForm("pickupLocation", event.target.value)} className="input" placeholder="Main library" /></Field>
              <Field label="Drop location"><input required value={form.dropLocation} onChange={(event) => updateForm("dropLocation", event.target.value)} className="input" placeholder="Hostel block A" /></Field>
              <Field label="Deadline (optional)"><input type="datetime-local" value={form.deadline} onChange={(event) => updateForm("deadline", event.target.value)} className="input" /></Field>
              <label className="block text-sm font-semibold sm:col-span-2">Description<textarea required minLength="10" maxLength="200" rows="4" value={form.description} onChange={(event) => updateForm("description", event.target.value)} className="input mt-1.5" placeholder="What needs to be done?" /></label>
              <button disabled={saving} className="rounded-lg bg-indigo-600 px-5 py-3 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 sm:col-span-2">{saving ? "Publishing…" : "Publish task"}</button>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}

export default Dashboard;
