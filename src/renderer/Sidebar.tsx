/**
 * Sidebar.tsx — panel kanan desktop (M68 tahap-3, WS-2).
 *
 * Ala ngodeai.net TUI: blok stat ringkas ber-label uppercase kecil.
 * Hanya dirender di terminal lebar (≥100 kolom) — di mobile tidak ada.
 * Semua seksi opsional: data belum ada = seksi skip (bukan placeholder).
 */
import React from 'react';
import { Box, Text } from 'ink';

export interface SidebarState {
  tasks?: Array<{ label: string; done: boolean; current?: boolean }>;
  session?: Record<string, string>;   // key-value
  git?: { branch?: string; rev?: string };
  model?: string;
  evolve?: { queue: number; lastAt?: string };
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text color="gray" bold>— {title.toUpperCase()}</Text>
      {children}
    </Box>
  );
}

export function Sidebar({ state, width }: { state: SidebarState; width: number }): React.ReactElement {
  return (
    <Box flexDirection="column" width={width} paddingX={1} borderStyle="round" borderColor="gray">
      {state.tasks && state.tasks.length > 0 && (
        <Section title="tasks">
          {state.tasks.map((t, i) => (
            <Text key={i} color={t.done ? 'green' : t.current ? 'cyan' : 'gray'}>
              {t.done ? '✓ ' : t.current ? '▸ ' : '· '}
              {t.label}
            </Text>
          ))}
        </Section>
      )}

      {state.session && Object.keys(state.session).length > 0 && (
        <Section title="session">
          {Object.entries(state.session).map(([k, v]) => (
            <Text key={k}>
              <Text color="gray">{k}: </Text>
              <Text color="green">{v}</Text>
            </Text>
          ))}
        </Section>
      )}

      {state.git?.branch && (
        <Section title="git">
          <Text>
            <Text color="blue">⎇ </Text>
            <Text color="green">{state.git.branch}</Text>
            {state.git.rev && <Text color="gray"> · {state.git.rev}</Text>}
          </Text>
        </Section>
      )}

      {state.model && (
        <Section title="model">
          <Text color="green">{state.model}</Text>
        </Section>
      )}

      {state.evolve && (
        <Section title="evolve">
          <Text>
            <Text color="gray">queue: </Text>
            <Text color={state.evolve.queue > 0 ? 'yellow' : 'green'}>{state.evolve.queue} pending</Text>
            {state.evolve.lastAt && <Text color="gray"> · last {state.evolve.lastAt}</Text>}
          </Text>
        </Section>
      )}
    </Box>
  );
}
