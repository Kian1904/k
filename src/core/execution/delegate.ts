// Written by K'
// Core execution boundary for agent delegation.
import { delegateTask } from '../../optional/delegation.js';

/**
 * Hasil delegasi. Bentuk ini adalah kontrak yang SUDAH dipakai run-task.ts
 * (result.ok / summary / artifacts / changed_files / tests / tests_passed /
 * verified / error). Dinyatakan di sini supaya pemanggil tidak cast.
 */
export interface DelegateResult {
  ok: boolean;
  summary: string;
  artifacts?: unknown[];
  changed_files?: unknown[];
  tests?: unknown[];
  tests_passed?: boolean;
  verified?: boolean;
  error?: string;
}

export interface ExecuteDelegateDeps {
  delegateTask?: (agent: string, task: string, options: unknown) => Promise<DelegateResult>;
}

export async function executeDelegate(
  agent: string,
  task: string,
  options: unknown = {},
  deps: ExecuteDelegateDeps = {},
): Promise<DelegateResult> {
  const fn = (deps.delegateTask || delegateTask) as (a: string, t: string, o: unknown) => Promise<DelegateResult>;
  return fn(agent, task, options);
}
