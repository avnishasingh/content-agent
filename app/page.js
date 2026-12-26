"use client";
import { useState } from "react";

const SAMPLES = ["Cult.fit", "Mamaearth", "Zerodha"];
const ORDER = ["planner", "researcher", "writer", "reviewer"];
const ROLE_TEXT = {
  planner: "Chooses the angle and the research questions",
  researcher: "Searches the web and collects facts with sources",
  writer: "Writes the blog, 3 social posts and the newsletter",
  reviewer: "Checks every claim against its source",
};
const PROBLEM = {
  no_source: "Claim without a source",
  not_supported: "Source does not support the claim",
  overclaim: "Claim goes further than the source",
  bad_citation: "Citation points to a source that does not exist",
};

// ---------- small helpers to show text with citation markers as footnote numbers
function withCites(text, sources) {
  return String(text || "")
    .replace(/\*\*/g, "")
    .split(/(\[S\d+\])/g)
    .map((part, i) => {
      const m = part.match(/^\[S(\d+)\]$/);
      if (!m) return part;
      const src = sources.find((s) => s.id === Number(m[1]));
      return (
        <sup key={i}>
          {src ? (
            <a href={src.url} target="_blank" rel="noreferrer" className="cite" title={src.title}>
              {m[1]}
            </a>
          ) : (
            <span className="cite bad">{m[1]}</span>
          )}
        </sup>
      );
    });
}

function Md({ text, sources }) {
  return String(text || "")
    .split("\n")
    .filter((l) => l.trim())
    .map((line, i) => {
      const t = line.trim();
      if (t.startsWith("## ")) return <h4 key={i}>{withCites(t.slice(3), sources)}</h4>;
      if (t.startsWith("# ")) return <h4 key={i}>{withCites(t.slice(2), sources)}</h4>;
      if (/^[-*] /.test(t)) return <p key={i} className="li">{withCites("• " + t.slice(2), sources)}</p>;
      return <p key={i}>{withCites(t, sources)}</p>;
    });
}

function describe(e) {
  switch (e.type) {
    case "handoff":
      return ["Hands over to " + e.to, e.detail];
    case "llm_call":
      return ["Model call", `${e.model}, ${e.tokensIn} tokens in, ${e.tokensOut} out, ${e.seconds}s`];
    case "tool_call":
      return [
        "Tool call: " + e.tool,
        `"${e.input}" gave ${e.output}${e.sourceIds && e.sourceIds.length ? ` (sources ${e.sourceIds.map((i) => "S" + i).join(", ")})` : ""}, ${e.seconds}s`,
      ];
    case "blocked":
      return ["Blocked", e.detail];
    case "review_catch":
      return ["Catch in " + e.piece, `${PROBLEM[e.problem] || e.problem}: ${e.detail}`];
    case "plan":
      return ["Plan made", e.detail];
    case "findings":
      return ["Facts collected", e.detail];
    case "draft":
      return ["Draft written", e.detail];
    case "revision":
      return ["Revision", e.detail];
    case "check":
      return ["Second check", e.detail];
    case "done":
      return ["Finished", e.detail];
    default:
      return ["Note", e.detail];
  }
}

function stageStates(log, finished) {
  let current = -1;
  let furthest = -1;
  for (const e of log) {
    if (e.type === "handoff") {
      const i = ORDER.indexOf(e.to);
      if (i >= 0) {
        current = i;
        furthest = Math.max(furthest, i);
      }
    }
  }
  return ORDER.map((_, i) => {
    if (finished) return "Done";
    if (i === current) return "Working";
    if (i <= furthest) return "Done";
    return "Waiting";
  });
}

export default function Home() {
  const [brand, setBrand] = useState("");
  const [focus, setFocus] = useState("");
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState([]);
  const [result, setResult] = useState(null);
  const [saved, setSaved] = useState("");
  const [markdown, setMarkdown] = useState("");
  const [error, setError] = useState("");

  async function start(name = brand) {
    const b = name.trim();
    if (!b || running) return;
    setBrand(b);
    setRunning(true);
    setLog([]);
    setResult(null);
    setError("");
    try {
      const res = await fetch("/api/content-pack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brand: b, focus }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError(j.error || "Something went wrong.");
        setRunning(false);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line);
          if (msg.type === "log") setLog((l) => [...l, msg.entry]);
          else if (msg.type === "result") {
            setResult(msg.result);
            setSaved(msg.saved);
            setMarkdown(msg.markdown);
          } else if (msg.type === "error") setError(msg.message);
        }
      }
    } catch {
      setError("Could not reach the app. Check that it is still running.");
    }
    setRunning(false);
  }

  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([markdown], { type: "text/markdown" }));
    a.download = `content-pack-${result.brand.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
    a.click();
  }

  const states = stageStates(log, !!result);
  const showTracker = running || log.length > 0;
  const open = result ? result.catches.filter((c) => c.status === "open").length : 0;

  return (
    <div className="page">
      <style>{css}</style>
      <main className="wrap">
        <header>
          <h1>Weekly content agent</h1>
          <p className="intro">
            Four agents work as a team: a planner, a researcher, a writer and a reviewer. Give them a brand and they make
            one week of content: a blog draft, three social posts and a newsletter. The reviewer catches every claim that
            has no source, and every tool call is logged.
          </p>
        </header>

        <form
          className="ask"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <div className="field">
            <label htmlFor="brand">Brand</label>
            <input id="brand" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Cult.fit" autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="focus">This week&apos;s focus (optional)</label>
            <input id="focus" value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="Leave empty and the planner will choose" autoComplete="off" />
          </div>
          <button type="submit" disabled={running || !brand.trim()}>
            {running ? "The team is working" : "Create this week's pack"}
          </button>
          <p className="samples">
            Try{" "}
            {SAMPLES.map((s, i) => (
              <span key={s}>
                <button type="button" className="sample" disabled={running} onClick={() => start(s)}>
                  {s}
                </button>
                {i < SAMPLES.length - 1 ? ", " : ""}
              </span>
            ))}
          </p>
        </form>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        {showTracker && (
          <section className="team">
            <h2>The team</h2>
            <ol>
              {ORDER.map((role, i) => (
                <li key={role} className={states[i].toLowerCase()}>
                  <span className="role">{role}</span>
                  <span className="state">{states[i]}</span>
                  <span className="what">{ROLE_TEXT[role]}</span>
                </li>
              ))}
            </ol>
            {running && (
              <p className="loading" role="status">
                <span className="spinner" />
                This takes 2 to 4 minutes on the free plan. Watch the log below.
              </p>
            )}
          </section>
        )}

        {result && (
          <>
            <div className={`banner ${result.needsHumanReview ? "warn" : "ok"}`}>
              <p>
                {result.needsHumanReview
                  ? `The reviewer found ${result.catches.length} problem(s). ${open} are still open, so a person must check this pack before posting.`
                  : result.catches.length > 0
                  ? `The reviewer found ${result.catches.length} problem(s) and the writer fixed all of them.`
                  : "The reviewer found no claims without a source."}
              </p>
              <p className="saved">
                Saved in <code>{saved}</code>
              </p>
              <button className="dl" onClick={download}>
                Download pack (.md)
              </button>
            </div>

            <section className="block">
              <h2>What the reviewer caught</h2>
              {result.catches.length === 0 ? (
                <p className="muted">Nothing. Every claim had a supporting source.</p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Where</th>
                      <th>Problem</th>
                      <th>Found by</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.catches.map((c) => (
                      <tr key={c.id}>
                        <td>{c.id}</td>
                        <td>{c.piece}</td>
                        <td>
                          {PROBLEM[c.problem]}
                          <div className="claim">
                            <mark>{c.claim}</mark>
                          </div>
                        </td>
                        <td>{c.foundBy}</td>
                        <td className={c.status === "fixed" ? "fixed" : "openc"}>{c.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <article className="sheet">
              <h2>Blog draft</h2>
              <h3>{result.pack.blog.title}</h3>
              <Md text={result.pack.blog.body} sources={result.sources} />

              <h2>Social posts</h2>
              {result.pack.social_posts.map((p, i) => (
                <div className="post" key={i}>
                  <div className="platform">{p.platform}</div>
                  <Md text={p.text} sources={result.sources} />
                </div>
              ))}

              <h2>Newsletter</h2>
              <p className="subject">
                <strong>Subject:</strong> {result.pack.newsletter.subject}
              </p>
              <Md text={result.pack.newsletter.body} sources={result.sources} />

              <h2>Sources</h2>
              <ol className="sources">
                {result.sources.map((s) => (
                  <li key={s.id} value={s.id}>
                    <a href={s.url} target="_blank" rel="noreferrer">
                      {s.title}
                    </a>
                  </li>
                ))}
              </ol>
            </article>

            <section className="block">
              <h2>Run summary</h2>
              <p className="muted">
                {result.stats.llmCalls} model calls, {result.stats.searches} web searches, {result.stats.tokensIn + result.stats.tokensOut} tokens,{" "}
                {result.stats.seconds} seconds. Estimated cost ${result.stats.costUsd.toFixed(4)} at paid rates. On the free plans the real cost is zero.
              </p>
            </section>
          </>
        )}

        {log.length > 0 && (
          <section className="block">
            <h2>Tool-call log</h2>
            <p className="muted">Every step of the team, in order. This is also saved as tool-log.json.</p>
            <div className="logwrap">
              <table className="log">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Time</th>
                    <th>Agent</th>
                    <th>Action</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {log.map((e) => {
                    const [action, detail] = describe(e);
                    return (
                      <tr key={e.n} className={e.type === "blocked" || e.type === "review_catch" ? "hot" : ""}>
                        <td>{e.n}</td>
                        <td>{e.t}s</td>
                        <td>{e.agent || e.from || ""}</td>
                        <td>{action}</td>
                        <td>{detail}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

const css = `
:root{--ink:#14213d;--muted:#5b6475;--rule:#d9dee7;--paper:#ffffff;--bg:#f1f3f7;--blue:#1d4ed8;--mark:#ffe96b;--green:#166534;--red:#991b1b;--amber:#b45309}
*{box-sizing:border-box}
body{margin:0}
.page{min-height:100vh;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",sans-serif;padding:56px 20px 90px}
.wrap{max-width:760px;margin:0 auto}
h1{font-family:Georgia,"Times New Roman",serif;font-size:40px;line-height:1.1;margin:0 0 14px;letter-spacing:-.01em}
h2{font-family:Georgia,"Times New Roman",serif;font-size:22px;margin:0 0 10px}
h3{font-family:Georgia,"Times New Roman",serif;font-size:20px;margin:0 0 8px}
h4{font-family:Georgia,"Times New Roman",serif;font-size:17px;margin:18px 0 4px}
.intro{font-size:17px;line-height:1.6;color:var(--muted);margin:0 0 32px;max-width:62ch}
.muted{color:var(--muted);line-height:1.55;margin:0}
.ask{display:grid;gap:16px}
.field label{display:block;font-size:14px;font-weight:600;margin-bottom:4px}
.field input{width:100%;font:inherit;font-size:18px;padding:8px 2px;color:var(--ink);background:transparent;border:0;border-bottom:2px solid var(--ink);border-radius:0;outline:none}
.field input::placeholder{color:#9aa3b2}
.field input:focus{border-bottom-color:var(--blue)}
.ask>button[type=submit]{justify-self:start;font:inherit;font-weight:600;font-size:15px;color:#fff;background:var(--ink);border:0;border-radius:6px;padding:12px 20px;cursor:pointer}
.ask>button[type=submit]:hover:not(:disabled){background:#22335c}
button:disabled{opacity:.45;cursor:not-allowed}
button:focus-visible,a:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid var(--blue);outline-offset:2px}
.samples{font-size:14px;color:var(--muted);margin:0}
.sample{font:inherit;color:var(--blue);background:none;border:0;padding:0;text-decoration:underline;cursor:pointer}
.error{margin:24px 0 0;padding:12px 14px;border-left:4px solid var(--red);background:#fff;color:#7f1d1d;line-height:1.5;word-break:break-word}
.team{margin-top:36px}
.team ol{list-style:none;margin:0;padding:0;background:var(--paper);border:1px solid var(--rule)}
.team li{display:grid;grid-template-columns:110px 80px 1fr;gap:12px;align-items:baseline;padding:11px 16px;border-top:1px solid var(--rule);font-size:15px}
.team li:first-child{border-top:0}
.role{font-weight:700;text-transform:capitalize}
.state{font-size:13px;font-weight:600;color:var(--muted)}
.what{color:var(--muted)}
.team li.working{background:#fffbe0}
.team li.working .state{color:var(--amber)}
.team li.done .state{color:var(--green)}
.loading{display:flex;gap:10px;align-items:center;color:var(--muted);margin:14px 0 0}
.spinner{flex:none;width:16px;height:16px;border:2px solid var(--rule);border-top-color:var(--ink);border-radius:50%;animation:spin .8s linear infinite}
.banner{margin-top:32px;padding:16px 20px;background:var(--paper);border:2px solid var(--ink)}
.banner.warn{border-color:var(--amber)}
.banner.ok{border-color:var(--green)}
.banner p{margin:0 0 6px;line-height:1.5}
.banner .saved{font-size:14px;color:var(--muted)}
code{background:var(--bg);padding:1px 6px;font-size:13px}
.dl{margin-top:8px;font:inherit;font-size:14px;font-weight:600;color:var(--ink);background:#fff;border:1.5px solid var(--ink);border-radius:6px;padding:7px 14px;cursor:pointer}
.dl:hover{background:var(--ink);color:#fff}
.block{margin-top:32px}
table{width:100%;border-collapse:collapse;background:var(--paper);border:1px solid var(--rule);font-size:14px}
th,td{text-align:left;vertical-align:top;padding:9px 12px;border-top:1px solid var(--rule)}
th{background:#e8ebf2;border-top:0;font-size:13px}
.claim{margin-top:4px;font-family:Georgia,serif;font-size:14px}
mark{background:var(--mark);color:var(--ink);padding:1px 3px}
.fixed{color:var(--green);font-weight:600}
.openc{color:var(--red);font-weight:600}
.sheet{margin-top:32px;background:var(--paper);border:1px solid var(--rule);padding:30px 34px 22px}
.sheet h2{margin-top:26px;padding-top:18px;border-top:1px solid var(--rule)}
.sheet h2:first-child{margin-top:0;padding-top:0;border-top:0}
.sheet p{margin:0 0 10px;font-family:Georgia,"Times New Roman",serif;font-size:17px;line-height:1.65}
.sheet p.li{padding-left:10px}
.post{margin:0 0 14px;padding:12px 16px;background:var(--bg)}
.post p:last-child{margin-bottom:0}
.platform{font-size:13px;font-weight:700;margin-bottom:6px}
.subject{font-family:system-ui,sans-serif!important;font-size:15px!important}
.cite{font-family:system-ui,sans-serif;font-size:12px;font-weight:700;color:var(--blue);text-decoration:none;margin-left:2px}
.cite:hover{text-decoration:underline}
.cite.bad{color:var(--red)}
.sources{font-size:14px;line-height:1.8;color:var(--muted);padding-left:22px}
.sources a{color:var(--blue);word-break:break-word}
.logwrap{overflow-x:auto;margin-top:10px}
table.log{font-size:13px}
table.log td{font-family:ui-monospace,Menlo,Consolas,monospace;word-break:break-word}
table.log tr.hot td{background:#fff6c7}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.spinner{animation:none}}
@media (max-width:600px){.sheet{padding:20px 16px 12px}h1{font-size:32px}.team li{grid-template-columns:1fr;gap:2px}}
`;
