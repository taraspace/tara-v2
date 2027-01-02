export type ExportMessage = { role: "user" | "assistant"; text: string };

/** One chat as Markdown, so it can be copied or saved and read again later. */
export function toMarkdown(title: string, messages: readonly ExportMessage[]) {
  const lines = [`# ${title || "Chat"}`, ""];
  for (const message of messages) {
    if (!message.text.trim()) continue;
    lines.push(message.role === "user" ? "## You" : "## Tara", "", message.text.trim(), "");
  }
  return lines.join("\n").trimEnd() + "\n";
}

export function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const safeName = (title: string) =>
  (title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "chat").slice(0, 60);

export const exportFilename = (title: string) => `${safeName(title)}.md`;
