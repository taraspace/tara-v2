export const editorAutofillScopeProps = {
  "data-lpignore": "true",
  "data-1p-ignore": "true",
  "data-bwignore": "true",
  "data-form-type": "other",
} as const;

export const editorTextInputProps = {
  ...editorAutofillScopeProps,
  autoComplete: "off",
  autoCapitalize: "off",
  autoCorrect: "off",
  spellCheck: false,
} as const;

export const editorNumberInputProps = {
  ...editorAutofillScopeProps,
  autoComplete: "off",
} as const;

export const editorSelectInputProps = {
  ...editorAutofillScopeProps,
  autoComplete: "off",
} as const;
