export const companionPurpose='It uses your GPU for cloth simulation and 3D hair generation when supported.'

// Use the exact same locally constructed, hash-pinned command for both choices.
export function installInstructions({terminal,command},origin){
  return [
    'Please start Humanoit Companion on the computer where I have '+origin+' open. '+companionPurpose,
    'If Companion is already running, leave it running and help me reconnect. Otherwise, use the command below for both first setup and recovery. It checks for this release on my computer and starts the verified copy without reinstalling it. If the release is missing, it verifies the download, installs it in my home folder and sets up Node.js and Python tools if needed.',
    'Run this exact '+terminal+' command as my user, without administrator access. If you cannot run commands on this computer, show me how to run it myself. Do not stop a running service, delete files or bypass verification.',
    '```'+(terminal==='PowerShell'?'powershell':'sh')+'\n'+command+'\n```',
    'Keep the process running and check its output for “Humanoit Companion ready”. If setup fails, report the error and stop. To diagnose missing tools, use the installer’s Node executable to run services/character-tools/setup.mjs --check from the installed folder.',
    'Once ready, tell me to return to Humanoit. A saved connection should resume automatically. If asked, I will click Connect, verify the address is '+origin+' and choose Allow connection. I will review the publisher terms and choose Download in the editor myself. Leave all approvals, model downloads and decoder installation to me.'
  ].join('\n\n')
}
