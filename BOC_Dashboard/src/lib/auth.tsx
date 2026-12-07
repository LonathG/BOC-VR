"use client";

import { createContext, useContext } from "react";
import type { User } from "./types";

export const UserContext = createContext<User | null>(null);

export function useUser() {
  const u = useContext(UserContext);
  if (!u) throw new Error("useUser outside the signed-in app shell");
  return u;
}
