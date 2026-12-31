"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { io, Socket } from "socket.io-client";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { API_BASE_URL } from "@/lib/api";

export const REALTIME_DOM_EVENT = "propertystack:realtime";

export interface RealtimeEventData {
  type?: string;
  title?: string;
  message?: string;
  workspaceId?: string;
  [key: string]: unknown;
}

export interface RealtimeDomEventDetail {
  type: string;
  data?: RealtimeEventData;
}

interface RealtimeContextType {
  socket: Socket | null;
  isConnected: boolean;
  joinWorkspace: (workspaceId: string) => void;
  leaveWorkspace: (workspaceId: string) => void;
  scheduleInvalidation: (keys: ReadonlyArray<string>) => void;
}

const INVALIDATION_COALESCE_MS = 250;

const RealtimeContext = createContext<RealtimeContextType>({
  socket: null,
  isConnected: false,
  joinWorkspace: () => {},
  leaveWorkspace: () => {},
  scheduleInvalidation: () => {},
});

export const useRealtime = (): RealtimeContextType =>
  useContext(RealtimeContext);

const EVENT_QUERY_KEY_MAP: Record<string, ReadonlyArray<string>> = {
  WORKSPACE_UPDATED: [
    "workspaces",
    "upgrade-requests",
    "workspace-stats",
    "dashboard-stats",
    "properties",
    "tenants",
    "owners",
    "expiry-pipeline",
    "renewals",
    "super-admin-workspaces",
    "super-admin-stats",
    "super-admin-users",
  ],
  UPGRADE_REQUEST_UPDATED: [
    "workspaces",
    "upgrade-requests",
    "workspace-stats",
    "dashboard-stats",
    "notifications",
    "super-admin-upgrade-requests",
    "super-admin-workspaces",
    "super-admin-stats",
  ],
  NOTIFICATION_CREATED: [
    "notifications",
    "workspace-stats",
    "dashboard-stats",
  ],
  PROPERTY_CREATED: [
    "properties",
    "timeline",
    "owners",
    "dashboard-stats",
    "workspace-stats",
    "super-admin-stats",
    "super-admin-workspaces",
  ],
  PROPERTY_UPDATED: [
    "properties",
    "timeline",
    "owners",
    "dashboard-stats",
    "workspace-stats",
  ],
  PROPERTY_DELETED: [
    "properties",
    "timeline",
    "owners",
    "dashboard-stats",
    "workspace-stats",
    "super-admin-stats",
    "super-admin-workspaces",
  ],
  TENANT_CREATED: [
    "tenants",
    "tenant",
    "properties",
    "timeline",
    "payments",
    "overdue-payments",
    "dashboard-stats",
    "workspace-stats",
    "super-admin-stats",
    "super-admin-workspaces",
  ],
  TENANT_UPDATED: [
    "tenants",
    "tenant",
    "properties",
    "timeline",
    "dashboard-stats",
  ],
  TENANT_DELETED: [
    "tenants",
    "tenant",
    "properties",
    "timeline",
    "payments",
    "overdue-payments",
    "dashboard-stats",
    "workspace-stats",
    "expiry-pipeline",
    "renewals",
    "super-admin-stats",
    "super-admin-workspaces",
  ],
  LEASE_UPDATED: [
    "tenants",
    "tenant",
    "renewals",
    "expiry-pipeline",
    "properties",
    "timeline",
    "payments",
    "overdue-payments",
    "dashboard-stats",
    "workspace-stats",
    "super-admin-legal-lease-requests",
    "super-admin-stats",
  ],
  LEASE_RENEWED: [
    "tenants",
    "tenant",
    "renewals",
    "expiry-pipeline",
    "properties",
    "timeline",
    "payments",
    "dashboard-stats",
    "workspace-stats",
  ],
  LEASE_RENEWAL_OFFER: [
    "tenants",
    "tenant",
    "renewals",
    "expiry-pipeline",
    "workspace-stats",
    "dashboard-stats",
    "notifications",
  ],
  LEASE_RENEWAL_REJECTED: [
    "tenants",
    "tenant",
    "renewals",
    "expiry-pipeline",
    "workspace-stats",
    "dashboard-stats",
  ],
  LEASE_RENEWAL_APPROVAL_NEEDED: [
    "tenants",
    "tenant",
    "renewals",
    "expiry-pipeline",
    "workspace-stats",
    "dashboard-stats",
    "notifications",
  ],
  LEASE_RENEWAL_LANDLORD_APPROVED: [
    "tenants",
    "tenant",
    "renewals",
    "expiry-pipeline",
    "workspace-stats",
    "dashboard-stats",
    "notifications",
  ],
  LEASE_RENEWAL_LANDLORD_REJECTED: [
    "tenants",
    "tenant",
    "renewals",
    "expiry-pipeline",
    "workspace-stats",
    "dashboard-stats",
    "notifications",
  ],
  LEGAL_LEASE_UPDATED: [
    "tenants",
    "tenant",
    "super-admin-legal-lease-requests",
    "super-admin-stats",
  ],
  OWNER_UPDATED: [
    "owners",
    "bank-change-requests",
    "workspace-bank",
    "properties",
    "payments",
    "super-admin-manager-hierarchy",
  ],
  OWNER_DELETED: [
    "owners",
    "properties",
    "workspace-bank",
    "super-admin-manager-hierarchy",
  ],
  BANK_CHANGE_REQUESTED: [
    "bank-change-requests",
    "owners",
    "workspace-bank",
    "notifications",
  ],
  BANK_CHANGE_RESOLVED: [
    "bank-change-requests",
    "owners",
    "workspace-bank",
    "payments",
    "notifications",
  ],
  PAYMENT_SUBMITTED: [
    "payments",
    "overdue-payments",
    "dashboard-stats",
    "workspace-stats",
    "tenants",
    "tenant",
    "notifications",
    "super-admin-payments",
    "super-admin-stats",
  ],
  PAYMENT_UPDATED: [
    "payments",
    "overdue-payments",
    "dashboard-stats",
    "workspace-stats",
    "tenants",
    "tenant",
    "super-admin-payments",
    "super-admin-stats",
  ],
  TENANT_OVERDUE: [
    "overdue-payments",
    "payments",
    "dashboard-stats",
    "workspace-stats",
    "notifications",
  ],
  MAINTENANCE_CREATED: [
    "maintenance",
    "dashboard-stats",
    "workspace-stats",
    "notifications",
  ],
  MAINTENANCE_UPDATED: [
    "maintenance",
    "maintenance-messages",
    "dashboard-stats",
    "workspace-stats",
  ],
  "maintenance-notification": [
    "maintenance",
    "maintenance-messages",
    "notifications",
  ],
  "maintenance-message": ["maintenance-messages", "maintenance"],
  USER_REGISTERED: [
    "super-admin-users",
    "super-admin-stats",
  ],
  USER_UPDATED: [
    "super-admin-users",
    "super-admin-user-profile",
    "super-admin-stats",
  ],
};

function dispatchDomRealtimeEvent(type: string, data?: RealtimeEventData): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<RealtimeDomEventDetail>(REALTIME_DOM_EVENT, {
      detail: { type, data },
    }),
  );
}

export const RealtimeProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const tokenRef = useRef<string | null>(null);
  const workspaceRef = useRef<string | null>(null);
  const hasConnectedOnceRef = useRef(false);
  const lastHiddenAtRef = useRef<number>(0);
  const pendingInvalidationKeysRef = useRef<Set<string>>(new Set());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queryClient = useQueryClient();

  const flushPendingInvalidations = useCallback(() => {
    flushTimerRef.current = null;
    if (pendingInvalidationKeysRef.current.size === 0) return;
    const keysToFlush = Array.from(pendingInvalidationKeysRef.current);
    pendingInvalidationKeysRef.current.clear();
    for (const key of keysToFlush) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  }, [queryClient]);

  const scheduleInvalidation = useCallback(
    (keys: ReadonlyArray<string>) => {
      for (const key of keys) {
        pendingInvalidationKeysRef.current.add(key);
      }
      if (flushTimerRef.current === null) {
        flushTimerRef.current = setTimeout(
          flushPendingInvalidations,
          INVALIDATION_COALESCE_MS,
        );
      }
    },
    [flushPendingInvalidations],
  );

  useEffect(() => {
    let isDisposed = false;
    const pendingInvalidationKeys = pendingInvalidationKeysRef.current;

    const teardownSocket = () => {
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      tokenRef.current = null;
      hasConnectedOnceRef.current = false;
      if (!isDisposed) {
        setIsConnected(false);
        setSocket(null);
      }
    };

    const connectWithToken = (accessToken: string) => {
      if (isDisposed || !accessToken) return;

      // If an active socket already exists, simply refresh its token in-place
      if (socketRef.current) {
        tokenRef.current = accessToken;
        socketRef.current.auth = { token: accessToken };
        if (!socketRef.current.connected) {
          socketRef.current.connect();
        }
        return;
      }

      tokenRef.current = accessToken;
      const s = io(API_BASE_URL, {
        auth: { token: accessToken },
        transports: ["websocket", "polling"],
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 8000,
      });

      s.on("connect", () => {
        if (isDisposed) return;
        setIsConnected(true);

        if (workspaceRef.current) {
          s.emit("join-workspace", workspaceRef.current);
        }

        // If recovering from a network disconnect, silently catch up all active queries & local state
        if (hasConnectedOnceRef.current) {
          void queryClient.invalidateQueries();
          dispatchDomRealtimeEvent("RECONNECTED");
        }
        hasConnectedOnceRef.current = true;
      });

      s.on("disconnect", () => {
        if (isDisposed) return;
        setIsConnected(false);
      });

      s.on("connect_error", (err) => {
        console.warn("[Realtime] Connection error:", err.message);
      });

      // Attach listeners for every mapped domain event
      for (const [eventName, keysToInvalidate] of Object.entries(
        EVENT_QUERY_KEY_MAP,
      )) {
        s.on(eventName, (payload?: RealtimeEventData) => {
          scheduleInvalidation(keysToInvalidate);
          dispatchDomRealtimeEvent(eventName, payload);

          if (eventName === "NOTIFICATION_CREATED" && payload) {
            const notifType = String(payload.type ?? "");
            if (
              notifType.startsWith("UPGRADE_") ||
              notifType.startsWith("SUBSCRIPTION_")
            ) {
              scheduleInvalidation([
                "workspaces",
                "upgrade-requests",
                "properties",
                "tenants",
                "owners",
                "super-admin-workspaces",
                "super-admin-upgrade-requests",
              ]);
              if (notifType === "UPGRADE_APPROVED" && payload.title) {
                toast.success(payload.title, {
                  description: payload.message,
                });
              } else if (notifType === "UPGRADE_REJECTED" && payload.title) {
                toast.error(payload.title, {
                  description: payload.message,
                });
              } else if (payload.title) {
                toast.warning(payload.title, {
                  description: payload.message,
                });
              }
            }
          }
        });
      }

      s.on("WORKSPACE_MEMBER_REMOVED", (data?: RealtimeEventData) => {
        toast.warning(
          data?.message || "Your workspace membership was updated.",
        );
        setTimeout(() => {
          window.location.reload();
        }, 1500);
      });

      socketRef.current = s;
      setSocket(s);
    };

    // 1. Check initial session immediately
    void supabase.auth.getSession().then(({ data }) => {
      const token = data.session?.access_token;
      if (token) {
        connectWithToken(token);
      }
    });

    // 2. React to client-side logins, token refreshes, and logouts without requiring page refresh
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session?.access_token) {
        teardownSocket();
        return;
      }
      connectWithToken(session.access_token);
    });

    // 3. Catch up automatically when returning to a backgrounded browser tab (>15s hidden)
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        lastHiddenAtRef.current = Date.now();
        return;
      }
      if (
        document.visibilityState === "visible" &&
        socketRef.current &&
        lastHiddenAtRef.current > 0 &&
        Date.now() - lastHiddenAtRef.current > 15_000
      ) {
        if (!socketRef.current.connected) {
          socketRef.current.connect();
        }
        void queryClient.invalidateQueries();
        dispatchDomRealtimeEvent("TAB_VISIBLE");
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      isDisposed = true;
      if (flushTimerRef.current !== null) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingInvalidationKeys.clear();
      subscription.unsubscribe();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      teardownSocket();
    };
  }, [scheduleInvalidation, queryClient]);

  const joinWorkspace = useCallback((workspaceId: string) => {
    workspaceRef.current = workspaceId;
    if (socketRef.current?.connected) {
      socketRef.current.emit("join-workspace", workspaceId);
    }
  }, []);

  const leaveWorkspace = useCallback((workspaceId: string) => {
    if (socketRef.current?.connected) {
      socketRef.current.emit("leave-workspace", workspaceId);
    }
    if (workspaceRef.current === workspaceId) {
      workspaceRef.current = null;
    }
  }, []);

  return (
    <RealtimeContext.Provider
      value={{
        socket,
        isConnected,
        joinWorkspace,
        leaveWorkspace,
        scheduleInvalidation,
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
};
