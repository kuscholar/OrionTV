import React, { useRef, useEffect } from "react";
import { View, Text, StyleSheet, Pressable, TVFocusGuideView } from "react-native";
import { Pause, Play, SkipForward, List, Tv, ArrowDownToDot, ArrowUpFromDot, Gauge, RotateCcw } from "lucide-react-native";
import { ThemedText } from "@/components/ThemedText";
import { MediaButton } from "@/components/MediaButton";

import usePlayerStore from "@/stores/playerStore";
import useDetailStore from "@/stores/detailStore";
import { useSources } from "@/stores/sourceStore";

interface PlayerControlsProps {
  showControls: boolean;
  setShowControls: (show: boolean) => void;
}

export const PlayerControls: React.FC<PlayerControlsProps> = ({ showControls, setShowControls }) => {
  const {
    currentEpisodeIndex,
    episodes,
    status,
    isLoading,
    isSeeking,
    seekPosition,
    progressPosition,
    scrubPositionMillis,
    scrubCommitting,
    setTimelineFocused,
    showEpisodeModal,
    showSourceModal,
    showSpeedModal,
    playbackRate,
    togglePlayPause,
    restartPlayback,
    playEpisode,
    setShowEpisodeModal,
    setShowSourceModal,
    setShowSpeedModal,
    setIntroEndTime,
    setOutroStartTime,
    introEndTime,
    outroStartTime,
  } = usePlayerStore();

  const timeline = useRef<View>(null);
  const paused = !isLoading && !!status?.isLoaded && !status.isPlaying && !status.shouldPlay;
  const modalVisible = showEpisodeModal || showSourceModal || showSpeedModal;
  useEffect(() => {
    if (paused && !modalVisible) timeline.current?.requestTVFocus();
  }, [paused, scrubPositionMillis !== null, modalVisible]);
  const duration = status?.isLoaded ? status.durationMillis || 0 : 0;
  const position = scrubPositionMillis ?? (status?.isLoaded ? status.positionMillis : 0);
  const progress = scrubPositionMillis !== null && duration ? scrubPositionMillis / duration :
    isSeeking ? seekPosition : progressPosition;

  const { detail } = useDetailStore();
  const resources = useSources();

  const videoTitle = detail?.title || "";
  const currentEpisode = episodes[currentEpisodeIndex];
  const currentEpisodeTitle = currentEpisode?.title;
  const currentSource = resources.find((r) => r.source === detail?.source);
  const currentSourceName = currentSource?.source_name;
  const hasNextEpisode = currentEpisodeIndex < (episodes.length || 0) - 1;

  const formatTime = (milliseconds: number) => {
    if (!milliseconds) return "00:00";
    const totalSeconds = Math.floor(milliseconds / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
  };

  const onPlayNextEpisode = () => {
    if (hasNextEpisode) {
      playEpisode(currentEpisodeIndex + 1);
    }
  };

  return (
    <View style={styles.controlsOverlay}>
      <View style={styles.topControls}>
        <Text style={styles.controlTitle}>
          {videoTitle} {currentEpisodeTitle ? `- ${currentEpisodeTitle}` : ""}{" "}
          {currentSourceName ? `(${currentSourceName})` : ""}
        </Text>
      </View>

      <View style={styles.bottomControlsContainer}>
        <TVFocusGuideView trapFocusLeft={paused} trapFocusRight={paused} style={{width: '100%'}}>
          <Pressable
            ref={timeline}
            focusable={paused}
            accessibilityRole="button"
            accessibilityLabel="播放进度，左右滑动定位，按确认继续播放"
            onFocus={() => setTimelineFocused(true)}
            onBlur={() => setTimelineFocused(false)}
            onPress={togglePlayPause}
            style={({focused}: any) => [styles.timeline, focused && styles.timelineFocus]}
          >
            <View style={styles.progressBarContainer}>
              <View style={styles.progressBarBackground} />
              <View style={[styles.progressBarFilled, {width: `${Math.max(0, Math.min(1, progress)) * 100}%`,
                backgroundColor: scrubPositionMillis !== null ? '#ff934f' : '#fff'}]} />
              {paused && <View style={[styles.playhead, {left: `${Math.max(0, Math.min(1, progress)) * 100}%`}]} />}
            </View>
          </Pressable>
        </TVFocusGuideView>
        <ThemedText style={{ color: scrubPositionMillis !== null ? '#ff934f' : 'white', marginTop: 5 }}>
          {`${formatTime(position)} / ${formatTime(duration)}`}
        </ThemedText>
        {paused && <Text style={styles.scrubHint}>
          {scrubCommitting ? '正在跳转…' : '左右滑动触控板定位 · 按确认或播放键继续 · 返回取消'}
        </Text>}

        <View style={styles.bottomControls}>
          <MediaButton onPress={setIntroEndTime} timeLabel={introEndTime ? formatTime(introEndTime) : undefined}>
            <ArrowDownToDot color="white" size={24} />
          </MediaButton>

          <MediaButton accessibilityLabel="播放或暂停" onPress={togglePlayPause} hasTVPreferredFocus={showControls && !paused && !modalVisible}>
            {status?.isLoaded && status.isPlaying ? (
              <Pause color="white" size={24} />
            ) : (
              <Play color="white" size={24} />
            )}
          </MediaButton>

          <MediaButton accessibilityLabel="从头播放" onPress={restartPlayback} disabled={!status?.isLoaded}>
            <RotateCcw color="white" size={24} />
            <Text style={{color: "white", marginLeft: 8}}>从头播放</Text>
          </MediaButton>

          <MediaButton accessibilityLabel="下一集" onPress={onPlayNextEpisode} disabled={!hasNextEpisode}>
            <SkipForward color={hasNextEpisode ? "white" : "#666"} size={24} />
          </MediaButton>

          <MediaButton onPress={setOutroStartTime} timeLabel={outroStartTime ? formatTime(outroStartTime) : undefined}>
            <ArrowUpFromDot color="white" size={24} />
          </MediaButton>

          <MediaButton accessibilityLabel="选集" onPress={() => setShowEpisodeModal(true)}>
            <List color="white" size={24} />
          </MediaButton>

          <MediaButton accessibilityLabel="播放速度" onPress={() => setShowSpeedModal(true)} timeLabel={playbackRate !== 1.0 ? `${playbackRate}x` : undefined}>
            <Gauge color="white" size={24} />
          </MediaButton>

          <MediaButton accessibilityLabel="切换片源" onPress={() => setShowSourceModal(true)}>
            <Tv color="white" size={24} />
          </MediaButton>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  controlsOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.4)",
    justifyContent: "space-between",
    padding: 20,
  },
  topControls: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  controlTitle: {
    color: "white",
    fontSize: 16,
    fontWeight: "bold",
    flex: 1,
    textAlign: "center",
    marginHorizontal: 10,
  },
  bottomControlsContainer: {
    width: "100%",
    alignItems: "center",
  },
  bottomControls: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 10,
    flexWrap: "wrap",
    marginTop: 15,
  },
  timeline: { width: '100%', paddingHorizontal: 12, paddingVertical: 16, borderRadius: 8 },
  timelineFocus: { backgroundColor: 'rgba(255,255,255,0.12)' },
  playhead: { position: 'absolute', width: 18, height: 18, borderRadius: 9, marginLeft: -9, top: -5, backgroundColor: '#ff934f' },
  scrubHint: { color: '#ddd', fontSize: 16, marginTop: 8 },
  progressBarContainer: {
    width: "100%",
    height: 8,
    position: "relative",
    marginTop: 10,
  },
  progressBarBackground: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 8,
    backgroundColor: "rgba(255, 255, 255, 0.3)",
    borderRadius: 4,
  },
  progressBarFilled: {
    position: "absolute",
    left: 0,
    height: 8,
    backgroundColor: "#fff",
    borderRadius: 4,
  },
  progressBarTouchable: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 30,
    top: -10,
    zIndex: 10,
  },
  controlButton: {
    padding: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  topRightContainer: {
    padding: 10,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 44, // Match TouchableOpacity default size for alignment
  },
  resolutionText: {
    color: "white",
    fontSize: 16,
    fontWeight: "bold",
    backgroundColor: "rgba(0,0,0,0.5)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
});
