import { AgentChatFileAttachment, ChatImageAttachment } from "@t3tools/contracts/chatAttachment";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { advertiseAs } from "../../advertisedJsonSchema.ts";

// Keep screenshot provenance in app metadata; its recursive tree breaks model tool schemas.
const ImageInput = ChatImageAttachment.mapFields(Struct.omit(["source"]));

// A file's source is accepted, since pasted text is sent differently, but models need not see it.
export const McpAttachmentInput = advertiseAs(
  Schema.Union([ImageInput, AgentChatFileAttachment.mapFields(Struct.omit(["source"]))]),
  Schema.Union([ImageInput, AgentChatFileAttachment]),
);
