// Minimal DASH manifest reader for v.redd.it (no DOM needed, so it is unit-testable).
// Picks the highest-bandwidth video and the best audio representation.

export interface DashRep {
  kind: 'video' | 'audio'
  url: string
  bandwidth: number
  width?: number
  height?: number
}

export interface DashPick {
  video?: DashRep
  audio?: DashRep
  all: DashRep[]
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of tag.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = m[2]
  return out
}

function decodeXml(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
}

export function parseMpd(xml: string, mpdUrl: string): DashPick {
  const all: DashRep[] = []
  const setRe = /<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/g
  for (const set of xml.matchAll(setRe)) {
    const setAttrs = attrs(set[1])
    const repRe = /<Representation\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Representation>)/g
    for (const rep of set[2].matchAll(repRe)) {
      const a = attrs(rep[1])
      const type = (setAttrs.contentType ?? a.contentType ?? setAttrs.mimeType ?? a.mimeType ?? '').toLowerCase()
      const kind = type.startsWith('audio') ? 'audio' : type.startsWith('video') ? 'video' : a.height ? 'video' : undefined
      const base = /<BaseURL>([\s\S]*?)<\/BaseURL>/.exec(rep[2] ?? '')?.[1]?.trim()
      if (!kind || !base) continue
      all.push({
        kind,
        url: new URL(decodeXml(base), mpdUrl).toString(),
        bandwidth: Number(a.bandwidth ?? 0),
        width: a.width ? Number(a.width) : undefined,
        height: a.height ? Number(a.height) : undefined,
      })
    }
  }
  const best = (k: 'video' | 'audio') =>
    all
      .filter((r) => r.kind === k)
      .sort((x, y) => (y.height ?? 0) - (x.height ?? 0) || y.bandwidth - x.bandwidth)[0]
  return { video: best('video'), audio: best('audio'), all }
}
