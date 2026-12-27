/** Validate the optional MDZ §15.4 graph without constraining extension metadata. */
export function historyGraphErrors(graph) {
  if (!Array.isArray(graph?.nodes) || !Array.isArray(graph?.edges)) {
    return ["Expected nodes and edges arrays"];
  }
  const errors = [];
  const nodes = new Map();
  for (const [index, node] of graph.nodes.entries()) {
    const id = node?.id;
    if (typeof id !== "string" || !id) {
      errors.push(`nodes[${index}].id must be a nonempty string`);
    } else if (nodes.has(id)) {
      errors.push(`Duplicate node ID: ${id}`);
    } else {
      nodes.set(id, { parents: 0, children: [] });
    }
  }
  for (const [index, edge] of graph.edges.entries()) {
    const parent = nodes.get(edge?.from);
    const child = nodes.get(edge?.to);
    if (!parent) errors.push(`edges[${index}].from must identify an existing node`);
    if (!child) errors.push(`edges[${index}].to must identify an existing node`);
    if (parent && child) {
      parent.children.push(child);
      child.parents++;
    }
  }

  // Kahn's algorithm covers disconnected components without a recursion limit.
  const ready = [...nodes.values()].filter(node => node.parents === 0);
  for (let i = 0; i < ready.length; i++) {
    for (const child of ready[i].children) {
      if (--child.parents === 0) ready.push(child);
    }
  }
  if (ready.length < nodes.size) errors.push("History graph contains a cycle");
  return errors;
}
