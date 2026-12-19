// ChatGPT validates the whole tool list and drops the app if any one tool fails, so the
// tools/list result is adapted on the way out: descriptions capped at 1024 characters,
// and tuple arrays (draft-07 `items: [..]` or 2020-12 `prefixItems`) turned into a
// plain item schema that keeps their fixed length.

const MAX_DESCRIPTION = 1024;

export function adaptToolList(result) {
  for (const tool of result?.tools ?? []) {
    if (tool.description?.length > MAX_DESCRIPTION) tool.description = clamp(tool.description);
    untuple(tool.inputSchema);
  }
  return result;
}

/** Applies adaptToolList to a JSON-RPC response body, plain JSON or SSE `data:` lines; anything else passes through. */
export function adaptJsonRpcBody(text) {
  const adapt = (json) => {
    let message;
    try {
      message = JSON.parse(json);
    } catch {
      return null;
    }
    if (!Array.isArray(message?.result?.tools)) return null;
    adaptToolList(message.result);
    return JSON.stringify(message);
  };
  const whole = adapt(text);
  if (whole) return whole;
  if (!/^data:/m.test(text)) return text;
  return text.replace(/^data: ?(.*)$/gm, (line, json) => {
    const adapted = adapt(json);
    return adapted ? `data: ${adapted}` : line;
  });
}

function clamp(description) {
  const cut = description.slice(0, MAX_DESCRIPTION - 4);
  const end = cut.lastIndexOf("\n");
  return (end > 600 ? cut.slice(0, end) : cut).trimEnd() + " …";
}

export function untuple(node) {
  if (Array.isArray(node)) return node.forEach(untuple);
  if (!node || typeof node !== "object") return;
  const tuple = Array.isArray(node.prefixItems)
    ? node.prefixItems
    : Array.isArray(node.items)
      ? node.items
      : null;
  if (tuple) {
    node.minItems ??= tuple.length;
    node.maxItems ??= tuple.length;
    node.items = tuple[0] ?? {};
    delete node.prefixItems;
    delete node.additionalItems;
  }
  Object.values(node).forEach(untuple);
}
