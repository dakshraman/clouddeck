import React from "react";
import { Composition } from "remotion";
import { CloudDeckPromo } from "./CloudDeckPromo";

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="CloudDeckPromo"
      component={CloudDeckPromo}
      durationInFrames={1650}
      fps={30}
      width={1080}
      height={1920}
    />
  );
};
