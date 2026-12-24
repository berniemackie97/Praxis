import { Pressable } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

export function MoreRow(props: {
  readonly label: string;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: props.open }}
      className="min-h-11 flex-row items-center gap-1.5 active:opacity-60"
      onPress={props.onToggle}
    >
      <SymbolView
        name={props.open ? "chevron.down" : "chevron.right"}
        size={12}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
      <Text className="text-sm text-foreground-muted">{props.label}</Text>
    </Pressable>
  );
}
