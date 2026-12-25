import * as Predicate from "effect/Predicate";
import * as SchemaAST from "effect/SchemaAST";
import * as Tool from "effect/ai/Tool";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

declare module "effect/Schema" {
  namespace Annotations {
    interface Annotations {
      /** On an optional tool parameter: `null` means something other than omitting it, so advertise it. */
      readonly advertiseNull?: boolean | undefined;
      /** On a tool parameter: `false` keeps accepting it without showing it to the model. */
      readonly advertised?: boolean | undefined;
    }
  }
}

type Json = unknown;
type JsonObject = { [key: string]: Json };

const isNullSchema = (value: Json) =>
  Predicate.isObject(value) && value.type === "null" && Object.keys(value).length === 1;

const isBareAnyOf = (value: Json): value is { anyOf: Array<Json> } =>
  Predicate.isObject(value) && Array.isArray(value.anyOf) && Object.keys(value).length === 1;

// A `Schema.fromJsonString` fallback. Advertised beside object shapes, it invites stringified input.
const isJsonStringSchema = (value: Json) =>
  Predicate.isObject(value) &&
  value.type === "string" &&
  value.contentMediaType === "application/json";

/**
 * Limits that tell a model nothing: "not empty", "not negative" and the safe integer range. Every
 * other limit stays, since models plan around them, such as filling a batch to its `maxItems`.
 */
const isUnadvertisedLimit = (key: string, value: Json) => {
  switch (key) {
    case "minLength":
    case "pattern":
      return !Predicate.isObject(value);
    case "minimum":
    case "exclusiveMinimum":
    case "minItems":
      return value === 0 || value === 1 || value === Number.MIN_SAFE_INTEGER;
    case "maximum":
      return value === Number.MAX_SAFE_INTEGER;
    default:
      return false;
  }
};

// Gemini rejects function declarations whose enums hold anything but strings.
const isNonStringEnum = (key: string, value: Json) =>
  key === "enum" && Array.isArray(value) && value.some((item) => typeof item !== "string");

const tagsOf = (branch: JsonObject, key: string): ReadonlyArray<Json> => {
  const property = Predicate.isObject(branch.properties) ? branch.properties[key] : undefined;
  return Predicate.isObject(property) && Array.isArray(property.enum) ? property.enum : [];
};

/** Drops repeated branches, and string enums beside a branch that takes any string. */
const distinct = (branches: ReadonlyArray<Json>): Array<Json> => {
  const keys = branches.map((branch) => JSON.stringify(branch));
  const anyString = keys.includes('{"type":"string"}');
  return branches.filter(
    (branch, index) =>
      keys.indexOf(keys[index]!) === index &&
      !(
        anyString &&
        Predicate.isObject(branch) &&
        branch.type === "string" &&
        branch.enum !== undefined &&
        branch.description === undefined
      ),
  );
};

/** One object for a tagged union of objects: each property once, the tag listing every value. */
const mergeTaggedObjects = (branches: ReadonlyArray<Json>): JsonObject | undefined => {
  if (branches.length < 2) return undefined;
  const objects = branches.filter(
    (branch): branch is JsonObject & { properties: JsonObject } =>
      Predicate.isObject(branch) &&
      branch.type === "object" &&
      Predicate.isObject(branch.properties),
  );
  if (objects.length !== branches.length) return undefined;
  const tag = Object.keys(objects[0]!.properties).find((key) => {
    const tags = objects.map((object) => tagsOf(object, key));
    return (
      tags.every((values) => values.length > 0) && new Set(tags.flat()).size === tags.flat().length
    );
  });
  if (tag === undefined) return undefined;
  const properties: JsonObject = {
    [tag]: { type: "string", enum: objects.flatMap((object) => tagsOf(object, tag)) },
  };
  for (const object of objects) {
    for (const [name, property] of Object.entries(object.properties)) {
      if (name === tag) continue;
      const seen = properties[name];
      const options = distinct([
        ...(seen === undefined
          ? []
          : Predicate.isObject(seen) && isBareAnyOf(seen)
            ? seen.anyOf
            : [seen]),
        property,
      ]);
      properties[name] = options.length === 1 ? options[0] : { anyOf: options };
    }
  }
  const [first = [], ...others] = objects.map((object) =>
    Array.isArray(object.required) ? object.required : [],
  );
  const requiredByAll = first.filter(
    (name) => name !== tag && others.every((required) => required.includes(name)),
  );
  return { type: "object", properties, required: [tag, ...requiredByAll] };
};

/** One object for the object branches of a union that share no property, such as `{ a } | { b }`. */
const mergeDisjointObjects = (branches: ReadonlyArray<Json>): ReadonlyArray<Json> => {
  const objects: Array<JsonObject> = [];
  for (const branch of branches) {
    if (Predicate.isObject(branch) && Predicate.isObject(branch.properties)) {
      objects.push(branch.properties);
    }
  }
  const names = objects.flatMap((properties) => Object.keys(properties));
  if (objects.length < 2 || new Set(names).size !== names.length) return branches;
  return [
    ...branches.filter(
      (branch) => !(Predicate.isObject(branch) && Predicate.isObject(branch.properties)),
    ),
    { type: "object", properties: Object.assign({}, ...objects) },
  ];
};

const isObjectMap = (branch: Json): branch is JsonObject =>
  Predicate.isObject(branch) &&
  branch.type === "object" &&
  (branch.properties === undefined ||
    (Predicate.isObject(branch.properties) && Object.keys(branch.properties).length === 0));

const isArrayOfObjects = (branch: Json) =>
  Predicate.isObject(branch) &&
  branch.type === "array" &&
  Predicate.isObject(branch.items) &&
  branch.items.type === "object";

/** Cursor's CallDynamicTool strips or corrupts a nested array-or-object union. Advertise the object map. */
const preferObjectMapOverItemArray = (branches: ReadonlyArray<Json>): JsonObject | undefined => {
  if (branches.length !== 2) return undefined;
  const objectMap = branches.find(isObjectMap);
  const itemArray = branches.find(isArrayOfObjects);
  return objectMap && itemArray ? objectMap : undefined;
};

const none: ReadonlySet<string> = new Set();

const compact = (
  schema: Json,
  optional: boolean,
  keepsNull: ReadonlySet<string> = none,
  hidden: ReadonlySet<string> = none,
  path = "",
): Json => {
  if (Array.isArray(schema)) return schema.map((item) => compact(item, false));
  if (!Predicate.isObject(schema)) return schema;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  let result: JsonObject = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === "additionalProperties") {
      if (value === true || (value === false && schema.properties === undefined)) continue;
    }
    if (isUnadvertisedLimit(key, value)) continue;
    if (isNonStringEnum(key, value)) continue;
    result[key] =
      key === "properties" && Predicate.isObject(value)
        ? Object.fromEntries(
            Object.entries(value)
              .map(([name, property]) => ({ name, property, at: `${path}/${name}` }))
              .filter(({ at }) => !hidden.has(at))
              .map(({ name, property, at }) => [
                name,
                compact(property, !required.has(name) && !keepsNull.has(at), keepsNull, hidden, at),
              ]),
          )
        : key === "items"
          ? compact(value, false, keepsNull, hidden, path)
          : compact(value, false);
  }
  if (Array.isArray(result.anyOf)) {
    const distinctBranches = distinct(
      result.anyOf
        .flatMap((branch) => (isBareAnyOf(branch) ? branch.anyOf : [branch]))
        .filter((branch) => !(optional && isNullSchema(branch)) && !isJsonStringSchema(branch)),
    );
    const tagged = mergeTaggedObjects(distinctBranches);
    const branches = tagged ? [tagged] : mergeDisjointObjects(distinctBranches);
    const { anyOf: _anyOf, ...rest } = result;
    const only = branches.length === 1 ? branches[0] : preferObjectMapOverItemArray(branches);
    result = Predicate.isObject(only) ? { ...only, ...rest } : { ...rest, anyOf: branches };
  }
  return result;
};

/**
 * Accepts everything `accepted` does while showing the model only `shown`. The outer `toCodecJson`
 * never reaches `accepted`, which needs its own to keep taking `null` for an omitted field.
 */
export const advertiseAs = <S extends Schema.Top>(shown: Schema.Top, accepted: S) =>
  Schema.Any.check(
    Schema.makeFilter(() => true, {
      toJsonSchema: () => Schema.toJsonSchemaDocument(shown).schema,
    }),
  ).pipe(
    Schema.decodeTo(
      Schema.toCodecJson(accepted),
      SchemaTransformation.passthrough({ strict: false }),
    ),
  );

/** Paths of the properties whose annotations match, through nested objects and lists of objects. */
const annotatedPaths = (
  ast: SchemaAST.AST,
  matches: (annotations: Schema.Annotations.Annotations) => boolean,
  path = "",
): ReadonlyArray<string> => {
  const encoded = SchemaAST.toEncoded(ast);
  if (SchemaAST.isArrays(encoded)) {
    return encoded.rest.flatMap((item) => annotatedPaths(item, matches, path));
  }
  if (!SchemaAST.isObjects(encoded)) return [];
  return encoded.propertySignatures.flatMap(({ name, type }) => {
    const propertyPath = `${path}/${String(name)}`;
    return [
      ...(matches(type.context?.annotations ?? {}) ? [propertyPath] : []),
      ...annotatedPaths(type, matches, propertyPath),
    ];
  });
};

/** Paths of the parameters the tool accepts but does not advertise, such as `/name`. */
export const hiddenParameters = (tool: Tool.Any): ReadonlySet<string> =>
  new Set(annotatedPaths(tool.parametersSchema.ast, ({ advertised }) => advertised === false));

/**
 * The input schema T3 advertises for a tool, without JSON noise every thread pays for. Optional
 * properties lose their `null` branch unless annotated `advertiseNull`. Tagged and disjoint unions
 * become one object, array-or-object maps the object map. Decoding still uses the full schema.
 */
export const advertisedJsonSchema = (tool: Tool.Any) =>
  compact(
    Tool.getJsonSchema(tool),
    false,
    new Set(
      annotatedPaths(tool.parametersSchema.ast, ({ advertiseNull }) => advertiseNull === true),
    ),
    hiddenParameters(tool),
  ) as ReturnType<typeof Tool.getJsonSchema>;
