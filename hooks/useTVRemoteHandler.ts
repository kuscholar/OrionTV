import { useEffect, useRef, useCallback } from "react";
import { Dimensions, Platform, TVEventControl, useTVEventHandler, HWEvent } from "react-native";
import { useFocusEffect } from "expo-router";
import usePlayerStore from "@/stores/playerStore";

const SEEK_STEP = 20_000;
const SCRUB_STEP = 10_000;
const CONTROLS_TIMEOUT = 5000;
const isPaused = (status: ReturnType<typeof usePlayerStore.getState>["status"]) =>
  !!status?.isLoaded && !status.isPlaying && !status.shouldPlay;

export const useTVRemoteHandler = (enabled = true) => {
  const { showControls, status, isLoading, showEpisodeModal, showSourceModal, showSpeedModal } = usePlayerStore();
  const paused = !isLoading && isPaused(status);
  const modalVisible = showEpisodeModal || showSourceModal || showSpeedModal;
  const active = useRef(false);
  const controlsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fastForwardInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const gesture = useRef<{ x: number; y: number; position: number; horizontal: boolean } | null>(null);
  const appleTV = Platform.isTV && Platform.OS === "ios";

  const clearTimers = useCallback(() => {
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    if (fastForwardInterval.current) clearInterval(fastForwardInterval.current);
    controlsTimer.current = null;
    fastForwardInterval.current = null;
  }, []);

  const resetTimer = useCallback(() => {
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    controlsTimer.current = null;
    const state = usePlayerStore.getState();
    if (!active.current || isPaused(state.status) || state.scrubPositionMillis !== null ||
        state.showEpisodeModal || state.showSourceModal || state.showSpeedModal) return;
    controlsTimer.current = setTimeout(() => {
      const latest = usePlayerStore.getState();
      if (active.current && !isPaused(latest.status) && latest.scrubPositionMillis === null &&
          !latest.showEpisodeModal && !latest.showSourceModal && !latest.showSpeedModal) {
        latest.setShowControls(false);
      }
    }, CONTROLS_TIMEOUT);
  }, []);

  // Only the focused player screen can own this global native recognizer.
  useFocusEffect(useCallback(() => {
    active.current = enabled;
    if (enabled && paused && !modalVisible) {
      usePlayerStore.getState().setShowControls(true);
      if (appleTV) TVEventControl.enableTVPanGesture();
    }
    return () => {
      active.current = false;
      if (appleTV) TVEventControl.disableTVPanGesture();
      gesture.current = null;
      clearTimers();
      usePlayerStore.getState().cancelScrub();
      usePlayerStore.getState().setTimelineFocused(false);
    };
  }, [enabled, paused, modalVisible, appleTV, clearTimers]));

  useEffect(() => {
    resetTimer();
    return () => {
      if (controlsTimer.current) clearTimeout(controlsTimer.current);
    };
  }, [showControls, paused, modalVisible, resetTimer]);

  useTVEventHandler(useCallback((event: HWEvent) => {
    if (!enabled || !active.current) return;
    const state = usePlayerStore.getState();
    if (state.showEpisodeModal || state.showSourceModal || state.showSpeedModal) return;
    const pausedNow = !state.isLoading && isPaused(state.status);

    if (event.eventType === "pan") {
      if (!appleTV || !pausedNow || state.scrubCommitting || !state.status?.isLoaded ||
          !state.status.durationMillis || !event.body) return;
      const body = event.body;
      const phase = String(body.state);
      if (phase === "Began") {
        gesture.current = { x: body.x, y: body.y,
          position: state.scrubPositionMillis ?? state.status.positionMillis, horizontal: false };
        return;
      }
      if (phase === "Cancelled" || phase === "Failed") {
        gesture.current = null;
        state.cancelScrub();
        return;
      }
      const origin = gesture.current;
      if (!origin) return;
      const dx = body.x - origin.x, dy = body.y - origin.y;
      // Ignore taps and vertical navigation. Native translation is cumulative
      // within a gesture; using its origin avoids adding the same delta twice.
      if (Math.abs(dx) >= 8 && Math.abs(dx) > Math.abs(dy) * 1.2) origin.horizontal = true;
      if (origin.horizontal) {
        state.previewScrub(origin.position + dx / Math.max(1, Dimensions.get("window").width) * state.status.durationMillis);
      }
      if (phase === "Ended") gesture.current = null;
      return;
    }

    // PlayScreen's BackHandler owns Menu, so one press cancels preview
    // without a second listener also hiding controls or leaving the player.
    if (event.eventType === "menu") return;
    if ((event.eventType === "longLeft" || event.eventType === "longRight") && event.eventKeyAction === 1) {
      if (fastForwardInterval.current) clearInterval(fastForwardInterval.current);
      fastForwardInterval.current = null;
      return;
    }
    resetTimer();
    if (event.eventType === "playPause") {
      if (event.eventKeyAction !== 0) state.togglePlayPause();
      return;
    }
    // Timeline precision keys stay separate from navigation among the buttons.
    if (pausedNow && state.timelineFocused && (event.eventType === "left" || event.eventType === "right")) {
      if (event.eventKeyAction !== 0 && state.status?.isLoaded) {
        state.previewScrub((state.scrubPositionMillis ?? state.status.positionMillis) +
          (event.eventType === "right" ? SCRUB_STEP : -SCRUB_STEP));
      }
      return;
    }
    // The focused Pressable handles confirmation exactly once (including seek).
    if (state.showControls) return;
    switch (event.eventType) {
      case "select":
      case "down":
        state.setShowControls(true);
        break;
      case "left":
      case "right":
        if (event.eventKeyAction !== 0) state.seek(event.eventType === "right" ? SEEK_STEP : -SEEK_STEP);
        break;
      case "longLeft":
      case "longRight":
        if (!fastForwardInterval.current && event.eventKeyAction === 0) {
          fastForwardInterval.current = setInterval(() => {
            if (active.current) usePlayerStore.getState().seek(event.eventType === "longRight" ? SEEK_STEP : -SEEK_STEP);
          }, 200);
        }
        break;
    }
  }, [enabled, appleTV, resetTimer]));

  const onScreenPress = () => {
    const state = usePlayerStore.getState();
    state.setShowControls(!state.showControls);
    resetTimer();
  };
  return { onScreenPress };
};
