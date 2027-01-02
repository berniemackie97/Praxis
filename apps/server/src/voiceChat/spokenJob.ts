import type { VoiceChatClickReason } from "@t3tools/contracts/voiceChat";

const RISKY = [
  // Gone for good.
  /\b(?:delet|eras|wip|destroy|overwrit|uninstall)(?:e|es|ed|ing|s)?\b|\bdrop (?:the |my |our |all )?(?:\w+ )?(?:tables?|databases?|columns?|schema)\b|\bremove (?:all|every|everything|the (?:\w+ )?(?:files?|folders?|branch|repo\w*|projects?|database))\b|\breset --?hard\b|\bhard reset\b/iu,
  // Leaves this computer.
  /\b(?:push|publish|deploy|releas|submit)(?:e|es|ed|ing|s)?\b|\bmerge\b|\bships? (?:it|this|that)\b/iu,
  /\b(?:send|sending|e-?mail|tweet|dm)\b|\b(?:text|message|reply to|post (?:it|this|that|to|on|in))\b/iu,
  /\b(?:buy|buying|purchase|order (?:me|a|an|the|some)|pay|paying|spend|subscribe|transfer|refund|donate)\b/iu,
  // Opens a door.
  /\b(?:passwords?|passcodes?|secrets?|credentials?|(?:api|access|private|ssh) (?:keys?|tokens?)|tokens?|\.?env file)\b/iu,
  /\b(?:permissions?|sudo|full access|admin(?:istrator)? rights|approve|allow (?:it|them|all|every\w*))\b/iu,
];

/**
 * Why words that were only heard need a click before they start work. The list catches what is hard
 * to take back when it is said plainly, in English. It is a safety net, not a guarantee.
 */
export const clickNeeded = (input: {
  readonly said: string;
  /** They have clicked once in this conversation. */
  readonly unlocked: boolean;
}): VoiceChatClickReason | null =>
  RISKY.some((risk) => risk.test(input.said)) ? "risky" : input.unlocked ? null : "first";
