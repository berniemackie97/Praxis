import { Text } from "nitro-ui-renderer";

import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";

export function BotLinkButton(props: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      layout={{ minHeight: 40, justifyContent: "center", paddingLeft: 8, paddingRight: 8 }}
    >
      <Text fontSize={13} fontWeight="medium" color={theme.primaryText}>
        {props.label}
      </Text>
    </Pressable>
  );
}
