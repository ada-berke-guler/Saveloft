import { describe, expect, it } from 'vitest'
import { entriesFromCsv, parseCsv } from '../src/jobs/csvImport'
import { itemFolder, safeSegment, slugify, userFolderDir } from '../src/download/files'
import { itemsToCsv } from '../src/jobs/library'
import type { Item } from '../src/types'

describe('CSV import', () => {
  it('parses quoted fields and CRLF', () => {
    expect(parseCsv('id,permalink\r\n"a,b","x ""q"""\r\nc,d\n')).toEqual([
      ['id', 'permalink'],
      ['a,b', 'x "q"'],
      ['c', 'd'],
    ])
  })
  it('builds fullnames from saved_posts.csv and saved_comments.csv', () => {
    const posts = entriesFromCsv('saved_posts.csv', 'id,permalink\nabc123,https://www.reddit.com/r/pics/comments/abc123/title/\n')
    expect(posts).toEqual([{ fullname: 't3_abc123', permalink: 'https://www.reddit.com/r/pics/comments/abc123/title/' }])
    const comments = entriesFromCsv('saved_comments.csv', 'id,permalink\nxyz9,https://www.reddit.com/r/pics/comments/abc123/title/xyz9/\n')
    expect(comments[0].fullname).toBe('t1_xyz9')
  })
  it('detects comments by permalink when the file name is unknown', () => {
    const e = entriesFromCsv('export.csv', 'id,permalink\nxyz9,https://www.reddit.com/r/a/comments/p1/t/xyz9/\npp,https://www.reddit.com/r/a/comments/pp/t/\n')
    expect(e.map((x) => x.fullname)).toEqual(['t1_xyz9', 't3_pp'])
  })
  it('rejects files without an id column', () => {
    expect(() => entriesFromCsv('x.csv', 'foo,bar\n1,2')).toThrow(/id/)
  })
})

describe('file naming', () => {
  it('safeSegment strips Windows-illegal characters', () => {
    expect(safeSegment('a<b>c:d"e/f\\g|h?i*j. ')).toBe('abcdefghij')
    expect(safeSegment('CON')).toBe('_CON')
  })
  it('slugify', () => {
    expect(slugify('Héllo, World! — 2024')).toBe('hello-world-2024')
    expect(slugify('!!!')).toBe('untitled')
  })
  it('itemFolder matches the PRD layout', () => {
    const it = { id: 't3_abc123', subreddit: 'pics', title: 'A nice photo', body_md: '', created_utc: 1700000000 } as Item
    expect(itemFolder(it)).toBe('Saveloft/pics/2023-11-14_abc123_a-nice-photo')
  })
})

describe('library CSV', () => {
  it('escapes commas and quotes', () => {
    const csv = itemsToCsv([{ id: 't3_a', title: 'Hi, "you"', subreddit: 's', author: 'u', permalink: 'p', type: 'text', status: 'saved', created_utc: 1, tags: ['a', 'b'] } as Item])
    expect(csv.split('\r\n')[1]).toBe('t3_a,"Hi, ""you""",s,u,p,text,saved,1,a; b')
  })
})

describe('user folder download dir', () => {
  const subs = new Set(['pics', 'aww'])
  it('uses the folder name under Saveloft/', () => {
    expect(userFolderDir('My cats', subs)).toBe('Saveloft/My cats')
  })
  it('removes characters Windows forbids', () => {
    expect(userFolderDir('a/b: c?*', subs)).toBe('Saveloft/ab c')
    expect(userFolderDir('???', subs)).toBe('Saveloft/folder')
  })
  it('keeps clear of subreddit folders, device names and the app folders', () => {
    expect(userFolderDir('Pics', subs)).toBe('Saveloft/Pics (folder)')
    expect(userFolderDir('con', subs)).toBe('Saveloft/con (folder)')
    expect(userFolderDir('_library', subs)).toBe('Saveloft/library (folder)')
    expect(userFolderDir('unknown', subs)).toBe('Saveloft/unknown (folder)')
  })
})
