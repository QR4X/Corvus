import type { Credentials } from "../core/providersMeta";
import type { App } from "obsidian";
import type { VectorIndex } from "../rag/vectorIndex";

export interface AIToolStep {

  id: string;
  name: string;
  arguments: Record<string, unknown>;

  result: string;

  ok: boolean;
}

export type PermissionLevel = "ask" | "vault" | "yolo";

export interface ToolContext {
  app: App;

  vectorIndex: VectorIndex | null;

  appDataPaths?: readonly string[];

  allowObsidianConfig?: boolean;

  embed: Credentials;

  web?: { tavilyApiKey: string };
}

export interface ToolParamSchema {
  type: "string" | "number" | "boolean" | "array" | "object";
  description: string;
  items?: ToolParamSchema;
  properties?: Record<string, ToolParamSchema>;
  required?: string[];
}

export interface ToolDefinition {

  name: string;

  description: string;

  parameters: {
    type: "object";
    properties: Record<string, ToolParamSchema>;
    required: string[];
  };

  destructive: boolean;

  irreversible?: boolean;

  network?: boolean;

  interactive?: boolean;
}

export interface AskQuestion {
  question: string;
  options?: string[];
  multiSelect?: boolean;
}

export interface AskAnswer {
  question: string;
  selected: string[];
  customText: string;
}

export type AskUserResult =
  | { status: "answered"; answers: AskAnswer[] }
  | { status: "cancelled"; reason: "user" | "aborted" | "closed" };

export interface ToolCall {

  id: string;

  name: string;

  arguments: Record<string, unknown>;
}

export interface PermissionDecision {

  autoApprove: boolean;
}
