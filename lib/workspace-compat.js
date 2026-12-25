/**
 * Compatibility helpers for DSH workspace records.
 *
 * DSH 0.4 removed `Workspace.path` from the Host registry entity. A workspace
 * now owns a default environment whose first directory is the main directory
 * where new Sessions start. Older DSH releases (and the Web `WorkspaceView`
 * projection) still carry `path`, so readers keep that as a fallback for
 * callers that pass a view instead of a registry entity.
 */

/**
 * Resolve the main working directory of a Workspace registry entity or view.
 *
 * @param registry - the Host `workspaceRegistry` (or undefined in stand-alone callers).
 * @param workspace - a DSH 0.4 registry entity, an older entity, or a Web view.
 * @returns the main directory, or null when it cannot be resolved.
 */
export function workspaceDirectory(registry, workspace) {
  if (!workspace || typeof workspace !== 'object') return null
  const environmentId = workspace.defaultEnvironmentId
  const environments = registry?.environments

  if (typeof environmentId === 'string' && environmentId.length > 0) {
    if (typeof environments?.mainDirectory === 'function') {
      try {
        const directory = environments.mainDirectory(environmentId)
        if (typeof directory === 'string' && directory.length > 0) return directory
      } catch {
        /* fall through to the stored resource or a legacy view */
      }
    }
    try {
      const environment = environments?.get?.(environmentId)
      const resources = Array.isArray(environment?.resources) ? environment.resources : []
      const main = resources.find(
        (resource) => resource?.kind === 'dir' && typeof resource?.path === 'string' && resource.path.length > 0,
      )
      if (main) return main.path
    } catch {
      /* the environment reader may be unavailable or the id unknown */
    }
  }

  return typeof workspace.path === 'string' && workspace.path.length > 0 ? workspace.path : null
}

/**
 * Read the stable Workspace id from a Host entity or Web view.
 *
 * @param workspace - a workspace entity or view.
 * @returns the id, or null when no usable id is present.
 */
export function workspaceIdOf(workspace) {
  if (typeof workspace?.id === 'string' && workspace.id.length > 0) return workspace.id
  if (typeof workspace?.workspaceId === 'string' && workspace.workspaceId.length > 0) return workspace.workspaceId
  return null
}
