import type { CloudSpeechSynthesisProvider } from "@t3tools/contracts/readAloud";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingsRow,
  SettingsSearchTarget,
  SettingsSection,
} from "../components/settings/settingsLayout";
import { useClientSettings } from "../hooks/useSettings";
import {
  HostedVoiceKeyDialog,
  VoiceChatDailyRepliesPicker,
  VoiceChatListeningPicker,
  VoiceChatLookPicker,
  VoiceChatModelPicker,
  VoiceChatVoicePicker,
} from "./VoiceChatPickers";
import { forgetVoice, relearnVoice } from "./voiceChatSession";
import { updateVoiceChat } from "./voiceChatSettings";
import { toggleVoiceChat, useVoiceChat, useVoiceChatBot } from "./voiceChatStore";

export function VoiceModeSettingsSection() {
  const gt = useGT();
  const [keyFor, setKeyFor] = useState<CloudSpeechSynthesisProvider | null>(null);
  const [keysChecked, setKeysChecked] = useState(0);
  const [forgotten, setForgotten] = useState(false);
  const listening = useClientSettings((settings) => settings.voiceChat.listening);
  const on = useVoiceChat((state) => state.status !== "off");
  const { environmentId, offered, bots, bot, name } = useVoiceChatBot();
  if (!offered) return null;
  const ref =
    bot === undefined || environmentId === null ? null : { environmentId, profileId: bot.id };
  return (
    <SettingsSection id="voice-mode-section" title={gt`Voice mode`}>
      <SettingsSearchTarget id="voice-mode">
        <SettingsRow
          title={gt`Talk out loud`}
          devicePreference
          description={gt`Talk with Praxis or a bot. You get an answer at once, and real work goes to the chat. Nothing listens while voice mode is off, and your voice stays on this computer.`}
          control={
            <Button size="sm" variant="outline" onClick={toggleVoiceChat}>
              {on ? <T>Turn off voice mode</T> : <T>Turn on voice mode</T>}
            </Button>
          }
        />
      </SettingsSearchTarget>
      {environmentId !== null && bots.length > 0 ? (
        <SettingsRow
          title={gt`Who you talk to`}
          devicePreference
          description={gt`Who answers the sidebar button and the shortcut. The button in a bot’s chat talks with that bot.`}
          control={
            <Select
              value={bot?.id ?? ""}
              onValueChange={(id) => {
                const next = bots.find((profile) => profile.id === id);
                if (next !== undefined)
                  void updateVoiceChat((current) => ({
                    ...current,
                    bot: { environmentId, profileId: next.id },
                  }));
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Who you talk to`}>
                <SelectValue>{name}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {bots.map((profile) => (
                  <SelectItem key={profile.id} value={profile.id}>
                    {profile.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      ) : null}
      {ref === null ? null : (
        <>
          <SettingsRow
            title={gt`Model for talking`}
            devicePreference
            description={gt`Answers while you talk, on the same subscription as typing. A small, fast one feels best. Work is done by the model picked in the chat.`}
            control={
              <VoiceChatModelPicker
                bot={ref}
                triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              />
            }
          />
          <SettingsRow
            title={gt`Voice`}
            devicePreference
            description={gt`Any voice for anyone. Downloaded ones are free and run on this computer; ElevenLabs and other hosted ones use your own key.`}
            control={
              <div className="w-64 max-w-full">
                <VoiceChatVoicePicker key={keysChecked} bot={ref} onKeyNeeded={setKeyFor} />
              </div>
            }
          />
          {keyFor === null ? null : (
            <HostedVoiceKeyDialog
              bot={ref}
              provider={keyFor}
              close={() => {
                setKeyFor(null);
                setKeysChecked((count) => count + 1);
              }}
            />
          )}
        </>
      )}
      <SettingsRow
        title={gt`How talking starts`}
        devicePreference
        description={gt`Say “Hey Praxis” and talk until you say bye, press a button to start and stop, or talk only while you hold one.`}
        control={<VoiceChatListeningPicker />}
      />
      <SettingsRow
        title={gt`Look`}
        devicePreference
        description={gt`What is on screen while voice mode is on.`}
        control={<VoiceChatLookPicker />}
      />
      <SettingsRow
        title={gt`Daily limit for talking`}
        devicePreference
        description={gt`Keeps voice mode from using up your subscription. Past it, what you say goes into the chat’s message box instead.`}
        control={<VoiceChatDailyRepliesPicker />}
      />
      <SettingsRow
        title={gt`Your voice`}
        devicePreference
        description={gt`Praxis answers only you, by the sound of your voice. Teach him again if he misses you or answers others. What he knows of it is kept on this computer.`}
        control={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={forgotten}
              onClick={() => void forgetVoice().then(() => setForgotten(true))}
            >
              {forgotten ? <T>Forgotten</T> : <T>Forget my voice</T>}
            </Button>
            {listening === "hold" ? null : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setForgotten(false);
                  void relearnVoice();
                }}
              >
                <T>Learn my voice again</T>
              </Button>
            )}
          </div>
        }
      />
    </SettingsSection>
  );
}
