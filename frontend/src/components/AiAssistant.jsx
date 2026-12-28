import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";
import { formatDeadline } from "../lib/formatTimestamp.js";
import { useAuth } from "../context/AuthContext.jsx";
import DraftTaskCard from "./DraftTaskCard.jsx";

const messageLimit = 2000;
const historyLimit = 10;

function FoundTaskCard({ task }) {
  return (
    <article className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm [overflow-wrap:anywhere]">
      <h4 className="font-[Manrope] font-bold text-slate-900">{task.title}</h4>
      <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-600">{task.description}</p>
      <p className="mt-3 font-[Manrope] text-lg font-extrabold text-indigo-600">₹{task.reward}</p>
      <dl className="mt-2 grid gap-1 border-t border-slate-100 pt-2 text-sm text-slate-600">
        <div><dt className="inline font-semibold">Pickup </dt><dd className="inline">{task.pickupLocation}</dd></div>
        <div><dt className="inline font-semibold">Drop </dt><dd className="inline">{task.dropLocation}</dd></div>
        {task.deadline && (
          <div>
            <dt className="inline font-semibold">Deadline </dt>
            <dd className="inline"><time dateTime={task.deadline}>{formatDeadline(task.deadline)}</time></dd>
          </div>
        )}
      </dl>
    </article>
  );
}

function AssistantReply({ message, onPostTask }) {
  return (
    <li className="min-w-0 space-y-3">
      <div className="rounded-xl bg-slate-50 px-4 py-3 text-slate-700">
        <p className="text-xs font-bold text-slate-600">CampusGigs Assistant</p>
        <p className="mt-1 whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{message.content}</p>
        {message.sources.length > 0 && (
          <div className="mt-3 border-t border-slate-200 pt-2 text-sm [overflow-wrap:anywhere]">
            <h4 className="font-semibold text-slate-800">Sources</h4>
            <ul className="mt-1 space-y-1">
              {message.sources.map((source, index) => (
                <li key={(source.source_filename || source.source) + index}>
                  {source.source_filename || source.source || "CampusGigs knowledge base"}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {message.tasks.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2" aria-label="Matching tasks">
          {message.tasks.map((task) => <FoundTaskCard key={task.id} task={task} />)}
        </div>
      )}
      {message.draft && <DraftTaskCard draft={message.draft} onPostTask={onPostTask} />}
    </li>
  );
}

function AiAssistant({ onPostTask }) {
  const { token } = useAuth();
  const [message, setMessage] = useState("");
  const [history, setHistory] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const requestInFlight = useRef(false);
  const transcript = useRef(null);

  useEffect(() => {
    const log = transcript.current;
    if (log?.lastElementChild) log.scrollTop = log.lastElementChild.offsetTop;
  }, [history]);

  async function askAssistant(event) {
    event.preventDefault();
    const question = message.trim();
    if (!question || requestInFlight.current) return;

    requestInFlight.current = true;
    const nextHistory = [...history, { role: "user", content: question }];
    setHistory(nextHistory);
    setMessage("");
    setError("");
    setLoading(true);

    try {
      const response = await api("/ai/agent", {
        method: "POST",
        token,
        body: JSON.stringify({
          history: nextHistory.slice(-historyLimit).map(({ role, content }) => ({
            role,
            content: [...content].slice(0, messageLimit).join(""),
          })),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        }),
      });

      setHistory((current) => [...current, {
        role: "assistant",
        content: response.reply,
        sources: response.sources,
        tasks: response.tasks,
        draft: response.draft,
      }]);
    } catch (requestError) {
      setHistory(history);
      setMessage(question);
      setError(requestError.message || "Unable to reach the AI Assistant.");
    } finally {
      requestInFlight.current = false;
      setLoading(false);
    }
  }

  return (
    <section className="mt-7 max-w-3xl min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <h2 className="font-[Manrope] text-2xl font-extrabold">CampusGigs AI Assistant</h2>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        Find open tasks, prepare a draft, or ask about campus policies.
      </p>

      {history.length > 0 && (
        <ol
          ref={transcript}
          role="log"
          aria-label="Assistant conversation"
          className="relative mt-5 max-h-[55vh] space-y-4 overflow-y-auto overscroll-contain pr-1"
        >
          {history.map((entry, index) => entry.role === "user" ? (
            <li key={index} className="ml-auto w-fit max-w-[90%] rounded-xl bg-indigo-50 px-4 py-3 text-indigo-950">
              <p className="text-xs font-bold text-indigo-700">You</p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{entry.content}</p>
            </li>
          ) : (
            <AssistantReply key={index} message={entry} onPostTask={onPostTask} />
          ))}
        </ol>
      )}

      {loading && <p role="status" className="mt-3 text-sm text-slate-600">Waiting for the assistant…</p>}
      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      )}

      <form onSubmit={askAssistant} className="mt-5">
        <label className="block text-sm font-semibold" htmlFor="ai-message">Message</label>
        <textarea
          id="ai-message"
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          rows="2"
          maxLength={messageLimit}
          readOnly={loading}
          placeholder="Find tasks near the library under 100"
          className="input mt-1.5 resize-y"
        />
        <button
          type="submit"
          disabled={loading || !message.trim()}
          className="mt-3 w-full rounded-lg bg-indigo-600 px-5 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
        >
          Send
        </button>
      </form>
    </section>
  );
}

export default AiAssistant;
