const assert = require('node:assert/strict');
const { pathTo, validateMove } = require('./services/equipmentHierarchy');
const nodes = [
    { _id: 's', name: 'Station', kind: 'station', parentId: null },
    { _id: 'c', name: 'Motor', kind: 'component', parentId: 's' },
    { _id: 'b', name: 'Bearing', kind: 'subcomponent', parentId: 'c' },
    { _id: 'x', name: 'Other', kind: 'station', parentId: null },
    { _id: 'a', name: 'Archived', kind: 'station', parentId: null, archivedAt: new Date() },
];
const checks = [
    ['Exact target path', () => assert.deepEqual(pathTo(nodes, 'b').map(n => n.name), ['Station', 'Motor', 'Bearing'])],
    ['Missing target', () => assert.equal(pathTo(nodes, 'foreign'), null)],
    ['Archived target', () => assert.equal(pathTo(nodes, 'a'), null)],
    ['Archived ancestor', () => assert.equal(pathTo(nodes.map(n => n._id === 's' ? {...n, archivedAt: true} : n), 'b'), null)],
    ['Cycle', () => assert.equal(pathTo(nodes.map(n => n._id === 's' ? {...n, parentId: 'b'} : n), 'b'), null)],
    ['Invalid existing relationship', () => assert.equal(pathTo(nodes.map(n => n._id === 'b' ? {...n, kind: 'station'} : n), 'b'), null)],
    ['Valid same-machine move', () => assert.equal(validateMove(nodes, 'c', 'component', 'x'), true)],
    ['Valid type change', () => assert.equal(validateMove(nodes, 'b', 'component', 'x'), true)],
    ['Cannot parent self', () => assert.equal(validateMove(nodes, 'c', 'subcomponent', 'c'), false)],
    ['Cannot parent descendant', () => assert.equal(validateMove(nodes, 'c', 'subcomponent', 'b'), false)],
    ['Cannot strand children', () => assert.equal(validateMove(nodes, 'c', 'station', null), false)],
    ['Cannot move to archived parent', () => assert.equal(validateMove(nodes, 'c', 'component', 'a'), false)],
    ['Cannot move to foreign parent', () => assert.equal(validateMove(nodes, 'c', 'component', 'foreign'), false)],
    ['Station cannot nest under station', () => assert.equal(validateMove(nodes, 'x', 'station', 's'), false)],
    ['Root subcomponent invalid', () => assert.equal(validateMove(nodes, 'b', 'subcomponent', null), false)],
];
for (const [label, run] of checks) { run(); console.log('PASS: ' + label); }
console.log(`PASS: ${checks.length} hierarchy checks`);
