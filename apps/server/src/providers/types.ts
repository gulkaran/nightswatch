import type { CliProvider, ThinkingLevel } from "@nightswatch/shared";
import type { z } from "zod";

export interface CliCommandSpec {
  command: string;
  args: string[];
  stdin?: string;
}

export interface CliExecOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
  cwd?: string;
  killGraceMs?: number;
  onStdoutLine?: (line: string) => void;
}

export interface CliExecResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export type CliExecutor = (spec: CliCommandSpec, options: CliExecOptions) => Promise<CliExecResult>;

export interface ProviderRunRequest<T> {
  provider: CliProvider;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  systemPrompt: string;
  userPrompt: string;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  timeoutMs?: number;
  maxRetries?: number;
  webSearch?: boolean;
}

export interface ProviderRunResult<T> {
  data: T;
  provider: CliProvider;
  model: string | null;
  durationMs: number;
  retries: number;
  rawOutput: string;
}

export interface ProviderHealthStatus {
  provider: CliProvider;
  binary: string;
  installed: boolean;
  resolvedPath: string | null;
  loginCommand: string;
}

export interface StructuredProviderRunner {
  runStructured<T>(request: ProviderRunRequest<T>): Promise<ProviderRunResult<T>>;
}

export class ProviderNotInstalledError extends Error {
  readonly provider: CliProvider;
  readonly binary: string;
  readonly loginCommand: string;

  constructor(provider: CliProvider, binary: string, loginCommand: string) {
    super(
      `Provider "${provider}" CLI binary "${binary}" is not installed or not on PATH. Install it and authenticate with: ${loginCommand}`,
    );
    this.name = "ProviderNotInstalledError";
    this.provider = provider;
    this.binary = binary;
    this.loginCommand = loginCommand;
  }
}

export interface ProviderExecutionErrorOptions {
  provider: CliProvider;
  model: string | null;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  cause?: unknown;
}

export class ProviderExecutionError extends Error {
  readonly provider: CliProvider;
  readonly model: string | null;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;

  constructor(message: string, options: ProviderExecutionErrorOptions) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ProviderExecutionError";
    this.provider = options.provider;
    this.model = options.model;
    this.exitCode = options.exitCode;
    this.stdout = options.stdout;
    this.stderr = options.stderr;
  }
}

export interface ProviderTimeoutErrorOptions {
  provider: CliProvider;
  model: string | null;
  timeoutMs: number;
  durationMs: number;
}

export class ProviderTimeoutError extends Error {
  readonly provider: CliProvider;
  readonly model: string | null;
  readonly timeoutMs: number;
  readonly durationMs: number;

  constructor(options: ProviderTimeoutErrorOptions) {
    const modelLabel = options.model ? ` (model "${options.model}")` : "";
    super(`Provider "${options.provider}"${modelLabel} timed out after ${options.timeoutMs}ms`);
    this.name = "ProviderTimeoutError";
    this.provider = options.provider;
    this.model = options.model;
    this.timeoutMs = options.timeoutMs;
    this.durationMs = options.durationMs;
  }
}

export interface ProviderOutputParseErrorOptions {
  rawOutput: string;
  provider?: CliProvider;
  model?: string | null;
  cause?: unknown;
}

export class ProviderOutputParseError extends Error {
  readonly rawOutput: string;
  readonly provider?: CliProvider;
  readonly model?: string | null;

  constructor(message: string, options: ProviderOutputParseErrorOptions) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ProviderOutputParseError";
    this.rawOutput = options.rawOutput;
    this.provider = options.provider;
    this.model = options.model;
  }
}
