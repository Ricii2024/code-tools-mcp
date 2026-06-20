#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const server = new McpServer({
  name: "code-tools",
  version: "1.0.0",
});

// ============================================================
// Tool 1: read_file — 文件阅读
// ============================================================
server.tool(
  "read_file",
  "Read the contents of a file at the given path and return it as text. Supports reading specific line ranges.",
  {
    file_path: z
      .string()
      .describe("The absolute or relative path to the file to read. Accepts cross-drive paths like D:/path/to/file."),
    offset: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("Optional 1-based line number to start reading from. Use with limit for paginated reading."),
    limit: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("Optional maximum number of lines to read. Use with offset for paginated reading."),
  },
  async ({ file_path, offset, limit }) => {
    try {
      const resolved = resolve(file_path);
      const content = await readFile(resolved, "utf-8");

      let output = content;
      if (offset !== undefined || limit !== undefined) {
        const lines = content.split("\n");
        const start = (offset ?? 1) - 1;
        const end = limit !== undefined ? start + limit : undefined;
        const sliced = lines.slice(start, end);
        output = sliced
          .map((line, i) => `${start + i + 1}\t${line}`)
          .join("\n");
        if (end !== undefined && end < lines.length) {
          output += `\n\n... (${lines.length - end} more lines in file)`;
        }
      }

      const MAX_LEN = 64_000;
      output =
        output.length > MAX_LEN
          ? output.slice(0, MAX_LEN) +
            `\n\n... (truncated ${output.length - MAX_LEN} more chars)`
          : output;

      return {
        content: [{ type: "text", text: output }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Error reading file "${file_path}": ${err.message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ============================================================
// Tool 2: search_codebase — 代码搜索
// ============================================================
server.tool(
  "search_codebase",
  "Search the codebase using grep. Pass a regex-compatible query string and an optional directory path (absolute or relative) to search recursively. Defaults to the current working directory.",
  {
    query: z
      .string()
      .describe("The grep-compatible search query (regex supported)"),
    directory: z
      .string()
      .optional()
      .default(".")
      .describe("Directory to search in. Accepts absolute paths (e.g. D:/projects) or relative paths. Defaults to current working directory."),
    include: z
      .string()
      .optional()
      .describe("Optional file pattern to filter by (e.g. '*.js', '*.ts'). Maps to grep --include."),
  },
  async ({ query, directory, include }) => {
    try {
      const args = ["-r", "-n", "--color=never"];
      if (include) {
        args.push("--include", include);
      }
      args.push(query, directory);

      const { stdout } = await execFileAsync("grep", args);

      const trimmed = stdout.trim();
      if (!trimmed) {
        return {
          content: [
            {
              type: "text",
              text: `No matches found for "${query}" in ${directory}`,
            },
          ],
        };
      }

      const MAX_LEN = 64_000;
      const output =
        trimmed.length > MAX_LEN
          ? trimmed.slice(0, MAX_LEN) +
            `\n\n... (truncated ${trimmed.length - MAX_LEN} more chars)`
          : trimmed;

      return {
        content: [{ type: "text", text: output }],
      };
    } catch (err) {
      if (err.code === 1 && err.stdout === "" && err.stderr === "") {
        return {
          content: [
            {
              type: "text",
              text: `No matches found for "${query}" in ${directory}`,
            },
          ],
        };
      }
      return {
        content: [
          {
            type: "text",
            text: `Error running grep in ${directory}: ${err.stderr || err.message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ============================================================
// 启动服务
// ============================================================
const transport = new StdioServerTransport();
await server.connect(transport);
