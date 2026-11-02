import { create } from "zustand";

export type ToastKind = "info" | "success" | "warning" | "error";
export type Toast = { id: number; kind: ToastKind; title: string; message?: string };

let nextId = 1;

type UiState = {
  sidebarOpen: boolean;
  railOpen: boolean;
  toasts: Toast[];
  setSidebarOpen: (open: boolean) => void;
  setRailOpen: (open: boolean) => void;
  pushToast: (t: Omit<Toast, "id">) => void;
  dismissToast: (id: number) => void;
};

export const useUi = create<UiState>((set) => ({
  sidebarOpen: false,
  railOpen: false,
  toasts: [],
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  setRailOpen: (open) => set({ railOpen: open }),
  pushToast: (t) => set((s) => ({ toasts: [...s.toasts.slice(-4), { ...t, id: nextId++ }] })),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
