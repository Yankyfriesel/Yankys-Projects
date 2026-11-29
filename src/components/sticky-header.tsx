"use client";

import { useEffect, useRef } from "react";

/**
 * The page header, pinned to the top of the screen on a computer while the page scrolls under
 * it. Its height is kept in the CSS variable --page-header, so that other parts that stay in
 * place (the receiving panel, the settings menu) sit under it instead of behind it. On a phone
 * the header scrolls away as before, and the variable is 0.
 */
export function StickyHeader({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const header = ref.current;
    if (!header) return;
    const wide = window.matchMedia("(min-width: 64rem)");
    const root = document.documentElement;
    const measure = () =>
      root.style.setProperty("--page-header", wide.matches ? `${header.offsetHeight}px` : "0px");
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(header);
    wide.addEventListener("change", measure);
    return () => {
      watch.disconnect();
      wide.removeEventListener("change", measure);
      root.style.removeProperty("--page-header");
    };
  }, []);
  return (
    <header ref={ref} className={className}>
      {children}
    </header>
  );
}
