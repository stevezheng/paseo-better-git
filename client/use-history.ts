import { useRpc } from "@getpaseo/plugin/client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { type Commit, type Scope, workspaceBodyMatches, workspaceGraph, workspaceSnapshot } from "../shared/git.ts";
import { historyTips } from "../shared/git-topology.ts";
import { getNextHistoryPage, historyWindowSize } from "../shared/history-limits.ts";

export function useHistory(
  hostId: string, workspaceId: string, isGit: boolean, scope: Scope, preview: string | null, path?: string,
) {
  const readSnapshot = useRpc(workspaceSnapshot);
  const readGraph = useRpc(workspaceGraph);
  const graphKey = ["better-git", hostId, workspaceId];
  const snapshotKey = [...graphKey, "snapshot"];
  const snapshotQuery = useQuery({
    queryKey: snapshotKey,
    queryFn: () => readSnapshot({ workspaceId }),
    enabled: isGit,
    refetchOnMount: "always",
    gcTime: 0,
    retry: false,
  });
  const snapshot = snapshotQuery.data;
  const tips = useMemo(() => snapshot ? historyTips(snapshot, scope, preview) : [], [snapshot, scope, preview]);
  const session = JSON.stringify([hostId, workspaceId, scope, preview, path ?? null, tips]);
  const [position, setPosition] = useState({ session, offset: 0 });
  if (position.session !== session) setPosition({ session, offset: 0 });
  const offset = position.session === session ? position.offset : 0;

  const graph = useInfiniteQuery({
    queryKey: [...graphKey, "history", scope, preview, path ?? null, tips, offset],
    enabled: isGit && snapshot !== undefined,
    initialPageParam: offset,
    queryFn: ({ pageParam }) => readGraph({
      workspaceId,
      tips,
      offset: pageParam,
      withBoundary: pageParam === offset,
      ...(path && { path }),
    }),
    getNextPageParam: getNextHistoryPage,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const commits = useMemo(() => graph.data?.pages.flatMap((page) => page.commits) ?? [], [graph.data]);
  const nextWindow = !graph.hasNextPage ? graph.data?.pages.at(-1)?.next ?? null : null;

  return {
    graph,
    snapshot,
    snapshotKey,
    commits,
    offset,
    listKey: `${session}:${offset}`,
    boundary: graph.data?.pages[0]?.boundary,
    error: snapshotQuery.error ?? graph.error,
    isFetching: snapshotQuery.isFetching || graph.isFetching,
    hasOlder: graph.hasNextPage || nextWindow !== null,
    moveNewer: () => setPosition({ session, offset: Math.max(0, offset - historyWindowSize) }),
    loadOlder: () => {
      if (graph.isFetching) return;
      if (nextWindow !== null) setPosition({ session, offset: nextWindow });
      else if (graph.hasNextPage) void graph.fetchNextPage({ cancelRefetch: false });
    },
    refresh: async () => {
      await Promise.all([
        snapshotQuery.refetch(),
        graph.isError && !graph.data ? graph.refetch() : undefined,
      ]);
    },
  };
}

export function useHistoryBodyMatches(hostId: string, workspaceId: string, commits: Commit[], keyword: string) {
  const read = useRpc(workspaceBodyMatches);
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(keyword), 250);
    return () => clearTimeout(timer);
  }, [keyword]);
  const oids = useMemo(() => commits.map(({ oid }) => oid), [commits]);
  const active = Boolean(keyword && oids.length);
  const ready = active && debounced === keyword;
  const query = useQuery({
    queryKey: ["better-git", hostId, workspaceId, "body-matches", ready ? oids : [], ready ? keyword : ""],
    queryFn: () => read({ workspaceId, oids, keyword }),
    enabled: ready,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  return {
    matches: ready ? query.data : undefined,
    pending: active && (!ready || query.isPending),
    error: ready ? query.error : null,
    retry: () => void query.refetch(),
  };
}
