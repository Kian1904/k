// Written by K'
// Core execution boundary for shell actions.
//
// Glue tipis: satu panggilan ke `runCommand`, dengan titik injection buat test.
// Tipe hasil memakai `CommandResult` dari bash.ts (bukan `unknown`) supaya
// pemanggil — terutama run-task.ts — tidak perlu narrowing manual.
import { runCommand, type CommandResult } from '../../bash.ts';

/** Deps injection: test boleh mengirim versi tiruan `runCommand`. */
export interface ExecuteBashDeps {
  runCommand?: (command: string) => Promise<CommandResult>;
}

export async function executeBash(command: string, deps: ExecuteBashDeps = {}): Promise<CommandResult> {
  return (deps.runCommand || runCommand)(command);
}
