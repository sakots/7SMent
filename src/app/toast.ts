export interface Toast {
  id: number;
  message: string;
  error: boolean;
}

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

export function toast(message: string, error = false): void {
  const id = nextId++;
  toasts = [...toasts, { id, message, error }];
  emit();
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    emit();
  }, error ? 6000 : 3000);
}

export const toastStore = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  get: (): Toast[] => toasts,
};
