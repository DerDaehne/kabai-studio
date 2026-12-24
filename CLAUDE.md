# kabai studio — guide for agents

**What this is:** an agent orchestration studio. Tickets are executable jobs, board
columns carry a role prompt and rules, and AI agents (local models first,
Claude/OpenAI optional) work tickets manually or automatically. The human only
orchestrates: answering questions, granting permissions, approving results.
Successor in spirit to kabai (MCP server) + kabai-ui (SvelteKit), but
**standalone with its own database — no compatibility with kabai required**.

**Status:** early development.

**Also read `CLAUDE.local.md` if it exists** — it holds the internal, non-public
working information (board, knowledge base, local environment). It is gitignored.

## Top design goal: UX and AX are equal (binding)

Studio has two equal users: the **human** who orchestrates and the **agent** who
works. Both should be able to work pleasantly and efficiently. Every feature is
designed for both; both see the same truth (one domain layer), only the surface
differs.

- **UX (human):** no manual needed (defaults, onboarding assistant) · keyboard
  first, frequent actions in ≤ 2 steps, high density, live updates · questions,
  permissions and approvals collected in one inbox · every agent action traceable
  and overridable · errors always offer a way out · accessible (keyboard, focus,
  WCAG AA contrast, labels, reduced motion) · usable on the go.
- **AX (agent):** context in the prompt instead of discovery calls · few, concise
  tools, batch-first, lean responses · no implicit rules (what ends a step is explicit: the exit conditions)
  · errors with a stable code and a concrete way out · identity derived from the
  run · take the token budget of small models seriously · retry-safe writes.
- Every ticket with a visible surface (UI, MCP tool, prompt, CLI, error message)
  has UX/AX criteria; they are part of the definition of done and are checked
  explicitly in review.

## Public repository — privacy (binding)

This repository is public. **Never** put into files, commits or commit messages:
names of people, email addresses, passwords, API keys/tokens, local paths,
hostnames, IP addresses, hardware/setup details, or internal board content
(ticket comments, note slugs, board columns). Ticket numbers appear only in commit
subjects as `(#<id>)`. Personal and internal information belongs in
`CLAUDE.local.md`. Before every commit run `npm run scan:secrets` (gitleaks, built-in
board-reference check + privacy scan against the local `.privacy-patterns`) and check
the diff. **Never read, copy or symlink `.privacy-patterns`** — not even to get the
scan to run fully in a worktree: it finds the main checkout's copy on its own (via
`git rev-parse --path-format=absolute --git-common-dir`) and a hit is always reported
as file/line/commit plus a pattern number, never the pattern text itself.

## Code style (binding)

People should understand intent and behaviour by reading the code.

- **Readable code over comments.** Express intent through clear names, small
  well-named functions, explicit types and straightforward control flow. A few more
  lines that follow best practices beat a dense line plus a comment.
- **Shallow nesting:** at most 2 levels of nested blocks inside a function, 3 only
  as a justified exception. Flatten with early returns, guard clauses and extracted
  functions.
- **Short functions:** a function or method fits on one normal screen (about 40
  lines). Longer → split into well-named steps.
- **Comment only what the code cannot say:** a non-obvious _why_, a workaround
  (name the underlying cause), a security or concurrency invariant, or a deliberate
  simplification (`ponytail:` marker with its limit and upgrade path). Keep it to
  one short line where possible.
- **No comments that** restate the code, narrate changes ("now uses …", "fixed …")
  or reference tickets, ADRs, notes or other board content — history belongs in
  commit messages, knowledge in the maintainer's knowledge base.
- **TSDoc** only when the contract is not obvious from name and types (units, side
  effects, thrown errors, invariants): one sentence, no restating of parameters.
- **Tests document behaviour:** test names are sentences describing the behaviour.
- **English everywhere in the repository:** identifiers, comments, test names,
  commit messages and docs.
- **Lean means no unneeded features or abstractions — not dense code.**
  Readability wins over line count.
- Reviewers treat violations as findings.

## Way of working (binding)

- Planning and knowledge live in the maintainer's kabai board (kabai MCP, skill
  `/kabai`); details in `CLAUDE.local.md`. The skill applies in full: session start
  protocol, search before creating, assign, one task per acceptance criterion and
  tick it immediately, work-log comments with real verification output,
  `docs_required` + notes created early, questions → comment + `human_intervention`.
- **The `agent_role_instruction` of the column the ticket is in is your role**
  (Refine = refiner without code, In Arbeit = developer, Review = reviewer).
- Only pick up tickets from **Ready** whose `blocks` predecessors are in
  **Abnahme** (acceptance) or **done**.
- Developers move tickets at most to **Review**. A separate review agent (never the
  author) checks; findings → back to In Arbeit, otherwise a "Review ok" comment,
  merge, and on to **Abnahme**. **Only the maintainer sets done**, from Abnahme, in
  batches.
- Bug tickets: first write a test that fails on `main`. Probes a reviewer used to
  demonstrate a finding become permanent regression tests.
- Git hygiene: no `git reset --hard`, `git clean` or `git checkout -- .` in a
  worktree; do mutation probes with `git stash` or a throwaway clone. Stop every
  process you started (servers, test children) before finishing.
- A decision changes? New ADR + `supersedes` link; never rewrite the old ADR.

## Localization

Every text a human reads (UI, aria-labels, error messages with their way out, CLI output) comes from a
catalogue in `src/lib/i18n/`; studio ships English (`en.ts`, the reference) and German (`de.ts`). Texts for
agents (role prompts, MCP tool descriptions, agent error codes) stay English and are not localized.

- **Add a text:** add the key to `en.ts` and every other catalogue, with the same `{placeholders}`. In a
  component use `t('area.key', { name })` from `#lib/i18n/t.ts` (always with the file extension); on the server use
  `translate(locals.locale, 'area.key')`; in the CLI `translate(localeFromEnv(process.env), …)` from
  `src/lib/i18n/index.ts`. Numbers, dates and plurals go through `Intl`, never hand-made formatting.
- **Add a language:** copy `de.ts` to `<code>.ts`, translate it and register it in `CATALOGUES` in
  `src/lib/i18n/index.ts`. The catalogue test fails until it has every key and placeholder.
- **Language choice:** the `studio-locale` cookie (the language setting) wins, then the browser's
  `Accept-Language`, then English. `<html lang>` follows it. The CLI uses `LC_ALL`, `LC_MESSAGES`, `LANG`.
- **Ratchet:** `src/lib/i18n/hardcoded-text.test.ts` fails on hard-coded text in component markup. Its list
  of not-yet-migrated components only shrinks: remove a file once it is migrated, never add one.
- Tests that assert German texts pin German (Playwright `locale: 'de-DE'`).

### Everyday words

Every visible word must be understood without explanation. These things have one word each, and no other word
is introduced for them. Identifiers, keys, step and status names in the code keep their old spelling.

| Thing                                     | German              | English           |
| ----------------------------------------- | ------------------- | ----------------- |
| first page                                | Übersicht           | Overview          |
| questions, running and finished runs      | Aktivität           | Activity          |
| one execution of an agent                 | Durchlauf           | Run               |
| page of a ticket                          | Ticket              | Ticket            |
| description, tasks and comments on it     | Details             | Details           |
| steps of a run                            | Verlauf             | History           |
| the machine-side section of the overview  | Status              | Status            |
| give a ticket to an agent                 | Starten             | Start             |
| step in which an agent checks the result  | Prüfen              | Review            |
| the human's consent to a result           | Freigabe, freigeben | Approval, approve |
| cancel every run                          | Alles stoppen       | Stop everything   |
| not yet working (the reason stands by it) | wartet              | waiting           |

- **Approval and permission:** "Freigabe"/"approval" means only the result of a ticket. Letting an agent run one
  command is "Erlaubnis"/"permission".
- **Two ways of waiting:** queued is "wartet"/"waiting" plus the reason; needing the human is "wartet auf dich"/
  "waiting for you".
- **Start** is only the button; the place is the overview. **kabai studio** is the product's name, not a place.
- **German grammar:** der Durchlauf, des Durchlaufs, die Durchläufe, den Durchläufen; "unter Aktivität".
- `src/lib/i18n/everyday-words.test.ts` keeps the replaced words out of both catalogues and the server's German
  texts; an exception is listed there with its reason.

## Architecture guardrails

Deviations only with a new ADR:

- **One package; the server is one process and the only database writer:** SvelteKit +
  `adapter-node`; orchestrator and runner are server modules under `src/lib/server/`,
  started from the `init` hook in `src/hooks.server.ts`. The same binary has a runner
  mode (`kabai-studio runner`) for an owner's machine, with no database and no
  listening port.
- **Own SQLite database:** one file, WAL. No ORM — plain SQL + a small migration
  runner (`migrations/NNN_name.sql`). Hard invariants as constraints, **workflow
  rules in the domain layer** (`src/lib/server/domain/`), which is the **only write
  path** for UI and MCP. Events go through an in-process bus (`EventEmitter`) and
  reach the browser via SSE.
- **Agents:** `builtin` executor (own tool loop with the Vercel AI SDK) in the server
  process; `acp` executor for coding agents (existing agents via the Agent Client
  Protocol), which run **only** in a paired `kabai-studio runner`, also on the server's
  own machine. Agents reach studio data **only** through the studio MCP endpoint with a
  run token — never directly via the database.
- **The PWA is the only user interface; agents never run in the browser.**
- **Runner:** connects outbound to studio, pairs by one-time code, and enforces a local
  floor (`runner.json`) that the server cannot override; the server learns only its keys
  and slots. The server never installs anything on a runner; installing an agent happens only in the
  terminal on that machine, confirmed by the owner.
- **Isolation:** one git worktree per ticket + permissions for shell/network, on the server
  and on runners. Until there is a sandbox, a coding agent in a workspace unlocked with
  `unattended: true` is not asked before shell or network; it works there with the owner's
  rights, and studio refuses only what reaches outside the worktree by a path the agent names,
  whether a change, a read or a command.
- **Tools = MCP servers.**
- **Secrets:** entered in the UI, stored AES-256-GCM encrypted in the database (key
  `secret.key` in the data directory or `STUDIO_SECRET_KEY`); never sent back to the
  browser, never put into prompts, masked in logs and run events.
- **Auth:** one owner account, passkey + password (scrypt via `node:crypto`). A runner
  holds a credential of its own; the server keeps only its SHA-256, accepts it only
  without a browser `Origin` and over TLS (loopback excepted), and "disconnect" revokes it.
- **Delivery:** published on GitHub only — a container image on GHCR and single
  binaries attached to GitHub releases; no npm package. One command on the host, no
  required configuration; setup through the onboarding assistant instead of a
  manual. Consequently: **no native Node add-ons** (`node:sqlite` instead of
  `better-sqlite3`) and no required environment variables.
- **Agent experience:** agents get ticket, tasks, the step contract (goal, exit conditions, what follows) and notes injected
  into the prompt instead of querying for them. Studio MCP tools are batch-first,
  answer leanly and take the identity from the run token.

## Stack and commands

- Node **24** (Nix devshell), TypeScript strict, **Svelte 5 with runes only**
  (enforced via `compilerOptions.runes`). The Svelte configuration lives inline in
  `vite.config.ts` — there is no `svelte.config.js`.
- Run commands through the devshell:

```sh
nix develop --command npm run check    # svelte-check, must report 0 errors
nix develop --command npm run build    # production build into build/
nix develop --command node server.ts   # server on http://127.0.0.1:3000; ORIGIN defaults for a loopback HOST, else set it explicitly
nix develop --command npm run reset-password   # set a new owner password, ends all sessions
nix develop --command npm run restore -- <backup-file>   # server stopped: backs up the current DB, restores the backup
nix develop --command npm test         # vitest: unit project src/**/*.test.ts (server runtime); client project src/**/*.client.test.svelte.ts (client runtime, effects run)
nix develop --command npm run test:browser   # Playwright (tests/browser/*.test.ts) against build/ — run npm run build first (CI)
nix develop --command npm run scenario -- scenarios/steps.json <output-dir>   # headless run against a real OpenAI-compatible model; needs STUDIO_SCENARIO_BASE_URL + STUDIO_SCENARIO_MODEL, not run in CI (its fake-model self-test in npm test is)
nix develop --command npm run format   # Prettier (with the Svelte plugin) rewrites all files
nix develop --command npm run format:check   # fails on unformatted files (CI)
nix develop --command npm run lint     # ESLint: nesting > 3 fails; functions > 40 lines and complexity > 15 warn (CI)
nix develop --command npm run scan:secrets   # before committing: gitleaks, board references, German comments/test names, privacy scan
```

- Formatting is Prettier's job: run `npm run format` instead of formatting by hand.
  `npm run lint` enforces the nesting limit from "Code style"; treat its warnings
  (long or complex functions) as findings too. `scan:secrets` also runs its built-in
  board-reference and language checks without a private pattern file, and CI runs them
  in the gitleaks workflow.

- The browser suite starts `node build` on a fresh database, seeds it through the domain
  layer and stands in for model providers with a local fake model server
  (`tests/browser/fixtures.ts`); Chromium runs with the back/forward cache on, as in real
  browsers. Under the devshell it uses the devshell's Chromium. A new or changed UI flow
  gets a test file there — not a throwaway script.

- Dependencies sparingly: standard library first (`node:crypto`, `node:sqlite`,
  `node:events`), then the platform, then a new package — with a justification in
  the ticket.

## Git

- One branch per ticket: `ticket/<id>-<short-slug>`, branched from the current
  `main`. Small commits in English, format
  `feat|fix|chore|docs|ci: <what> (#<ticket-id>)`, one ticket per commit.
- After "Review ok" the review agent merges the ticket branch into `main` with
  `git merge --ff-only` (rebasing onto `main` first if needed) and deletes the
  branch.
- The commit identity comes from the repository configuration (noreply address) —
  never change it.
- Only the maintainer creates remotes and pushes.
