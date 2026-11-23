/** WhatsApp simulator (dev/demo only): drives the real webhook path without Meta. */
import { useEffect, useRef, useState } from "react";
import { FileText, Mic, Send } from "lucide-react";
import { Button, useToast } from "../../components/ui.tsx";
import { post } from "../../lib/api.ts";
import { Loaded, PageHeader, errorText, useLoad } from "../lib.tsx";

interface Entry {
  id: string;
  direction: "in" | "out";
  text: string;
  kind?: string;
  buttons?: Array<{ id: string; title: string }>;
  rows?: Array<{ id: string; title: string; description?: string }>;
  url?: string;
  document?: { link?: string; filename: string };
  template?: { name: string; params: string[] };
  status?: string;
  at: string;
}
interface SimState {
  phones: string[];
  customers: Array<{ id: string; displayName: string; phones: string[] }>;
  conversation: Entry[];
}

export function SimulatorPage() {
  const toast = useToast();
  const [phone, setPhone] = useState("+919000000001");
  const state = useLoad<SimState>(`/api/admin/simulator?phone=${encodeURIComponent(phone)}`);
  const [conversation, setConversation] = useState<Entry[]>([]);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.data) setConversation(state.data.conversation);
  }, [state.data]);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [conversation]);
  const send = async (body: Record<string, unknown>) => {
    try {
      const r = await post<{ conversation: Entry[] }>("/api/admin/simulator/send", {
        from: phone,
        ...body,
      });
      setConversation(r.conversation);
    } catch (e) {
      toast(errorText(e), "bad");
    }
  };
  const label = (p: string) =>
    state.data?.customers.find((c) => c.phones.includes(p))?.displayName ?? "Unregistered";
  return (
    <>
      <PageHeader title="WhatsApp simulator" />
      <div className="stack" style={{ maxWidth: 560, marginBottom: 12 }}>
        <p className="small muted">
          Messages go through the same signed webhook as Meta's. Try "hi", "order", "repeat", "10
          kulfi 2 fries", "balance", "STOP".
        </p>
        <div className="field">
          <label htmlFor="sim-phone">Customer phone</label>
          <select
            id="sim-phone"
            className="select"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          >
            {(state.data?.phones ?? [phone]).map((p) => (
              <option key={p} value={p}>
                {p} · {label(p)}
              </option>
            ))}
            <option value="+919000000077">+919000000077 · new number</option>
          </select>
        </div>
      </div>
      <Loaded state={state}>
        {() => (
          <div className="stack" style={{ maxWidth: 560 }}>
            <div className="chat" aria-live="polite" aria-label="Conversation">
              {conversation.length === 0 ? (
                <p className="muted small">No messages yet. Say hi.</p>
              ) : null}
              {conversation.map((m) => (
                <div key={m.id} className={`bubble ${m.direction}`}>
                  {m.text}
                  {m.url ? (
                    <div>
                      <a href={m.url} target="_blank" rel="noopener">
                        {m.buttons?.[0]?.title ?? "Open link"}
                      </a>
                    </div>
                  ) : null}
                  {m.document ? (
                    <div className="row">
                      <FileText size={14} aria-hidden="true" />
                      <a href={m.document.link} target="_blank" rel="noopener">
                        {m.document.filename}
                      </a>
                    </div>
                  ) : null}
                  <div className="meta">
                    {new Date(m.at).toLocaleTimeString("en-IN", {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                    {m.direction === "out"
                      ? ` · ${m.template ? `template ${m.template.name}` : m.kind}${m.status ? ` · ${m.status}` : ""}`
                      : ""}
                  </div>
                  {m.direction === "out" && (m.kind === "buttons" || m.kind === "list") ? (
                    <div className={`choices ${m.kind}`} role="group" aria-label="Replies">
                      {(
                        (m.kind === "buttons" ? m.buttons : m.rows) as
                          Array<{ id: string; title: string; description?: string }> | undefined
                      )?.map((c) => (
                        <button
                          type="button"
                          key={c.id}
                          className="choice"
                          onClick={() => void send({ replyId: c.id, title: c.title })}
                        >
                          <span>{c.title}</span>
                          {c.description ? <small className="muted">{c.description}</small> : null}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
              <div ref={end} />
            </div>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (!text.trim()) return;
                void send({ text });
                setText("");
              }}
            >
              <label htmlFor="sim-text" className="sr-only">
                Message
              </label>
              <input
                id="sim-text"
                className="input"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Type a message"
                autoComplete="off"
              />
              <Button type="submit" variant="primary" aria-label="Send">
                <Send size={18} aria-hidden="true" />
              </Button>
              <Button aria-label="Send a voice note" onClick={() => void send({ audio: true })}>
                <Mic size={18} aria-hidden="true" />
              </Button>
            </form>
          </div>
        )}
      </Loaded>
    </>
  );
}
