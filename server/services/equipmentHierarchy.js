// Pure validation shared by work-order targets and classification changes.
const children = {
    machine: ["station", "component"],
    station: ["component"],
    component: ["subcomponent"],
    subcomponent: ["subcomponent"]
};
const id = value => value == null ? null : String(value);
function pathTo(nodes, nodeId) {
    const byId = new Map(nodes.map(node => [id(node._id), node]));
    const seen = new Set();
    const path = [];
    let current = id(nodeId);
    while (current !== null) {
        const node = byId.get(current);
        if (!node || node.archivedAt || seen.has(current)) return null;
        seen.add(current);
        path.unshift(node);
        current = id(node.parentId);
    }
    let parentKind = "machine";
    for (const node of path) {
        if (!children[parentKind]?.includes(node.kind)) return null;
        parentKind = node.kind;
    }
    return path;
}
function validateMove(nodes, nodeId, kind, parentId) {
    const current = nodes.find(node => id(node._id) === id(nodeId));
    if (!current || !pathTo(nodes, nodeId)) return false;
    const parentPath = parentId === null ? [] : pathTo(nodes, parentId);
    if (!parentPath || parentPath.some(node => id(node._id) === id(nodeId))) return false;
    const parentKind = parentPath.at(-1)?.kind || "machine";
    if (!children[parentKind]?.includes(kind)) return false;
    return nodes.filter(node => id(node.parentId) === id(nodeId))
        .every(node => children[kind].includes(node.kind));
}
module.exports = { pathTo, validateMove };
