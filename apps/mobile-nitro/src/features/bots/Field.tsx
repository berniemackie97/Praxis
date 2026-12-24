import { Text, View } from "nitro-ui-renderer";
import type { ReactNode } from "react";

import { useTheme } from "../../ui/theme.ts";

export function Field(props: {
  readonly label: string;
  readonly value?: string;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View layout={{ gap: 8 }}>
      <View layout={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
        <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
          {props.label}
        </Text>
        {props.value === undefined ? null : (
          <Text fontSize={14} color={theme.muted} numberOfLines={1} layout={{ flexShrink: 1 }}>
            {props.value}
          </Text>
        )}
      </View>
      {props.children}
    </View>
  );
}
