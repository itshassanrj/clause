import uuid

from app.services.agent import ClauseAgent


def new_thread_id() -> str:
    return f"cli-{uuid.uuid4().hex[:8]}"


def main():
    clause_agent = ClauseAgent()
    thread_id = new_thread_id()

    print("Clause is ready. Commands: /new (fresh memory), /memory, /exit")

    try:
        while True:
            question = input("You: ").strip()
            if not question:
                continue

            if question.lower() in {"/exit", "/quit"}:
                break

            if question.lower() == "/new":
                thread_id = new_thread_id()
                print("--- started a new conversation (memory cleared)")
                continue

            if question.lower() == "/memory":
                state = clause_agent.agent.get_state(
                    {"configurable": {"thread_id": thread_id}}
                )
                messages = state.values.get("messages", [])
                print(f"--- memory: {len(messages)} messages (thread {thread_id})")
                continue

            reply = clause_agent.ask(question, thread_id=thread_id)

            print(f"AI: {reply.answer}")
            print(f"--- searched: {reply.searches}")
            print(f"--- pages:    {[s.page for s in reply.sources]}")
    except (KeyboardInterrupt, EOFError):
        print()
    finally:
        clause_agent.close()


if __name__ == "__main__":
    main()

# cd api
# uv run python -m app.cli