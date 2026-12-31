const assert = require('node:assert/strict')
const test = require('node:test')
const { postcard, postcardImage } = require('../src/lib/postcard.ts')
const art = require('../src/assets/postcards.json')

test('cover generation matches the mobile reference and title takes priority', () => {
  const card = postcard('0', '沿着湖边，慢慢走一圈', '附近有一家咖啡店')
  assert.equal(card.topic, 'walk')
  assert.equal(card.palette, 'pool')
  assert.equal(card.layers[0].motif, 'route')
  assert.deepEqual(card.layers.at(-1), { motif: 'sail', x: 201, y: 57, scale: 1.0176, angle: -3 })
  assert.equal(postcard('mat_a5c', '记下来', '关于咖啡的笔记').layers.at(-1).motif, 'cup')
  assert.equal(postcard('a', 'Forest hours', '').topic, 'everyday')
  assert.equal(postcard('a', 'Rainy BIKE ride', '').layers.at(-1).motif, 'bike')
})

test('two walks can have different subjects and the same title can generate varied cards', () => {
  const hero = text => postcard('a', text, '').layers.at(-1).motif
  assert.equal(hero('雨后的公园'), 'umbrella')
  assert.equal(hero('周末轻徒步'), 'pack')
  const images = Array.from({ length: 24 }, (_, i) => postcardImage(String(i), '散步', ''))
  assert.equal(new Set(images).size, images.length)
  assert.equal(images[0], postcardImage('0', '散步', ''))
  const source = decodeURIComponent(postcardImage('id_1', '<script>private</script>', 'do not copy'))
  assert.doesNotMatch(source, /private|do not copy|<script>|id_1/)
})

test('template references resolve to bundled drawings and palette colors', () => {
  for (const topic of art.topics) {
    const parts = [...topic.backgrounds, ...topic.marks, ...topic.subjects.map(s => s.motif), 'trail']
    for (const slot of Object.keys(art.layouts[0])) {
      parts.push(...topic[slot])
      for (const layout of art.layouts) assert.equal(layout[slot].length, 4)
    }
    for (const key of topic.palettes) {
      const palette = art.palettes[key]
      assert.ok(palette.base)
      for (const part of parts) {
        for (const { color } of art.drawings[part]) {
          assert.match(palette[color] || color, /^#[0-9a-f]{6}$/i)
        }
      }
    }
  }
})
