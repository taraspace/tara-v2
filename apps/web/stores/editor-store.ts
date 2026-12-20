import { create } from "zustand";

/** The code projects open in the Editor app, and the one shown. Not saved: a reload starts with none open. */
type EditorState = {
  open: string[];
  active: string | null;
  /** Project names by id, so the Orbit tab can be called after the project shown. */
  names: Record<string, string>;
  show: (id: string, name?: string) => void;
  close: (id: string) => void;
};

export const useEditorStore = create<EditorState>((set) => ({
  open: [],
  active: null,
  names: {},
  show: (id, name) => set((state) => ({ open: state.open.includes(id) ? state.open : [...state.open, id], active: id, names: name ? { ...state.names, [id]: name } : state.names })),
  close: (id) => set((state) => {
    const open = state.open.filter((each) => each !== id);
    return { open, active: state.active === id ? (open.at(-1) ?? null) : state.active };
  }),
}));
