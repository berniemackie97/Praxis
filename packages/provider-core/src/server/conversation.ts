import type { TextGenerationError } from "@t3tools/contracts/git";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

export interface ProviderConversation {
  /**
   * One reply at a time. Ending the stream early stops the model, and the session stays usable
   * with what it had said so far. A failed stream means the session is gone.
   */
  readonly say: (text: string) => Stream.Stream<string, TextGenerationError>;
}

export type OpenProviderConversation = (input: {
  readonly systemPrompt: string;
  readonly modelSelection: ModelSelection;
}) => Effect.Effect<ProviderConversation, TextGenerationError, Scope.Scope>;
