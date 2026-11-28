import asyncio
import os

from langchain.mcp import MCPAdapter


def build_target(database_uri: str) -> dict[str, object]:
    return {
        "mcpServers": {
            "postgres": {
                "command": "uvx",
                "args": ["postgres-mcp@0.3.0"],
                "env": {"DATABASE_URI": database_uri},
            }
        }
    }


async def main() -> None:
    database_uri = os.environ.get("DATABASE_URI")
    if not database_uri:
        raise RuntimeError("Set DATABASE_URI before running this MCP smoke test.")

    async with MCPAdapter(build_target(database_uri)) as adapter:
        for tool in await adapter.list_tools():
            print(tool.name)


if __name__ == "__main__":
    asyncio.run(main)