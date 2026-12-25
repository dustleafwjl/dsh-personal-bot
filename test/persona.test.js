import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/** The citation behaviour must live in the persona, not in the Workbench list. */
test('persona requires quoting the user words a reply answers', () => {
  const yaml = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(yaml, /【引用用户原话】/)
  assert.match(yaml, /> 用户：/)
  assert.match(yaml, /不超过? 40 字|40 字/, 'quotes stay short')
  assert.match(yaml, /逐条引用、逐条作答/, 'multiple questions are quoted one by one')
  assert.match(yaml, /不改写|不概括|不补全/, 'the original wording is preserved')
  assert.match(yaml, /不.*写进工作台/, 'citations are reply behaviour, not a Workbench list')
})

test('persona treats the state pack as authoritative over a compaction summary', () => {
  const yaml = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(yaml, /【状态包权威】/)
  assert.match(yaml, /以包为准/)
  assert.match(yaml, /context_gap/)
  assert.match(yaml, /personal_bot_decision_add/)
  assert.match(yaml, /thresholdRatio: 0\.58/)
  assert.match(yaml, /retainTail: true/)
  assert.match(yaml, /retainRatio: 0\.08/)
  assert.match(yaml, /maxTokens: 8192/)
  assert.match(yaml, /personal-bot-context/)
  assert.doesNotMatch(yaml, /\bcwd\s*(?:设为|设为项目|：|:)/, 'DSH 0.4 subagent no longer accepts cwd')
  assert.match(yaml, /subagent 不再接受 cwd/)
  assert.match(yaml, /subagent 工具参数 `agent_preset`/)
  assert.match(yaml, /send_message 的 `agent` 参数/)
})
