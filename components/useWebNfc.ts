"use client";
import { useSyncExternalStore } from "react";
import { supportsWebNfc } from "@/lib/web-nfc";

const noSubscribe = () => () => {};
/** True only in a browser that can read NFC itself (Chrome on Android). False on the server, so the first render matches. */
export const useWebNfc = (): boolean => useSyncExternalStore(noSubscribe, supportsWebNfc, () => false);
