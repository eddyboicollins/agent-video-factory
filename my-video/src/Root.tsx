import React from "react";
import { Composition } from "remotion";
import { GenericVideo } from "./engine/GenericVideo";
import { videoSpec } from "./generated/spec";
import type { VideoSpec } from "./engine/types";

const totalFrames = (spec: VideoSpec) =>
  spec.scenes.reduce((sum, scene) => sum + scene.durationInFrames, 0);

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="Video"
      component={GenericVideo}
      defaultProps={{ spec: videoSpec }}
      durationInFrames={totalFrames(videoSpec)}
      fps={videoSpec.fps}
      width={videoSpec.width}
      height={videoSpec.height}
      calculateMetadata={({ props }) => ({
        durationInFrames: totalFrames(props.spec),
        fps: props.spec.fps,
        width: props.spec.width,
        height: props.spec.height,
      })}
    />
  );
};