/**
 * loop-generator — a definition-of-done engine for coding agents: write the
 * checks, any agent does the work, you get the report.
 *
 * Public API. The three extension points are drivers (agents), evaluators
 * (feedback tools), and task types (prompt scaffolding). Register your own on
 * the registries and pass them to `LoopEngine`.
 */

// Engine + reports
export { LoopEngine } from "./core/engine";
export type {
  EngineRegistries,
  RunOptions,
  LoopReport,
  LoopOutcome,
  IterationReport,
  BaselineReport,
  RunSnapshot,
  CheckValidationInputs,
} from "./core/engine";
export {
  CHALLENGE_PACKET_RELATIVE,
  challengePacketPath,
  buildChallengePacket,
  writeChallengePacket,
  ChallengePacketWriteError,
} from "./core/challenge";
export type { ChallengePacket, ChallengeIteration, ChallengeCheck } from "./core/challenge";
export {
  settleAdversarialChallenge,
  classifyChallengeCommand,
  classifyWorkspaceDiff,
  snapshotWorkspace,
  isolateCandidate,
  isInsideChallengeDir,
} from "./core/adversarial";
export type {
  AdversarialArtifact,
  AdversarialChallengeRound,
  AdversarialChallengeReport,
  AdversarialRoundStatus,
  AdversarialSettlement,
  ChallengeCommandClassification,
  WorkspaceSnapshot,
  ChallengeDiff,
} from "./core/adversarial";
export {
  LESSONS_RELATIVE,
  lessonsPath,
  workspaceSpecRel,
  evaluatorShape,
  lessonFileShape,
  deriveChallengeLesson,
  recordLesson,
  readLessons,
  loadWorkspaceLessons,
  matchPriorLessons,
  LessonWriteError,
  LessonReadError,
} from "./core/lesson";
export type {
  ChallengeLesson,
  ChallengeLessonSubject,
  LessonFailureClass,
  LessonDeriveContext,
  LessonsFile,
} from "./core/lesson";
export {
  PATH_INDEX_RELATIVE,
  pathIndexPath,
  normalizeWorkspacePath,
  entriesForChangedFiles,
  recordPathIndex,
  readPathIndex,
  lookupRunByPath,
  formatPathLookup,
  PathIndexWriteError,
  PathIndexReadError,
} from "./core/path-index";
export type { PathIndex, PathIndexEntry, PathLookup } from "./core/path-index";

// Spec
export {
  loopSpecSchema,
  challengeSpecSchema,
  specEvaluatorSchema,
  parseSpec,
  loadSpecFile,
  resolveWorkspaceDir,
  isCleanWorkspaceRelativePath,
  SpecValidationError,
} from "./core/spec";
export type { LoopSpec, SpecEvaluator, LoadedSpec, ChallengeSpec } from "./core/spec";

// Success criteria
export { evaluateCriteria, describeCriteria, successCriteriaSchema } from "./core/criteria";
export type { SuccessCriteria, CriteriaVerdict } from "./core/criteria";

// Feedback
export { buildFeedback } from "./core/feedback";
export type { FeedbackDiff } from "./core/feedback";

// Plug-in contracts
export type {
  AgentDriver,
  AgentInvocation,
  AgentRunResult,
  AgentUsage,
  AgentStopReason,
  AgentEvent,
  FeedbackSummary,
} from "./drivers/types";
export type {
  Evaluator,
  EvaluationContext,
  EvaluationOutcome,
  EvaluationResult,
} from "./evaluators/types";
export type { TaskType } from "./tasks/types";

// Built-in plug-ins
export { mockDriver } from "./drivers/mock";
export { claudeAgentSdkDriver } from "./drivers/claude-agent-sdk";
export { grokDriver } from "./drivers/grok";
export { acpDriver } from "./drivers/acp";
export { codexDriver } from "./drivers/codex";
export { githubCopilotDriver } from "./drivers/github-copilot";
export { opencodeDriver } from "./drivers/opencode";
export { antigravityDriver } from "./drivers/antigravity";
export { cursorDriver } from "./drivers/cursor";
export { commandEvaluator } from "./evaluators/command";
export { experimentEvaluator } from "./evaluators/experiment";
export {
  functionTask,
  apiTask,
  webappTask,
  experimentTask,
  genericTask,
  builtinTaskTypes,
} from "./tasks/builtin";
export { createTaskType, standardEvaluators, languageCommands } from "./tasks/base";

// Registries
export { Registry } from "./core/registry";
export {
  createDefaultRegistries,
  createDriverRegistry,
  createEvaluatorRegistry,
  createTaskRegistry,
  createObserverRegistry,
} from "./registry";

// Infra
export { createLogger, silentLogger } from "./core/logger";
export type { Logger, LogLevel } from "./core/logger";
export { preflightOk, preflightFail, mergePreflight } from "./core/preflight";
export type { PreflightResult } from "./core/preflight";
export { runCommand } from "./core/exec";
export {
  isGitRepo,
  isIgnored,
  changeDetectionAvailable,
  snapshotTree,
  diffTrees,
  diffPatch,
  snapshotContent,
  diffContent,
  DEFAULT_MAX_PATCH_CHARS,
  CONTENT_SNAPSHOT_FILE_CAP,
} from "./core/workspace";
export type { TreeDiff, ContentSnapshot } from "./core/workspace";
export { resolveGuardedFiles, isTestLikePath } from "./core/evaluator-guard";
export { applyDriverOverride, validateDriverName } from "./core/driver-override";
export { unknownOptionKeys, unknownOptionWarnings } from "./drivers/options";
export {
  STRUCTURED_FEEDBACK_MARKER,
  augmentPromptWithStructuredFeedback,
  structuredFeedbackPayload,
  emitStructuredFeedbackEvents,
  applyStructuredFileFixes,
} from "./drivers/structured-feedback";
export type { StructuredFeedbackPayload } from "./drivers/structured-feedback";
export { buildDriverPrompt, foldPrompt } from "./drivers/cli";
export {
  initTarget,
  listTargetTemplates,
  resolveTargetTemplate,
} from "./scaffold/init-target";
export type {
  InitTargetOptions,
  InitTargetResult,
  TargetTemplateMeta,
} from "./scaffold/init-target";

// Generation
export { generateSpec, specToYaml, defaultDriverOptions } from "./generate";
export { verifySpecFile, type VerifyFileOptions, type VerificationResult } from "./verify";
export type { GenerateInput } from "./generate";

// Batch
export {
  batchManifestSchema,
  batchItemSchema,
  parseBatchManifest,
  loadBatchFile,
  validateBatchManifest,
  BatchValidationError,
} from "./batch/manifest";
export type { BatchManifest, BatchItem, LoadedBatch } from "./batch/manifest";
export { runBatch } from "./batch/runner";
export type {
  RunBatchOptions,
  BatchReport,
  BatchItemResult,
  BatchItemStatus,
} from "./batch/runner";

// Promote falsified counterexamples into permanent guarded checks
export {
  loadPromotableReport,
  planPromotion,
  applyPromotion,
  promoteFromReportFile,
  sanitizePromotionSlug,
  rewriteCommand,
  PromotionInputError,
  PromotionConflictError,
  promotableReportSchema,
} from "./promote";
export type {
  PromotableReport,
  PromotableRound,
  PromotableArtifact,
  PromotionPlan,
  PromotionPlanOptions,
  PromotionApplyOptions,
  PromoteOptions,
  PromotionReport,
  PromotionFilePlan,
  PromotionFileReport,
  PromotionEvaluatorPlan,
  PromotionEvaluatorReport,
} from "./promote";

// Observability (Stage-1 trace sink: loop + agent-event stream)
export { createTraceRecorder, runWithTrace, jsonlFileSink, arraySink } from "./observability/recorder";
export type {
  TraceRecord,
  TraceSink,
  TraceRecorder,
  TraceCommon,
  RecorderOptions,
  EvaluationTrace,
} from "./observability/types";

// Observers (the plug-in point: spec-referenceable telemetry consumers)
export type { Observer, ObserverSession, ObserverRunInfo } from "./observers/types";
export { jsonlObserver } from "./observers/jsonl";
export { otlpObserver, toOtlpTracePayload } from "./observers/otlp";
export type { OtlpTracePayload } from "./observers/otlp";

// Lint (Layer 0: static pre-execution checks)
export { lintSpec, lintBatch, lintPath, workspacePreflight, defaultKnownPlugins } from "./lint";
export type { LintResult } from "./lint";
export type { LintFinding, LintSeverity, SpecRule, KnownPlugins } from "./lint/types";

// Check validation (known-good control + explicit faulty fixtures)
export {
  checksManifestSchema,
  checkSpecSchema,
  claimSpecSchema,
  counterexampleSpecSchema,
  parseChecksManifest,
  loadChecksFile,
  loadChecksFromContents,
  validateChecksManifest,
  ChecksManifestError,
  DEFAULT_CHECK_TIMEOUT_MS,
  DEFAULT_REJECT_EXIT_CODES,
} from "./check-validation/manifest";
export type {
  ChecksManifest,
  CheckSpec,
  ClaimSpec,
  CounterexampleSpec,
  LoadedChecks,
} from "./check-validation/manifest";
export {
  runCheckValidation,
  checkValidationExitCode,
  classifyCheckExecution,
  classifyCounterexample,
  classifyClaim,
  classifyOutcome,
  controlPassed,
} from "./check-validation/runner";
export type {
  RunCheckValidationOptions,
  CheckValidationReport,
  CheckRunResult,
  CounterexampleReport,
  ClaimReport,
  CheckRunStatus,
  CounterexampleStatus,
  ClaimStatus,
  CheckValidationOutcome,
} from "./check-validation/runner";
export { bindManifestChecks, unmappedEvaluatorsWarning } from "./check-validation/bind";
export type { CheckBindingResult } from "./check-validation/bind";
export {
  captureCheckValidationInputs,
  verifyCheckValidationInputs,
  publicCheckValidationInputs,
  readBoundedFile,
  DEFAULT_INVENTORY_LIMITS,
} from "./check-validation/inventory";
export type {
  CheckValidationInventory,
  InventoryLimits,
  InventoryCaptureResult,
  InventoryVerifyResult,
  BoundedReadResult,
} from "./check-validation/inventory";

export { prepare, type PreparationInput, type PreparationOptions, type PreparationReport } from "./prepare/orchestrate";
