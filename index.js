/**
 * dsh-personal-bot — package-root anchor.
 *
 * The Web client scanner only associates a package's `dsh.client` declaration
 * with a Loader row whose specifier is the bare package name. This row supplies
 * that anchor and mounts the page's read-only Host route; the coordinator tools
 * live at `dsh-personal-bot/tools` inside the preset declaration.
 */
export { apply, inject, name } from './ui-host.js'
