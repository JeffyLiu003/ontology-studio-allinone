// Use the paths present in this directory slice. Anchors guide placement only;
// all visible edges still come from the code index.
export function directoryLayout(nodes, scope = '') {
  const groups = new Map();
  const relative = nodes.map(node => node.id.slice(scope ? scope.length + 1 : 0).split('/'));
  while (relative.length && relative.every(parts => parts.length > 1 && parts[0] === relative[0][0])) {
    relative.forEach(parts => parts.shift());
  }
  nodes.forEach((node, i) => {
    const parts = relative[i];
    const group = ['services','modules','packages','apps'].includes(parts[0]) && parts.length > 1 ? parts[1] : parts[0];
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push({node, parts});
  });
  const entries = [...groups].sort(([a],[b]) => a.localeCompare(b));
  const positions = new Map();
  entries.forEach(([name, items], i) => {
    const angle = i * 2.399963;
    const distance = Math.sqrt(i) * 110;
    const anchorX = Math.cos(angle) * distance, anchorY = Math.sin(angle) * distance * .78;
    items.sort((a,b) => b.node.members - a.node.members || a.node.id.localeCompare(b.node.id));
    items.forEach(({node,parts}, j) => {
      const offset = Math.sqrt(j) * 40;
      const leaf = parts.at(-1);
      positions.set(node.id, {
        x:anchorX + Math.cos(j * 2.399963) * offset, y:anchorY + Math.sin(j * 2.399963) * offset,
        anchorX, anchorY, representative:j === 0,
        caption:name === leaf || node.codeKind === 'file' ? leaf : name + ' / ' + leaf
      });
    });
  });
  return positions;
}

export function directoryAnchorForce(positions) {
  let nodes = [];
  const force = alpha => {
    for (const node of nodes) {
      const anchor = positions.get(node.id);
      node.vx += (anchor.anchorX - node.x) * .065 * alpha;
      node.vy += (anchor.anchorY - node.y) * .065 * alpha;
    }
  };
  force.initialize = value => { nodes = value; };
  return force;
}
