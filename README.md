# PDF extraction and review

Upload a PDF. An LLM pulls out the fields for its type, and each value comes with the quote it came from. A reviewer approves or corrects each value. When a revised PDF arrives, reviews whose evidence did not change carry over, and the rest go back to the reviewer.

Lomi's brief is in [docs/BRIEF.md](docs/BRIEF.md).

**Live link:** https://lomi.amaankhan.site. It is this repo's Compose setup on one small server, with Caddy in front for HTTPS (that part is on the server only). It runs on my API key, so it may be switched off after the review.

## 1. Run it

```sh
cp .env.example .env      # put your Anthropic API key in .env
docker compose up
```

Open http://localhost:8080. Start-up runs the migrations and loads version 1 of the three sample documents. They extract by themselves within a few seconds.

What to click first. The list opens with three cards: the values waiting for you, review progress, and anything that failed. Below them, filter the documents by tab, title or type. A click anywhere on a row opens the document.

1. **Invoice — Meridian Office Supplies.** The document text is on the left, its values on the right, each beside its quote. The first value's quote is already highlighted in the text. Click another value to see its quote.
2. Approve some values. Correct one, with a note. After each review, the next value waiting for review is selected.
3. Under the document text, in **Upload a new version**, pick `fixtures/documents/invoice-001.v2.pdf`. Once it has extracted, the top right shows **2 to review** and **3 carried over**. The two changed values sit under **Waiting for you** and show what version 1 had, and its review. Click **Changes since v1** above the text to see what changed in the document: old words in red and struck through, new words in green.
4. **Market report.** "Median household income" is a gap: "Not in the document", with Claude's reason. To check a gap yourself, click the search button above the document text and type the value.

No key in `.env`? The documents fail with "No Anthropic API key is set" and a Retry button. Add the key, run `docker compose up -d --force-recreate worker`, then click Retry.

Tests (Postgres must be up; it listens on port 5433 for the tests):

```sh
pnpm install
TEST_DATABASE_URL=postgresql://lomi:lomi@127.0.0.1:5433/lomi_test pnpm turbo run build test lint
```

Without `TEST_DATABASE_URL` the database tests are skipped and the run still says it passed.

## 2. How the repo is laid out

| Folder | What it is |
|---|---|
| `apps/api` | Express API. Saves uploads and reviews, and answers the page. Never calls the LLM. |
| `apps/worker` | Takes jobs from the queue, reads the PDF, calls Claude, saves the result. Also runs the checker (section 4). |
| `apps/web` | The review page: React with Vite, served by nginx. |
| `packages/db` | Prisma schema, migrations, sample-data loader. |
| `packages/extraction` | The rules, with no database and no network: quote check, type check, standard forms, "unchanged", the prompt. |
| `packages/contracts` | The request and reply shapes the API and the page share. |
| `packages/queue` | How a job is written, so the API and the worker write it the same way. |
| `tools/session-logs` | Not part of the app. The script that turned my Claude Code session logs into the readable files I submitted. |

Why this split:

- **API and worker are separate programs.** Killing the worker never stops uploads or reviews.
- **The rules are their own package.** They are what most needs testing, and they test without a database or a network.
- **The rule for adding a package:** two apps use it, or it needs testing on its own.

Turborepo runs `build`, `test` and `lint`. Each package builds before the ones that use it. The API's tests also rerun when the worker's save code changes, because they import it.

## 3. The tables

```
documents ─< document_versions ─< extracted_values ─── reviews
                     └─< llm_tries
```

- **documents.** One per document. Type and title.
- **document_versions.** One per uploaded PDF. It holds the PDF, its parsed text and the status (`queued`, `extracting`, `extracted`, `failed`, `superseded`). It also holds the worker's claim, its "alive until" time and the try count. Version numbers are unique per document.
- **extracted_values.** One per field per version. It holds the value, the quote, and for a gap the kind and the reason. Written once, never edited. A field appears once per version, so a second extraction cannot add duplicates.
- **reviews.** At most one per value: approved, or corrected with the new value and a note. A correction sits beside the LLM's value and does not replace it. A carried-over review also links to the review it was copied from.
- **llm_tries.** Every call to Claude: model, prompt, raw reply, error, tokens, times. `GET /documents/:id/versions/:n/runs` shows them.

How versions, values and reviews relate:

- Every value belongs to one version, and every review to one value. Nothing is shared between versions, so old versions and their reviews stay as they were.
- When version 2 extracts, each field is compared with version 1. If it is unchanged, the review is **copied** onto version 2's value and marked carried over. Version 1's review stays where it is.
- The value in effect is the correction if there is one, else the LLM's value.
- Why keep the LLM's value beside the correction: we can see how often the LLM is wrong, and the version comparison always compares what the LLM said each time.
- Each version stores its own text, so quotes for version 1 are always checked against version 1's text, even after version 2 exists.

## 4. How extraction is coordinated

**Postgres holds every fact. Redis only holds jobs that say "extract version X".** Status, tries, errors, LLM calls, values and reviews are all in Postgres. Nothing reads status from Redis.

1. **Upload.** The API saves the document and the version, with status `queued`, and answers 201 straight away. Then it adds the job to Redis without waiting for it. Redis being slow or down never holds up an upload.
2. **Claim.** The worker changes the version from `queued` to `extracting` in one guarded update ("only if it is still queued"). The update also sets a new claim id and an "alive until" time 30 seconds ahead. If no row changes, someone else has the job, or it is done, so the worker drops it.
3. **Work.** The worker saves the text, then streams Claude's reply. Every 10 seconds it pushes its "alive until" time forward. Every write it makes must carry its claim id, or Postgres refuses it.
4. **Finish.** One transaction writes every value, the carried-over reviews and the `extracted` status. All or nothing. On an error it writes `failed` with the reason.

**The checker** runs in the worker at start-up and every 10 seconds. It trusts only Postgres:

- **Queued versions:** it adds a job for each. The job id is the version id, so a job that already exists is not added twice.
- **Extracting, but the "alive until" time has passed:** the worker died. It puts the version back to `queued`. After 3 tries it sets `failed` instead. Each change re-checks the status and the time as it writes, so it never overwrites a worker that has just finished.

When one side fails:

| What happens | Result |
|---|---|
| Redis is flushed or restarted | The checker rebuilds the jobs from Postgres within 10 seconds. A worker already running carries on, since its save needs only Postgres. |
| Redis is down | Uploads and reviews still work. New documents wait as `queued` and the page shows a yellow warning. Extraction starts again by itself when Redis is back. |
| The worker dies mid-extraction | Its "alive until" time runs out, the checker re-queues it, and it runs again. Nothing was saved by the first try, so there are no duplicates. |
| The same job arrives twice | The second claim finds the version is no longer `queued`, so that worker drops the job. |
| Claude fails, or the PDF can't be read | The version is `failed`, with the reason and a Retry button. |
| Postgres is down | Nothing can be saved. The API reports unhealthy and the page shows a red warning. |
| The API is down or too slow | A request that gets no answer (network error, 502, 504) says "The API did not answer" and the page checks health at once. The page also checks every 5 seconds, so the red warning appears and clears by itself. |

Claude's reply has three time limits: 90 seconds for the first piece, 30 seconds of silence between pieces, and 3 minutes for the whole try. A call stopped by them is `failed` with a Retry button. It is not retried on its own. Claude's client library retries short errors (network, rate limit, overloaded) twice by itself.

## 5. The decisions the brief left open

Each one in a line. The full reasons and the options we turned down are in the decision notes.

- **Express** for the API (I know it best). **Vite** for the page: an internal tool that reads live data needs no page server. **Prisma** for the database, with no plain SQL. **BullMQ** for the queue. **pnpm** workspaces.
- **Claude Opus 5.5**, set by `LLM_MODEL`. A wrong value costs a reviewer's time, and the model costs about 3 cents a document.
- **Structured output.** Claude is given the exact reply shape, with one entry per field. A reply with a missing or extra field counts as a failed try.
- **Quote check: exact, apart from spacing.** Any run of spaces or line breaks counts as one space. Capitals, commas and digits must match. PDFs break lines in odd places ("twenty-four (24)" / "months"), so a stricter check rejects real quotes. A looser one would let "$5,320.29" pass for "$5,230.29". The stored quote is the passage as the document has it, not Claude's retyping.
- **Three kinds of gap,** each with a reason. "Not in the document" (from Claude). "Quote not found" (the check failed). "Doesn't fit the field's type" (for example "next Tuesday" for a date). Ambiguous dates such as `03/04/2025` are refused, never guessed, also when Claude has already turned one into a date like 2025-04-03.
- **Money keeps its currency as the document writes it** ($, €, £, C$, EUR…). It is read from the value's quote, or, when the quote has none, from the one currency the whole document uses. Otherwise no sign is shown. "$" stays "$": the document does not say which dollar. The same amount in another currency counts as changed. A correction keeps a currency typed with it ("€4,000"), else the value's.
- **"Unchanged"** means the value is the same once both are put in a standard form (`$5,230.29` = `5230.29`, text compared without capitals), **and** the old quote can still be found in the new text. This does not depend on position, so it holds when text shifts. It does not depend on Claude picking the same words for its quote. And it catches "$2,350 per month" becoming "$2,350 per quarter". When in doubt, it says "changed": that costs the reviewer one click.
  - A value is compared with the most recent earlier value that has a review.
  - Only "not in the document" gaps can carry over. The other two always go back to the reviewer.
  - A typed-in value for a gap is never carried over, because no quote backs it.
- **Corrections sit beside the LLM's value.** They are type-checked and saved in standard form. A review can be changed, and the latest one wins. So pressing Approve on a corrected value replaces the correction: the page asks first. Only the newest version can be reviewed.
- **A new version while the old one is extracting: the newest wins.** The old version is marked "Replaced by a newer version" and its late result is refused. A version that never finished has no reviews, so nothing is lost. Uploading the same file again makes no new version.
- **A new version can be uploaded from the list page too.** The upload panel asks whether the file is a new document or a new version of one already listed, and warns when a new document's title matches an existing one. A new document never links to an old one, so nothing carries over to it.
- **Extraction starts by itself after upload, and "extracted" is final.** Only a failed version can be retried. A second run could otherwise change a value someone has already approved.
- **The page polls every 2 seconds, only while something is waiting or extracting.** A status that changes three times in a few seconds does not need a live connection. Polling reads Postgres, so it stays right after a restart.
- **Sample documents keep the ids in `fixtures/documents.json`,** for example `doc-invoice-001`. The loader only adds documents that are missing, so a restart never resets reviewed work.
- **No logins.** There is one unnamed reviewer. Uploads accept PDFs only, up to 10 MB.

## 6. What I cut, and what I'd do next

Cut:

- **Reading scanned PDFs.** A PDF with no text fails with "The PDF has no text in it (it may be a scanned image)."
- **A history of review edits.** Only the latest decision is kept.
- **An "extract again" button.** To extract again, upload a new version.
- **Logins.**
- **A second model to fall back on, and a circuit breaker.** The brief warns against extras.
- **Archiving or deleting a document.** It needs a table change and new routes, and a delete must wait for any extraction in progress.
- **Webhooks** to tell a client's own system that a document is ready. A webhook cannot reach a browser, so it does not help the page.

Next:

1. Keep every review edit as history.
2. Store a "changed" flag on each value, so the page can mark a value whose old quote is gone even when the value is the same (see Known limits).
3. Archive a document (hidden from the list, nothing lost), then delete with a confirm step.
4. Webhooks for client systems.

## 7. Known limits

- **The quote check proves the quote is in the document, not that the value follows from it.** The market report says "The overall vacancy rate declined to 4.2%, down from 4.9% in the prior quarter". That quote supports either number. The reviewer catches this, which is why the value and the quote sit side by side.
- **An old quote can survive elsewhere in a revised document.** "Unchanged" checks that the old quote is somewhere in the new text, not in the same place. If a revision changes a value but keeps the old line elsewhere, for example in a "previously stated" note, the old review would carry over. Asking Claude to quote each field's own labelled line makes this less likely, but does not rule it out.
- **The page's "Changed" tag is worked out on the page by comparing values.** When the value is the same but the old quote is gone, the field correctly goes back to "Needs review", with the old value beside it, but without the "Changed" tag.
- **Amounts written the European way ("4.224,50") are read by Claude, not by our own check.** A correction has to be typed as 4224.50.
- **`docker kill` or `docker compose kill` is a deliberate stop.** Docker does not restart the container. Run `docker compose up` again and the checker recovers the work. A crash inside the container is restarted by itself.
- **Recovery after a worker dies takes about 30 to 70 seconds:** 30 for its "alive until" time to run out, up to 10 for the checker, and sometimes the queue library's own check for a dead worker's job.
- **A stuck worker is shown as unhealthy** in `docker compose ps`, but Docker Compose does not restart it.
- **A changed setting needs the worker recreated** (`docker compose up -d --force-recreate worker`). `docker compose restart` keeps the old settings.

## 8. At 10,000 documents

- **Model.** Test Claude Haiku on a sample that people have checked. If it is just as accurate, switch. Rough cost per 10,000 one-page documents: about $7 instead of about $260.
- **PDFs move to file storage** such as S3. Postgres keeps the text and a link.
- **Paging and filters on the document list.** Today the page loads every document.
- **More workers.** The claim and the checker already work with several workers. The limit becomes Claude's rate limit, so the queue would need to throttle calls to match it.
- **Keep `llm_tries` short:** clear old prompts and replies after a while.
- **The queue itself.** If Redis were not required, a queue inside Postgres would remove the two-store problem entirely.
