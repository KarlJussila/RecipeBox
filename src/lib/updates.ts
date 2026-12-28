import { useCallback, useEffect, useRef, useState } from "react";
import { api, loadAppInfo } from "./api";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export type UpdateState =
  | { name: "idle" }
  | { name: "checking" }
  | { name: "latest" }
  /** She asked, and GitHub couldn't be reached. */
  | { name: "unchecked" }
  | { name: "ready"; version: string }
  | { name: "installing"; version: string; percent: number }
  /** Ready to run, and waiting for a moment to reopen the app. */
  | { name: "installed"; version: string }
  | { name: "failed"; version: string };

export interface Updates {
  state: UpdateState;
  check: () => void;
  install: () => void;
}

/**
 * Looks for a newer version when the app opens and once a day after that. A check she didn't
 * ask for says nothing when it fails, and is tried again within the hour. Nothing is installed
 * until she clicks Update, and the app reopens only once `idle` says nothing would be lost.
 */
export function useUpdates(idle: boolean): Updates {
  const [state, setState] = useState<UpdateState>({ name: "idle" });
  const current = useRef(state);
  const lastCheck = useRef(0);
  const set = useCallback((next: UpdateState) => {
    current.current = next;
    setState(next);
  }, []);

  const check = useCallback(
    async (asked: boolean) => {
      const before = current.current;
      if (["checking", "installing", "installed"].includes(before.name)) return;
      if (asked) set({ name: "checking" });
      try {
        const version = await api.checkForUpdate();
        lastCheck.current = Date.now();
        // She may have clicked Update while a check of its own was still running.
        if (!asked && current.current !== before) return;
        set(version ? { name: "ready", version } : { name: "latest" });
      } catch (e) {
        console.error("Couldn't check for updates:", e);
        if (asked) set({ name: "unchecked" });
      }
    },
    [set],
  );

  useEffect(() => {
    let timer = 0;
    let gone = false;
    void loadAppInfo().then(({ canUpdate }) => {
      if (!canUpdate || gone) return;
      void check(false);
      timer = window.setInterval(() => {
        if (Date.now() - lastCheck.current >= DAY) void check(false);
      }, HOUR);
    });
    return () => {
      gone = true;
      window.clearInterval(timer);
    };
  }, [check]);

  const install = useCallback(async () => {
    const now = current.current;
    if (now.name !== "ready" && now.name !== "failed") return;
    const { version } = now;
    set({ name: "installing", version, percent: 0 });
    try {
      await api.installUpdate((percent) => {
        if (current.current.name === "installing") set({ name: "installing", version, percent });
      });
      set({ name: "installed", version });
    } catch (e) {
      console.error("Couldn't install the update:", e);
      set({ name: "failed", version });
    }
  }, [set]);

  useEffect(() => {
    if (state.name !== "installed" || !idle) return;
    const { version } = state;
    api.restartIntoUpdate().catch((e) => {
      console.error("Couldn't install the update:", e);
      set({ name: "failed", version });
    });
  }, [state, idle, set]);

  return { state, check: () => void check(true), install: () => void install() };
}
