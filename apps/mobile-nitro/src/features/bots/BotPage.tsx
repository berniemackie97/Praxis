import { Text, TextInput, type TextInputRef, View } from "nitro-ui-renderer";
import type { ReactNode, Ref } from "react";

import { useBottomInset } from "../../ui/bottomInsets.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";

/** One view of the bots sheet: what it holds scrolls, and its action stays in reach. */
export function BotPage(props: { readonly children: ReactNode; readonly footer?: ReactNode }) {
  const theme = useTheme();
  const insets = useSafeArea("left", "right");
  const bottomInset = useBottomInset();
  return (
    <ScrollPage
      lazy
      gap={16}
      paddingTop={12}
      paddingBottom={24}
      paddingHorizontal={20}
      background={theme.sheet}
      {...(props.footer == null
        ? {}
        : {
            footer: (
              <View
                layout={{
                  gap: 4,
                  paddingTop: 12,
                  paddingBottom: Math.max(bottomInset, 12),
                  paddingLeft: insets.left + 20,
                  paddingRight: insets.right + 20,
                }}
                style={{ background: theme.sheetSolid }}
              >
                {props.footer}
              </View>
            ),
          })}
    >
      {props.children}
    </ScrollPage>
  );
}

/** Leads back from a view the sheet opened inside itself, whose native title names the first one. */
export function BotBackRow(props: { readonly title: string; readonly onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={props.onPress}
      layout={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 }}
    >
      <Icon name="chevron.left" size={16} color={theme.primaryText} />
      <Text fontSize={18} fontWeight="bold" color={theme.foreground} numberOfLines={1}>
        {props.title}
      </Text>
    </Pressable>
  );
}

export function BotNote(props: { readonly children: string; readonly tone?: "danger" }) {
  const theme = useTheme();
  return (
    <Text
      fontSize={12}
      color={props.tone === "danger" ? theme.danger : theme.muted}
      numberOfLines={0}
    >
      {props.children}
    </Text>
  );
}

/** Outside the component: a new ref function on every render would focus the input again. */
export const focusInput = (input: TextInputRef | null) => {
  input?.focus();
};

const lines = (text: string) => text.split("\n").length;

export function BotTextField(props: {
  readonly defaultValue: string;
  readonly placeholder?: string;
  readonly maxLength: number;
  /** The least height of a field that holds several lines. */
  readonly minHeight?: number;
  readonly inputRef?: Ref<TextInputRef>;
  readonly onChange: (text: string) => void;
  /** Makes Return send instead of adding a new line. */
  readonly onSubmit?: () => void;
}) {
  const theme = useTheme();
  const { maxLength, onSubmit } = props;
  const multiline = props.minHeight !== undefined;
  return (
    <TextInput
      {...(props.inputRef === undefined ? {} : { ref: props.inputRef })}
      multiline={multiline}
      defaultValue={props.defaultValue}
      placeholder={props.placeholder ?? ""}
      onBeforeTextChange={({ text, proposedText }) => {
        const pressedReturn =
          proposedText.length === text.length + 1 && lines(proposedText) > lines(text);
        if (onSubmit === undefined || !pressedReturn) return proposedText.slice(0, maxLength);
        requestAnimationFrame(onSubmit);
        return text;
      }}
      onTextChanged={(change) => props.onChange(change.text)}
      layout={{
        ...(multiline ? { minHeight: props.minHeight } : { height: 48 }),
        paddingLeft: 14,
        paddingRight: 14,
        ...(multiline ? { paddingTop: 12, paddingBottom: 12 } : {}),
        borderWidth: 1,
      }}
      style={{
        background: theme.inputBackground,
        borderColor: theme.inputBorder,
        cornerRadius: 16,
      }}
    />
  );
}
