"use client";

import { useSyncExternalStore } from "react";

type Session = {
  ctx: AudioContext;
  source: MediaStreamAudioSourceNode;
  stream: MediaStream;
};

export type AudioHandle = {
  ctx: AudioContext;
  source: MediaStreamAudioSourceNode;
  release: () => void;
};

type Consumer = { onEnded?: () => void };
type AudioState = { active: boolean; sharers: number };

let session: Session | null = null;
let pending: Promise<Session> | null = null;
const consumers = new Set<Consumer>();
const listeners = new Set<() => void>();
let state: AudioState = { active: false, sharers: 0 };

function publish() {
  state = { active: session !== null, sharers: consumers.size };
  listeners.forEach((listener) => listener());
}

function stopStream(stream: MediaStream) {
  stream.getTracks().forEach((track) => track.stop());
}

function teardown() {
  const current = session;
  session = null;
  if (!current) return;
  stopStream(current.stream);
  void current.ctx.close();
}

async function captureSession(): Promise<Session> {
  const displayStream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
  displayStream.getVideoTracks().forEach((track) => track.stop());
  const audioTrack = displayStream.getAudioTracks()[0];
  if (!audioTrack) {
    stopStream(displayStream);
    throw new Error("No audio shared. Tick 'Share audio' in the picker.");
  }

  const stream = new MediaStream([audioTrack]);
  const ctx = new AudioContext();
  await ctx.resume();
  const source = ctx.createMediaStreamSource(stream);
  audioTrack.addEventListener("ended", () => handleEnded(stream));
  return { ctx, source, stream };
}

// Shared capture ended (user stopped sharing): notify every consumer so it can drop its graph.
function handleEnded(stream: MediaStream) {
  if (session?.stream !== stream) return;
  const ended = [...consumers];
  teardown();
  consumers.clear();
  publish();
  ended.forEach((consumer) => consumer.onEnded?.());
}

function ensureSession(): Promise<Session> {
  if (session) return Promise.resolve(session);
  pending ??= captureSession().then(
    (created) => {
      pending = null;
      // Every consumer released while the picker was open, so nothing should keep this capture alive.
      if (consumers.size === 0) {
        stopStream(created.stream);
        void created.ctx.close();
        throw new Error("Audio capture cancelled");
      }
      session = created;
      publish();
      return created;
    },
    (err: unknown) => {
      pending = null;
      throw err;
    },
  );
  return pending;
}

function releaseConsumer(consumer: Consumer) {
  if (!consumers.delete(consumer)) return;
  if (consumers.size === 0) teardown();
  publish();
}

// Joins the shared system-audio capture, prompting for screen-share only when no capture exists yet.
// onEnded runs if the user stops sharing, so the caller can release its nodes and reset its state.
export async function acquireAudio(onEnded?: () => void): Promise<AudioHandle> {
  const consumer: Consumer = { onEnded };
  consumers.add(consumer);
  publish();
  try {
    const current = await ensureSession();
    if (!consumers.has(consumer)) throw new Error("Audio capture cancelled");
    return {
      ctx: current.ctx,
      source: current.source,
      release: () => releaseConsumer(consumer),
    };
  } catch (err) {
    releaseConsumer(consumer);
    throw err;
  }
}

// AudioWorklet modules register processors by name, so each name is loaded once per context.
const loadedWorklets = new WeakMap<BaseAudioContext, Map<string, Promise<void>>>();

export function loadWorklet(ctx: BaseAudioContext, name: string, source: string): Promise<void> {
  let byName = loadedWorklets.get(ctx);
  if (!byName) {
    byName = new Map();
    loadedWorklets.set(ctx, byName);
  }
  let loaded = byName.get(name);
  if (!loaded) {
    const url = URL.createObjectURL(new Blob([source], { type: "application/javascript" }));
    loaded = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    byName.set(name, loaded);
  }
  return loaded;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => state;

// Gives hooks a shared system-audio stream. Call acquire(onEnded) to join; call the returned release() to leave.
export function useAudio() {
  const { active, sharers } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { active, sharers, acquire: acquireAudio };
}
