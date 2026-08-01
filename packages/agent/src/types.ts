import type {
  Receipt,
} from '@rulereplay/core';

export interface RelevantSymbol {
  name: string;
  kind: string;
  file: string;
  line: number;
  endLine: number;
  exported: boolean;
  score: number;
  reasons: readonly string[];
  excerpt?: string;
}

export interface TransactionBoundary {
  kind:
    | 'transaction'
    | 'failpoint'
    | 'side-effect'
    | 'lock';
  label: string;
  file: string;
  line: number;
  symbol?: string;
}

export interface TransactionMap {
  inferred: true;
  files: readonly string[];
  boundaries: readonly TransactionBoundary[];
  failpoints: readonly TransactionBoundary[];
  sideEffects: readonly TransactionBoundary[];
  locks: readonly TransactionBoundary[];
  warnings: readonly string[];
}

export interface AuthorityAgreementGroup {
  authorities: readonly string[];
  observation: unknown;
}

export interface FindingAnalysis {
  groups: readonly AuthorityAgreementGroup[];
  majorityAuthorities: readonly string[];
  divergentAuthorities: readonly string[];
}

export interface RepairPacket {
  directory: string;
  receipt: Receipt;
  relevantSymbols: readonly RelevantSymbol[];
  transactionMap: TransactionMap;
  files: readonly string[];
}

export interface VerificationCommand {
  command: string;
  args?: readonly string[];
  label?: string;
  timeoutMs?: number;
  killGraceMs?: number;
}

export interface VerificationCommandResult {
  command: string;
  args: readonly string[];
  label: string;
  status: 'passed' | 'failed' | 'timed-out';
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  durationMs: number;
  stdout: string;
  stderr: string;
}

export interface MutationAssuranceCheck {
  /**
   * Stable product-language identity used in reports.
   */
  id: string;
  /**
   * The exact law that must detect this mutation.
   */
  lawId: string;
  /**
   * UTF-8 source file relative to the repository.
   */
  file: string;
  /**
   * Exact source text that must occur once in the repaired file.
   */
  find: string;
  /**
   * Behaviour-preserving syntax that introduces the intended defect.
   */
  replace: string;
  /**
   * A focused command that passes before mutation and fails afterward.
   */
  command: VerificationCommand;
  /**
   * Additional output fragments required alongside the law id.
   */
  failureOutputIncludes?: readonly string[];
}

export interface MutationAssuranceCheckResult {
  id: string;
  lawId: string;
  file: string;
  status:
    | 'killed'
    | 'survived'
    | 'inconclusive'
    | 'restoration-failed';
  reason?: string;
  originalHash?: string;
  mutatedHash?: string;
  restored: boolean;
  durationMs: number;
  baseline?: VerificationCommandResult;
  mutation?: VerificationCommandResult;
}

export interface MutationAssurance {
  required: true;
  ok: boolean;
  checks: readonly MutationAssuranceCheckResult[];
  reason?: string;
}

export interface RepairVerification {
  ok: boolean;
  repository: string;
  startedAt: string;
  completedAt: string;
  acceptanceFailures: readonly string[];
  results: readonly VerificationCommandResult[];
  mutationAssurance?: MutationAssurance;
}
