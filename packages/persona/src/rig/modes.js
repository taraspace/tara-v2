// Reading the rig mode does not require the installed animation catalog.
export const modes=['joints','shapes']
export const rigTypes=[['joints','Joints only'],['shapes','Joints and shapes']]
export const isRigged=s=>[1,2].includes(s?.rig?.version)&&modes.includes(s.rig.mode)
