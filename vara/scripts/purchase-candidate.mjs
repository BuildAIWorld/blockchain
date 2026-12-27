// BC-0615. Apply only to a disposable export of the audited ABI 30 tree.
// No shared target, no SDK generation, no RPC or release metadata writes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const base = '956bf28a3e0c69c888de49eabadff3c409bdb2f2'
const maximum = Number(process.env.PURCHASE_CEILING ?? '1024')
assert([1024, 4096].includes(maximum))
const root = realpathSync('.')
const dir = process.argv[2]
  ? realpathSync(process.argv[2])
  : mkdtempSync(root + '/.local/purchase-')
assert(
  dir.startsWith(root + '/.local/purchase-') &&
    !dir.slice((root + '/.local/').length).includes('/'),
)
console.log('Temporary candidate', dir)
if (!process.argv[2]) {
  writeFileSync(dir + '/base', base, { flag: 'wx' })
  mkdirSync(dir + '/.local')
  for (const cache of ['cargo', 'rustup']) {
    symlinkSync(root + '/.local/' + cache, dir + '/.local/' + cache, 'dir')
  }
  symlinkSync(root + '/dist', dir + '/dist', 'dir')
}
assert.equal(readFileSync(dir + '/base', 'utf8'), base)
assert(!existsSync(dir + '/verified.json'))
const archive = execFileSync(
  'git',
  ['-C', '..', 'archive', base + ':vara', 'scripts', 'contracts', 'package.json'],
  { maxBuffer: 64 * 1024 * 1024 },
)
execFileSync('tar', ['-xf', '-', '-C', dir], { input: archive })
process.chdir(dir)
if (
  process.platform === 'darwin' &&
  existsSync(root + '/contracts/target') &&
  !existsSync('contracts/target')
) {
  execFileSync('cp', ['-cR', root + '/contracts/target', 'contracts/target'])
}

function edit(path, before, after) {
  const contents = readFileSync(path, 'utf8')
  assert.equal(contents.split(before).length, 2, path + ' ' + before)
  writeFileSync(
    path,
    contents.replace(before, () => after),
  )
}
const w = 'contracts/world/src/',
  l = 'contracts/land/src/',
  g = 'contracts/governance/src/'
edit('contracts/shared/limits.rs', 'u8, u8, u8, u8', 'u8, u8, u8, u16')
edit('contracts/shared/limits.rs', '(20, 64, 8, 8)', `(20, 64, 8, ${maximum})`)
edit(
  g + 'tests.rs',
  'subject[..12].copy_from_slice(&(1u32, 70u32, (20u8, 64u8, 8u8, 8u8))',
  'subject[..13].copy_from_slice(&(1u32, 70u32, (20u8, 64u8, 8u8, 8u16))',
)
edit(g + 'tests.rs', '(11, 9), (12, 1)', '(11, 0), (12, 17), (13, 1)')
edit(g + 'tests.rs', '(14u8, 58u8, 7u8, 6u8)', '(14u8, 58u8, 7u8, 512u16)')
edit(g + 'tests.rs', 'subject[..12].copy_from_slice(&(3u32', 'subject[..13].copy_from_slice(&(3u32')
edit(w + 'capacity.rs', '(1, 1, 1, 9)', `(1, 1, 1, ${maximum + 1})`)
edit(w + 'capacity.rs', 'g.capacity_at(11).4.3, 8', `g.capacity_at(11).4.3, ${maximum}`)
edit(
  w + 'visit.rs',
  's.capacities.push((2, 1, 10',
  's.capacities[0].4.3 = 8;\n    s.capacities.push((2, 1, 10',
)
edit(w + 'mobility.rs', 'MAX_STEPS: u16 = 256', `MAX_STEPS: u16 = ${maximum}`)
edit(w + 'frontier.rs', 'r.1.len() > 64', `r.1.len() > ${maximum / 4}`)
// A controlled supply of immutable, zero-resource test plots outside the genesis square.
// The first 108 rows are untouched. Normal distribution sends the fixture to Land.
edit(
  w + 'program.rs',
  'let mut state = Geography::create(seed);',
  `let mut state = Geography::create(seed);
        let mut fixture = state.plots.values().find(|p| is_plain(p.elevation)).unwrap().clone();
        fixture.initial = [0, 0];
        fixture.sale = true;
        for x in 512..=${512 + Math.max(maximum, 2048)} {
            let cell = id(x, 0);
            fixture.discoverer = 1;
            fixture.until = if x % 2 == 0 { u32::MAX } else { 0 };
            state.grid.record(cell);
            state.atlas.mark(x, 0);
            state.habitable += 1;
            assert!(state.plots.insert(cell, fixture.clone()).is_none());
        }`,
)
edit(l + 'operations.rs', 'mask: u8,', 'mask: Vec<u8>,')
edit(l + 'operations.rs', 'valid_purchase(ids.len(), mask)', 'valid_purchase(ids.len(), &mask)')
edit(l + 'operations.rs', 'ride.1.1.len() > 64', `ride.1.1.len() > ${maximum / 4}`)
edit(l + 'operations.rs', '(&ids, mask, &ride)', '(&ids, &mask, &ride)')
edit(
  l + 'operations.rs',
  `fn valid_purchase(count: usize, mask: u8) -> bool {
    (1..=MAX_PURCHASE).contains(&count) && (u16::from(mask) >> count) == 0
}`,
  `fn valid_purchase(count: usize, mask: &[u8]) -> bool {
    (1..=MAX_PURCHASE).contains(&count) && mask.len() == count.div_ceil(8)
        && (count % 8 == 0 || mask[count / 8] >> (count % 8) == 0)
}`,
)
for (const n of [7, 8])
  edit(l + 'operations.rs', 'valid_purchase(' + n + ', bits)', 'valid_purchase(' + n + ', &[bits])')
edit(l + 'operations.rs', 'valid_purchase(0, 0)', 'valid_purchase(0, &[])')
edit(
  l + 'operations.rs',
  'assert!(!valid_purchase(9, 0));',
  `assert!(!valid_purchase(9, &[0]));
    for n in 1..=${maximum}usize {
        let mut mask = vec![0; n.div_ceil(8)];
        mask[(n-1)/8] = 1 << ((n-1)%8);
        assert!(valid_purchase(n, &mask));
        if n % 8 != 0 {
            mask[n/8] |= 1 << (n%8);
            assert!(!valid_purchase(n, &mask));
        }
    }
    assert!(!valid_purchase(${maximum + 1}, &[0; ${maximum / 8 + 1}]));`,
)
edit(l + 'purchase.rs', 'mask: u8,', 'mask: Vec<u8>,')
edit(l + 'purchase.rs', 'pub struct Purchase {', 'pub struct Purchase {\n    priority: Vec<u8>,')
edit(l + 'purchase.rs', 'end, project, mask);', 'end, project, mask[0]);')
edit(
  l + 'purchase.rs',
  'epoch,\n                ride,',
  'priority: mask,\n                epoch,\n                ride,',
)
edit(l + 'purchase.rs', '_, _, _, mask) = o.terms.clone();', '_, _, _, _) = o.terms.clone();')
edit(
  l + 'purchase.rs',
  'let fare = if out.0',
  'let priority = p.priority.clone();\n        let fare = if out.0',
)
edit(l + 'purchase.rs', '((mask >> i) & 1 == 1)', '((priority[i / 8] >> (i % 8)) & 1 == 1)')
edit(
  l + 'purchase.rs',
  'vec![1, 2, 3],\n                0,',
  'vec![1, 2, 3],\n                vec![0],',
)
edit(
  'scripts/foundation-deploy.mjs',
  'assert.equal(page.length, 108)',
  'assert.equal(page.length, 256)\n  page.splice(108)',
)
for (const name of ['recordType', 'usageType']) {
  const line = readFileSync('scripts/contract-release.mjs', 'utf8')
    .split('\n')
    .find(
      (s) =>
        s.includes('(u8,u8,u8,u8)') &&
        s.includes('recordType') === true &&
        (name === 'recordType') === s.includes('export const'),
    )
  edit('scripts/contract-release.mjs', line, line.replace('u8,u8,u8,u8', 'u8,u8,u8,u16'))
}
// Header changes independently compared against Sails examples before the deployment.
const ids = [
  ['b81440547b74901d', 'd3e937c1f6389c87'],
  ['a04b29ed17276f48', '7ba1feaa0c28e6bc'],
  ['b640fcaf657a5089', '34735337fe5e29cd'],
]
edit(g + 'charter.rs', ids[0][0], ids[0][1])
for (const suffix of ['09', '0a'])
  edit('contracts/world-registry/src/permissions.rs', ids[2][0] + suffix, ids[2][1] + suffix)
let reviewed = readFileSync('scripts/foundation-contracts.json', 'utf8')
for (const [prev, next] of ids)
  reviewed = reviewed.replaceAll('0x474d0110' + prev, '0x474d0110' + next)
writeFileSync('scripts/foundation-contracts.json', reviewed)
const { buildPrograms } = await import(pathToFileURL(resolve('scripts/foundation-build.mjs')))
const manifest = JSON.parse(readFileSync('scripts/foundation-contracts.json'))
const builds = buildPrograms()
for (const [role, program] of builds) {
  assert.deepEqual(program.headers, manifest[role].headers)
  console.log('Built', role, program.bytes, program.codeId)
  writeFileSync(role + '.wasm', program.code)
}
writeFileSync('maximum.json', JSON.stringify(maximum))
writeFileSync('verified.json', JSON.stringify([...builds.values()].map((p) => p.codeId)))
