// M44: internal task checklist — agent wajib selesaikan semua item sebelum done diterima.
// Zero-dependency, pure state machine.

export type TaskItemStatus = 'pending' | 'completed';

export interface TaskStateInput {
  id: string;
  description: string;
}

export interface TaskStateItem {
  id: string;
  description: string;
  status: TaskItemStatus;
}

export interface TaskState {
  items: TaskStateItem[];
  markDone(id: string): void;
}

export function createTaskState(items: TaskStateInput[] = []): TaskState {
  const state: TaskStateItem[] = items.map(i => ({ id: i.id, description: i.description, status: 'pending' }));
  return {
    items: state,
    markDone(id: string): void {
      const item = state.find(i => i.id === id);
      if (item) item.status = 'completed';
    },
  };
}

export function allCompleted(state: TaskState | null | undefined): boolean {
  const items = state?.items;
  if (!Array.isArray(items)) return true;
  return items.every(i => i.status === 'completed');
}
