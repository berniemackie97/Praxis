import type { ReactNode } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { NativeScrollView } from "../../native/NativeScrollViewMarker";

/** A bot sheet's content over the actions that stay in reach while it scrolls. */
export function BotSheetBody(props: { readonly children: ReactNode; readonly footer: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-1">
      <NativeScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-3 pb-5"
      >
        {props.children}
      </NativeScrollView>
      <View
        className="gap-1 border-t border-border-subtle px-5 pt-3"
        style={{ paddingBottom: Math.max(insets.bottom, 12) }}
      >
        {props.footer}
      </View>
    </View>
  );
}
