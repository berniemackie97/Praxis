import type { AgentProfileId, AgentProfileSummary } from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable } from "react-native";

import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { ComposerMediaSource } from "../../lib/composerImages";
import { useComposerCamera } from "./ComposerCamera";

const MEDIA_MENU_ACTIONS: MenuAction[] = [
  { id: "camera", title: msg("Take Photo"), image: "camera" },
  { id: "photos", title: msg("Photo Library"), image: "photo" },
];
const FILES_MENU_ACTION: MenuAction = { id: "files", title: msg("Choose Files"), image: "folder" };
const SECRET_MENU_ACTION: MenuAction = { id: "secret", title: msg("Add Secret"), image: "lock" };

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly supportsFiles?: boolean;
  readonly children?: ReactNode;
  readonly onPickMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickFiles?: () => Promise<void>;
  /** Present when the environment can keep a key out of chat. */
  readonly onAddSecret?: () => void;
  readonly bots?: ReadonlyArray<AgentProfileSummary>;
  readonly onAskBot?: (profileId: AgentProfileId, review: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { scale } = useAndroidControlSizing();
  const { camera, captureMedia } = useComposerCamera();
  const label = props.children ? gt`Add image` : gt`Add attachment`;
  const button = props.children ?? (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
      disabled={props.disabled}
    >
      <SymbolView
        name="plus"
        size={Math.round((props.size === "large" ? 26 : 20) * scale)}
        weight="regular"
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    </Pressable>
  );

  const bots = props.onAskBot ? (props.bots ?? []) : [];
  const botMenu = (kind: "ask" | "review", title: string, image: string): MenuAction[] =>
    bots.length === 0
      ? []
      : [
          {
            id: kind,
            title,
            image,
            subactions: bots.map((bot) => ({ id: `${kind}:${bot.id}`, title: bot.name })),
          },
        ];
  const actions = [
    ...MEDIA_MENU_ACTIONS,
    ...(props.supportsFiles && props.onPickFiles ? [FILES_MENU_ACTION] : []),
    ...(props.onAddSecret ? [SECRET_MENU_ACTION] : []),
  ];

  return (
    <>
      {camera}
      {props.disabled ? (
        button
      ) : (
        <Menu
          accessible
          accessibilityLabel={label}
          accessibilityRole="button"
          actions={[
            ...actions.map((action) => ({
              ...action,
              title: m(
                action.id === "camera" && props.supportsFiles
                  ? msg("Take Photo or Video")
                  : action.title,
              ),
            })),
            ...botMenu("ask", gt`Ask a bot`, "text.bubble"),
            ...botMenu("review", gt`Ask for a review`, "checkmark.circle"),
          ]}
          onPressAction={({ nativeEvent }) => {
            if (nativeEvent.event === "camera") {
              void props.onPickMedia({ captureMedia });
            } else if (nativeEvent.event === "photos") {
              void props.onPickMedia("library");
            } else if (nativeEvent.event === "files") {
              void props.onPickFiles?.();
            } else if (nativeEvent.event === "secret") {
              props.onAddSecret?.();
            } else {
              const bot = bots.find(
                ({ id }) =>
                  nativeEvent.event === `ask:${id}` || nativeEvent.event === `review:${id}`,
              );
              if (bot) props.onAskBot?.(bot.id, nativeEvent.event.startsWith("review:"));
            }
          }}
        >
          {button}
        </Menu>
      )}
    </>
  );
}
