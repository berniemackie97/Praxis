import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts/rpc";

import { connectionAtomRuntime } from "../connection/runtime.ts";

export const memoryProposalsCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:memory:proposals",
  tag: WS_METHODS.memoryProposals,
});

export const memoryReviewCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:memory:review",
  tag: WS_METHODS.memoryReview,
});

export const memorySearchCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:memory:search",
  tag: WS_METHODS.memorySearch,
});

export const memoryForgetCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:memory:forget",
  tag: WS_METHODS.memoryForget,
});

export const memoryRememberCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:memory:remember",
  tag: WS_METHODS.memoryRemember,
});
