"use client";

import type { ReactNode } from "react";
import { ReducedMotionConfig } from "@animate-ui/react/utils/motion";

export function MotionProvider({ children }: { children: ReactNode }) {
  return <ReducedMotionConfig>{children}</ReducedMotionConfig>;
}
