"use client";

import { createContext, useContext, useMemo } from "react";
import { unitsFor, type MoneyMode, type Units } from "@/lib/units";

const Ctx = createContext<MoneyMode>("money");

/** Puts the club's money mode where client components can read it. */
export function UnitsProvider({ mode, children }: { mode: MoneyMode; children: React.ReactNode }) {
  return <Ctx.Provider value={mode}>{children}</Ctx.Provider>;
}

export function useUnits(): Units {
  const mode = useContext(Ctx);
  return useMemo(() => unitsFor(mode), [mode]);
}
