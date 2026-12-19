import { createFileRoute } from "@tanstack/react-router";

import { AgentProfilesSettings } from "../agentProfiles/AgentProfilesSettings";

export const Route = createFileRoute("/_chat/settings/agents")({
  component: AgentProfilesSettings,
});
