export {
  type KnowledgeSyncResult,
  type SyncedKnowledgeFile,
  syncKnowledgeToDisk,
} from "./knowledge-sync.js";
export {
  type ParsedAgentChange,
  type ParsedAgentOutput,
  computeLatexDiffHunks,
  parseAgentTailorOutput,
  stripLatexMarkup,
} from "./latex-diff.js";
export {
  type ValidateResumePdfInput,
  parseTectonicLogDiagnostics,
  validateResumePdf,
} from "./pdf-validator.js";
export {
  type TailorUserPromptInput,
  buildTailorSystemPrompt,
  buildTailorUserPrompt,
} from "./tailor-prompt.js";
export {
  ApplicationNotFoundError,
  type FinalResumeValidator,
  MissingBaseResumeError,
  type TailorResumeForApplicationInput,
  TailorValidationFailedError,
  tailorResumeForApplication,
} from "./tailor-resume.js";
export {
  type CompileLatexResult,
  type CompileLatexWithTectonicInput,
  type ResolveTectonicBinaryOptions,
  TECTONIC_VERSION,
  type TectonicDownloadSpec,
  TectonicUnavailableError,
  compileLatexWithTectonic,
  extractLatexCompileErrors,
  getTectonicDownloadSpec,
  resolveTectonicBinary,
  tectonicSource,
} from "./tectonic.js";
export {
  LAST_PASSING_METRICS_FILENAME,
  LAST_PASSING_PDF_FILENAME,
  LAST_PASSING_TEX_FILENAME,
  type RunResumeValidateOptions,
  VALIDATE_TRACE_FILENAME,
  type ValidateMcpHandlerOptions,
  type ValidateMcpLaunchSpec,
  createValidateMcpHandler,
  executeResumeValidate,
  resolveValidateMcpLaunchSpec,
  startValidateMcpStdioServer,
} from "./validate-mcp.js";
