import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/server';
import { McpAuthContext } from '../../open-mcp.interfaces';
import { OPEN_MCP_TOOL_DEFINITIONS } from '../tools/open-mcp-tools.schemas';
import { OpenMcpToolsService } from './open-mcp-tools.service';

@Injectable()
export class OpenMcpServerFactory {
  constructor(private readonly openMcpToolsService: OpenMcpToolsService) {}

  createServer(authContext: McpAuthContext): McpServer {
    const server = new McpServer({
      name: 'docmost',
      version: '0.97.0',
    });

    for (const toolDef of OPEN_MCP_TOOL_DEFINITIONS) {
      server.registerTool(
        toolDef.name,
        {
          description: toolDef.description,
          inputSchema: toolDef.inputSchema,
          annotations: toolDef.annotations,
        },
        async (args: Record<string, any>) =>
          this.openMcpToolsService.executeTool(toolDef.name, args, authContext),
      );
    }

    return server;
  }
}
