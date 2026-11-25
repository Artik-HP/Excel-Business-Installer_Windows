import { createContext, useContext } from "react";
import type { helpLabels, HelpId, HelpPreferences } from "./guidance-data";

export type Guidance = {
  preferences: HelpPreferences;
  update: (patch: Partial<HelpPreferences>) => void;
  labels: typeof helpLabels.ru;
  lang: "ru" | "uk" | "en";
  topic: (id: HelpId, source?: HTMLElement) => void;
  start: (index?: number) => void;
};

export const HelpContext = createContext<Guidance | null>(null);
export const useGuidance = () => useContext(HelpContext);
