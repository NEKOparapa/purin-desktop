import art from '../assets/postcards.json' with { type: 'json' }

const slots = ['edge', 'small', 'left', 'right', 'hero'] as const
type Slot = (typeof slots)[number]
type Placement = {
  motif: string
  x: number
  y: number
  scale: number
  angle: number
}

// Latin words match whole words. Chinese phrases don't need spaces.
function keywords(words: string[]) {
  return words.length
    ? new RegExp(
        words
          .map((word) => (/^[a-z]+$/.test(word) ? '\\b' + word + '\\b' : word))
          .join('|'),
      )
    : null
}

const topics = art.topics.map((topic) => ({
  ...topic,
  matches: keywords(topic.words),
  subjects: topic.subjects.map(({ motif, words }) => ({
    motif,
    matches: keywords(words),
  })),
}))

function topicFor(text: string) {
  return topics.find((topic) => topic.matches?.test(text))
}

// Same UTF-16 seed and unsigned 32-bit arithmetic as the Flutter renderer.
function randomIndex(id: string) {
  let state = 2166136261
  for (let i = 0; i < id.length; i++)
    state = Math.imul(state ^ id.charCodeAt(i), 16777619)
  return (length: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return (state >>> 8) % length
  }
}

export function postcard(id: string, title: string, summary: string) {
  const heading = title.toLowerCase()
  const description = summary.toLowerCase()
  // Use the summary when the title has no clear theme.
  const topic =
    topicFor(heading) ?? topicFor(description) ?? topics[topics.length - 1]
  const subject =
    topic.subjects.find((s) => s.matches?.test(heading)) ??
    topic.subjects.find((s) => s.matches?.test(description))
  const next = randomIndex(id)
  const pick = <T>(values: T[]) => values[next(values.length)]
  const palette = pick(topic.palettes)
  const layout = pick(art.layouts)
  const layers: Placement[] = []
  function add(
    motif: string,
    x: number,
    y: number,
    scale: number,
    angle: number,
  ) {
    layers.push({ motif, x, y, scale, angle })
  }
  add(pick(topic.backgrounds), 190 + next(21), 55 + next(11), 1, next(9) - 4)
  if (topic.id === 'walk' || topic.id === 'journey')
    add('trail', 200, 60, 1, next(11) - 5)
  for (let i = 0; i < 10; i++) {
    add(
      pick(topic.marks),
      6 + i * 41 + next(22),
      (i % 2 ? 76 : 9) + next(37),
      (11 + next(11)) / 100,
      next(51) - 25,
    )
  }

  // Reserve the main subject first, then pick distinct supporting objects.
  const chosen = new Map<Slot, string>()
  for (const slot of [...slots].reverse()) {
    const pool = slot === 'hero' && subject ? [subject.motif] : topic[slot]
    const options = pool.filter((name) => ![...chosen.values()].includes(name))
    if (options.length) chosen.set(slot, pick(options))
  }
  for (const slot of slots) {
    const motif = chosen.get(slot)
    if (!motif) continue
    const [x, y, scale, angle] = layout[slot]
    add(
      motif,
      x + next(13) - 6,
      y + next(7) - 3,
      (scale * (94 + next(12))) / 100,
      angle + next(15) - 7,
    )
  }
  return { topic: topic.id, palette, layers }
}

type Shape = { color: string; path: string; width?: number }
const drawings: Record<string, Shape[]> = art.drawings
const palettes: Record<string, Record<string, string>> = art.palettes

// Only packaged vector shapes and numeric transforms enter the image.
// Keep each card a single lazy-loaded image, even in a large inbox.
export function postcardImage(id: string, title: string, summary: string) {
  const { palette, layers } = postcard(id, title, summary)
  const colors = palettes[palette]
  const body = layers.map(({ motif, x, y, scale, angle }) => {
    const paths = drawings[motif].map(({ color, width, path }) => {
      const ink = colors[color] ?? color
      const style = width
        ? `fill="none" stroke="${ink}" stroke-width="${width}"`
        : `fill="${ink}"`
      return `<path ${style} d="${path}"/>`
    })
    return `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${scale})">${paths.join('')}</g>`
  })
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="120" stroke-linecap="round" stroke-linejoin="round">
    <rect width="400" height="120" fill="${colors.base}"/>${body.join('')}
  </svg>`
  return 'data:image/svg+xml,' + encodeURIComponent(svg)
}
