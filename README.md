# Weekly Content Agent

Four AI agents work as a team to make one week of content for a brand: a **blog draft**, **three social posts** and a **newsletter**. A planner chooses the angle, a researcher finds sourced facts, a writer writes the pack, and a reviewer catches every claim that has no source. Every tool call is logged. Built with Next.js, Groq (free tier) and Tavily Search (free tier).

## Screenshots

**The team at work: agents and the tool-call log**

![Team and log](screenshots/team-log.png)

**The result: what the reviewer caught, and the content pack**

![Pack](screenshots/pack.png)

A real run is saved in the [`packs`](packs) folder: the content pack, the review report and the tool log.

## How the team works

```
You -> Planner -> Researcher -> Writer -> Reviewer -> Writer (fixes) -> Code check -> Saved pack
                     |                       |
               web_search (logged)     catches claims without a source
```

| Agent | Job | Tools it may use | Output |
|---|---|---|---|
| **Planner** | Picks one angle for the week and the research questions | none | A plan (JSON) |
| **Researcher** | Searches the web and collects facts, each with its source number | `web_search` only (max 4 searches) | A list of facts with sources |
| **Writer** | Writes the blog, 3 posts and the newsletter, using only the facts it was given | none | The content pack (JSON) |
| **Reviewer** | Checks every claim against the source snippets | none | A list of catches |

After the review, the writer gets the catches and fixes them. Then a code check runs again, and anything still wrong stays marked as **open** for a human to check.

## How the reviewer catches claims without a source

Two checks run, and their catches are merged:

1. **Code check.** Plain code splits the text into sentences. A sentence counts as a claim when it has a percentage, a big number, money, a year, a ranking word ("largest", "first", "only") or "according to". If such a sentence has no `[S#]` marker, it is caught. A marker that points to a source that does not exist is caught too. Code does not get tired or skip things.
2. **Reviewer model.** A model reads the pack next to the source snippets and flags claims whose source does not really support them (for example "not supported" or "overclaim"). Code cannot judge meaning, so this check is needed too.

Each catch is logged with the piece it is in, the problem, who found it, and later its status (`fixed` or `open`). They are listed in the page and in `review-report.md`.

## The tool-call log

Every step is written to a log with a number, a time, the agent, the action and the detail:

- hand-overs between agents
- every model call (which model, tokens in and out, seconds)
- every `web_search` (the query, the number of results, which sources it found, seconds)
- every blocked request (a tool an agent may not use, or a limit that was reached)
- every reviewer catch, the revision, and the second check

The page shows the log live while the agents work. After the run it is saved as `tool-log.json`.

## Guardrails (from the previous quest, now per agent)

| Guardrail | How it works here |
|---|---|
| Allowed tools per agent | Only the researcher has a tool, and only `web_search`. Any other tool name is blocked and logged. |
| Step and search limits | The researcher gets at most 5 model calls and 4 searches. Extra searches are blocked. |
| Cost cap | The estimated cost of a run is tracked. A call or search that would pass the cap is not made. |
| Facts must have a source | Findings without a valid source number are dropped before the writer sees them. |
| Nothing is posted | The pack is only saved as files. A person reads it and posts it. |

## Run the tests (no API keys, no cost)

```bash
npm test
```

The tests replace the model and the search with fake replies and run the whole team: 36 checks for the hand-over order, the tool-call log, blocked tools, search limits, each kind of catch, the revision (including a revision that fails to fix everything), the saved files and input errors.

## Setup

```bash
git clone https://github.com/avnishasingh/content-agent.git
cd content-agent
npm install
```

Copy `.env.local.example` to `.env.local` and add your keys:

```
GROQ_API_KEY=your_groq_key
TAVILY_API_KEY=your_tavily_key
```

Free keys: https://console.groq.com and https://app.tavily.com

```bash
npm run dev
```

Open http://localhost:3000, enter a brand and click "Create this week's pack". A run takes 2 to 4 minutes on the free plan.

Which model each agent uses is set in `lib/config.js`. If you see "model not found", change the names there.

## Limitations

- The reviewer can miss a claim, and the code check can flag a sentence that is not really a claim (for example a number in an offer). A person must read the pack before posting.
- After the revision only the code check runs again, not the reviewer model, to save tokens. A claim the model flagged is marked `fixed` when its sentence was changed or a missing source marker was added.
- Sources are search snippets, not full articles. A claim can be true but not visible in the snippet, and then it is flagged.
- The agents use public information only. The content is not written with the brand's approval and is a demo.
- The free plan has rate limits, so a run can wait. The cost number is an estimate at paid rates, and the real cost on the free plans is zero.

## Next improvements

- Run the reviewer model again after the revision
- Let the researcher read full pages, not only snippets
- Add a human approval step before anything is posted
- Measure the team on a test set, like the evaluation of my research agent
