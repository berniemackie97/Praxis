import { Pressable } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

export function BotLinkButton(props: {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      hitSlop={{ top: 4, bottom: 4 }}
      className="min-h-9 justify-center px-2 active:opacity-60"
      onPress={props.onPress}
    >
      <Text className="font-t3-medium text-xs text-primary-text">{props.label}</Text>
    </Pressable>
  );
}
