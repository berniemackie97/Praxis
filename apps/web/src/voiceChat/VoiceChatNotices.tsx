import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { VoiceConversationState } from "@t3tools/client-runtime/voice-chat";
import { FIRST_VOICE_MODEL } from "@t3tools/client-runtime/voice-chat/defaults";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { DownloadIcon } from "lucide-react";

import { runtimeModeConfig } from "../components/chat/runtimeModeConfig";
import { Button } from "../components/ui/button";
import { useThreadShell } from "../state/entities";
import { useVoiceChat, type VoiceChatTarget, withVoiceConversation } from "./voiceChatStore";
import { downloadVoice, useVoiceDownload } from "./voiceDownload";
import { useReplyLimitNotice } from "./voiceReplyLimit";

interface NoticeProps {
  readonly target: VoiceChatTarget;
  readonly name: string;
  readonly conversation: VoiceConversationState;
}

const decide = (send: boolean) => withVoiceConversation((current) => current.decide(send));

/** What they asked for out loud: waiting for their click, on its way, or not sent. */
function Job({ target, name, conversation: { job } }: NoticeProps) {
  const gt = useGT();
  const m = useMessages();
  const thread = useThreadShell(scopeThreadRef(target.environmentId, target.threadId));
  const permission = thread === null ? undefined : runtimeModeConfig[thread.runtimeMode];
  switch (job?.status) {
    case undefined:
      return null;
    case "sending":
      return <p className="text-xs text-muted-foreground">{gt`Sending it to the chat…`}</p>;
    case "sent":
      return <p className="text-xs text-muted-foreground">{gt`Sent to the chat.`}</p>;
    case "cancelled":
      return <p className="text-xs text-muted-foreground">{gt`Not sent.`}</p>;
    case "failed":
      return (
        <p className="text-xs text-destructive">
          {gt`This may not have been sent. Check the chat.`}
        </p>
      );
    case "asking": {
      const title =
        job.click === "risky"
          ? gt`This may be hard to undo. Send it?`
          : gt`Send this to ${{ name }}?`;
      return (
        <div role="group" aria-label={title} className="grid gap-2 rounded-lg border p-2.5">
          <p className="text-sm font-medium">{title}</p>
          <p dir="auto" className="max-h-24 overflow-y-auto text-sm wrap-anywhere">
            {job.text}
          </p>
          {permission === undefined ? null : (
            <p className="text-xs text-muted-foreground">
              {m(permission.label)}: {m(permission.description)}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => decide(false)}>
              <T>Don’t send</T>
            </Button>
            <Button size="sm" onClick={() => decide(true)}>
              <T>Send</T>
            </Button>
          </div>
        </div>
      );
    }
  }
}

function ReplyLimit() {
  const gt = useGT();
  const notice = useReplyLimitNotice();
  if (notice === null) return null;
  const { left, allowMore } = notice;
  return (
    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>
        {left === 0
          ? gt`That was today’s last reply. What you say goes into the chat’s message box.`
          : gt`${plural({ left }, { one: part`${{ left }} spoken reply`, other: part`${{ left }} spoken replies` })} left today.`}
      </span>
      <Button size="xs" variant="outline" onClick={allowMore}>
        <T>Allow more today</T>
      </Button>
    </div>
  );
}

function FirstVoice({ target, name }: NoticeProps) {
  const gt = useGT();
  const download = useVoiceDownload(({ current }) => current);
  const downloading = download !== null && download.problem === null;
  return (
    <Button
      size="sm"
      variant="outline"
      aria-live="off"
      disabled={downloading}
      onClick={() => void downloadVoice(target, FIRST_VOICE_MODEL)}
    >
      <DownloadIcon />
      {downloading
        ? gt`Downloading a voice… ${{ percent: Math.round(download.share * 100) }}%`
        : gt`Download a voice to hear ${{ name }}`}
    </Button>
  );
}

/** What needs the person's eye, shown with every look. */
export function VoiceChatNotices(props: NoticeProps) {
  const gt = useGT();
  const { conversation } = props;
  const { voice, listening } = useVoiceChat();
  return (
    // A list of its own, so nothing is drawn around it while it is empty.
    <div className="grid gap-2 empty:hidden" aria-live="polite">
      {conversation.phase === "fetching" ? (
        <p className="text-xs text-muted-foreground">
          {listening === "hold"
            ? gt`macOS will ask for the microphone. No sound is kept or leaves this computer.`
            : gt`macOS will ask for the microphone and for the sound your Mac plays, which tells your voice from a video. No sound is kept or leaves this computer.`}
        </p>
      ) : null}
      {conversation.phase === "learning" ? (
        <div className="grid gap-1 rounded-lg border p-2.5">
          <p className="text-xs text-muted-foreground">{gt`Read this out loud, or say anything you like:`}</p>
          <p className="text-sm">
            {gt`I am teaching this computer the sound of my voice. It should answer me, and not the television or the people next to me. On quiet mornings I make coffee, open the window, and plan what I want to build today.`}
          </p>
        </div>
      ) : null}
      <Job {...props} />
      {conversation.trouble === undefined ? null : (
        <p role="alert" className="text-xs text-destructive wrap-anywhere">
          {conversation.trouble}
        </p>
      )}
      <ReplyLimit />
      {voice === null ? <FirstVoice {...props} /> : null}
    </div>
  );
}
