import os
import sqlite3
from uuid import uuid4

from langchain.agents import create_agent
from langchain.messages import AIMessage, HumanMessage, ToolMessage
from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.checkpoint.sqlite import SqliteSaver
from psycopg_pool import ConnectionPool

from app.core.config import get_settings
from app.llm.models import get_chat_model
from app.middleware.stacks import default_stack
from app.prompts.loader import get_prompt
from app.rag.vectorstore import get_vector_store
from app.schemas import AgentReply, Source, ToolCall
from app.tools.knowledge.handbook import file_search


class ClauseAgent:
    def __init__(self):
        self.settings = get_settings()
        if os.getenv("VERCEL") == "1" and not self.settings.checkpoint_database_url:
            raise RuntimeError(
                "RAG_CHECKPOINT_DATABASE_URL must be set on Vercel for durable conversation memory."
            )

        self.store = get_vector_store(settings=self.settings)
        self._checkpoint_pool: ConnectionPool | None = None
        self._checkpoint_connection: sqlite3.Connection | None = None

        try:
            if self.settings.checkpoint_database_url:
                self._checkpoint_pool = ConnectionPool(
                    conninfo=self.settings.checkpoint_database_url,
                    min_size=1,
                    max_size=1,
                    kwargs={"autocommit": True, "prepare_threshold": 0},
                    open=False,
                )
                self._checkpoint_pool.open(wait=True)
                checkpointer = PostgresSaver(self._checkpoint_pool)
                checkpointer.setup()
            else:
                self._checkpoint_connection = sqlite3.connect(
                    self.settings.memory_path,
                    check_same_thread=False,
                )
                checkpointer = SqliteSaver(self._checkpoint_connection)

            self.agent = create_agent(
                model=get_chat_model(settings=self.settings),
                tools=[file_search(store=self.store, top_k=self.settings.top_k)],
                system_prompt=get_prompt(
                    name="support/system",
                    version=self.settings.system_prompt_version,
                ),
                middleware=default_stack(self.settings),
                checkpointer=checkpointer,
            )
        except Exception:
            self.close()
            raise

    def ask(self, question: str, thread_id: str | None = None) -> AgentReply:
        thread_id = thread_id or str(uuid4())   # no id = new conversation

        result = self.agent.invoke(
            {"messages": [HumanMessage(question)]},
            config={"configurable": {"thread_id": thread_id}}
        )
        messages = result["messages"]

        tool_calls: list[ToolCall] = []  # tools the LLM chose to call
        sources: list[Source] = []       # chunks those tools returned
        for message in messages:
            # 1. The LLM asked for a tool -> record name + args
            if isinstance(message, AIMessage):
                tool_calls.extend(
                    ToolCall(name=call["name"], args=call["args"]) for call in message.tool_calls
                )

            # 2. The tool answered -> collect its sources (the artifact)
            if isinstance(message, ToolMessage) and message.artifact:
                sources.extend(message.artifact)

        return AgentReply(
            answer=messages[-1].text,
            thread_id=thread_id,
            tool_calls=tool_calls,
            sources=sources,
        )

    def close(self):
        self.store.client.close()
        if self._checkpoint_pool is not None:
            self._checkpoint_pool.close()
        if self._checkpoint_connection is not None:
            self._checkpoint_connection.close()
