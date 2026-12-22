// The manifest supplies digests and size only. Never paste a server-provided
// command, arbitrary URL, label or path into a user's terminal.
export const maxCompanionBytes=20000000

// Archive hashes from https://nodejs.org/dist/v24.24.0/SHASUMS256.txt.
// The second digest verifies the extracted executable, including on reuse.
const version='v24.24.0'
const nodeDist='https://nodejs.org/dist/'+version+'/'
const runtime={
  darwin:{
    arm64:['a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14','83f766c7d54f39f0f8f99bf6ae4364c1db505399c2fb270155d3d975d2789c37'],
    x64:['584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272','2e7ddcf69ddc3c213d7bf1e9d01cfa979e8b2d55473968f74c3f2f8d7de987b1']
  },
  linux:{
    arm64:['b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8','b8f5804352b9aa4f85b08680b5f0f9d98b3fa1f8962ba6666b81bc9d4e1bc04d'],
    x64:['dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937','33a44002e9325102d5c6b62ded489d780fa5de598991538bc3c83187718ce48f']
  },
  win:{x64:['97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc','48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e']}
}

// The data root, as in services/humanoit-home.mjs: HUMANOIT_HOME or ~/Humanoit.
// The command changes directory, so it stops on a relative root before it
// downloads or writes anything.
const shellGuard='case "${HUMANOIT_HOME:-/}" in /*) ;; *) echo \'HUMANOIT_HOME requires an absolute path.\' >&2; exit 1;; esac'
const powershellGuard="if ($env:HUMANOIT_HOME -and $env:HUMANOIT_HOME -notmatch '^([A-Za-z]:[\\\\/]|[\\\\/]{2})') { throw 'HUMANOIT_HOME requires an absolute path.' }"
const shellRoot='${HUMANOIT_HOME:-${HOME:?}/Humanoit}'
const powershellRoot="$(if ($env:HUMANOIT_HOME) { $env:HUMANOIT_HOME } else { Join-Path $HOME 'Humanoit' })"

function shellRuntime(platform,hash){
  const os=platform==='linux'?'linux':'darwin'
  const select=arch=>{
    const [archive,exe]=runtime[os][arch]
    return 'pkg=node-'+version+'-'+os+'-'+arch+'; archive='+archive+'; exe='+exe
  }
  return [
    'runtime=node',
    "if command -v node >/dev/null && node -e 'var v=process.versions.node.split(\".\"); process.exit(+v[0]>22||+v[0]===22&&+v[1]>=12?0:1)'; then :; else "+
      'case "$(uname -m)" in arm64|aarch64) '+select('arm64')+';; x86_64|amd64) '+select('x64')+
      ";; *) echo 'Unsupported CPU. Install Node.js 22.12 or later.' >&2; exit 1;; esac",
    'tools="'+shellRoot+'/Tools"',
    'runtime="$tools/$pkg/bin/node"',
    'if [ ! -e "$runtime" ]; then '+
      'echo "Installing $pkg for Humanoit..."; '+
      '(tmp=$(mktemp -d "${TMPDIR:-/tmp}/humanoit-node.XXXXXXXX") && cd "$tmp" && '+
      'curl -qfsS --max-filesize 70000000 "'+nodeDist+'$pkg.tar.gz" -o node.tgz && '+
      'echo "$archive  node.tgz" | '+hash+' -c - && '+
      'tar -xzf node.tgz "$pkg/bin/node" "$pkg/LICENSE" && '+
      'mkdir -p "$tools" && mv "$pkg" "$tools/" && rm node.tgz && cd .. && rmdir "$tmp") || exit 1; fi',
    '(cd "$tools/$pkg" && echo "$exe  bin/node" | '+hash+' -c -) || { echo "Check the cached runtime at $tools/$pkg" >&2; exit 1; }; fi'
  ].join('; ')
}

function windowsRuntime(){
  const pkg='node-'+version+'-win-x64'
  const [archive,exe]=runtime.win.x64
  return [
    "$runtime=Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source",
    "if ($runtime) { try { if ([version](& $runtime -p 'process.versions.node') -lt [version]'22.12.0') { $runtime=$null } } catch { $runtime=$null } }",
    "if (-not $runtime) { $tools=Join-Path "+powershellRoot+" 'Tools'",
    "$runtime=Join-Path $tools '"+pkg+"/node.exe'",
    "if (-not (Test-Path -LiteralPath $runtime)) { Write-Host 'Installing Node.js for Humanoit...'",
    "$tmp=Join-Path ([IO.Path]::GetTempPath()) ('humanoit-node.'+[guid]::NewGuid().ToString('N'))",
    "$null=New-Item -ItemType Directory -Path $tmp",
    "$bundle=Join-Path $tmp 'node.zip'",
    "curl.exe -qfsS --max-filesize 70000000 '"+nodeDist+pkg+".zip' -o $bundle",
    "if ($LASTEXITCODE -ne 0 -or (Get-FileHash -Algorithm SHA256 -LiteralPath $bundle).Hash -ne '"+archive+"') { throw 'Node.js download failed verification.' }",
    "tar.exe -xf $bundle -C $tmp '"+pkg+"/node.exe' '"+pkg+"/LICENSE'",
    "if ($LASTEXITCODE -ne 0) { throw 'Node.js extraction failed.' }",
    "$null=[IO.Directory]::CreateDirectory($tools)",
    "Move-Item -LiteralPath (Join-Path $tmp '"+pkg+"') -Destination $tools",
    "Remove-Item -LiteralPath $bundle",
    "[IO.Directory]::Delete($tmp) }",
    "if ((Get-FileHash -Algorithm SHA256 -LiteralPath $runtime).Hash -ne '"+exe+"') { throw \"Check the cached Node.js runtime at $runtime\" } }"
  ].join('; ')
}

export function companionCommand(manifest,origin,platform){
  if(!/^(?:https:\/\/[a-z0-9.-]+|http:\/\/(?:localhost|127\.0\.0\.1))(?::\d{1,5})?$/.test(origin)||
    new URL(origin).origin!==origin)throw Error('Untrusted editor address.')
  if(manifest?.protocol!==1||!Array.isArray(manifest.downloads))throw Error('Invalid Companion manifest.')
  const item=manifest.downloads.find(row=>row?.platform==='cli'&&row.arch==='any')
  const sha=item?.sha256
  const installer=item?.installerSha256
  if(typeof sha!=='string'||!/^[a-f0-9]{64}$/.test(sha)||item.file!=='humanoit-companion-cli-'+sha.slice(0,16)+'.zip'||
    installer!==undefined&&(typeof installer!=='string'||!/^[a-f0-9]{64}$/.test(installer))||
    !Number.isSafeInteger(item.size)||item.size<=0||item.size>maxCompanionBytes)throw Error('Invalid Companion package.')
  const url=origin+'/companion/'+item.file
  const windows=platform==='windows'
  const terminal=windows?'PowerShell':'Terminal'
  // Quote the protocol constraint because zsh expands words beginning with "=".
  const curl=(windows?'curl.exe':'curl')+" -qfsSL --proto-redir '=https' --max-redirs 1 --max-filesize "+maxCompanionBytes+" '"+url+"' -o "
  const hash=platform==='linux'?'sha256sum':'shasum -a 256'
  const release='Companion/'+sha.slice(0,16)
  const fresh=windows?[
    "$dir=Join-Path ([IO.Path]::GetTempPath()) ('humanoit.'+[guid]::NewGuid().ToString('N'))",
    "$null=New-Item -ItemType Directory -Path $dir",
    "$zip=Join-Path $dir 'companion.zip'",
    curl+'$zip',
    "if ($LASTEXITCODE -ne 0 -or (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash -ne '"+sha+"') { throw 'Companion download failed verification.' }",
    "Expand-Archive -LiteralPath $zip -DestinationPath $dir",
    "$entry=Join-Path $dir 'Humanoit Companion/install.mjs'"
  ].join('; '):[
    'dir=$(mktemp -d "${TMPDIR:-/tmp}/humanoit.XXXXXXXX")',
    'cd "$dir"',
    curl+'companion.zip',
    "echo '"+sha+"  companion.zip' | "+hash+" -c -",
    'unzip -q companion.zip',
    "entry='Humanoit Companion/install.mjs'"
  ].join(' && ')
  // Older manifests only pin the ZIP and still need the original download.
  // For current releases, authenticate the local verifier before running it.
  const select=!installer?fresh:windows?[
    "$release=Join-Path "+powershellRoot+" '"+release+"'",
    "if (Test-Path -LiteralPath $release) { $entry=Join-Path $release 'install.mjs'",
    "if ((Get-FileHash -Algorithm SHA256 -LiteralPath $entry).Hash -ne '"+installer+"') { throw \"Companion changed. Move $release aside and try again.\" } } else { "+fresh+" }"
  ].join('; '):[
    'release="'+shellRoot+'/'+release+'"',
    'if [ -e "$release" ] || [ -L "$release" ]; then '+
      '(cd "$release" && echo "'+installer+'  install.mjs" | '+hash+' -c -) || '+
      '{ echo "Companion changed. Move $release aside and try again." >&2; exit 1; }; '+
      'entry="$release/install.mjs"; else '+fresh+'; fi'
  ].join(' && ')
  const command=windows?[
    "& { $ErrorActionPreference='Stop'",
    powershellGuard,
    select,
    windowsRuntime(),
    "& $runtime $entry",
    "if ($LASTEXITCODE -ne 0) { throw 'Companion stopped. Review the message above.' } }"
  ].join('; '):'('+[
    'umask 077',
    shellGuard,
    select,
    '{ '+shellRuntime(platform,hash)+'; }',
    'exec "$runtime" "$entry"'
  ].join(' && ')+')'
  return {terminal,command,size:item.size}
}
