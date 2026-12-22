// Persona: the character editor, based on Humanoit by Avetis Zakharyan (MIT, see LICENSE and LICENSES.md).
// Local development only. The character runtime is never in git or in a build: PERSONA_HOME names the folder that holds it.
import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'
import {localModelOnly} from './scripts/character-runtime/isolated.mjs'
import {libraryPreview} from './services/library-preview.mjs'
import {projects} from './services/projects.mjs'
import {previewVersionPlugin} from './services/preview-version.mjs'

const port=5848
const path=name=>fileURLToPath(new URL(name,import.meta.url))

export default defineConfig(async ({command})=>{
  const home=process.env.PERSONA_HOME
  if(command!=='serve')throw Error('Persona has no build yet: it runs on the local development server only')
  if(!home)throw Error('Set PERSONA_HOME to the folder that holds PrivateAssets/CharacterRuntime')
  return {
    define:{'import.meta.env.HUMANOIT_WEB_LIBRARY':true,'import.meta.env.HUMANOIT_PROFILE_ONLY':true,
      'import.meta.env.HUMANOIT_STUDENT':true,'import.meta.env.HUMANOIT_NATIVE_TILES':true,__HUMANOIT_DEV_MCP__:'null'},
    resolve:{alias:{'@/editor':path('./src/app/nixie/vfx-editor/editor'),'@/lib':path('./src/app/nixie/vfx-editor/lib')}},
    esbuild:{jsx:'automatic'},
    base:'./',
    worker:{format:'es',plugins:()=>[previewVersionPlugin(false)]},
    plugins:[previewVersionPlugin(false),projects,await localModelOnly(home),libraryPreview(home)],
    optimizeDeps:{include:['react','react-dom','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','lucide-react','clsx','tailwind-merge','three','three/addons/loaders/GLTFLoader.js','three/addons/loaders/OBJLoader.js','three/addons/loaders/DRACOLoader.js','three/addons/libs/meshopt_decoder.module.js','three/addons/controls/OrbitControls.js','three/addons/exporters/GLTFExporter.js','three/addons/exporters/OBJExporter.js','fflate','lucide','meshoptimizer/meshopt_simplifier.module.js','three-mesh-bvh']},
    server:{hmr:false,host:'127.0.0.1',port,strictPort:true,fs:{deny:['.env','.env.*','*.{crt,pem}','**/.git/**']}}
  }
})
