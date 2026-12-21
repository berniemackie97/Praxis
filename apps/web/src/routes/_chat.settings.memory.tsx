import { createFileRoute } from "@tanstack/react-router";

import { MemorySettings } from "../logos/MemorySettings";

export const Route = createFileRoute("/_chat/settings/memory")({
  component: MemorySettings,
});
