// Where a lane skips 10 kb or more of the reference the display opens a hole in
// it, so that what follows stays under its own place there. A skip then drew as
// a block, as wide at the lane as at the reference, though the lane has no base
// there, and one under 10 kb as a triangle. Without the holes each comes to a
// point: where the lane's two sides meet. That says how the haplotype is laid
// out against the reference and no more, as the key's "skips" does; whether it
// lacks the sequence the graph cannot tell

import Plugin from '@jbrowse/core/Plugin'
import { extendDisplayType } from '@jbrowse/core/pluggableElementTypes'

import type PluginManager from '@jbrowse/core/PluginManager'

const none = () => []

export default class NoHolesPlugin extends Plugin {
  name = 'NoHolesPlugin'

  install(pluginManager: PluginManager) {
    extendDisplayType(pluginManager, 'MultiWaySyntenyDisplay', stateModel =>
      stateModel.views(() => ({
        get laneOpenings() {
          return none
        },
      })),
    )
  }
}
