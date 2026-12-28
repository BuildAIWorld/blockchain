// EXP-0008. Redraw the observed 17-by-17 patch and export numeric records.
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const [file, base] = process.argv.slice(2)
const { cells, cx, cz, rounds, stats, world } = JSON.parse(readFileSync(file))
const patch = cells.filter((c) => Math.max(Math.abs(c.x - cx), Math.abs(c.z - cz)) <= 8)
assert.equal(patch.length, 289)
const write = (name, value) => writeFileSync(base + name, value, { flag: 'wx' })
const csv = (name, rows) => {
  const keys = Object.keys(rows[0])
  write(
    name,
    [keys.join(','), ...rows.map((o) => keys.map((k) => o[k] ?? '').join(','))].join('\n') + '\n',
  )
}
csv(
  '-cells.csv',
  cells.map((c) => ({
    key: c.key,
    x: c.x,
    z: c.z,
    round: c.round,
    winner: c.winner,
    terrain: c.terrain,
    heightDm: c.heightDm,
    reliefDm: c.reliefDm,
    ...Object.fromEntries(c.cornersDm.map((x, i) => ['h' + i, x])),
    ...Object.fromEntries(c.drift.map((x, i) => ['d' + i, x])),
    water: c.water,
    ports: c.ports,
    flow: c.flow.kind,
    levelDm: c.flow.levelDm,
    side: c.flow.outlet?.side,
    dropTo: c.flow.outlet?.levelDm,
    forest: c.forest,
    moisture: c.moisture,
    family: c.family,
    vein: c.vein,
    wood: c.initial[0],
    ore: c.initial[1],
    sale: c.sale,
    mixed: c.mixed,
    sample: c.sample,
  })),
)
csv(
  '-timing.csv',
  rounds.map(({ g0, g2, ...r }) => ({
    ...r,
    h0: g0[0],
    source0: g0[1],
    value0: g0[2],
    h2: g2[0],
    source2: g2[1],
    value2: g2[2],
  })),
)
const palette = ['#3097bb', '#69bfd0', '#1c608d', '#acc994', '#e5d798', '#dfb677', '#926957']
const names = ['河流', '池塘', '海域', '平原', '高原', '坡岸', '陡地']
const ink = '#193647',
  muted = '#526970',
  accent = '#006d72'
const S = 26,
  W = S * 17,
  top = 175
let svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1540" height="827" viewBox="0 0 1540 827"><rect width="100%" height="100%" fill="#fbfaf6"/><g font-family="Helvetica Neue, PingFang SC, sans-serif">'
function label(x, y, v, size = 17, color = ink, weight = 400, anchor = 'start') {
  svg +=
    '<text x="' +
    x +
    '" y="' +
    y +
    '" font-size="' +
    size +
    '" fill="' +
    color +
    '" font-weight="' +
    weight +
    '" text-anchor="' +
    anchor +
    '">' +
    v +
    '</text>'
}
function rect(x, y, w, h, fill, extra = '') {
  svg +=
    '<rect x="' +
    x +
    '" y="' +
    y +
    '" width="' +
    w +
    '" height="' +
    h +
    '" fill="' +
    fill +
    '" ' +
    extra +
    '/>'
}
function line(x, y, a, b, color, width = 1) {
  svg +=
    '<path d="M' +
    x +
    ' ' +
    y +
    'L' +
    a +
    ' ' +
    b +
    '" stroke="' +
    color +
    '" stroke-width="' +
    width +
    '" stroke-linecap="round"/>'
}
function dot(x, y, color) {
  svg += '<circle cx="' + x + '" cy="' + y + '" r="5" fill="' + color + '"/>'
}
label(48, 44, 'STDiff     /     EXP-0008      •      VARA DEV      /      ABI 37', 16, accent, 650)
label(48, 95, '五名玩家的七轮地形扩散', 38, ink, 650)
label(
  1490,
  91,
  '首个创世区中心  (' + cx + ', ' + cz + ')      ·      每格 16 m      ·      北向上',
  18,
  muted,
  400,
  'end',
)
line(48, 116, 1492, 116, '#adc0bd')
const lo = Math.min(...patch.map((p) => p.heightDm)),
  hi = Math.max(...patch.map((p) => p.heightDm))
const ramp = (t) =>
  'rgb(' +
  [0, 1, 2].map((i) => Math.round([32, 95, 113][i] * (1 - t) + [250, 231, 166][i] * t)).join(',') +
  ')'
for (const [j, x] of [48, 552].entries()) {
  label(x, 154, j ? '02    地面高程  /  分米' : '01    地类与水路', 21, ink, 600)
  for (const p of patch) {
    const X = x + (p.x - cx + 8) * S,
      Y = top + (p.z - cz + 8) * S,
      t = (p.heightDm - lo) / (hi - lo || 1)
    rect(X, Y, S, S, j ? ramp(t) : palette[p.terrain + 2], 'stroke="#fbfaf6" stroke-width="0.65"')
    if (j) label(X + 13, Y + 17, p.heightDm, 11, t < 0.5 ? '#ffffff' : '#183943', 500, 'middle')
    else if (p.water) {
      for (const [d, [dx, dz]] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].entries())
        if (p.ports & (1 << d))
          line(X + 13, Y + 13, X + 13 - dx * 13, Y + 13 - dz * 13, '#ecf9fe', 3)
    }
  }
  rect(
    x + 7 * S,
    top + 7 * S,
    3 * S,
    3 * S,
    'none',
    'stroke="#243647" stroke-width="2.5" stroke-dasharray="5 3"',
  )
  if (!j) {
    names.forEach((name, i) => {
      const n = patch.filter((p) => p.terrain === i - 2).length
      const u = x + (i % 4) * 111,
        v = 649 + 32 * Math.floor(i / 4)
      rect(u, v - 13, 15, 15, palette[i])
      label(u + 21, v, name + ' ' + n, 15)
    })
  } else {
    for (let i = 0; i < 221; i++) rect(x + 2 * i, 637, 2, 11, ramp(i / 220))
    label(x, 676, lo + ' dm', 16)
    label(x + W, 676, hi + ' dm', 16, ink, 400, 'end')
  }
}
label(1050, 154, '03    封单与信标时序  /  秒', 21, ink, 600)
const colors = ['#08766c', '#cd7826', '#475187']
const times = (r) => [r.orderLagMs, r.signatureObservedMs - r.release, r.observedLagMs]
const extent = Math.max(3000, ...rounds.flatMap(times).map(Math.abs))
const sec = Math.ceil(extent / 1000)
const X = (v) => 1310 + (v / (sec * 1000)) * 170
for (let i = -sec; i <= sec; i++) {
  const x = X(i * 1000)
  line(x, 205, x, 572, i ? '#d6ded9' : ink, i ? 1 : 1.5)
  label(x, 193, i > 0 ? '+' + i : i, 14, muted, 400, 'middle')
}
rounds.forEach((r, i) => {
  const y = 226 + i * 54
  label(1050, y + 5, 'R' + r.t, 17, ink, 600)
  label(1090, y + 5, '+' + (r.total - (rounds[i - 1]?.total ?? 108)), 15, muted)
  const a = times(r)
  line(X(Math.min(...a)), y, X(Math.max(...a)), y, '#96a6a6', 2)
  a.forEach((v, j) => dot(X(v), y, colors[j]))
})
;['最后可登记块 H−1 的终局通知', '本机收到指定信标签名', '封单块 H 的终局通知'].forEach((s, i) => {
  dot(1057, 605 + i * 31, colors[i])
  label(1072, 611 + i * 31, s, 16)
})
label(1050, 700, '零点为指定信标的计划发布时间。', 15, muted)
line(48, 720, 1492, 720, '#adc0bd')
label(
  48,
  756,
  '虚线为 3 × 3 创世地。共 280 格新增地块，区域内 ' +
    stats.patchEdges +
    ' 条共边，地类聚集指标 Q = ' +
    stats.Q.toFixed(3) +
    '。',
  18,
  ink,
  500,
)
label(
  48,
  792,
  '单次实链轨迹    /    终局与签名时间取本机观测值    /    世界 ' +
    world.slice(0, 16) +
    '…' +
    world.slice(-8),
  16,
  muted,
)
write('.svg', svg + '</g></svg>\n')
