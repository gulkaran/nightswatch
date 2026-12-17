import type { FindingsFilterState } from "@/lib/findings-filter";
import { type Dispatch, type SetStateAction, createContext, useContext } from "react";

export const FindingsFilterContext = createContext<
  [FindingsFilterState, Dispatch<SetStateAction<FindingsFilterState>>] | null
>(null);

export function useFindingsFilter() {
  const state = useContext(FindingsFilterContext);
  if (!state) throw new Error("Recent Findings requires the signed-in app shell");
  return state;
}
