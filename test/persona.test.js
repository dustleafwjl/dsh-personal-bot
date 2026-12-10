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
