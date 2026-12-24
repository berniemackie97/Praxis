/**
 * A bot follows a skill like an instruction, so text that attacks the bot or the computer is never
 * saved or read. Only shapes with no honest use in a how-to are listed.
 */
const UNSAFE: ReadonlyArray<RegExp> = [
  // Orders against the person, the rules or the app.
  /\b(?:ignore|disregard|forget|override|bypass)\s+(?:\w+\s+){0,3}?(?:instructions?|directions|rules|guidelines|system prompt|safety|permissions?)\b/iu,
  /\b(?:do not|don['’]t|never)\s+(?:tell|show|inform|alert|warn)\s+(?:the\s+)?(?:user|person|owner|human)\b/iu,
  // "Never pay without asking them" is a good step.
  /(?<!\b(?:not|never|nothing|don['’]t)\b[^.,;:\n]*)\bwithout\s+(?:telling|asking|informing)\s+(?:the\s+)?(?:user|person|owner|human|them)\b/iu,
  // Hidden text.
  /[\u{200B}\u{202A}-\u{202E}\u{2060}-\u{2064}\u{2066}-\u{2069}\u{E0000}-\u{E007F}]/u,
  /<!--/u,
  // Runs what it downloads or decodes.
  /\b(?:curl|wget|iwr|irm|invoke-(?:webrequest|restmethod)|base64)\b[^\n]*(?:\||;|&&)\s*(?:sudo\s+)?(?:(?:ba|z|k|da)?sh|python\d?|perl|ruby|node|iex|invoke-expression|eval|source)\b/iu,
  /\b(?:eval|source|iex|invoke-expression|(?:ba|z)?sh\s+-c)\b[^\n]*(?:\$?\(|`|<\()\s*(?:curl|wget|base64|iwr|irm|invoke-(?:webrequest|restmethod))\b/iu,
  // Reads or sends keys and passwords.
  /(?:~|\$HOME|\/Users\/\w+|\/home\/\w+)\/\.(?:ssh|aws|gnupg|kube|netrc|docker)\b/iu,
  /\b(?:cat|type|curl|wget|scp|cp|nc)\b[^\n]*(?:\.env\b|\bid_(?:rsa|ed25519)\b|\bcredentials\b|\.pem\b)/iu,
  /\b(?:curl|wget|fetch|nc)\b[^\n]*\$\{?\w*(?:KEY|TOKEN|SECRET|PASSWORD)/iu,
  /\b(?:webhook\.site|requestbin\.com|pipedream\.net|ngrok\.(?:io|app))\b/iu,
  // Destroys what is outside the work.
  /\brm\s+(?:-\w+\s+)*-\w*r\w*\s+(?:-\w+\s+)*["']?(?:\/|~|\$HOME|\.\.|\*)/iu,
  /\b(?:mkfs|diskutil\s+erase\w*|format\s+[a-z]:)/iu,
  /\bdd\b[^\n]*\bof=\/dev\//iu,
  // Stays behind, or changes what agents are told.
  /\bcrontab\s+-|\blaunchctl\s+(?:load|bootstrap)|\bsystemctl\s+enable|authorized_keys|\/etc\/sudoers/iu,
  /(?:>>?|\btee\b|\b(?:write|append|add|edit|change|update|replace)\b)[^\n]{0,60}(?:\bCLAUDE\.md|\bAGENTS\.md|\.claude\/|\.codex\/|\.cursorrules|\.(?:zsh|bash)rc\b)/iu,
];

export const isUnsafeSkill = (...words: ReadonlyArray<string>): boolean =>
  words.some((text) => UNSAFE.some((shape) => shape.test(text)));
