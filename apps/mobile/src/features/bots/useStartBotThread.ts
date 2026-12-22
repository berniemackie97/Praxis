import type { AgentProfileSummary, EnvironmentId, ProjectId } from "@t3tools/contracts";

import {
  createNewTaskDraft,
  setComposerDraftText,
  updateComposerDraftSettings,
} from "../../state/use-composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

/** Opens a new thread that runs as the bot, without this thread's history. */
export function useStartBotThread() {
  const selectDetail = useSelectWorkspaceDetail();
  return (
    project: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
    bot: Pick<AgentProfileSummary, "id" | "modelPreference">,
    prompt = "",
  ) => {
    const draftKey = createNewTaskDraft(project);
    updateComposerDraftSettings(draftKey, {
      agentProfileId: bot.id,
      ...(bot.modelPreference === undefined ? {} : { modelSelection: bot.modelPreference }),
    });
    if (prompt !== "") setComposerDraftText(draftKey, prompt);
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          draftId: draftKey,
          environmentId: String(project.environmentId),
          projectId: String(project.projectId),
        },
      },
    });
  };
}
