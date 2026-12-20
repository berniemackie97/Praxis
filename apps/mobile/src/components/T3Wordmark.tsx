import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

/** The Praxis mark. The name is upstream's, kept so merges apply cleanly. */
export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 43 / 56.96;
  return (
    <Svg
      accessibilityLabel="Praxis"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="41 37 43 56.96"
    >
      <ThemedPath
        d="M41 37H65A19 19 0 0 1 65 75H52.5V84.2L41 93.96V37ZM52.5 47.5V64.5H65A8.5 8.5 0 0 0 65 47.5H52.5Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
