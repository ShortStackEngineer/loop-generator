import { strToU8, zipSync } from "fflate";

const files = import.meta.glob<string>(
  "../../../.agents/skills/{add-driver,author-loop,create-loop,debug-loop,frame-app,frame-checks}/{SKILL,reference}.md",
  { query: "?raw", import: "default", eager: true },
);

export function skillPack() {
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([path, content]) => [path.split("/.agents/")[1]!, strToU8(content)]),
    ),
  );
}

export function downloadZip(name: string, data: Uint8Array) {
  const blob = new Blob([new Uint8Array(data)], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
