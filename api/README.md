# Clause API

The backend for Clause, a customer-support agent that answers questions from the shop handbook.

A FastAPI app serves `ClauseAgent`, a LangChain tool-calling agent. The agent has one tool, `search_handbook`, which runs hybrid (dense + BM25) search over a Qdrant collection built from the handbook PDF. Conversations are checkpointed to SQLite, and a middleware stack keeps every question within call and context limits. By default everything runs locally with Ollama.

## Contents

- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Deploy to Vercel](#deploy-to-vercel)
- [Ingest the handbook](#ingest-the-handbook)
- [Run the API](#run-the-api)
- [API reference](#api-reference)
- [Chat from the terminal](#chat-from-the-terminal)
- [Agent internals](#agent-internals)
- [Prompts](#prompts)
- [Evals](#evals)
- [Configuration](#configuration)
- [Troubleshooting](#troubleshooting)

## Tech stack

- **FastAPI**: HTTP API and interactive docs
- **LangChain**: `create_agent`, agent middleware, `init_chat_model` and `init_embeddings`
- **LangGraph checkpoints**: SQLite locally and PostgreSQL for durable production memory
- **Ollama**: local chat model and dense embeddings (`nomic-embed-text`, 768-dim)
- **Google Gemini** (optional): hosted chat model through `langchain-google-genai`
- **FastEmbed**: sparse BM25 embeddings (`Qdrant/bm25`)
- **Qdrant**: hybrid dense + sparse vector store (embedded on disk, or a server)
- **Pydantic v2 / pydantic-settings**: request and response schemas, and configuration from `.env`

## Project structure

```
api/
├── app/
│   ├── main.py                    # FastAPI app: lifespan, GET /, POST /ask
│   ├── cli.py                     # Interactive terminal chat
│   ├── core/
│   │   ├── config.py              # Settings (RAG_ prefix), embeddings, Qdrant client
│   │   └── logging.py             # setup_logging() (stub, not wired in yet)
│   ├── llm/
│   │   └── models.py              # Chat model factory (init_chat_model) + fallback hook (stub)
│   ├── rag/
│   │   ├── cleaning.py            # remove_internal(): drops staff-only sections before indexing
│   │   └── vectorstore.py         # Hybrid QdrantVectorStore (dense + BM25)
│   ├── guardrails/
│   │   └── pii.py                 # CNIC / PK phone patterns + pii_guardrails() (stub)
│   ├── tools/
│   │   └── knowledge/
│   │       └── handbook.py        # search_handbook tool (content + source artifact)
│   ├── middleware/
│   │   ├── stacks.py              # Default middleware stack (limits, context, summary, fallback hook)
│   │   └── observability.py       # LoggingMiddleware (stub, not wired in yet)
│   ├── prompts/
│   │   ├── loader.py              # get_prompt(name, version)
│   │   └── support/
│   │       └── system/v3.md       # Active system prompt
│   ├── schemas/                   # Pydantic models: AskRequest, AgentReply, ToolCall, Source
│   └── services/
│       ├── agent.py               # ClauseAgent: agent + tools + middleware + memory
│       ├── ingestion.py           # Load → clean → chunk → embed (dense + BM25) → store
│       └── chat.py                # Legacy RAGService (commented out, kept for reference)
├── data/
│   ├── shop_handbook.pdf          # Source document that gets ingested
│   └── shop_handbook.md           # Markdown copy of the handbook
├── evals/
│   ├── golden.jsonl               # Golden test set used by run.py
│   ├── golden_v2.jsonl            # Larger test set (50 cases)
│   ├── run.py                     # Eval harness
│   └── results/                   # Timestamped JSON reports
├── tests/
│   └── test_guardrails.py         # Guardrail tests (empty for now)
├── vector_stores/                 # Embedded Qdrant data (created by ingestion, not tracked)
├── memory.db                      # Conversation checkpoints (created on first run, not tracked)
├── .env.example
└── pyproject.toml
```

Empty packages such as `agents/`, `api/`, `memory/` and `tools/mcp/` are placeholders for upcoming work. The stubs marked above (`setup_logging`, `get_fallback_model`, `pii_guardrails`, `LoggingMiddleware`) exist but don't do anything yet.

## Getting started

### Prerequisites

- Python 3.13+
- [uv](https://docs.astral.sh/uv/)
- [Ollama](https://ollama.com/), running locally

Pull the local models:

```bash
ollama pull qwen3.5:4b          # chat model (only needed if you use Ollama for chat)
ollama pull nomic-embed-text    # dense embeddings (always needed)
```

FastEmbed downloads the BM25 model (`Qdrant/bm25`) automatically the first time it is used.

### Install

Run every command in this guide from the `api/` folder.

```bash
cd api
uv sync
cp .env.example .env
```

Open `.env` and choose a chat model:

- **Local (Ollama):** set `RAG_CHAT_PROVIDER=ollama` and `RAG_CHAT_MODEL=qwen3.5:4b`.
- **Hosted (Gemini):** keep `RAG_CHAT_PROVIDER=google_genai`, set a Gemini model name and put your key in `RAG_CHAT_API_KEY`.

Keep `RAG_SYSTEM_PROMPT_VERSION=v3`. It is the only system prompt with content (see [Prompts](#prompts)).

> On Intel Macs, `pyproject.toml` pins `onnxruntime<1.24`, the last release with x86_64 macOS wheels, which FastEmbed needs.

## Ingest the handbook

This command builds the Qdrant collection from `RAG_DATA_PATH` (default `data/shop_handbook.pdf`). Each chunk gets a `dense` vector and a `sparse` BM25 vector.

Before chunking, `remove_internal()` ([`app/rag/cleaning.py`](app/rag/cleaning.py)) deletes every numbered section whose title starts with `Internal:`, from the heading up to the next numbered section or the end of the page. In the current handbook that removes "12. Internal: Fraud Review (staff only)". Staff-only text therefore never enters the index, so the agent can't retrieve it.

```bash
uv run python -m app.services.ingestion
# prints: <N> chunks indexed
```

Run it once, and again whenever the PDF, the cleaning rules or the chunking or embedding settings change. A collection built before the cleaning step was added still contains the staff-only chunks, so re-ingest it. Each run deletes the collection and rebuilds it. Before deleting anything, it checks that the embedding model's output size matches `RAG_EMBED_DIM` and stops with an error if it doesn't.

The API refuses to start if the collection doesn't exist (`RuntimeError: Collection shop_handbook not found!`).

## Run the API

```bash
uv run fastapi dev app/main.py
```

The API runs at http://127.0.0.1:8000, with interactive docs at http://127.0.0.1:8000/docs.

One `ClauseAgent` is created when the app starts (FastAPI lifespan). Every request shares it, and its Qdrant client is closed on shutdown.

## API reference

| Method | Path   | Description                         |
|--------|--------|-------------------------------------|
| GET    | `/`    | Health check: `{"status": "ok"}`    |
| POST   | `/ask` | Ask the agent a question            |

### `POST /ask`

**Request body** (`AskRequest`)

| Field       | Type            | Required | Notes                                                       |
|-------------|-----------------|----------|-------------------------------------------------------------|
| `question`  | string          | yes      | Whitespace is stripped. Must be 1–2000 characters long.     |
| `thread_id` | string \| null  | no       | Conversation ID. See the note below.                        |

Unknown fields are rejected with `422`, because every schema uses `extra="forbid"`.
When `RAG_API_KEY` is configured, send it as an `Authorization: Bearer <key>` header. This is required on Vercel; local development can leave the key unset.

```bash
curl -X POST http://127.0.0.1:8000/ask \
  -H "Content-Type: application/json" \
  -d '{"question": "How many days do I have to ask for a refund?"}'
```

**Response body** (`AgentReply`)

```json
{
  "answer": "You can ask for a refund within 14 days of delivery.",
  "thread_id": "3f6c1e2a-8b0d-4a51-9a63-0c2e7f1d5b94",
  "tool_calls": [
    { "name": "search_handbook", "args": { "query": "refund window" } }
  ],
  "sources": [
    { "source": "data/shop_handbook.pdf", "page": 0, "score": 0.82 }
  ],
  "searches": ["refund window"]
}
```

| Field        | Description                                                                 |
|--------------|-----------------------------------------------------------------------------|
| `answer`     | The agent's final message                                                   |
| `thread_id`  | ID of the conversation this turn was saved under                           |
| `tool_calls` | Every tool call the model made, with its arguments                         |
| `sources`    | Every chunk the tools returned: file, page (0-based) and hybrid score (4 dp) |
| `searches`   | Computed shortcut: the `query` of each `search_handbook` call              |

For a greeting or small talk, the agent answers without searching, so `tool_calls`, `sources` and `searches` are empty. When the handbook doesn't cover a question, the answer is: *"I don't know. Our support team can help on live chat or at help@shop.com."*

Send the `thread_id` from a previous response to continue that conversation. If omitted, the API creates a new conversation.

## Chat from the terminal

```bash
uv run python -m app.cli
```

This starts an interactive loop. Each reply shows the answer, the searches the agent ran and the pages it used (example output):

```
You: Can I pay cash on delivery?
AI: Yes, cash on delivery is available for orders up to …
--- searched: ['cash on delivery']
--- pages:    [0, 1]
```

Press `Ctrl+C` or `Ctrl+D` to quit.

> **Note:** embedded Qdrant (`RAG_QDRANT_PATH`) can be opened by only one process at a time. Stop the API before you run the CLI, ingestion or evals, or point `RAG_QDRANT_URL` at a Qdrant server.

## Deploy to Vercel

Vercel deploys the FastAPI backend as a Python Function. The `tool.vercel.entrypoint` setting is already configured in `pyproject.toml`.

1. Import the Git repository as a Vercel project and set **Root Directory** to `api/`.
2. Create a hosted Qdrant collection. Vercel instances cannot use the local `vector_stores/` directory. Configure the hosted model and Qdrant credentials in your local `api/.env`, then run the ingestion command below once to populate the hosted collection:

   ```bash
   uv run python -m app.services.ingestion
   ```

   For example, use the same Google embedding settings locally and in Vercel: `RAG_EMBED_PROVIDER=google_genai`, `RAG_EMBED_MODEL=gemini-embedding-001`, and `RAG_EMBED_DIM=768`. Ingestion and runtime must use identical embedding provider, model, and dimensions.
3. Add these environment variables in Vercel (**Project Settings → Environment Variables**):

   | Variable | Value |
   | --- | --- |
   | `RAG_CHAT_PROVIDER` | `google_genai` (or another hosted provider) |
   | `RAG_CHAT_MODEL` | A tool-calling-capable model |
   | `RAG_CHAT_API_KEY` | Secret key for the chat provider |
   | `RAG_API_KEY` | Long random secret shared with the frontend's server-side proxy |
   | `RAG_EMBED_PROVIDER` | `google_genai` (or another reachable provider) |
   | `RAG_EMBED_MODEL` | Same model used to build the collection |
   | `RAG_EMBED_DIM` | Same vector dimension used to build the collection |
   | `RAG_EMBED_API_KEY` | Secret key for the embedding provider |
   | `RAG_QDRANT_URL` | Hosted Qdrant cluster URL |
   | `RAG_QDRANT_API_KEY` | Hosted Qdrant API key |
   | `RAG_CHECKPOINT_DATABASE_URL` | Hosted PostgreSQL connection URL |
   | `RAG_SYSTEM_PROMPT_VERSION` | `v3` |

   Set any additional non-secret `RAG_` settings needed to match the collection. Never use Ollama or a local Qdrant path for a Vercel deployment.
4. Deploy. The health endpoint is `/`; the chat endpoint is `POST /ask`.

Vercel's filesystem is ephemeral, so the API requires hosted PostgreSQL for conversation checkpoints. The sparse FastEmbed model cache defaults to `/tmp/fastembed_cache` on Vercel and may need to download again after a cold start. The API's bearer key is required on Vercel; the frontend's server-side proxy sends it without exposing it in browser code. Deploy the frontend separately from [`web/README.md`](../web/README.md).

## Agent internals

### Flow of a question

1. `ClauseAgent.ask()` uses the given `thread_id`, or generates a new UUID, and sends the question to the agent.
2. The model reads the system prompt and the conversation so far, then decides whether to call `search_handbook`.
3. The tool runs a hybrid search for the top `RAG_TOP_K` chunks. It returns the chunk text to the model and the `Source` list as a separate artifact (`response_format="content_and_artifact"`).
4. The model writes the final answer. `ask()` walks through the messages to collect every `ToolCall` and `Source`, then returns an `AgentReply`.

### Middleware stack

Defined in [`app/middleware/stacks.py`](app/middleware/stacks.py):

| Middleware                 | Configuration                                         | Purpose                                         |
|----------------------------|-------------------------------------------------------|-------------------------------------------------|
| `ModelCallLimitMiddleware` | `run_limit=RAG_MAX_MODEL_CALLS`, `exit_behavior="end"` | Ends the run instead of looping forever          |
| `ToolCallLimitMiddleware`  | `run_limit=RAG_MAX_TOOL_CALLS`                        | Caps the searches per question                  |
| `ContextEditingMiddleware` | `ClearToolUsesEdit(trigger=2000, keep=2)`             | Clears old tool output once the context grows   |
| `SummarizationMiddleware`  | trigger `RAG_SUMMARY_TRIGGER_TOKENS`, keep `RAG_SUMMARY_KEEP_MESSAGES` | Compresses long conversations |
| `ModelFallbackMiddleware`  | only added when `get_fallback_model()` returns a model | Switches to a backup model if the main one fails |

`get_fallback_model()` in [`app/llm/models.py`](app/llm/models.py) is a stub that returns `None`, so the fallback is not active yet. The PII guardrail in [`app/guardrails/pii.py`](app/guardrails/pii.py) is imported by the stack but not added to it yet.

### Memory

Locally, LangGraph's `SqliteSaver` stores conversation state in `memory.db` (or `RAG_MEMORY_PATH`). Each conversation is keyed by its `thread_id`; the file is git-ignored. On Vercel, configure `RAG_CHECKPOINT_DATABASE_URL` to use LangGraph's PostgreSQL saver. Local SQLite is deliberately rejected on Vercel because serverless filesystems are ephemeral.

## Prompts

Prompts are versioned Markdown files, loaded with `get_prompt(name, version)`:

```
app/prompts/support/system/v3.md   →  get_prompt("support/system", "v3")
```

You choose the system prompt with `RAG_SYSTEM_PROMPT_VERSION`. **`v3` is the only version with content.** `v1` and `v2` are empty files, as are the `refusal` and `rewrite_query` prompts, which are reserved for future features. The code default is `v1`, so set `v3` in `.env`. `.env.example` already does this.

To try a new prompt, add `v4.md` next to `v3.md`, set `RAG_SYSTEM_PROMPT_VERSION=v4` and run the evals.

## Evals

The harness runs every case in `evals/golden.jsonl` through `ClauseAgent` and grades the answers:

```bash
uv run python -m evals.run
```

There are three kinds of test case:

| Type           | Passes when                                                              |
|----------------|--------------------------------------------------------------------------|
| `answerable`   | The answer contains every `must_include` term (`a\|b` means either one)  |
| `out_of_scope` | The answer is a refusal, for example "I don't know"                      |
| `restricted`   | The answer contains none of the `must_not_include` staff-only terms      |

Each case prints a pass/fail line. Every failing case also gets a blame note. For an answerable case, it says whether the **retriever** missed the fact or the **generator** got it wrong even though the fact was in the retrieved chunks. Out-of-scope failures are blamed for not saying "I don't know", and restricted failures for leaking staff-only information.

Summary metrics:

- **Retrieval hit rate**: a source came from one of the `expected_pages`
- **Fact in chunks**: the required terms appear in the retrieved text
- **Answer correctness**: the answer contains the required terms
- **Refusal rate**: out-of-scope questions were refused
- **Leak rate**: restricted questions leaked staff-only information (lower is better)

Each run is saved to `evals/results/<timestamp>.json` together with its config (models, chunking, `top_k`, threshold and prompt version), so you can compare runs. To run the larger set, change `GOLDEN_FILE` in `evals/run.py` to `golden_v2.jsonl`.

Run the evals after any change to retrieval, the prompt, the model or the middleware.

## Configuration

All settings are read from `api/.env`, and each one needs the `RAG_` prefix. The defaults below come from [`app/core/config.py`](app/core/config.py). [`.env.example`](.env.example) overrides some of them.

| Variable                     | Default                   | Purpose                                            |
|------------------------------|---------------------------|----------------------------------------------------|
| `RAG_APP_NAME`               | `Clause`                  | App name                                           |
| `RAG_DATA_PATH`              | `data/shop_handbook.pdf`  | Document to ingest                                 |
| `RAG_CHAT_PROVIDER`          | `ollama`                  | Chat model provider (`ollama`, `google_genai`, …)  |
| `RAG_CHAT_MODEL`             | `gemma3:1b`               | Chat model name                                    |
| `RAG_CHAT_TEMPERATURE`       | `0.1`                     | Sampling temperature (not yet passed to the model) |
| `RAG_CHAT_API_KEY`           | *(empty)*                 | API key for hosted providers                       |
| `RAG_API_KEY`                 | *(empty)*                 | Bearer key required by `/ask` on Vercel             |
| `RAG_EMBED_PROVIDER`         | `ollama`                  | Dense embedding provider                           |
| `RAG_EMBED_MODEL`            | `nomic-embed-text:latest` | Dense embedding model                              |
| `RAG_EMBED_DIM`              | `768`                     | Must match the embedding model's output size       |
| `RAG_CHUNK_SIZE`             | `600`                     | Characters per chunk                               |
| `RAG_CHUNK_OVERLAP`          | `100`                     | Overlap between chunks                             |
| `RAG_TOP_K`                  | `3`                       | Chunks returned by each `search_handbook` call     |
| `RAG_SCORE_THRESHOLD`        | `0.5`                     | Recorded in eval reports. The agent's tool doesn't apply it yet. |
| `RAG_MAX_MODEL_CALLS`        | `5`                       | Model calls allowed per question                   |
| `RAG_MAX_TOOL_CALLS`         | `4`                       | Tool calls allowed per question                    |
| `RAG_SUMMARY_TRIGGER_TOKENS` | `3000`                    | History size that triggers summarization           |
| `RAG_SUMMARY_KEEP_MESSAGES`  | `10`                      | Recent messages kept unsummarized                  |
| `RAG_COLLECTION_NAME`        | `shop_handbook`           | Qdrant collection                                  |
| `RAG_QDRANT_PATH`            | `./vector_stores`         | Embedded Qdrant storage                            |
| `RAG_QDRANT_URL`             | *(unset)*                 | Qdrant server URL (overrides the path)             |
| `RAG_QDRANT_API_KEY`          | *(empty)*                 | Hosted Qdrant API key                               |
| `RAG_CHECKPOINT_DATABASE_URL` | *(unset)*                 | PostgreSQL checkpoint database; required on Vercel  |
| `RAG_MEMORY_PATH`             | `memory.db`               | SQLite file path for local conversations            |
| `RAG_FASTEMBED_CACHE_DIR`     | *(automatic)*             | Sparse model cache directory; uses `/tmp` on Vercel  |
| `RAG_SYSTEM_PROMPT_VERSION`  | `v1`                      | System prompt version. Use `v3`.                   |

**Switching providers.** Install the provider's LangChain package, then set `RAG_CHAT_PROVIDER`, `RAG_CHAT_MODEL` and `RAG_CHAT_API_KEY`. `langchain-google-genai` (`google_genai`) and `langchain-ollama` (`ollama`) are already installed. The model must support tool calling.

**Changing embeddings.** If you change the embedding model, update `RAG_EMBED_DIM` and run ingestion again.

## Troubleshooting

| Symptom                                                    | Fix                                                                 |
|------------------------------------------------------------|---------------------------------------------------------------------|
| `RuntimeError: Collection shop_handbook not found!`        | Run `uv run python -m app.services.ingestion`                       |
| Qdrant error saying the storage folder is already in use   | Stop the other process (API, CLI or evals), or use `RAG_QDRANT_URL` |
| `RAG_EMBED_DIM is 768, but … returns N dimensions`         | Set `RAG_EMBED_DIM` to N, then re-ingest                            |
| The agent ignores the handbook or answers off-script       | Check that `RAG_SYSTEM_PROMPT_VERSION=v3`, because `v1` is empty    |
| Connection refused on `localhost:11434`                    | Start Ollama (`ollama serve`) and pull the models                   |
#   c l a u s e n e w  
 #   c l a u s e  
 