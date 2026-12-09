import assert from 'node:assert/strict'
import test from 'node:test'
import { isUnhelpfulAnswer, rankCandidates } from '../lib/routing.js'

const question = '当前是否还有未完成的功能项'

test('routing ranks topic relevance above running activity and explains why', () => {
  const ranked = rankCandidates(
    [
      {
        id: 'ssh',
        title: '检查当前电脑的 SSH 配置',
        recentText: '检查 ssh 端口和密钥',
        path: 'D:\\Workspace\\dsh-projdict-wp',
        running: true,
        updatedAt: 300,
      },
      {
        id: 'prd',
        title: 'PRD开发与独立插件实现',
        recentText: '功能项还剩两个未完成：发布状态和项目字典',
        path: 'D:\\Workspace\\dsh-projdict-wp',
        running: false,
        updatedAt: 100,
      },
      {
        id: 'npm',
        title: '提交插件到 dsh 官方插件库',
        recentText: 'npm 发布未完成',
        path: 'D:\\Workspace\\dsh-projdict-wp',
        running: false,
        updatedAt: 200,
      },
    ],
    question,
  )
  assert.equal(ranked[0].id, 'prd')
  assert.ok(ranked[0].score > ranked[1].score)
  assert.ok(ranked[0].matchedKeywords.includes('功能'))
  assert.match(ranked[0].reasons.join(' '), /命中/)
})

test('answer quality catches refusals and the npm-only partial answer', () => {
  assert.equal(isUnhelpfulAnswer('不知道', question), true)
  assert.equal(isUnhelpfulAnswer('npm 发布未完成', question), true)
  assert.equal(isUnhelpfulAnswer('', question), true)
  assert.equal(isUnhelpfulAnswer('功能项还剩两个未完成：发布状态和项目字典', question), false)
  assert.equal(isUnhelpfulAnswer('项目目前进展正常，构建通过', '现在项目怎么样？'), false)
})
