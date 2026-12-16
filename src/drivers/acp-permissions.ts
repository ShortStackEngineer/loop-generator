import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import type { RequestPermissionRequest, RequestPermissionResponse } from "@agentclientprotocol/sdk";

export const permissionPolicies = ["deny", "workspace-edits", "allow-all"] as const;
type Policy = typeof permissionPolicies[number];

// ACP describes intended operations. A grant is not an OS sandbox.
function insideWorkspace(root: string, file: string): boolean {
  if (!path.isAbsolute(file) || file.includes("\0") || file.split(/[\\/]/).includes("..")) return false;
  const relative = path.relative(root, file);
  if (!relative || path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep)) return false;
  let current = root;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  }
  return true;
}

function workspaceEdit({ toolCall }: RequestPermissionRequest, workdir: string): boolean {
  if (toolCall.kind !== "edit") return false;
  const paths = (toolCall.locations ?? []).map(location => location.path);
  for (const item of toolCall.content ?? []) {
    if (item.type !== "diff") return false;
    paths.push(item.path);
  }
  try {
    const root = realpathSync(workdir);
    return paths.length > 0 && paths.every(file =>
      insideWorkspace(root, file) || insideWorkspace(workdir, file));
  } catch {
    return false;
  }
}

export function decidePermission(
  request: RequestPermissionRequest,
  policy: Policy,
  workdir: string,
): RequestPermissionResponse {
  const allowed = policy === "allow-all" || (policy === "workspace-edits" && workspaceEdit(request, workdir));
  const option = request.options.find(o => o.kind === (allowed ? "allow_once" : "reject_once"));
  return option
    ? { outcome: { outcome: "selected", optionId: option.optionId } }
    : { outcome: { outcome: "cancelled" } };
}
