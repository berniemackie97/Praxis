import { lazy, Suspense } from "react";

import { useVoiceChat } from "./voiceChatStore";

const LazyVoiceChatCard = lazy(() =>
  import("./VoiceChatCard").then((module) => ({ default: module.VoiceChatCard })),
);

const LazyVoiceSetupDialog = lazy(() =>
  import("./VoiceSetupDialog").then((module) => ({ default: module.VoiceSetupDialog })),
);

/** Voice mode while it is on, over every page, so it can always be seen and turned off. */
export function VoiceChatBar({
  hidden = false,
  compact = false,
}: {
  readonly hidden?: boolean;
  /** A pill in the bottom corner, clear of the controls of a page that covers the window. */
  readonly compact?: boolean;
}) {
  const shown = useVoiceChat(({ status, ended }) => status !== "off" || ended !== null);
  const inSetup = useVoiceChat(({ setup }) => setup !== null);
  if (hidden || !(shown || inSetup)) return null;
  return (
    <Suspense fallback={null}>
      {inSetup ? <LazyVoiceSetupDialog /> : <LazyVoiceChatCard compact={compact} />}
    </Suspense>
  );
}
