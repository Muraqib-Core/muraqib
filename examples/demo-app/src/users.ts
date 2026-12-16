import { helper } from "./helper.js";

export async function loadUser(id: string): Promise<void> {
  fetch("/api/users/" + id);
  helper();
}

export function unusedExport(): void {}
