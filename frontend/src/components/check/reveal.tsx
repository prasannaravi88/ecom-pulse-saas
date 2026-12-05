"use client";

import { motion } from "framer-motion";
import type { ReactNode } from "react";

/** Small fade and 6px rise on mount. Respects reduced motion via MotionConfig in the shell. */
export function Reveal({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  return (
    <motion.div
      className={className}
      data-reveal
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: "easeOut", delay }}
    >
      {children}
    </motion.div>
  );
}
