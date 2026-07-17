"use client";

import { useSyncExternalStore } from "react";

import { STORAGE_KEY } from "@/lib/constants";

const USERNAME_EVENT = "chat:username-change";

function readStoredUsername() {
  if (typeof window === "undefined") {
    return "";
  }

  return window.localStorage.getItem(STORAGE_KEY) ?? "";
}

function notifyUsernameChange() {
  window.dispatchEvent(new Event(USERNAME_EVENT));
}

function subscribe(onStoreChange: () => void) {
  if (typeof window === "undefined") {
    return () => {};
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      onStoreChange();
    }
  };

  window.addEventListener("storage", handleStorage);
  window.addEventListener(USERNAME_EVENT, onStoreChange);

  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(USERNAME_EVENT, onStoreChange);
  };
}

export function useStoredUsername() {
  return useSyncExternalStore(subscribe, readStoredUsername, () => "");
}

export function setStoredUsername(username: string) {
  window.localStorage.setItem(STORAGE_KEY, username);
  notifyUsernameChange();
}

export function ensureStoredUsername(createUsername: () => string) {
  const existingUsername = readStoredUsername();

  if (existingUsername) {
    return existingUsername;
  }

  const username = createUsername();
  setStoredUsername(username);
  return username;
}
