/**
 * Release workflow helpers: human-readable npm/Git failures and the exact
 * confirmation line an irreversible publish requires. No credentials are
 * read, written, or included.
 */

/** Translate common npm/git release failures into a next action. */
export function classifyReleaseFailure(text) {
  const raw = String(text ?? '')
  const lower = raw.toLowerCase()
  if (/eneedauth|need auth|not logged in|unauthorized/.test(lower)) {
    return '未登录 npm。请在终端执行 npm login，或把 Access Token 写入 ~/.npmrc；不要把 token 发给我。'
  }
  if (/eotp|one-time password|otp|2fa|two-factor/.test(lower)) {
    return '缺少一次性验证码/2FA。请用户本人在终端完成 npm 的 OTP 验证，然后重试发布。'
  }
  if (/e403|403|forbidden|permission/.test(lower)) {
    return 'npm 返回 403 权限错误。常见原因：token 无 publish 权限、registry 被换成镜像、包名属于别人。请先核对 registry 与 npm 账号权限。'
  }
  if (/e409|409|version.*exist|cannot publish over/.test(lower)) {
    return '该版本已存在。请先提升 package.json version 并更新 CHANGELOG，再重新检查发布。'
  }
  if (/e404|404|not found/.test(lower)) {
    return 'npm 返回 404。可能是包名尚未占用（可用），也可能是 registry/包名错误；请用 npm view 核对。'
  }
  if (/econn|network|timeout|etimedout|enotfound/.test(lower)) {
    return '网络失败。检查网络/registry 连通性后重试；不要连续盲发。'
  }
  return raw.trim().slice(-1200) || '发布命令失败，请查看上面的原始输出。'
}

/** The exact line the user must approve; includes package, version and registry. */
export function releaseConfirmation(plan) {
  return `PUBLISH ${plan.name}@${plan.version} -> ${plan.registry}`
}

/** Whether a supplied confirmation names this exact plan. */
export function validateReleaseConfirmation(plan, confirmation) {
  return typeof confirmation === 'string' && confirmation.trim() === releaseConfirmation(plan)
}
