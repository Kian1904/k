// Written by K'
// Core execution boundary for memory (remember) actions.
import { saveDecision } from '../../db.ts';

export interface ExecuteRememberDeps {
  saveDecision?: (input: { key: string; value: string; context?: string }) => unknown;
}

export interface RememberResult {
  key: string;
  value: string;
}

export function executeRemember(key: string, value: string, context: string | undefined, deps: ExecuteRememberDeps = {}): RememberResult {
  const save = deps.saveDecision || saveDecision;
  save({ key, value, context });
  return { key, value };
}
