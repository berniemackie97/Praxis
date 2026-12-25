import { WS_METHODS } from "@t3tools/contracts/rpc";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const knowledgeStatusCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:knowledge:status",
  tag: WS_METHODS.knowledgeStatus,
});

export const knowledgePairCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:knowledge:pair",
  tag: WS_METHODS.knowledgePair,
});

export const knowledgeSearchCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:knowledge:search",
  tag: WS_METHODS.knowledgeSearch,
});

export const knowledgeOpenCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:knowledge:open",
  tag: WS_METHODS.knowledgeOpen,
});

export const knowledgeAuthorizationCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:knowledge:authorization",
  tag: WS_METHODS.knowledgeAuthorization,
});
