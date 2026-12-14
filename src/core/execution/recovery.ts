// Written by K'
// Core execution boundary for recovery policy (bash error handling).
import { decideRecovery, buildRecoveryHint, type RecoveryDecision, type RecoveryInput } from '../../optional/recovery.js';

export interface ExecuteRecoveryDeps {
  decideRecovery?: (input: RecoveryInput) => RecoveryDecision;
  buildRecoveryHint?: (input: RecoveryInput) => string;
}

export function decideBashRecovery(input: RecoveryInput, deps: ExecuteRecoveryDeps = {}): RecoveryDecision {
  return (deps.decideRecovery || decideRecovery)(input);
}

export function recoveryHint(input: RecoveryInput, deps: ExecuteRecoveryDeps = {}): string {
  return (deps.buildRecoveryHint || buildRecoveryHint)(input);
}
