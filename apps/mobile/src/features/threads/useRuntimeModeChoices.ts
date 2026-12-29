import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { useMessages } from "gt-react-native";

import type { ModelOption } from "../../lib/modelOptions";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import {
  compatibleRuntimeModeForChoices,
  runtimeModeChoicesForSupportedModes,
  type RuntimeModeChoice,
  withManagedRuntimeModeLimits,
  withProviderRuntimeModeLimits,
} from "./thread-settings-options";

export function useRuntimeModeChoices(input: {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
  readonly model: Pick<ModelOption, "selection" | "supportedRuntimeModes"> | null;
  readonly managedPolicy: ManagedPolicySummary | undefined;
  readonly runtimeMode: RuntimeMode | undefined;
}): {
  readonly choices: ReadonlyArray<RuntimeModeChoice>;
  readonly mode: RuntimeMode | undefined;
} {
  const messages = useMessages();
  const { environmentId, cwd, model } = input;
  const limits = useEnvironmentQuery(
    environmentId && cwd && model
      ? serverEnvironment.providerRuntimeModeLimits({
          environmentId,
          input: { instanceId: model.selection.instanceId, cwd },
        })
      : null,
  ).data?.limits;
  const choices = withProviderRuntimeModeLimits(
    withManagedRuntimeModeLimits(
      runtimeModeChoicesForSupportedModes(model?.supportedRuntimeModes),
      [input.managedPolicy],
      messages,
    ),
    limits,
    messages,
  );
  return {
    choices,
    mode: input.runtimeMode && compatibleRuntimeModeForChoices(input.runtimeMode, choices),
  };
}
