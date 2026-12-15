/** Shared props for the four dashboard views (type-only, no cycles). */
import type { ShellView } from "../Shell";
import type { DialogRequest } from "../DetailDialog";
import type { ShellData } from "../data";

export interface ViewProps {
  data: ShellData;
  /** the topbar search field, already lowercased by the view if needed */
  query: string;
  onOpen: (req: DialogRequest) => void;
  goto: (view: ShellView) => void;
  enterWorkspace: (focus?: { match?: number; map?: string }) => void;
}
