"use client";

import type { ReactNode } from "react";
import { motion } from "motion/react";
import { transition, useShouldReduceMotion } from "@animate-ui/react/utils/motion";

interface ScrollRevealProps {
  children: ReactNode;
  className?: string;
  delay?: number;
  y?: number;
}

export function ScrollReveal({
  children,
  className,
  delay = 0,
  y = 18,
}: ScrollRevealProps) {
  const reduce = useShouldReduceMotion();

  return (
    <motion.div
      initial={{
        opacity: 0,
        y: reduce ? 0 : y,
        filter: "blur(6px)",
      }}
      whileInView={{
        opacity: 1,
        y: 0,
        filter: "blur(0px)",
      }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{
        ...transition.reveal,
        duration: reduce ? 0.2 : 0.45,
        delay: reduce ? 0 : delay,
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
