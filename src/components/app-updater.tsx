"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

const TRIED_KEY = "app-update-tried";

/** Installed on a phone or tablet. Computers are left alone: a reload would drop the scale. */
function isInstalledOnPhone(): boolean {
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone && window.matchMedia("(pointer: coarse)").matches;
}

/** Reloads once per version, so a server that keeps answering differently can never cause a loop. */
function reloadOnce(version: string): void {
  try {
    if (sessionStorage.getItem(TRIED_KEY) === version) return;
    sessionStorage.setItem(TRIED_KEY, version);
  } catch {
    return;
  }
  window.location.reload();
}

/**
 * Keeps the installed phone app on the newest version. When the person comes back to the app and
 * a new version is live, the page reloads. If they are in the middle of something (typed text or
 * an open window), it waits and reloads when they next move to another screen.
 */
export function AppUpdater() {
  const pathname = usePathname();
  const waitingFor = useRef<string | null>(null);

  useEffect(() => {
    if (waitingFor.current) reloadOnce(waitingFor.current);
  }, [pathname]);

  useEffect(() => {
    if (!isInstalledOnPhone()) return;
    const typedIn = new Set<HTMLInputElement | HTMLTextAreaElement>();

    const onInput = (event: Event) => {
      const field = event.target;
      if (field instanceof HTMLTextAreaElement) typedIn.add(field);
      else if (field instanceof HTMLInputElement && !["checkbox", "radio"].includes(field.type)) {
        typedIn.add(field);
      }
    };
    const isBusy = () =>
      [...typedIn].some((field) => field.isConnected && field.value !== "") ||
      document.querySelector("[role=dialog],[role=alertdialog]") !== null;

    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch("/api/version", { cache: "no-store" });
        if (!response.ok) return;
        const { version } = (await response.json()) as { version?: string };
        if (!version || version === process.env.APP_VERSION) return;
        waitingFor.current = version;
        if (!isBusy()) reloadOnce(version);
      } catch {
        // No connection right now: the next return to the app checks again.
      }
    };
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) void check();
    };
    const onVisibility = () => void check();

    document.addEventListener("input", onInput, true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onShow);
    return () => {
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);

  return null;
}
