import { useSubscription } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { workingTreeWatch } from "../shared/working-tree-watch.ts";

const fallbackMs = 5_000;

export function GitAutoRefresh({ workspaceId, refresh }: {
  workspaceId: string;
  refresh: () => Promise<void>;
}) {
  const [attempt, setAttempt] = useState(0);
  const latestRefresh = useRef(refresh);
  const pending = useRef({ running: false, queued: false });

  useEffect(() => {
    latestRefresh.current = refresh;
  }, [refresh]);

  useEffect(() => {
    const state = pending.current;
    return () => { state.queued = false; };
  }, []);

  const requestRefresh = useCallback(() => {
    const state = pending.current;
    state.queued = true;
    if (state.running) return;
    state.running = true;
    void (async () => {
      try {
        while (state.queued) {
          state.queued = false;
          await latestRefresh.current();
        }
      } finally {
        state.running = false;
      }
    })();
  }, []);

  const { status } = useSubscription(workingTreeWatch, { workspaceId, attempt }, requestRefresh);

  useEffect(() => {
    if (status === "live") return;
    const timer = setInterval(() => {
      requestRefresh();
      if (status !== "connecting") setAttempt((value) => value + 1);
    }, fallbackMs);
    return () => clearInterval(timer);
  }, [requestRefresh, status]);

  return null;
}
