# Persona

A character editor shown in Orbit. Based on [Humanoit](https://github.com/azakhary/humanoit) by Avetis Zakharyan (MIT, `LICENSE`).
`LICENSES.md` lists what is **not** MIT: the character model, rig data and textures have their own publisher terms and are
not in this repository.

Local development only:

```powershell
$env:PERSONA_HOME="D:\humanoit-preview"; bun run --cwd packages/persona dev
```

Then set `NEXT_PUBLIC_PERSONA_URL=http://127.0.0.1:5848/editor.html` for the web app.

Preview images, the Humanoit logo and the wizard template are not MIT, so they are not in git: expect broken pictures in a fresh checkout.
