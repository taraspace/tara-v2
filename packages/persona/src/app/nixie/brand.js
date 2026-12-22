import pkg from '../../../package.json' with {type:'json'}
import {h,span} from '../ui.js'

const version='v'+pkg.version.replace(/^(\d+\.\d+)\.0$/,'$1')
export const versionLabel=()=>h('small','pg-brand-version',version)
export const editorName=()=>h('strong','pg-brand-name','Humanoit',span('',' Editor'),versionLabel())
