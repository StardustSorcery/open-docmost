import type { ToolAnnotations } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  BASE_FILTER_CONJUNCTIONS,
  BASE_FILTER_OPERATORS,
  BASE_PROPERTY_TYPES,
  BASE_SORT_DIRECTIONS,
  BASE_TEMPLATE_TYPES,
  BASE_VIEW_TYPES,
} from '../../../open-base/open-base.interfaces';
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

export const baseCellPatchValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.null(),
]);

export const baseFilterConditionInputSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe('Optional filter condition ID (auto-generated if omitted)'),
  propertyId: z
    .string()
    .trim()
    .min(1)
    .describe('Property ID (prp...) or property name'),
  operator: z
    .enum(BASE_FILTER_OPERATORS)
    .describe('Filter comparison operator'),
  value: baseCellPatchValueSchema
    .optional()
    .describe('Optional filter comparison value'),
});

export const baseSortRuleInputSchema = z.object({
  propertyId: z
    .string()
    .trim()
    .min(1)
    .describe('Property ID (prp...) or property name'),
  direction: z
    .enum(BASE_SORT_DIRECTIONS)
    .describe("Sort direction: 'asc' or 'desc'"),
});

export const baseViewConfigInputSchema = z.object({
  columnOrder: z
    .array(z.string().trim().min(1))
    .optional()
    .describe('Ordered list of property IDs or property names'),
  columnWidths: z
    .record(z.string(), z.number().min(60).max(1200))
    .optional()
    .describe('Optional map of property ID/name to column pixel width'),
  hiddenPropertyIds: z
    .array(z.string().trim().min(1))
    .optional()
    .describe('List of hidden property IDs or property names'),
  filters: z
    .array(baseFilterConditionInputSchema)
    .max(50)
    .optional()
    .describe('Optional saved view filter conditions'),
  filterConjunction: z
    .enum(BASE_FILTER_CONJUNCTIONS)
    .optional()
    .describe("Filter conjunction: 'and' or 'or'"),
  sorts: z
    .array(baseSortRuleInputSchema)
    .max(10)
    .optional()
    .describe('Optional saved view sort rules'),
  groupByPropertyId: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .optional()
    .describe('Optional property ID or name to group by (or null to clear)'),
  collapsedGroupKeys: z
    .array(z.string())
    .optional()
    .describe('Optional collapsed group keys'),
  wrapCells: z
    .boolean()
    .optional()
    .describe('Whether to wrap long text inside table cells'),
});

export const listBasesSchema = z.object({
  spaceId: z
    .string()
    .uuid()
    .optional()
    .describe('Optional space UUID to scope results'),
  query: z
    .string()
    .max(200)
    .optional()
    .describe('Optional filter by Base title'),
  includeInline: z
    .boolean()
    .optional()
    .default(true)
    .describe(
      'Include child/inline Bases nested under parent pages (default: true)',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .default(50)
    .describe('Maximum results (1-100)'),
});

export const getBaseSchema = z.object({
  pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
});

export const queryBaseRowsSchema = z.object({
  pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
  viewId: z
    .string()
    .uuid()
    .optional()
    .describe(
      'Optional saved view UUID to inherit default filters/sorts/grouping',
    ),
  filters: z
    .array(baseFilterConditionInputSchema)
    .max(50)
    .optional()
    .describe(
      'Optional filter conditions (propertyId accepts property ID or name)',
    ),
  filterConjunction: z
    .enum(BASE_FILTER_CONJUNCTIONS)
    .optional()
    .describe("Filter conjunction: 'and' (default) or 'or'"),
  sorts: z
    .array(baseSortRuleInputSchema)
    .max(10)
    .optional()
    .describe('Optional sort rules (propertyId accepts property ID or name)'),
  groupByPropertyId: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .optional()
    .describe('Optional property ID or name to group summary counts by'),
  search: z
    .string()
    .max(200)
    .optional()
    .describe('Optional full-row text search'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .default(50)
    .describe('Rows per page (1-200, default: 50)'),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .default(0)
    .describe('Pagination offset (default: 0)'),
});

export const getBaseRowSchema = z.object({
  pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
  rowId: z.string().uuid().describe('Row UUID'),
});

export const exportBaseCsvSchema = z.object({
  pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
  viewId: z.string().uuid().optional().describe('Optional view UUID'),
  filters: z
    .array(baseFilterConditionInputSchema)
    .max(50)
    .optional()
    .describe('Optional filter conditions'),
  filterConjunction: z
    .enum(BASE_FILTER_CONJUNCTIONS)
    .optional()
    .describe("Filter conjunction: 'and' or 'or'"),
  sorts: z
    .array(baseSortRuleInputSchema)
    .max(10)
    .optional()
    .describe('Optional sort rules'),
  search: z.string().max(200).optional().describe('Optional search term'),
  visiblePropertyIds: z
    .array(z.string().trim().min(1))
    .optional()
    .describe('Optional ordered list of property IDs or names to include'),
});

export const createBaseSchema = z.object({
  spaceId: z
    .string()
    .uuid()
    .optional()
    .describe('Target space UUID (required when parentPageId is omitted)'),
  parentPageId: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Optional parent page UUID or slugId'),
  title: z.string().max(500).optional().describe('Optional Base title'),
  icon: z.string().max(100).optional().describe('Optional emoji or icon'),
  template: z
    .enum(BASE_TEMPLATE_TYPES)
    .optional()
    .default('table')
    .describe("Seed template: 'table' (default) or 'kanban'"),
  embedInParent: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'When true (requires parentPageId), appends an inline Base embed block to the parent page content',
    ),
});

export const convertPageToBaseSchema = z.object({
  pageId: z
    .string()
    .trim()
    .min(1)
    .describe('Empty page UUID or slugId to convert'),
  template: z
    .enum(BASE_TEMPLATE_TYPES)
    .optional()
    .default('table')
    .describe("Seed template: 'table' (default) or 'kanban'"),
});

export const createBasePropertySchema = z.object({
  pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('Property name (auto-generated if omitted)'),
  type: z.enum(BASE_PROPERTY_TYPES).describe('Property type'),
  typeOptions: z
    .record(z.string(), z.unknown())
    .nullable()
    .optional()
    .describe(
      'Optional type-specific configuration (options, expression, format, targetPageId, etc.)',
    ),
  afterPropertyId: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .optional()
    .describe('Place after this property ID or name (null for first position)'),
  beforePropertyId: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .optional()
    .describe('Place before this property ID or name'),
});

export const updateBasePropertySchema = z.object({
  pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
  propertyId: z
    .string()
    .trim()
    .min(1)
    .describe('Property ID (prp...) or current property name'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('Updated property name'),
  type: z
    .enum(BASE_PROPERTY_TYPES)
    .optional()
    .describe('Updated property type (primary property must stay text)'),
  typeOptions: z
    .record(z.string(), z.unknown())
    .nullable()
    .optional()
    .describe('Updated typeOptions'),
});

export const moveBasePropertySchema = z.object({
  pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
  propertyId: z
    .string()
    .trim()
    .min(1)
    .describe('Property ID (prp...) or property name to move'),
  afterPropertyId: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .optional()
    .describe(
      'Place after this property ID/name, or null to move to first position',
    ),
  beforePropertyId: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .optional()
    .describe('Place before this property ID/name'),
  viewId: z
    .string()
    .uuid()
    .optional()
    .describe('Optional view UUID whose columnOrder should also be updated'),
});

export const createBaseViewSchema = z.object({
  pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('Optional view name'),
  type: z
    .enum(BASE_VIEW_TYPES)
    .optional()
    .default('table')
    .describe("View type: 'table' (default) or 'board'"),
  config: baseViewConfigInputSchema
    .optional()
    .describe(
      'Optional view configuration (filters, sorts, groupByPropertyId, hiddenPropertyIds, columnOrder, wrapCells)',
    ),
  afterViewId: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .describe('Optional view UUID to place after (null for first)'),
});

export const updateBaseViewSchema = z.object({
  pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
  viewId: z.string().uuid().describe('View UUID to update'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe('Updated view name'),
  type: z
    .enum(BASE_VIEW_TYPES)
    .optional()
    .describe("Updated view type ('table' or 'board')"),
  config: baseViewConfigInputSchema
    .optional()
    .describe('Partial view configuration patch'),
  afterViewId: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .describe('Place after this view UUID (null for first)'),
  beforeViewId: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .describe('Place before this view UUID'),
});

export const createBaseRowSchema = z.object({
  pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
  cells: z
    .record(z.string(), baseCellPatchValueSchema)
    .optional()
    .describe(
      'Optional initial cell values keyed by property ID (prp...) or property name',
    ),
  content: z
    .string()
    .optional()
    .describe('Optional initial rich-text row body in Markdown format'),
  afterRowId: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .describe('Optional row UUID to insert after (null for top)'),
  beforeRowId: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .describe('Optional row UUID to insert before'),
});

export const updateBaseRowSchema = z.object({
  pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
  rowId: z.string().uuid().describe('Row UUID to update'),
  cells: z
    .record(z.string(), baseCellPatchValueSchema)
    .optional()
    .describe(
      'Cell patches keyed by property ID (prp...) or property name (pass null to clear a cell)',
    ),
  content: z
    .string()
    .optional()
    .describe(
      'Optional Markdown content to write to the row body page (lazily creates the linked child page if needed)',
    ),
  operation: z
    .enum(['replace', 'append', 'prepend'])
    .optional()
    .default('replace')
    .describe("Row body content update mode (default: 'replace')"),
});

export const moveBaseRowSchema = z.object({
  pageId: z.string().trim().min(1).describe('Base page UUID or slugId'),
  rowId: z.string().uuid().describe('Row UUID to move'),
  afterRowId: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .describe('Place after this row UUID, or null to move to top'),
  beforeRowId: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .describe('Place before this row UUID'),
  groupPatch: z
    .record(z.string(), baseCellPatchValueSchema)
    .optional()
    .describe(
      'Optional cell patch applied atomically during move (e.g. changing Status column)',
    ),
});

export interface OpenMcpToolDefinition<TSchema extends z.ZodTypeAny = any> {
  name: McpToolName;
  description: string;
  requiredScope: McpScope;
  annotations: ToolAnnotations;
  inputSchema: TSchema;
}

export const BASE_MCP_TOOL_NAMES = [
  'list_bases',
  'get_base',
  'query_base_rows',
  'get_base_row',
  'export_base_csv',
  'create_base',
  'convert_page_to_base',
  'create_base_property',
  'update_base_property',
  'move_base_property',
  'create_base_view',
  'update_base_view',
  'create_base_row',
  'update_base_row',
  'move_base_row',
] as const;

export type BaseMcpToolName = (typeof BASE_MCP_TOOL_NAMES)[number];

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
  ...BASE_MCP_TOOL_NAMES,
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
  {
    name: 'list_bases',
    description:
      'List database tables (Bases) across accessible spaces or within a specific space.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: listBasesSchema,
  },
  {
    name: 'get_base',
    description:
      "Get a Base's metadata, property schema (column IDs, types, choice options, formulas, relations), and saved views.",
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: getBaseSchema,
  },
  {
    name: 'query_base_rows',
    description:
      'Query rows in a Base with optional view, filters, sorts, grouping, search, and pagination, including evaluated formulas and row body indicators.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: queryBaseRowsSchema,
  },
  {
    name: 'get_base_row',
    description:
      'Get full details of a single Base row, including all typed/computed property values and its linked rich-text row body in Markdown.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: getBaseRowSchema,
  },
  {
    name: 'export_base_csv',
    description:
      'Export rows of a Base as RFC 4180 CSV honoring an optional view, filters, sorts, search, and visible columns.',
    requiredScope: 'read',
    annotations: READ_TOOL_ANNOTATIONS,
    inputSchema: exportBaseCsvSchema,
  },
  {
    name: 'create_base',
    description:
      "Create a new Base (database table) in a space or under a parent page, optionally embedding it inline into the parent page's body.",
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: createBaseSchema,
  },
  {
    name: 'convert_page_to_base',
    description:
      "Convert an existing empty page into a Base ('table' or 'kanban' template).",
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: convertPageToBaseSchema,
  },
  {
    name: 'create_base_property',
    description: 'Add a new typed property (column) to a Base.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: createBasePropertySchema,
  },
  {
    name: 'update_base_property',
    description:
      "Update an existing Base property's name, type (coercing compatible row cell values), or typeOptions.",
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: updateBasePropertySchema,
  },
  {
    name: 'move_base_property',
    description:
      'Reorder a property (column) within a Base schema and optional view.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: moveBasePropertySchema,
  },
  {
    name: 'create_base_view',
    description: 'Create a new saved Table or Board (Kanban) view on a Base.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: createBaseViewSchema,
  },
  {
    name: 'update_base_view',
    description:
      "Update an existing Base view's name, type, configuration (filters, sorts, grouping, hidden columns, column order), or tab position.",
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: updateBaseViewSchema,
  },
  {
    name: 'create_base_row',
    description:
      'Create a new row (record) in a Base with typed cell values (keyed by property ID or property name) and optional Markdown rich-text row body content.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: createBaseRowSchema,
  },
  {
    name: 'update_base_row',
    description:
      'Update cell values on an existing Base row (keyed by property ID or property name; null clears a cell) and/or create or update its linked rich-text row body in Markdown.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: updateBaseRowSchema,
  },
  {
    name: 'move_base_row',
    description:
      'Reorder a row within a Base or move a card across Board/grouped columns with an optional cell patch.',
    requiredScope: 'write',
    annotations: WRITE_TOOL_ANNOTATIONS,
    inputSchema: moveBaseRowSchema,
  },
];

export const OPEN_MCP_TOOL_DEFINITION_MAP = new Map<
  McpToolName,
  OpenMcpToolDefinition
>(OPEN_MCP_TOOL_DEFINITIONS.map((def) => [def.name, def]));
