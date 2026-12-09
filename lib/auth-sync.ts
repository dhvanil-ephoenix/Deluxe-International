"use client";

export type AuthSyncEvent = "login" | "logout";

const AUTH_SYNC_CHANNEL = "deluxe-auth-sync";

export function publishAuthSyncEvent(type: AuthSyncEvent) {
  if (typeof BroadcastChannel === "undefined") return;

  const channel = new BroadcastChannel(AUTH_SYNC_CHANNEL);
  channel.postMessage({ type });
  channel.close();
}

export function subscribeToAuthSyncEvents(
  listener: (type: AuthSyncEvent) => void
) {
  if (typeof BroadcastChannel === "undefined") return () => {};

  const channel = new BroadcastChannel(AUTH_SYNC_CHANNEL);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    if (
      event.data &&
      typeof event.data === "object" &&
      "type" in event.data &&
      (event.data.type === "login" || event.data.type === "logout")
    ) {
      listener(event.data.type);
    }
  };

  return () => channel.close();
}
