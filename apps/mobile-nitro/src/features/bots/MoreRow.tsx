import { Text } from "nitro-ui-renderer";

import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

export function MoreRow(props: {
  readonly label: string;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onToggle}
      layout={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 }}
    >
      <Icon name={props.open ? "chevron.down" : "chevron.right"} size={12} color={theme.muted} />
      <Text fontSize={14} color={theme.muted}>
        {props.label}
      </Text>
    </Pressable>
  );
}
