"use client";

import { motion, type HTMLMotionProps } from "framer-motion";

import { SPRING } from "@/lib/physics";

/** A button that scales to 0.97 while pressed and springs back (docs/ui.md press states). */
export function Pressable({ className, ...props }: HTMLMotionProps<"button">) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.97 }}
      transition={SPRING.press}
      className={`no-callout ${className ?? ""}`}
      {...props}
    />
  );
}
