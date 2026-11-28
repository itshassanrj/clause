from fastmcp.mcp_config import MCPConfig

from step1 import build_target


def test_mcp_command_uses_the_supplied_database_uri():
    database_uri = "postgresql://test:test@localhost:5432/test"

    config = MCPConfig.model_validate(build_target(database_uri))

    assert config.mcpServers["postgres"].env["DATABASE_URI"] == database_uri
