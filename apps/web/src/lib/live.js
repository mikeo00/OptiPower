import { useCallback, useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { apiRequest } from './api.js';

let socket;
let users = 0;
let retry;

function openSocket() {
  const opened = io({ withCredentials: true, reconnectionDelay: 1500 });
  // The server refuses an expired session and socket.io then gives up, so renew the session and try again.
  opened.on('connect_error', () => {
    if (opened.active) return;
    globalThis.clearTimeout(retry);
    retry = globalThis.setTimeout(() => {
      apiRequest('/auth/me').catch(() => {}).finally(() => { if (socket === opened) opened.connect(); });
    }, 15_000);
  });
  return opened;
}

/** Listens on the one connection shared by the whole app. `handlers` maps event names to functions. */
export function useSocketEvents(handlers) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    socket ??= openSocket();
    users += 1;
    const current = socket;
    const listeners = Object.keys(latest.current).map((name) => [name, (payload) => latest.current[name]?.(payload)]);
    listeners.forEach(([name, listener]) => current.on(name, listener));
    if (current.connected) latest.current.connect?.();
    return () => {
      listeners.forEach(([name, listener]) => current.off(name, listener));
      users -= 1;
      if (users === 0) { globalThis.clearTimeout(retry); current.disconnect(); socket = undefined; }
    };
  }, []);
}

/** Repeats `callback`, but not while the tab is hidden; catches up when the tab is shown again. */
export function usePolling(callback, intervalMs) {
  const latest = useRef(callback);
  latest.current = callback;
  useEffect(() => {
    let lastRun = Date.now();
    const run = () => {
      if (document.hidden || Date.now() - lastRun < intervalMs - 1000) return;
      lastRun = Date.now();
      latest.current();
    };
    const timer = globalThis.setInterval(run, intervalMs);
    document.addEventListener('visibilitychange', run);
    return () => { globalThis.clearInterval(timer); document.removeEventListener('visibilitychange', run); };
  }, [intervalMs]);
}

/** Marks the start of a load. The returned check turns false once a newer load starts, so slow old answers are dropped. */
export function useLatestLoad() {
  const turn = useRef(0);
  return useCallback(() => {
    turn.current += 1;
    const mine = turn.current;
    return () => mine === turn.current;
  }, []);
}
