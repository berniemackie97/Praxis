import type { ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

export function Field(props: {
  readonly label: string;
  readonly value?: string;
  readonly children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <View className="flex-row justify-between gap-3">
        <Text className="font-t3-medium text-sm text-foreground">{props.label}</Text>
        {props.value === undefined ? null : (
          <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
            {props.value}
          </Text>
        )}
      </View>
      {props.children}
    </View>
  );
}
