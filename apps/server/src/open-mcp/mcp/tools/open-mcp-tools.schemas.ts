import type { ToolAnnotations } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { McpScope } from '../../open-mcp.interfaces';

export const READ_TOOL_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
};

export const WRITE_TOOL_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
};

export const searchPagesSchema = z.object({
  query: z.string().trim().min(1).max(200).describe('Search keywords'),
  spaceId: z
    .string()
    .uuid()
    .optional()
    .describe('Optional space UUID to scope search'),
  titleOnly: z.boolean().optional().describe('Search page titles only'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .default(20)
    .describe('Maximum results (1-50)'),
});

export const getPageSchema = z.object({
  pageId: z.string().trim().min(1).describe('Page UUID or slugId'),
});

export const createPageSchema = z.object({
  spaceId: z.string().uuid().describe('Target space UUID'),
  title: z.string().max(500).optional().describe('Page title'),
  content: z
    .string()
    .optional()
    .describe('Initial page content in Markdown format'),
  parentPageId: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Optional parent page UUID or slugId'),
  icon: z.string().max(100).optional().describe('Optional page emoji or icon'),
});

export const updatePageSchema = z.object({
  pageId: z.string().trim().min(1).describe('Page UUID or slugId'),
  title: z.string().max(500).optional().describe('Updated page title'),
  content: z.string().optional().describe('Markdown content to apply'),
  operation: z
    .enum(['replace', 'append', 'prepend'])
    .optional()
    .default('replace')
    .describe('Content update mode (default: replace)'),
  icon: z.string().max(100).optional().describe('Updated emoji or icon'),
});

export const listPagesSchema = z.object({
  spaceId: z.string().uuid().describe('Space UUID'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .default(20)
    .describe('Items per page (1-100)'),
  cursor: z.string().optional().describe('Pagination cursor for next page'),
});

export const listChildPagesSchema = z.object({
  parentPageId: z.string().trim().min(1).describe('Parent page UUID or slugId'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .default(50)
    .describe('Items per page (1-100)'),
  cursor: z.string().optional().describe('Pagination cursor for next page'),
});

export const duplicatePageSchema = z.object({
  pageId: z.string().trim().min(1).describe('Page UUID or slugId to duplicate'),
});

export const copyPageToSpaceSchema = z.object({
  pageId: z.string().trim().min(1).describe('Source page UUID or slugId'),
  targetSpaceId: z.string().uuid().describe('Destination space UUID'),
});

export const movePageSchema = z.object({
  pageId: z.string().trim().min(1).describe('Page UUID or slugId to move'),
  parentPageId: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .optional()
    .describe(
      'Target parent page UUID/slugId, null to move to space root, or omit to keep current parent',
    ),
  position: z
    .string()
    .min(1)
    .max(20)
    .optional()
    .describe(
      "Placement: 'first', 'last' (default), or an explicit fractional-indexing key",
    ),
  afterPageId: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      'Optional sibling page UUID/slugId to place this page immediately after',
    ),
});

export const movePageToSpaceSchema = z.object({
  pageId: z.string().trim().min(1).describe('Page UUID or slugId to move'),
  targetSpaceId: z.string().uuid().describe('Destination space UUID'),
});

export const getSpaceSchema = z.object({
  spaceId: z.string().trim().min(1).describe('Space UUID or slug'),
});

export const listSpacesSchema = z.object({
  query: z
    .string()
    .max(200)
    .optional()
    .describe('Optional filter by space name or description'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .default(50)
    .describe('Items per page (1-100)'),
  cursor: z.string().optional().describe('Pagination cursor'),
});

export const createSpaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .describe('Space name (2-100 characters)'),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/)
    .optional()
    .describe('Optional unique URL slug (auto-generated from name if omitted)'),
  description: z
    .string()
    .max(500)
    .optional()
    .describe('Optional space description'),
});

export const updateSpaceSchema = z.object({
  spaceId: z.string().uuid().describe('Space UUID to update'),
  name: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .optional()
    .describe('Updated space name'),
  description: z
    .string()
    .max(500)
    .optional()
    .describe('Updated space description'),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/)
    .optional()
    .describe('Updated unique space slug'),
});

export const getCommentsSchema = z.object({
  pageId: z.string().trim().min(1).describe('Page UUID or slugId'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .default(50)
    .describe('Items per page (1-100)'),
  cursor: z.string().optional().describe('Pagination cursor'),
});

export const createCommentSchema = z.object({
  pageId: z.string().trim().min(1).describe('Page UUID or slugId'),
  content: z.string().trim().min(1).describe('Comment body in Markdown format'),
  parentCommentId: z
    .string()
    .uuid()
    .optional()
    .describe('Optional top-level comment UUID to reply to'),
  selection: z
    .string()
    .max(250)
    .optional()
    .describe('Optional quoted text selection'),
});

export const updateCommentSchema = z.object({
  commentId: z.string().uuid().describe('Comment UUID to update'),
  content: z
    .string()
    .trim()
    .min(1)
    .describe('Updated comment body in Markdown format'),
});

export const searchAttachmentsSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe('Filename or full-text search query'),
  spaceId: z
    .string()
    .uuid()
    .optional()
    .describe('Optional space UUID to scope search'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .default(20)
    .describe('Maximum results (1-50)'),
});

export const listWorkspaceMembersSchema = z.object({
  query: z
    .string()
    .max(200)
    .optional()
    .describe('Optional filter by member name or email'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .default(50)
    .describe('Items per page (1-100)'),
  cursor: z.string().optional().describe('Pagination cursor'),
});

export const getCurrentUserSchema = z.object({});

export interface OpenMcpToolDefinition<TSchema extends z.ZodTypeAny = any> {
  name: McpToolName;
  description: string;
  requiredScope: McpScope;
  annotations: ToolAnnotations;
  inputSchema: TSchema;
}

export const MCP_TOOL_NAMES = [
  'search_pages',
  'get_page',
  'create_page',
  'update_page',
  'list_pages',
  'list_child_pages',
  'duplicate_page',
  'copy_page_to_space',
  'move_page',
  'move_page_to_space',
  'get_space',
  'list_spaces',
  'create_space',
  'update_space',
  'get_comments',
  'create_comment',
  'update_comment',
  'search_attachments',
  'list_workspace_members',
  'get_current_user',
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export const OPEN_MCP_TOOL_DEFINITIONS: ReadonlyArray<OpenMcpToolDefinition> = [
  {
    name: 'search_pages',
    description:
      'Search for pages by keyword across accessible spaces or within a specific space.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: searchPagesSchema,
  },
  {
    name: 'get_page',
    description:
      'Get the full Markdown content and metadata of a specific page by ID or slugId.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: getPageSchema,
  },
  {
    name: 'create_page',
    description:
      'Create a new page in a space with optional Markdown content and optional parent page.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: createPageSchema,
  },
  {
    name: 'update_page',
    description:
      "Update an existing page's title, icon, or Markdown content (replace, append, or prepend).",
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: updatePageSchema,
  },
  {
    name: 'list_pages',
    description: 'List recent pages in a space.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: listPagesSchema,
  },
  {
    name: 'list_child_pages',
    description:
      'List direct child pages of a specific parent page in sidebar order.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: listChildPagesSchema,
  },
  {
    name: 'duplicate_page',
    description:
      'Duplicate a page (and its accessible subpages) within the same space.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: duplicatePageSchema,
  },
  {
    name: 'copy_page_to_space',
    description:
      'Copy a page (and its accessible subpages) to a different space.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: copyPageToSpaceSchema,
  },
  {
    name: 'move_page',
    description:
      'Move a page to a different position or parent page within its current space.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: movePageSchema,
  },
  {
    name: 'move_page_to_space',
    description:
      'Move a page (and its accessible subpages) to a different space.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: movePageToSpaceSchema,
  },
  {
    name: 'get_space',
    description:
      'Get details and your membership role for a specific space by UUID or slug.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: getSpaceSchema,
  },
  {
    name: 'list_spaces',
    description: 'List all spaces you have access to in the workspace.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: listSpacesSchema,
  },
  {
    name: 'create_space',
    description: 'Create a new space in the workspace.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: createSpaceSchema,
  },
  {
    name: 'update_space',
    description: "Update an existing space's name, description, or slug.",
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: updateSpaceSchema,
  },
  {
    name: 'get_comments',
    description: 'Get comments on a page as Markdown.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: getCommentsSchema,
  },
  {
    name: 'create_comment',
    description:
      'Add a Markdown comment (or reply to a top-level comment) on a page.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: createCommentSchema,
  },
  {
    name: 'update_comment',
    description: 'Update an existing comment that you authored.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: updateCommentSchema,
  },
  {
    name: 'search_attachments',
    description:
      'Search for file attachments by filename or extracted text content across accessible pages.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: searchAttachmentsSchema,
  },
  {
    name: 'list_workspace_members',
    description: 'List members of the workspace.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: listWorkspaceMembersSchema,
  },
  {
    name: 'get_current_user',
    description:
      'Get details of the currently authenticated user, workspace, and MCP authorization scopes.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: getCurrentUserSchema,
  },
];

export const OPEN_MCP_TOOL_DEFINITION_MAP = new Map<
  McpToolName,
  OpenMcpToolDefinition
>(OPEN_MCP_TOOL_DEFINITIONS.map((def) => [def.name, def]));
