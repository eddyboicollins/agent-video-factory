import React from "react";
import { AbsoluteFill, Audio, Sequence, staticFile } from "remotion";
import { SceneView } from "./SceneView";
import type { VideoSpec } from "./types";

export const GenericVideo: React.FC<{ spec: VideoSpec }> = ({ spec }) => {
  let from = 0;

  return (
    <AbsoluteFill style={{ backgroundColor: spec.theme.bg }}>
      {spec.music ? (
        <Audio
          src={staticFile(spec.music.src)}
          volume={spec.music.volume ?? 0.15}
          loop
        />
      ) : null}
      {spec.scenes.map((scene) => {
        const start = from;
        from += scene.durationInFrames;
        return (
          <Sequence
            key={scene.id}
            name={scene.id}
            from={start}
            durationInFrames={scene.durationInFrames}
          >
            {scene.vo ? <Audio src={staticFile(scene.vo)} /> : null}
            <SceneView scene={scene} spec={spec} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};