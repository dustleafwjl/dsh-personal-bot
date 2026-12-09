import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyReleaseFailure, releaseConfirmation, validateReleaseConfirmation } from '../lib/release.js'

test('release confirmation names the exact package, version and registry', () => {
  const plan = { name: 'dsh-projdict', version: '0.1.0', registry: 'https://registry.npmjs.org' }
  assert.equal(releaseConfirmation(plan), 'PUBLISH dsh-projdict@0.1.0 -> https://registry.npmjs.org')
  assert.equal(validateReleaseConfirmation(plan, releaseConfirmation(plan)), true)
  assert.equal(validateReleaseConfirmation(plan, 'PUBLISH something-else@1.0.0 -> https://registry.npmjs.org'), false)
})

test('release failures translate login, OTP, 403, version conflict and mirror hints', () => {
  assert.match(classifyReleaseFailure('npm error code ENEEDAUTH'), /npm login/)
  assert.match(classifyReleaseFailure('npm error code EOTP one-time password'), /2FA|OTP/)
  assert.match(classifyReleaseFailure('npm error code E403 forbidden'), /403|registry/)
  assert.match(classifyReleaseFailure('npm error 409 conflict version already exists'), /版本已存在/)
  assert.match(classifyReleaseFailure('getaddrinfo ENOTFOUND registry.npmjs.org'), /网络失败/)
})
