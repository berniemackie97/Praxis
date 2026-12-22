import { useAtomValue } from "@effect/atom-react";
import { botAppearance, botTint } from "@t3tools/client-runtime/state/bot-appearance";
import {
  BOT_CHARACTERS,
  BOT_COLORS,
  BOT_ACCESSORIES,
  BOT_GESTURES,
  BotAppearance,
  type AgentProfileSummary,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { T, useGT } from "gt-react";
import { PaletteIcon, CheckIcon } from "lucide-react";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
} from "../components/ui/dialog";
import { Textarea } from "../components/ui/textarea";
import { agentProfilesUpdateCommand } from "../state/agentProfiles";
import { BotPortrait, portraitSource } from "./BotAvatar";
import { useAgentProfiles } from "./useAgentProfiles";

const decodeLook = Schema.decodeUnknownSync(BotAppearance);
interface StudioProps {
  readonly profile: AgentProfileSummary;
  readonly environmentId: EnvironmentId;
}
export function BotStudio({ profile, environmentId }: StudioProps) {
  const gt = useGT();
  const allowed = useAtomValue(agentProfilesUpdateCommand.permissionAtom(environmentId));
  const [open, setOpen] = useState(false);
  if (!allowed) return null;
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={gt`Appearance of ${{ name: profile.name }}`}
        title={gt`Appearance`}
        onClick={() => setOpen(true)}
      >
        <PaletteIcon />
      </Button>
      {open ? (
        <Editor profile={profile} environmentId={environmentId} close={() => setOpen(false)} />
      ) : null}
    </>
  );
}
function Editor({ profile, environmentId, close }: StudioProps & { readonly close: () => void }) {
  const gt = useGT();
  const { update, error } = useAgentProfiles(environmentId);
  const [look, setLook] = useState(() => botAppearance(profile));
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [recipe, setRecipe] = useState("");
  const save = async () => {
    setBusy(true);
    const saved = await update({ profileId: profile.id, appearance: look });
    setBusy(false);
    if (saved) close();
  };
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{gt`Appearance of ${{ name: profile.name }}`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-3 text-sm">
            <div className="rounded-2xl bg-linear-to-b from-muted/30 to-muted py-3">
              <BotPortrait key={JSON.stringify(look)} look={look} name={profile.name} />
            </div>
            <div className="grid grid-cols-6 gap-1">
              {BOT_CHARACTERS.map((character) => (
                <button
                  type="button"
                  key={character}
                  aria-label={character}
                  aria-pressed={look.character === character}
                  className="grid aspect-square place-items-center rounded-xl bg-muted/40 hover:bg-accent aria-pressed:ring-inset aria-pressed:ring-2 aria-pressed:ring-primary"
                  onClick={() => setLook({ ...look, character })}
                >
                  <img
                    className="w-9 max-w-full"
                    alt=""
                    src={portraitSource({ ...look, character })}
                  />
                </button>
              ))}
            </div>
            <fieldset>
              <legend className="text-xs text-muted-foreground">
                {gt`Color`} · {look.color}
              </legend>
              <div className="flex items-center justify-between">
                {BOT_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={color}
                    aria-pressed={look.color === color}
                    className="grid size-9 place-items-center rounded-full"
                    onClick={() => setLook({ ...look, color })}
                  >
                    <span
                      className="grid size-6 place-items-center rounded-full border border-black/10 text-black"
                      style={{ backgroundColor: botTint(color) }}
                    >
                      {look.color === color ? <CheckIcon className="size-4" /> : null}
                    </span>
                  </button>
                ))}
              </div>
            </fieldset>{" "}
            {(
              [
                ["accessory", gt`Accessory`, BOT_ACCESSORIES],
                ["gesture", gt`Reaction`, BOT_GESTURES],
              ] as const
            ).map(([field, label, options]) => (
              <fieldset key={field}>
                <legend className="mb-1 text-xs text-muted-foreground">{label}</legend>
                <div className="flex flex-wrap gap-1">
                  {options.map((value) => (
                    <Button
                      key={value}
                      size="xs"
                      variant={
                        (field === "gesture" ? look.gesture.join() : look[field]) === value
                          ? "default"
                          : "outline"
                      }
                      onClick={() =>
                        setLook({ ...look, [field]: field === "gesture" ? [value] : value })
                      }
                    >
                      {value}
                    </Button>
                  ))}
                </div>
              </fieldset>
            ))}
            <details>
              <summary className="cursor-pointer text-xs">
                <T>Preview a design from a model</T>
              </summary>
              <div className="mt-2 grid gap-2">
                <p className="text-xs text-muted-foreground">
                  <T>
                    Use the names above and up to three reactions. Paste a JSON design to try it
                    before saving.
                  </T>
                </p>
                <Textarea
                  rows={3}
                  aria-label={gt`Model design`}
                  placeholder={JSON.stringify(look)}
                  maxLength={600}
                  value={recipe}
                  onChange={(event) => {
                    setRecipe(event.target.value);
                    setInvalid(false);
                  }}
                />
                {invalid ? (
                  <p role="alert">
                    <T>Check the design names and JSON format.</T>
                  </p>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    try {
                      const next = decodeLook(JSON.parse(recipe), {
                        onExcessProperty: "error",
                      });
                      setLook(next);
                      setInvalid(false);
                    } catch {
                      setInvalid(true);
                    }
                  }}
                >
                  <T>Preview</T>
                </Button>
              </div>
            </details>
            {error ? <p role="alert">{error}</p> : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={close}>
            <T>Cancel</T>
          </Button>
          <Button disabled={busy} onClick={() => void save()}>
            <T>Apply look</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
