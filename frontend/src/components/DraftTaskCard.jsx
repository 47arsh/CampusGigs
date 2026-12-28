import { useRef, useState } from "react";

const fields = [
  { name: "title", label: "Task title", minLength: 2, maxLength: 100, required: true },
  { name: "reward", label: "Reward (₹)", type: "number", min: 10, step: "any", required: true },
  { name: "pickupLocation", label: "Pickup location", maxLength: 100, required: true },
  { name: "dropLocation", label: "Drop location", maxLength: 100, required: true },
  { name: "deadline", label: "Deadline (optional)", type: "datetime-local" },
];

function toLocalDeadline(value) {
  if (!value) return "";
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return "";
  const localTime = instant.getTime() - instant.getTimezoneOffset() * 60_000;
  return new Date(localTime).toISOString().slice(0, 16);
}

function DraftTaskCard({ draft, onPostTask }) {
  const [form, setForm] = useState(() => ({
    title: draft.title,
    description: draft.description,
    reward: String(draft.reward),
    pickupLocation: draft.pickupLocation,
    dropLocation: draft.dropLocation,
    deadline: toLocalDeadline(draft.deadline),
  }));
  const [status, setStatus] = useState("editing");
  const [errors, setErrors] = useState([]);
  const postLocked = useRef(false);
  const editable = status === "editing";

  function updateField(name, value) {
    setForm((current) => ({ ...current, [name]: value }));
  }

  function discardDraft() {
    if (postLocked.current) return;
    postLocked.current = true;
    setStatus("discarded");
  }

  async function postDraft(event) {
    event.preventDefault();
    if (postLocked.current) return;

    let deadline;
    if (form.deadline) {
      // Keep the original instant if the user leaves the displayed local time alone.
      const originalTime = toLocalDeadline(draft.deadline);
      const instant = new Date(form.deadline === originalTime ? draft.deadline : form.deadline);
      if (toLocalDeadline(instant) !== form.deadline || instant.getTime() <= Date.now()) {
        setErrors(["Choose a valid deadline in the future."]);
        return;
      }
      deadline = instant.toISOString();
    }

    postLocked.current = true;
    setStatus("posting");
    setErrors([]);
    try {
      await onPostTask({
        title: form.title.trim(),
        description: form.description.trim(),
        reward: Number(form.reward),
        pickupLocation: form.pickupLocation.trim(),
        dropLocation: form.dropLocation.trim(),
        ...(deadline ? { deadline } : {}),
      });
    } catch (error) {
      const messages = error.details?.map((issue) => issue?.message).filter((text) => typeof text === "string");
      setErrors(messages?.length ? messages : [error.message || "Unable to post the task."]);
      setStatus("editing");
      postLocked.current = false;
      return;
    }

    setStatus("posted");
  }

  if (status === "discarded") {
    return <p role="status" className="text-sm text-slate-600">Draft discarded.</p>;
  }

  return (
    <form
      aria-label="Task draft"
      onSubmit={postDraft}
      className="min-w-0 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4"
    >
      <h4 className="font-[Manrope] text-lg font-bold text-slate-900">Task draft</h4>
      {errors.length > 0 && (
        <ul role="alert" className="mt-3 space-y-1 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {errors.map((error, index) => <li key={index}>{error}</li>)}
        </ul>
      )}

      <fieldset disabled={!editable} className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
        {fields.map(({ name, label, ...attributes }) => (
          <label key={name} className="block min-w-0 text-sm font-semibold">
            {label}
            <input
              {...attributes}
              value={form[name]}
              onChange={(event) => updateField(name, event.target.value)}
              className="input mt-1 bg-white font-normal"
            />
          </label>
        ))}
        <label className="block min-w-0 text-sm font-semibold sm:col-span-2">
          Description
          <textarea
            required
            minLength={10}
            maxLength={200}
            rows={3}
            value={form.description}
            onChange={(event) => updateField("description", event.target.value)}
            className="input mt-1 resize-y bg-white font-normal"
          />
        </label>
      </fieldset>

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={!editable}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {status === "posted" ? "Posted" : status === "posting" ? "Posting…" : "Post"}
        </button>
        <button
          type="button"
          disabled={!editable}
          onClick={discardDraft}
          className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          Discard
        </button>
      </div>
      {status === "posted" && (
        <p role="status" className="mt-3 text-sm font-semibold text-emerald-700">Your task is live in My posted.</p>
      )}
    </form>
  );
}

export default DraftTaskCard;
