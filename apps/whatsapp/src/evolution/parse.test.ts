import { expect, test } from 'bun:test'
import { parseWebhook } from './parse'

type Data = Record<string, unknown>

function upsert(
  data: { remoteJid?: string; remoteJidAlt?: string; fromMe?: boolean; pushName?: string; message?: Data; messageTimestamp?: number },
  event = 'messages.upsert',
) {
  const { remoteJid, remoteJidAlt, fromMe, ...rest } = data
  return {
    event,
    data: {
      key: remoteJid === undefined ? undefined : { remoteJid, remoteJidAlt, fromMe: fromMe ?? false, id: 'M1' },
      messageTimestamp: 1765800000,
      ...rest,
    },
  }
}

const JID = '5511999998888@s.whatsapp.net'

test('text message', () =>
  expect(
    parseWebhook(upsert({ remoteJid: JID, pushName: 'Maria', message: { conversation: 'oi' }, messageTimestamp: 1765800000 })),
  ).toEqual({
    phone: '5511999998888',
    contactName: 'Maria',
    fromMe: false,
    messageId: 'M1',
    kind: 'texto',
    text: 'oi',
    sentAt: new Date(1765800000 * 1000),
  }))

test('extendedTextMessage text', () =>
  expect(parseWebhook(upsert({ remoteJid: JID, message: { extendedTextMessage: { text: 'link' } } }))?.text).toBe('link'))

test('@lid resolves phone from remoteJidAlt', () =>
  expect(
    parseWebhook(upsert({ remoteJid: 'abc@lid', remoteJidAlt: JID, message: { conversation: 'oi' } }))?.phone,
  ).toBe('5511999998888'))

test('@lid without alt keeps the raw jid', () =>
  expect(parseWebhook(upsert({ remoteJid: 'abc@lid', message: { conversation: 'oi' } }))?.phone).toBe('abc@lid'))

test('image with caption is foto with text', () => {
  const e = parseWebhook(upsert({ remoteJid: JID, message: { imageMessage: { caption: 'tela azul' } } }))
  expect(e?.kind).toBe('foto')
  expect(e?.text).toBe('tela azul')
})

test('image without caption has null text', () =>
  expect(parseWebhook(upsert({ remoteJid: JID, message: { imageMessage: {} } }))?.text).toBeNull())

test('audio, video, document', () => {
  const kind = (message: Data) => parseWebhook(upsert({ remoteJid: JID, message }))?.kind
  expect(kind({ audioMessage: {} })).toBe('audio')
  expect(kind({ videoMessage: {} })).toBe('outro')
  expect(kind({ documentMessage: {} })).toBe('outro')
  expect(kind({ stickerMessage: {} })).toBe('outro')
})

test('fromMe is kept', () =>
  expect(parseWebhook(upsert({ remoteJid: JID, fromMe: true, message: { conversation: 'oi' } }))?.fromMe).toBe(true))

test('ignored: group, status broadcast, other events, missing key', () => {
  const message = { conversation: 'oi' }
  expect(parseWebhook(upsert({ remoteJid: '120363@g.us', message }))).toBeNull()
  expect(parseWebhook(upsert({ remoteJid: 'status@broadcast', message }))).toBeNull()
  expect(parseWebhook(upsert({ remoteJid: JID, message }, 'connection.update'))).toBeNull()
  expect(parseWebhook(upsert({ remoteJid: JID, message }, 'call'))).toBeNull()
  expect(parseWebhook(upsert({ message }))).toBeNull()
  expect(parseWebhook(null)).toBeNull()
  expect(parseWebhook('x')).toBeNull()
})

test('missing pushName gives empty contactName', () =>
  expect(parseWebhook(upsert({ remoteJid: JID, message: { conversation: 'oi' } }))?.contactName).toBe(''))

test('wrapped messages are unwrapped', () => {
  const parse = (message: Data) => parseWebhook(upsert({ remoteJid: JID, message }))
  for (const w of ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension']) {
    expect(parse({ [w]: { message: { conversation: 'oi' } } })).toMatchObject({ kind: 'texto', text: 'oi' })
    expect(parse({ [w]: { message: { imageMessage: { caption: 'tela' } } } })).toMatchObject({ kind: 'foto', text: 'tela' })
  }
  expect(parse({ ephemeralMessage: { message: { viewOnceMessage: { message: { conversation: 'x' } } } } })?.text).toBe('x')
  expect(parse({ documentWithCaptionMessage: { message: { documentMessage: {} } } })?.kind).toBe('outro')
})

test('ignored: reactions, protocol messages, newsletter and broadcast lists', () => {
  expect(parseWebhook(upsert({ remoteJid: JID, message: { reactionMessage: { text: 'x' } } }))).toBeNull()
  expect(parseWebhook(upsert({ remoteJid: JID, message: { protocolMessage: {} } }))).toBeNull()
  expect(parseWebhook(upsert({ remoteJid: '1203@newsletter', message: { conversation: 'oi' } }))).toBeNull()
  expect(parseWebhook(upsert({ remoteJid: '1203@broadcast', message: { conversation: 'oi' } }))).toBeNull()
})
